import { createCar, createWorld } from '../../src/host/game/vehicle.js';
import { createLevelPhysics } from '../../src/host/game/levelPhysics.js';
import { toLocal, toWorld } from '../../shared/level/generate.js';

const DT = 1 / 60;

/**
 * Drive a whole level like a team would, using the players' binary buttons: follow the chosen
 * route of each section from disc to disc, wait for timing obstacles, stop on elevators, reset
 * after a fall or when hung up. pick(sectionIndex, nRoutes) → route index.
 */
export function driveLevel(R, level, pick, { maxSecs = 500, resetFrom = null, trace = null, onReset = null } = {}) {
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, level);
  const sp = phys.spawn(0);
  const car = createCar(R, world, sp);
  car.gripFn = phys.gripFor;
  // one long path: every point remembers its section, route id and distance along that route
  const path = [];
  const ids = [];
  level.sections.forEach((s) => {
    const ri = pick(s.index, s.routes.length);
    const r = s.routes[ri];
    ids.push(`${s.index}:${ri}`);
    for (const q of r.segments.flat()) path.push({ ...q, sec: s.index, route: `${s.index}:${ri}` });
  });
  const mine = (o) => ids.includes(o.def.route);
  const objs = (k) => phys.objects.filter((o) => o.kind === k && mine(o));
  const [elevators, gates, sweepers, pendulums] = ['elevator', 'gate', 'sweeper', 'pendulum'].map(objs);
  const gaps = level.sections.flatMap((s, k) => s.routes[pick(k, s.routes.length)].breaks.filter((b) => b.kind === 'gap').map((b) => ({ ...b, route: ids[k] })));
  let i = 0;
  let checkpoint = 0;
  let resets = 0;
  let stuck = 0;
  const committed = new Set();
  const restart = () => {
    const s2 = phys.resetPose(checkpoint);
    car.place(s2.pos, s2.yaw);
    committed.clear();
    stuck = 0;
    const back = s2.route ? path.findIndex((q) => q.route === s2.route && q.s >= s2.s - 0.01) : -1;
    i = back >= 0 ? back : Math.max(0, path.findIndex((q) => q.sec === checkpoint));
    if (onReset) onReset(s2);
  };
  for (let t = 0; t < maxSecs; t += DT) {
    const p = car.position();
    let best = i;
    for (let k = i; k < Math.min(path.length, i + 25); k++) {
      if (Math.hypot(path[k].x - p.x, path[k].z - p.z) < Math.hypot(path[best].x - p.x, path[best].z - p.z)) best = k;
    }
    i = best;
    const here = path[i];
    const look = (here.w ?? 8) < 6 ? 5 : 8;
    let j = i;
    let acc = 0;
    while (j < path.length - 1 && acc < look) {
      acc += Math.hypot(path[j + 1].x - path[j].x, path[j + 1].z - path[j].z);
      j++;
    }
    let tgt = { x: path[j].x, z: path[j].z };
    const sNow = here.s;
    const onMine = (o) => o.def.route === here.route;
    for (const o of sweepers) {
      if (!onMine(o) || path[j].route !== here.route || path[j].s < o.def.s - 12 || path[j].s > o.def.s + 4) continue;
      const lp = toLocal(o.def.x, o.def.z, o.def.yaw, tgt.x, tgt.z);
      tgt = toWorld(o.def.x, o.def.z, o.def.yaw, -o.def.side * 4, lp.lz);
    }
    let err = Math.atan2(tgt.x - p.x, tgt.z - p.z) - car.yaw();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const c = { left: err > 0.03, right: err < -0.03, throttle: false, brake: false, clutch: false };
    let target = Math.abs(err) > 0.5 || (here.w ?? 8) < 6 ? 5 : sNow < 20 ? 6 : 8;
    if (Math.abs(err) > 1 && sNow < 16) target = 2.5; // swing round on the disc apron at full lock
    for (const g of gaps) if (g.route === here.route && sNow > g.from - 45 && sNow < g.to) target = 15;
    for (const e of elevators) {
      const d = e.def;
      if (onMine(e) && sNow > d.s - d.len / 2 - 15 && sNow < d.s + d.len / 2 && e.state !== 'up') target = sNow > d.s - 2 ? 0 : 3;
    }
    for (const g of gates) {
      const d = g.def;
      if (!onMine(g) || sNow < d.s - 14 || sNow > d.s - 3 || committed.has(g)) continue;
      if (g.lift >= 4) committed.add(g);
      else target = 0;
    }
    for (const o of pendulums) {
      const d = o.def;
      if (!onMine(o) || sNow < d.s - 22 || sNow > d.s + 4 || committed.has(o)) continue;
      const v0 = Math.max(0, car.speed());
      const tAt = (dist) => {
        if (dist <= 0) return 0;
        const tCap = Math.max(0, (8 - v0) / 4);
        const dCap = v0 * tCap + 2 * tCap * tCap;
        if (dist <= dCap) return (-v0 + Math.sqrt(v0 * v0 + 8 * dist)) / 4;
        return tCap + (dist - dCap) / 8;
      };
      const t0 = phys.time();
      const enter = tAt(d.s - d.radius - 2.3 - sNow);
      const exit = tAt(d.s + d.radius + 2.3 - sNow);
      let clear = true;
      for (let k = 0; k <= 12; k++) {
        const tt = t0 + Math.max(0, enter) + ((exit - Math.max(0, enter)) * k) / 12;
        const phi = d.maxAngle * Math.sin(2 * Math.PI * (tt / d.period + d.phase));
        if (Math.abs(d.arm * Math.sin(phi)) < d.radius + 1.3) clear = false;
      }
      if (clear && enter < 2.5) committed.add(o);
      else if (!clear) target = sNow > d.s - 9 ? 0 : 4;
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
    phys.track(pos, DT);
    if (trace && Math.round(t * 60) % 30 === 0) trace(`${t.toFixed(1)} i${i}/${path.length} s${sNow.toFixed(0)} ${here.route} pos(${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)}) err ${err.toFixed(2)} v ${v.toFixed(1)} tgtV ${target} g${g.gear}`);
    const at = phys.plazaAt(pos);
    if (at === phys.finishIndex) return { ok: true, t: Math.round(t), resets };
    if (at > checkpoint && at === checkpoint + 1) checkpoint = at;
    if (resetFrom && !resetFrom.done && here.route === resetFrom.route && sNow > resetFrom.s) {
      resetFrom.done = true;
      resets++;
      restart();
      continue;
    }
    stuck = c.throttle && Math.abs(car.speed()) < 0.3 ? stuck + DT : 0;
    if (phys.isFallen(pos) || stuck > 6) {
      if (++resets > 3) return { ok: false, why: stuck > 6 ? 'stuck' : 'fell', x: Math.round(pos.x), z: Math.round(pos.z), route: here.route, s: Math.round(sNow), t: Math.round(t), resets };
      restart();
    }
  }
  return { ok: false, why: 'timeout', route: path[i].route, s: Math.round(path[i].s), resets };
}
