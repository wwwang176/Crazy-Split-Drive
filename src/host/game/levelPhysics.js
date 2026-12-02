import { buildTerrain, roadIndex } from '../../../shared/level/generate.js';
import { roadCollider, roadTop } from './roadGeometry.js';

const GRAVEL_GRIP = 0.4;

/**
 * Rapier side of a generated level (no Three.js, so it runs in Node tests).
 * Returns {plazas, finishIndex, spawn(i), plazaAt(pos), isFallen(pos), gripFor(collider), update(dt, car), objects}
 * objects: [{kind, body, shape:{type:'box'|'ball', hx,hy,hz | r}, def}] for the view to mirror.
 */
export function createLevelPhysics(R, world, level, opts = {}) {
  const gravel = new Set();
  const idx = roadIndex(level);

  for (const s of level.sections) {
    for (const r of s.routes) {
      for (const seg of r.segments) {
        // split gravel stretches into their own colliders so wheels can tell the surface
        for (const run of splitBySurface(seg)) {
          if (run.pts.length < 2) continue;
          // built structures (bridges, ramps) are solid slabs; trails are a surface on the terrain
          let vertices;
          let indices;
          if (run.deck) ({ vertices, indices } = roadCollider(run.pts));
          else {
            const t = roadTop(run.pts);
            vertices = new Float32Array(t.positions);
            indices = new Uint32Array(t.indices);
          }
          const col = world.createCollider(R.ColliderDesc.trimesh(vertices, indices).setFriction(0.9));
          if (run.surf === 'gravel') gravel.add(col.handle);
        }
      }
    }
  }
  for (const p of level.plazas) {
    world.createCollider(R.ColliderDesc.cuboid(p.w / 2, 1, p.l / 2).setTranslation(p.x, p.y - 1, p.z).setFriction(0.9));
  }

  // terrain: Rapier heightfield is column-major with rows along z and cols along x
  const terrain = opts.terrain ?? buildTerrain(level);
  {
    const { rows, cols, cellSize, minX, minZ, heights } = terrain;
    const hf = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) hf[c * rows + r] = heights[r * cols + c];
    const sx = (cols - 1) * cellSize;
    const sz = (rows - 1) * cellSize;
    world.createCollider(
      R.ColliderDesc.heightfield(rows - 1, cols - 1, hf, { x: sx, y: 1, z: sz })
        .setTranslation(minX + sx / 2, 0, minZ + sz / 2)
        .setFriction(0.7),
    );
  }

  const objects = [];
  const kin = (x, y, z) => world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z));
  for (const def of level.objects) {
    if (def.kind === 'gate') {
      const hy = 1.6;
      const body = kin(def.x, def.y + hy, def.z);
      world.createCollider(R.ColliderDesc.cuboid(def.w / 2, hy, 0.5), body);
      objects.push({ kind: 'gate', def, body, shape: { type: 'box', hx: def.w / 2, hy, hz: 0.5 }, lift: 0 });
    } else if (def.kind === 'sweeper') {
      const body = kin(def.x, def.y + 0.75, def.z);
      world.createCollider(R.ColliderDesc.cuboid(1.75, 0.75, 0.45), body);
      objects.push({ kind: 'sweeper', def, body, shape: { type: 'box', hx: 1.75, hy: 0.75, hz: 0.45 } });
    } else if (def.kind === 'pendulum') {
      const body = kin(def.x, def.y + def.pivotH - def.arm, def.z);
      world.createCollider(R.ColliderDesc.ball(def.radius).setRestitution(0.3), body);
      for (const s of [-1, 1]) {
        world.createCollider(R.ColliderDesc.cuboid(0.4, def.pivotH / 2, 0.4).setTranslation(def.x + s * def.postX, def.y + def.pivotH / 2, def.z));
      }
      objects.push({ kind: 'pendulum', def, body, shape: { type: 'ball', r: def.radius } });
    } else if (def.kind === 'elevator') {
      const body = kin(def.x, def.y - 0.5, def.z);
      world.createCollider(R.ColliderDesc.cuboid(def.w / 2, 0.5, def.len / 2).setFriction(0.9), body);
      objects.push({ kind: 'elevator', def, body, shape: { type: 'box', hx: def.w / 2, hy: 0.5, hz: def.len / 2 }, state: 'down', top: def.y, still: 0, away: 0 });
    } else if (def.kind === 'wall') {
      world.createCollider(R.ColliderDesc.cuboid(def.hx, def.hy, def.hz).setTranslation(def.x, def.y, def.z));
      objects.push({ kind: 'wall', def, body: null, shape: { type: 'box', hx: def.hx, hy: def.hy, hz: def.hz } });
    } else if (def.kind === 'seesaw') {
      const body = kin(def.x, def.y, def.z);
      body.setRotation(rotX(-def.angle), true);
      world.createCollider(R.ColliderDesc.cuboid(def.w / 2, 0.3, def.len / 2).setTranslation(0, -0.3, 0).setFriction(0.9), body);
      objects.push({ kind: 'seesaw', def, body, shape: { type: 'box', hx: def.w / 2, hy: 0.3, hz: def.len / 2, oy: -0.3 }, a: -def.angle });
    }
  }

  let time = 0;
  const plazas = level.plazas;
  return {
    level,
    terrain,
    plazas,
    objects,
    finishIndex: plazas.length - 1,
    spawn: (i) => ({ pos: { x: plazas[i].x, y: plazas[i].y + 1.1, z: plazas[i].z - plazas[i].l / 2 + 5 }, yaw: 0 }),
    plazaAt(pos) {
      for (const p of plazas) {
        if (Math.abs(pos.x - p.x) <= p.w / 2 && Math.abs(pos.z - p.z) <= p.l / 2 && pos.y > p.y - 1 && pos.y < p.y + 5) return p.index;
      }
      return -1;
    },
    isFallen(pos) {
      const minY = idx.minYWithin(pos.x, pos.z, 14);
      return minY === null || pos.y < minY - 3.5 || pos.y < level.water + 1;
    },
    time: () => time,
    gripFor: (collider) => (collider && gravel.has(collider.handle) ? GRAVEL_GRIP : 1),
    update(dt, car) {
      time += dt;
      const cp = car?.position();
      const speed = car ? Math.abs(car.speed()) : 0;
      for (const o of objects) stepObject(o, time, dt, cp, speed);
    },
  };
}

