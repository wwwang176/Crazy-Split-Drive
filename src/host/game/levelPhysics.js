import { buildTerrain, roadIndex, toLocal, toWorld } from '../../../shared/level/generate.js';
import { terrainTiles, zoneMesh, ZONE } from './terrainTiles.js';
import { apron, roadCollider, roadTop } from './roadGeometry.js';
import { BOOST } from '../../../shared/level/obstacles.js';

const GRIP = { ice: 0.04 }; // tyre grip on special surfaces (1 = dirt); ice: almost none, but a stopped truck can still creep off it
const DRAG = { mud: 1 }; // mud drags at the wheels (vehicle.js: TUNING.mudBase / mudPerMs)

/**
 * Rapier side of a generated level (no Three.js, so it runs in Node tests).
 * Returns {plazas, finishIndex, spawn(i), plazaAt(pos), isFallen(pos), gripFor(collider), update(dt, car), objects}
 * objects: [{kind, body, shape:{type:'box'|'ball', hx,hy,hz | r}, def}] for the view to mirror.
 */
// rope bridge (spec §22): the planks are moved by a small sway model rather than hung on a chain of joints
// (a joint chain of 20 kg planks under a 1 t truck shuddered). A dip under the truck and a roll toward the
// side it drives on, each a damped spring, so the deck sinks, rocks and settles at about 1 Hz.
export const BRIDGE = {
  sag: 0.035, // resting sag, × span
  dip: 0.55, // m the deck sinks under the truck
  dipHz: 1.1,
  dipDamp: 0.25,
  roll: 0.12, // rad of roll per m the truck is off the centre line
  rollMax: 0.25,
  rollHz: 0.8,
  rollDamp: 0.3,
  idleRoll: 0.018, // a gentle rock even when empty
  idleHz: 0.35,
};

