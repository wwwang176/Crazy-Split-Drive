import { createCar, createWorld } from '../../src/host/game/vehicle.js';
import { createLevelPhysics } from '../../src/host/game/levelPhysics.js';


const DT = 1 / 60;

/**
 * Drive a whole level from spawn(0) like a team would: leave the plaza toward the chosen
 * route, follow it, wait for timing obstacles, stop on elevators. pick(sectionIndex, nRoutes) → route index.
 */
export function driveLevel(R, level, pick, { maxSecs = 400, resetFrom = null, trace = null } = {}) {
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, level);
  const sp = phys.spawn(0);
  const car = createCar(R, world, sp);
  car.gripFn = phys.gripFor;
  const choice = level.sections.map((s) => s.routes[pick(s.index, s.routes.length)]);
  const path = [];
  level.sections.forEach((s, k) => {
    const pl = level.plazas[k];
    const r = choice[k];
    const exit = pl.z + pl.l / 2;
    if (k) path.push({ x: choice[k - 1].x, z: pl.z - pl.l / 2 + 6, plaza: true });
    path.push({ x: pl.x, z: pl.z - 4, plaza: true }, { x: r.x, z: exit - 9, plaza: true }, { x: r.x, z: exit - 3, plaza: true });
    for (const q of r.segments.flat()) path.push(q);
  });
  const fin = level.plazas.at(-1);
  path.push({ x: choice.at(-1).x, z: fin.z - fin.l / 2 + 6, plaza: true }, { x: fin.x, z: fin.z, plaza: true });
  const onRoute = (o) => choice.some((r) => Math.abs(o.def.x - r.x) < 1) && level.sections.some((s, k) => o.def.z > s.z0 && o.def.z < s.z1 && Math.abs(choice[k].x - o.def.x) < 1);
  const objs = (k) => phys.objects.filter((o) => o.kind === k && onRoute(o));
  const gaps = choice.flatMap((r) => r.breaks.filter((b) => b.kind === 'gap'));
  const [elevators, gates, sweepers, pendulums] = ['elevator', 'gate', 'sweeper', 'pendulum'].map(objs);
  let i = 0;
  let checkpoint = 0;
  let resets = 0;
  const committed = new Set();
  let stuck = 0;
  for (let t = 0; t < maxSecs; t += DT) {
    const p = car.position();
    // advance along the path: nearest of the next few points
    let best = i;
    for (let k = i; k < Math.min(path.length, i + 25); k++) {
      if (Math.hypot(path[k].x - p.x, path[k].z - p.z) < Math.hypot(path[best].x - p.x, path[best].z - p.z)) best = k;
    }
    i = best;
    let j = i;
    let acc = 0;
    const look = (path[i].w ?? 8) < 6 ? 5 : 8;
    while (j < path.length - 1 && acc < look) {
      acc += Math.hypot(path[j + 1].x - path[j].x, path[j + 1].z - path[j].z);
      j++;
    }
    const tgt = { ...path[j] };
    for (const o of sweepers) if (tgt.z > o.def.z - 12 && tgt.z < o.def.z + 4) tgt.x = o.def.x - o.def.side * 4;
    let err = Math.atan2(tgt.x - p.x, tgt.z - p.z) - car.yaw();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const c = { left: err > 0.03, right: err < -0.03, throttle: false, brake: false, clutch: false };
    let target = path[i].plaza || Math.abs(err) > 0.5 || (path[i].w ?? 8) < 6 ? 5 : 8;
    for (const g of gaps) if (p.z > g.from - 45 && p.z < g.to) target = 15;
    for (const e of elevators) {
      const d = e.def;
      if (Math.abs(p.x - d.x) < 6 && p.z > d.z - d.len / 2 - 15 && p.z < d.z + d.len / 2 && e.state !== 'up') target = p.z > d.z - 2 ? 0 : 3;
    }
    // timing obstacles: wait in front, and once the way is clear commit (don't stop again)
    for (const g of gates) {
      if (Math.abs(p.x - g.def.x) > 6 || p.z < g.def.z - 14 || p.z > g.def.z - 3 || committed.has(g)) continue;
      if (g.lift >= 4) committed.add(g);
      else target = 0;
    }
    // pendulum: roll up and predict whether the ball is clear while the car crosses its arc
    for (const o of pendulums) {
      const d = o.def;
      if (Math.abs(p.x - d.x) > 6 || p.z < d.z - 22 || p.z > d.z + 4 || committed.has(o)) continue;
      const v0 = Math.max(0, car.speed());
      const tAt = (dist) => {
        // accelerate at ~4 m/s² up to 8 m/s
        if (dist <= 0) return 0;
        const tCap = Math.max(0, (8 - v0) / 4);
        const dCap = v0 * tCap + 2 * tCap * tCap;
        if (dist <= dCap) return (-v0 + Math.sqrt(v0 * v0 + 8 * dist)) / 4;
        return tCap + (dist - dCap) / 8;
      };
      const t0 = phys.time();
      const enter = tAt(d.z - d.radius - 2.3 - p.z);
      const exit = tAt(d.z + d.radius + 2.3 - p.z);
      let clear = true;
      for (let k = 0; k <= 12; k++) {
        const tt = t0 + Math.max(0, enter) + ((exit - Math.max(0, enter)) * k) / 12;
        const phi = d.maxAngle * Math.sin(2 * Math.PI * (tt / d.period + d.phase));
        if (Math.abs(d.arm * Math.sin(phi)) < d.radius + 1.3) clear = false;
      }
      if (clear && enter < 2.5) committed.add(o);
      else if (!clear) target = p.z > d.z - 9 ? 0 : 4;
    }
    const v = car.speed();
    if (v < target - 0.5) c.throttle = true;
    if (v > target + 1.5 || (target === 0 && v > 0.3)) c.brake = true;
    const g = car.dt;
    const shifts = { up: 0, down: 0 };
    if (g.gear !== 'R' && g.engaged) {
      if (g.rpm > 6200 && g.gear < 4) shifts.up = 1;
      else if (g.rpm < 2600 && g.gear > 1) shifts.down = 1;
    }
    car.update(DT, c, shifts);
    phys.update(DT, car);
    world.step();
    const pos = car.position();
    if (trace && Math.round(t * 60) % 30 === 0) trace(`${t.toFixed(1)} i${i}/${path.length} tgt(${tgt.x.toFixed(0)},${tgt.z.toFixed(0)}) pos(${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)}) yaw ${car.yaw().toFixed(2)} err ${err.toFixed(2)} v ${v.toFixed(1)} tgtV ${target} g${g.gear} ${c.throttle ? 'T' : ''}${c.brake ? 'B' : ''}${c.left ? 'L' : ''}${c.right ? 'R' : ''}`);
    const at = phys.plazaAt(pos);
    if (at === phys.finishIndex) return { ok: true, t: Math.round(t), resets };
    if (at > checkpoint) checkpoint = at;
    if (resetFrom && at === -1 && pos.z > resetFrom.z && !resetFrom.done) {
      // simulate a team reset after crossing a given point (e.g. the seesaw), then drive it again
      resetFrom.done = true;
      const s2 = phys.spawn(checkpoint);
      car.place(s2.pos, s2.yaw);
      i = Math.max(0, path.findIndex((q) => q.z >= s2.pos.z - 2) - 1);
      committed.clear();
      resets++;
    }
    // a team presses reset when the car is hung up (e.g. a wheel off a narrow bridge)
    stuck = c.throttle && Math.abs(car.speed()) < 0.3 ? stuck + DT : 0;
    if (phys.isFallen(pos) || stuck > 6) {
      stuck = 0;
      if (++resets > 3) return { ok: false, why: 'fell', x: Math.round(pos.x), z: Math.round(pos.z), t: Math.round(t), resets };
      const s2 = phys.spawn(checkpoint);
      car.place(s2.pos, s2.yaw);
      committed.clear();
      i = Math.max(0, path.findIndex((q) => q.z >= s2.pos.z - 2) - 1);
    }
  }
  return { ok: false, why: 'timeout', z: Math.round(car.position().z), resets };
}