function splitBySurface(seg) {
  const runs = [];
  const key = (p) => `${p.surface ?? ''}|${p.deck ?? ''}`;
  let cur = [seg[0]];
  for (let i = 1; i < seg.length; i++) {
    const p = seg[i];
    if (key(p) !== key(cur[cur.length - 1])) {
      cur.push(p); // shared boundary point: no crack between colliders
      runs.push({ surf: cur[0].surface, deck: cur[0].deck, pts: cur });
      cur = [p];
    } else cur.push(p);
  }
  runs.push({ surf: cur[0].surface, deck: cur[0].deck, pts: cur });
  return runs;
}

export function rotX(a) {
  return { x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) };
}

const frac = (v) => v - Math.floor(v);

function stepObject(o, t, dt, car, speed) {
  const d = o.def;
  if (o.kind === 'gate') {
    const u = frac(t / d.period + d.phase);
    let target = u < d.openFrac ? 4.6 : 0;
    // never close onto the car: hold the gate up while the car is underneath
    const under = car && Math.abs(car.z - d.z) < 3.2 && Math.abs(car.x - d.x) < d.w / 2 + 1;
    if (under && target < o.lift) target = o.lift;
    o.lift += Math.max(-6 * dt, Math.min(6 * dt, target - o.lift));
    o.body.setNextKinematicTranslation({ x: d.x, y: d.y + 1.6 + o.lift, z: d.z });
  } else if (o.kind === 'sweeper') {
    // travels between 0.5 m over the middle and the road edge on its own side
    const far = d.roadW / 2 - 1.75;
    const c = (far - 0.5) / 2;
    const a = (far + 0.5) / 2;
    const x = d.x + d.side * (c + a * Math.sin(2 * Math.PI * (t / d.period + d.phase)));
    o.body.setNextKinematicTranslation({ x, y: d.y + 0.75, z: d.z });
  } else if (o.kind === 'pendulum') {
    const phi = d.maxAngle * Math.sin(2 * Math.PI * (t / d.period + d.phase));
    o.body.setNextKinematicTranslation({ x: d.x + d.arm * Math.sin(phi), y: d.y + d.pivotH - d.arm * Math.cos(phi), z: d.z });
    o.phi = phi;
  } else if (o.kind === 'elevator') {
    const on = car && Math.abs(car.x - d.x) < d.w / 2 && Math.abs(car.z - d.z) < d.len / 2 - 0.5 && car.y > o.top - 0.5 && car.y < o.top + 3;
    o.still = on && speed < 1.2 ? o.still + dt : 0;
    o.away = on ? 0 : o.away + dt;
    const speedUp = (d.y1 - d.y) / 3;
    if (o.state === 'down' && o.still > 0.8) o.state = 'rising';
    if (o.state === 'rising') {
      o.top = Math.min(d.y1, o.top + speedUp * dt);
      if (o.top >= d.y1) o.state = 'up';
    }
    if (o.state === 'up' && o.away > 2.5) o.state = 'lowering';
    if (o.state === 'lowering') {
      o.top = Math.max(d.y, o.top - speedUp * dt);
      if (o.top <= d.y) o.state = 'down';
    }
    o.body.setNextKinematicTranslation({ x: d.x, y: o.top - 0.5, z: d.z });
  } else if (o.kind === 'seesaw') {
    const on = car && Math.abs(car.x - d.x) < d.w / 2 + 1 && Math.abs(car.z - d.z) < d.len / 2 + 1;
    // off the plank it settles toward whichever end the car will meet next, so a reset
    // back to the plaza never leaves the near end raised
    let target = car && car.z > d.z ? d.angle : -d.angle;
    if (on && Math.abs(car.z - d.z) <= 1) target = o.a;
    o.a += Math.max(-0.5 * dt, Math.min(0.5 * dt, target - o.a));
    o.body.setNextKinematicRotation(rotX(o.a));
  }
}