export function createLevelPhysics(R, world, level, opts = {}) {
  const grip = new Map(); // collider handle → grip of its surface
  const drag = new Map(); // collider handle → mud drag
  const idx = roadIndex(level);
  const terrain = opts.terrain ?? buildTerrain(level);

  for (const s of level.sections) {
    for (const r of s.routes) {
      for (const seg of r.segments) {
        // split mud and ice stretches into their own colliders so wheels can tell the surface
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
          const col = world.createCollider(R.ColliderDesc.trimesh(vertices, indices).setFriction(run.surf === 'ice' ? 0.01 : 0.9));
          if (GRIP[run.surf]) grip.set(col.handle, GRIP[run.surf]);
          if (DRAG[run.surf]) drag.set(col.handle, DRAG[run.surf]);
          // moguls run on over the ground beside the trail (ice and mud do too: see the terrain zones below)
          if (run.deck === 'dirt') {
            const a = apron(run.pts, terrain.heightAt);
            const side = world.createCollider(R.ColliderDesc.trimesh(new Float32Array(a.positions), new Uint32Array(a.indices)).setFriction(run.surf === 'ice' ? 0.01 : 0.9));
            if (GRIP[run.surf]) grip.set(side.handle, GRIP[run.surf]);
          }
        }
      }
    }
  }
  // discs + aprons are flat terrain (no collider of their own: no curb at the edge)


  // terrain: a triangle mesh with the same split as the drawn ground and heightAt (spec §14)
  // in tiles: full detail near the trails, coarser further out. Ground beside an icy or muddy trail is
  // that surface too, out to APRON past the edge, so there is no firm strip to drive round it on
  const tiles = (terrain.tiles ??= terrainTiles(terrain));
  for (const [zone, friction, g, dr] of [
    [ZONE.ground, 0.7, 1, 0],
    [ZONE.mud, 0.7, 1, DRAG.mud],
    [ZONE.ice, 0.01, GRIP.ice, 0],
  ]) {
    const m = zoneMesh(terrain, tiles, [zone]);
    if (!m.indices.length) continue;
    const col = world.createCollider(R.ColliderDesc.trimesh(m.vertices, m.indices).setFriction(friction));
    if (g !== 1) grip.set(col.handle, g);
    if (dr) drag.set(col.handle, dr);
  }

  const objects = [];
  // obstacle frames: local x = across the trail, local z = along it; yaw from the trail heading
  const kin = (d, lx, ly, lz) => {
    const w = toWorld(d.x, d.z, d.yaw ?? 0, lx, lz);
    return world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(w.x, d.y + ly, w.z).setRotation(yawQ(d.yaw ?? 0)));
  };
  const fixedBox = (d, hx, hy, hz, lx, y, lz) => {
    const w = toWorld(d.x, d.z, d.yaw ?? 0, lx, lz);
    world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(w.x, y, w.z).setRotation(yawQ(d.yaw ?? 0)));
  };
  for (const def of level.objects) {
    if (def.kind === 'gate') {
      const hy = 1.6;
      const body = kin(def, 0, hy, 0);
      world.createCollider(R.ColliderDesc.cuboid(def.w / 2, hy, 0.5), body);
      objects.push({ kind: 'gate', def, body, shape: { type: 'box', hx: def.w / 2, hy, hz: 0.5 }, lift: 0 });
    } else if (def.kind === 'sweeper') {
      const body = kin(def, 0, 0.75, 0);
      world.createCollider(R.ColliderDesc.cuboid(1.75, 0.75, 0.45), body);
      objects.push({ kind: 'sweeper', def, body, shape: { type: 'box', hx: 1.75, hy: 0.75, hz: 0.45 } });
    } else if (def.kind === 'pendulum') {
      const body = kin(def, 0, def.pivotH - def.arm, 0);
      world.createCollider(R.ColliderDesc.ball(def.radius).setRestitution(0.3), body);
      for (const s of [-1, 1]) fixedBox(def, 0.4, def.pivotH / 2, 0.4, s * def.postX, def.y + def.pivotH / 2, 0);
      objects.push({ kind: 'pendulum', def, body, shape: { type: 'ball', r: def.radius } });
    } else if (def.kind === 'elevator') {
      const body = kin(def, 0, -0.5, 0);
      world.createCollider(R.ColliderDesc.cuboid(def.w / 2, 0.5, def.len / 2).setFriction(0.9), body);
      objects.push({ kind: 'elevator', def, body, shape: { type: 'box', hx: def.w / 2, hy: 0.5, hz: def.len / 2 }, state: 'down', top: def.y, still: 0, away: 0 });
    } else if (def.kind === 'wall') {
      fixedBox(def, def.hx, def.hy, def.hz, 0, def.y, 0);
      objects.push({ kind: 'wall', def, body: null, shape: { type: 'box', hx: def.hx, hy: def.hy, hz: def.hz } });
    } else if (def.kind === 'spinner') {
      const body = kin(def, 0, 1.0, 0);
      const inner = 0.9;
      const half = (def.arm - inner) / 2;
      for (let k = 0; k < 3; k++) {
        const a = (k * 2 * Math.PI) / 3;
        world.createCollider(
          R.ColliderDesc.cuboid(0.2, 0.6, half)
            .setTranslation(Math.sin(a) * (inner + half), 0, Math.cos(a) * (inner + half))
            .setRotation(yawQ(a))
            .setRestitution(0.2),
          body,
        );
      }
      fixedBox(def, 0.6, 1.5, 0.6, 0, def.y + 1.5, 0); // hub
      objects.push({ kind: 'spinner', def, body, shape: { type: 'cross', arm: def.arm, inner, hy: 0.6, hw: 0.2 } });
    } else if (def.kind === 'post') {
      fixedBox(def, def.hx, def.hy, def.hz, def.x0 ?? 0, def.y + def.hy, 0);
      objects.push({ kind: 'post', def, body: null, shape: { type: 'box', hx: def.hx, hy: def.hy, hz: def.hz } });
    } else if (def.kind === 'cannonball') {
      const body = kin(def, 0, -30, 0);
      world.createCollider(R.ColliderDesc.ball(def.radius).setRestitution(0.4), body);
      fixedBox(def, 0.8, 0.7, 0.7, def.cannonX, def.y + 0.7, 0); // the cannon itself is solid
      objects.push({ kind: 'cannonball', def, body, shape: { type: 'ball', r: def.radius }, x: null });
    } else if (def.kind === 'crate') {
      const w = toWorld(def.x, def.z, def.yaw ?? 0, 0, 0);
      const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(w.x, def.y, w.z).setRotation(yawQ(def.yaw ?? 0)).setLinearDamping(0.2).setAngularDamping(0.4));
      const hs = def.size / 2 - 0.02;
      world.createCollider(R.ColliderDesc.cuboid(hs, hs, hs).setDensity(10).setFriction(0.3), body);
      objects.push({ kind: 'crate', def, body, shape: { type: 'box', hx: hs, hy: hs, hz: hs } });
    } else if (def.kind === 'rails') {
      // two planks over the pit, one under each line of wheels
      for (const sx of [-1, 1]) fixedBox(def, def.railW / 2, 0.08, def.len / 2, (sx * def.gauge) / 2, def.y - 0.08, 0);
      objects.push({ kind: 'rails', def, body: null, shape: { type: 'none' } });
    } else if (def.kind === 'fan') {
      objects.push({ kind: 'fan', def, body: null, shape: { type: 'none' }, gust: 0 });
    } else if (def.kind === 'boost') {
      objects.push({ kind: 'boost', def, body: null, shape: { type: 'none' }, inside: false, slide: null, fired: -1 });
    } else if (def.kind === 'turntable') {
      const body = kin(def, 0, 0, 0);
      // a spinning floor: whatever is on it turns with it (no walls: lanes that jam a truck are no fun)
      world.createCollider(R.ColliderDesc.cylinder(0.2, def.radius).setTranslation(0, -0.2, 0).setFriction(0.9), body);
      objects.push({ kind: 'turntable', def, body, shape: { type: 'none' } });
    } else if (def.kind === 'ropeBridge') {
      // planks edge to edge over the pit, driven along a sagging, swaying curve (stepped in stepObject)
      const n = def.planks;
      const pl = def.len / n;
      const planks = [];
      for (let k = 0; k < n; k++) {
        const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
        world.createCollider(R.ColliderDesc.cuboid(def.w / 2, 0.06, pl / 2 - 0.02).setTranslation(0, -0.06, 0).setFriction(0.9), body);
        planks.push(body);
      }
      const o = { kind: 'ropeBridge', def, body: null, shape: { type: 'none' }, planks, pl, dip: 0, dipV: 0, at: 0.5, roll: 0, rollV: 0 };
      placePlanks(o, 0, true);
      for (const body of planks) objects.push({ kind: 'plank', def, body, shape: { type: 'box', hx: def.w / 2, hy: 0.06, hz: pl / 2 - 0.02, oy: -0.06 } });
      objects.push(o);
    } else if (def.kind === 'piles') {
      // one kinematic column per pile, 3 m deep so it never shows a gap below; its top is the pile top
      const bodies = def.piles.map((p) => {
        const body = kin(def, p.lx, -PILE_DEPTH / 2, p.lz);
        world.createCollider(R.ColliderDesc.cuboid(def.half, PILE_DEPTH / 2, def.half).setFriction(0.9), body);
        return body;
      });
      objects.push({ kind: 'piles', def, body: null, bodies, shape: { type: 'none' }, lifts: def.piles.map(() => 0) });
    } else if (def.kind === 'seesaw') {
      // plain physics (spec §17): a plank on a hinge. It is a little heavier toward the entry end, so it
      // rests with that end down, tips over under the truck's weight, and swings back once the truck is off
      const w = toWorld(def.x, def.z, def.yaw ?? 0, 0, 0);
      const pivot = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(w.x, def.y, w.z).setRotation(yawQ(def.yaw ?? 0)));
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(w.x, def.y, w.z)
          .setRotation(yawQ(def.yaw ?? 0)) // built flat: the hinge's two frames must agree; gravity tips it
          .setAngularDamping(0.3)
          .setCanSleep(false),
      );
      const m = 260;
      const [hx, hy, hz] = [def.w / 2, 0.06, def.len / 2]; // thin: its end lies almost flush with the trail when down
      world.createCollider(
        R.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(0, -hy, 0)
          .setFriction(0.9)
          .setMassProperties(m, { x: 0, y: -hy, z: -1.5 }, { x: (m * (4 * hy * hy + 4 * hz * hz)) / 12, y: (m * (4 * hx * hx + 4 * hz * hz)) / 12, z: (m * (4 * hx * hx + 4 * hy * hy)) / 12 }, { x: 0, y: 0, z: 0, w: 1 }),
        body,
      );
      const hinge = world.createImpulseJoint(R.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), pivot, body, true);
      hinge.setLimits(-def.angle, def.angle);
      objects.push({ kind: 'seesaw', def, body, shape: { type: 'box', hx, hy, hz, oy: -hy } });
    }
  }

  let time = 0;
  const plazas = level.plazas;
  const tracker = createTracker(level);
  return {
    level,
    terrain,
    plazas,
    objects,
    finishIndex: plazas.length - 1,
    spawn: (i) => ({ pos: { x: plazas[i].x, y: plazas[i].y + 1.1, z: plazas[i].z }, yaw: plazas[i].spawnYaw ?? 0 }),
    plazaAt(pos) {
      for (const p of plazas) {
        if (Math.hypot(pos.x - p.x, pos.z - p.z) <= p.r + 1.5 && pos.y > p.y - 1 && pos.y < p.y + 5) return p.index;
      }
      return -1;
    },
    isFallen(pos) {
      const minY = idx.minYWithin(pos.x, pos.z, 14);
      return minY === null || pos.y < minY - 3.5 || pos.y < level.water + 1;
    },
    /** Follow which trail the car is driving on (call every physics step while running). */
    track(pos, dt, heading = null, speed = 0) {
      const at = this.plazaAt(pos);
      if (at >= 0) return tracker.onDisc(at);
      if (!this.isFallen(pos)) tracker.update(pos, dt, heading, speed);
    },
    /** Where a reset puts the car: back on the trail it last drove, before any obstacle; else its disc. */
    resetPose(checkpoint) {
      return tracker.pose() ?? this.spawn(checkpoint);
    },
    trackState: () => tracker.state(),
    time: () => time,
    gripFor: (collider) => (collider ? grip.get(collider.handle) ?? 1 : 1),
    dragFor: (collider) => (collider ? drag.get(collider.handle) ?? 0 : 0),
    update(dt, car) {
      time += dt;
      const cp = car?.position();
      const speed = car ? Math.abs(car.speed()) : 0;
      for (const o of objects) stepObject(o, time, dt, cp, speed, world, car);
    },
  };
}

const SPAN_CLEAR = 3; // m before an obstacle when a reset would land in it (nose stays off the piece)
const SWITCH_SECS = 0.5; // grounded this long on another trail before it counts as the trail driven
const BACK_DIST = 15; // m driven back along a route before a reset faces that way

/**
 * Tracks the trail the car is on. Sticky: at crossings and where trails overlap it keeps the
 * route it came in on, and only adopts another one after the car has stayed on it a while.
 */
export function createTracker(level) {
  const routes = [];
  const grid = new Map();
  const cell = 8;
  const key = (i, j) => `${i},${j}`;
  for (const sec of level.sections) {
    sec.routes.forEach((r, ri) => {
      const k = routes.length;
      const pts = r.segments.flat();
      routes.push({ id: `${sec.index}:${ri}`, pts, spans: r.spans ?? [], length: pts.at(-1).s });
      pts.forEach((p, pi) => {
        const g = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
        if (!grid.has(g)) grid.set(g, []);
        grid.get(g).push([k, pi]);
      });
    });
  }
  // candidate trail points under the car: horizontally within the trail, vertically just above it
  const under = (pos) => {
    const best = new Map(); // route → {pi, d}
    const ci = Math.floor(pos.x / cell);
    const cj = Math.floor(pos.z / cell);
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++)
        for (const [k, pi] of grid.get(key(i, j)) ?? []) {
          const p = routes[k].pts[pi];
          const d = Math.hypot(p.x - pos.x, p.z - pos.z);
          const dy = pos.y - p.y;
          if (d > p.w / 2 + 1 || dy < -1 || dy > 2.5) continue;
          const cur = best.get(k);
          if (!cur || d < cur.d) best.set(k, { pi, d });
        }
    return best;
  };
  let st = { disc: 0 };
  let pending = null; // {k, t}
  const pointAt = (r, s) => {
    const pts = r.pts;
    let i = 1;
    while (i < pts.length - 1 && pts[i].s < s) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const t = Math.max(0, Math.min(1, (s - a.s) / ((b.s - a.s) || 1)));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, h: Math.atan2(b.x - a.x, b.z - a.z) };
  };
  return {
    onDisc(i) {
      st = { disc: i };
      pending = null;
    },
    /**
     * pos: car position; heading/speed (optional): the car's yaw and forward speed. The direction a
     * reset faces is taken from the way the car points while driving forward along the trail, so
     * sliding or reversing just before leaving the trail does not turn it round.
     */
    update(pos, dt, heading = null, speed = 0) {
      const c = under(pos);
      if (!c.size) return;
      const facing = (k, pi) => {
        if (heading == null || speed < 1.5) return 0;
        const pts = routes[k].pts;
        const [a, b] = [pts[Math.max(0, pi - 1)], pts[Math.min(pts.length - 1, pi + 1)]];
        const cos = Math.cos(heading - Math.atan2(b.x - a.x, b.z - a.z));
        return Math.abs(cos) > 0.7 ? Math.sign(cos) : 0;
      };
      if (st.route != null) {
        const mine = c.get(st.route);
        const s = mine && routes[st.route].pts[mine.pi].s;
        if (mine && Math.abs(s - st.s) < 15) {
          // a reset faces forward along the route unless the team has really been driving back the way
          // they came (more than BACK_DIST metres): being spun round by an obstacle does not count
          const f = heading == null ? (Math.abs(s - st.s) > 0.5 ? Math.sign(s - st.s) : 0) : facing(st.route, mine.pi);
          if (f < 0 && s < st.s) st.back += st.s - s;
          else if (f > 0) st.back = 0;
          st.dir = st.back > BACK_DIST ? -1 : 1;
          st.s = s;
          pending = null;
          return;
        }
      }
      // off the remembered trail: adopt the nearest other one only after staying on it
      let k = null;
      let bd = Infinity;
      for (const [rk, v] of c) if (v.d < bd) [bd, k] = [v.d, rk];
      const pi = c.get(k).pi;
      const s = routes[k].pts[pi].s;
      if (st.route == null) {
        st = { route: k, s, dir: 1, back: 0 };
        return;
      }
      if (!pending || pending.k !== k) pending = { k, t: 0, s0: s };
      pending.t += dt;
      if (pending.t >= SWITCH_SECS) {
        const back = (heading == null ? s < pending.s0 : facing(k, pi) < 0) ? Math.abs(s - pending.s0) : 0;
        st = { route: k, s, dir: back > BACK_DIST ? -1 : 1, back };
        pending = null;
      }
    },
    pose() {
      if (st.route == null) return null;
      const r = routes[st.route];
      const dir = st.dir || 1;
      // the last point the car was on; never moves the remembered position, so pressing reset again lands in the same spot
      let s = st.s;
      for (let guard = 0; guard < 12; guard++) {
        const span = r.spans.find(([a, b]) => (dir > 0 ? s > a - SPAN_CLEAR && s < b : s > a && s < b + SPAN_CLEAR));
        if (!span) break;
        s = dir > 0 ? span[0] - SPAN_CLEAR : span[1] + SPAN_CLEAR;
      }
      s = Math.max(0, Math.min(r.length, s));
      const p = pointAt(r, s);
      return { pos: { x: p.x, y: p.y + 1.1, z: p.z }, yaw: dir > 0 ? p.h : p.h + Math.PI, route: r.id, s };
    },
    state: () => (st.route == null ? { disc: st.disc } : { route: routes[st.route].id, s: st.s, dir: st.dir }),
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

/** Put each rope-bridge plank on the deck curve: resting sag, the dip under the load, the roll. */
function placePlanks(o, dt, now) {
  const d = o.def;
  const h = d.yaw ?? 0;
  const n = o.planks.length;
  const sag = d.len * BRIDGE.sag;
  // a load on a rope makes a V with its point under the load; rounded off with the resting curve
  const shape = (f) => 0.6 * Math.min(f / o.at, (1 - f) / (1 - o.at)) + 0.4 * 4 * f * (1 - f);
  const yAt = (f) => d.y - sag * 4 * f * (1 - f) - o.dip * shape(f);
  for (let k = 0; k < n; k++) {
    const f0 = k / n;
    const f1 = (k + 1) / n;
    const fm = (k + 0.5) / n;
    const lz = -d.len / 2 + fm * d.len;
    const slope = (yAt(f1) - yAt(f0)) / (d.len / n);
    const w = toWorld(d.x, d.z, h, 0, lz);
    const pos = { x: w.x, y: (yAt(f0) + yAt(f1)) / 2, z: w.z };
    const rot = qmul(qmul(yawQ(h), rotX(-Math.atan(slope))), rotZ(o.roll * Math.sin(Math.PI * fm)));
    const b = o.planks[k];
    if (now) {
      b.setTranslation(pos, true);
      b.setRotation(rot, true);
    } else {
      b.setNextKinematicTranslation(pos);
      b.setNextKinematicRotation(rot);
    }
  }
}

// the bar's underside rests this high above the trail when it pins a truck: the cab top stands
// 2.07 m up at rest, so the springs get pressed 0.3 m
const GATE_PIN_LIFT = 1.77;

const LEVEL_W = 8; // trail width

/** Turntable angle at time t (0 = its lane lies along the trail). */
const PILE_DEPTH = 3;
/** Pile cycle: rests flush, rises at about 1 m/s, holds, sinks at about 1.2 m/s (seconds, per pile). */
export const PILE_CYCLE = { rise: 1.0, hold: 0.7, sink: 1.2 };
/** How high one pile of the trap stands at time t (0 = flush with the trail). */
export function pileLift(p, t) {
  const tau = ((((t / p.period + p.phase) % 1) + 1) % 1) * p.period;
  const tr = p.h / PILE_CYCLE.rise;
  const th = PILE_CYCLE.hold;
  const ts = p.h / PILE_CYCLE.sink;
  const rest = p.period - tr - th - ts;
  const ease = (x) => x * x * (3 - 2 * x);
  if (tau < rest) return 0;
  if (tau < rest + tr) return p.h * ease((tau - rest) / tr);
  if (tau < rest + tr + th) return p.h;
  return p.h * (1 - ease((tau - rest - tr - th) / ts));
}

export function turntableAngle(d, t) {
  return d.dir * 2 * Math.PI * (t / d.period + d.phase);
}

/** Revolving door angle at time t (arm k points at angle + k·120°, 0 = along the trail). */
export function spinnerAngle(d, t) {
  return d.dir * 2 * Math.PI * (t / d.period + d.phase);
}

/** Cannonball lateral position at time t (from the muzzle across the trail), or null between shots. */
export function cannonballX(d, t) {
  const since = frac(t / d.period + d.phase) * d.period; // seconds since the last shot
  const flight = Math.abs(d.to - d.from) / d.speed;
  if (since > flight) return null;
  return d.from + ((d.to - d.from) * since) / flight;
}

export function rotZ(a) {
  return { x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) };
}

export function rotX(a) {
  return { x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) };
}

const frac = (v) => v - Math.floor(v);

export function yawQ(h) {
  return { x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) };
}
export function qmul(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

function stepObject(o, t, dt, car, speed, world, truck) {
  const d = o.def;
  if (o.kind === 'piles') {
    d.piles.forEach((p, i) => {
      const lift = pileLift(p, t + dt);
      o.lifts[i] = lift;
      const w = toWorld(d.x, d.z, d.yaw ?? 0, p.lx, p.lz);
      o.bodies[i].setNextKinematicTranslation({ x: w.x, y: d.y + lift - PILE_DEPTH / 2, z: w.z });
    });
    return;
  }
  if (o.kind === 'ropeBridge') {
    // how much of the truck is on the deck, where along it, and how far off its centre line
    let load = 0;
    let off = 0;
    if (car) {
      const lc = toLocal(d.x, d.z, d.yaw ?? 0, car.x, car.z);
      if (Math.abs(lc.lx) < d.w / 2 + 0.8 && Math.abs(lc.lz) < d.len / 2 + 2.2 && Math.abs(car.y - d.y) < 2.5) {
        load = Math.max(0, Math.min(1, (d.len / 2 + 2.2 - Math.abs(lc.lz)) / 4.4)); // eases in as it drives on
        o.at = Math.max(0.08, Math.min(0.92, (lc.lz + d.len / 2) / d.len));
        off = lc.lx;
      }
    }
    const spring = (x, v, target, hz, zeta) => {
      const w = 2 * Math.PI * hz;
      const a = w * w * (target - x) - 2 * zeta * w * v;
      const v2 = v + a * dt;
      return [x + v2 * dt, v2];
    };
    [o.dip, o.dipV] = spring(o.dip, o.dipV, BRIDGE.dip * load, BRIDGE.dipHz, BRIDGE.dipDamp);
    // a load on the +x side presses that side down (negative roll about the bridge axis)
    const rollTo = -Math.max(-BRIDGE.rollMax, Math.min(BRIDGE.rollMax, off * BRIDGE.roll)) * load + BRIDGE.idleRoll * Math.sin(2 * Math.PI * BRIDGE.idleHz * t);
    [o.roll, o.rollV] = spring(o.roll, o.rollV, rollTo, BRIDGE.rollHz, BRIDGE.rollDamp);
    placePlanks(o, dt, false);
    return;
  }
  const h = d.yaw ?? 0;
  const at = (lx, ly, lz) => {
    const w = toWorld(d.x, d.z, h, lx, lz);
    return { x: w.x, y: d.y + ly, z: w.z };
  };
  const loc = car ? toLocal(d.x, d.z, h, car.x, car.z) : null; // car in the obstacle's frame
  if (o.kind === 'gate') {
    const u = frac(t / d.period + d.phase);
    let target = u < d.openFrac ? 4.6 : 0;
    // closing on a truck underneath: come down onto the cab, press it into its springs (pinned to the
    // ground), then hold there; it lifts again on its own rhythm
    const under = loc && Math.abs(loc.lz) < 3.2 && Math.abs(loc.lx) < d.w / 2 + 1;
    if (under) target = Math.max(target, GATE_PIN_LIFT);
    // settle onto a truck slowly (a slam would kick it about), otherwise move briskly
    const down = under && o.lift < GATE_PIN_LIFT + 0.6 ? 1.5 : 6;
    o.lift += Math.max(-down * dt, Math.min(6 * dt, target - o.lift));
    o.body.setNextKinematicTranslation(at(0, 1.6 + o.lift, 0));
  } else if (o.kind === 'sweeper') {
    // travels between 0.5 m over the middle and the road edge on its own side
    const far = d.roadW / 2 - 1.75;
    const c = (far - 0.5) / 2;
    const a = (far + 0.5) / 2;
    o.lx = d.side * (c + a * Math.sin(2 * Math.PI * (t / d.period + d.phase)));
    o.body.setNextKinematicTranslation(at(o.lx, 0.75, 0));
  } else if (o.kind === 'pendulum') {
    const phi = d.maxAngle * Math.sin(2 * Math.PI * (t / d.period + d.phase));
    o.body.setNextKinematicTranslation(at(d.arm * Math.sin(phi), d.pivotH - d.arm * Math.cos(phi), 0));
    o.phi = phi;
  } else if (o.kind === 'elevator') {
    const on = loc && Math.abs(loc.lx) < d.w / 2 && Math.abs(loc.lz) < d.len / 2 - 0.5 && car.y > o.top - 0.5 && car.y < o.top + 3;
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
    o.body.setNextKinematicTranslation({ ...at(0, 0, 0), y: o.top - 0.5 });
  } else if (o.kind === 'turntable') {
    const turn = turntableAngle(d, t + dt) - turntableAngle(d, t);
    o.body.setNextKinematicRotation(yawQ(h + turntableAngle(d, t + dt)));
    // the truck's ray-cast wheels do not ride a turning floor: carry it round with the disc
    if (truck && car && Math.hypot(car.x - d.x, car.z - d.z) < d.radius - 0.5 && Math.abs(car.y - d.y - 0.85) < 1) {
      const b = truck.body;
      const [c, s2] = [Math.cos(turn), Math.sin(turn)];
      const rx = car.x - d.x;
      const rz = car.z - d.z;
      // a turn by `turn` about +y maps (x, z) → (x cos + z sin, −x sin + z cos)
      b.setTranslation({ x: d.x + rx * c + rz * s2, y: car.y, z: d.z - rx * s2 + rz * c }, true);
      b.setRotation(qmul(yawQ(turn), b.rotation()), true);
      const v = b.linvel();
      b.setLinvel({ x: v.x * c + v.z * s2, y: v.y, z: -v.x * s2 + v.z * c }, true);
    }
  } else if (o.kind === 'fan') {
    // a steady wind (spec §22). A push on the chassis is soaked up by the tyres' side grip, so the wind
    // carries whatever is in it sideways, like a moving floor (as the turntable does): the truck drifts
    // at `strength` m/s unless the team steers a little into it. Its load drifts with it.
    o.gust = 1;
    const step = d.strength * dt;
    const dir = { x: Math.cos(h) * d.side * step, z: -Math.sin(h) * d.side * step }; // local +x is (cos h, −sin h)
    world.bodies.forEach((b) => {
      if (!b.isDynamic()) return;
      const p = b.translation();
      const l = toLocal(d.x, d.z, h, p.x, p.z);
      const across = l.lx * d.side; // from the middle of the trail toward the downwind side
      // inside the stretch, from the fan to a little past the far edge, below head height
      if (Math.abs(l.lz) > d.len / 2 || across < -(LEVEL_W / 2 + 2.5) || across > LEVEL_W / 2 + 9 || p.y > d.y + 6) return;
      b.setTranslation({ x: p.x + dir.x, y: p.y, z: p.z + dir.z }, true);
    });
  } else if (o.kind === 'boost') {
    // driving onto the pad shoves the truck (and its load) the way the arrow points, once per pass
    const on = !!(loc && truck && Math.abs(loc.lx) < d.w / 2 && Math.abs(loc.lz) < d.len / 2 + 0.3 && car.y > d.y - 0.5 && car.y < d.y + 2.5);
    if (on && !o.inside) {
      o.fired = t;
      const ahead = { x: Math.sin(h), z: Math.cos(h) }; // along the trail
      const kick = BOOST.kick * Math.cos(d.angle);
      const near = [];
      world.bodies.forEach((b) => {
        if (!b.isDynamic()) return;
        const p = b.translation();
        if (Math.hypot(p.x - car.x, p.y - car.y, p.z - car.z) > 3.5) return; // the truck and what it carries
        near.push(b);
        const v = b.linvel();
        const along = v.x * ahead.x + v.z * ahead.z;
        const add = Math.max(0, Math.min(kick, BOOST.maxSpeed - along));
        b.setLinvel({ x: v.x + ahead.x * add, y: v.y, z: v.z + ahead.z * add }, true);
      });
      // the slanted part: the tyres' side grip would soak up a sideways shove, so it is carried like the
      // wind (a slide that fades out)
      if (Math.abs(d.angle) > 1e-3) o.slide = { from: t, v: BOOST.kick * Math.sin(d.angle) * BOOST.slideGain, bodies: near };
    }
    o.inside = on;
    if (o.slide) {
      const k = 1 - (t - o.slide.from) / BOOST.slideSecs;
      if (k <= 0) o.slide = null;
      else {
        const step = o.slide.v * k * dt; // toward local +x for a positive angle
        for (const b of o.slide.bodies) {
          const p = b.translation();
          b.setTranslation({ x: p.x + Math.cos(h) * step, y: p.y, z: p.z - Math.sin(h) * step }, true);
        }
      }
    }
  } else if (o.kind === 'spinner') {
    o.body.setNextKinematicRotation(yawQ(h + spinnerAngle(d, t)));
  } else if (o.kind === 'cannonball') {
    const x = cannonballX(d, t);
    if (x !== null && o.x === null) o.fired = t; // a new shot: the view kicks the barrel back
    o.x = x;
    o.body.setNextKinematicTranslation(x === null ? at(0, -30, 0) : at(x, d.height, 0));
  }
}
