import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../../shared/level/generate.js';
import { OBSTACLE_TYPES } from '../../shared/level/obstacles.js';
import { createCar, createWorld } from '../../src/host/game/vehicle.js';
import { createLevelPhysics } from '../../src/host/game/levelPhysics.js';


const DT = 1 / 60;

/** Scripted driver using the same binary buttons players have. */
export function autopilot(level, phys, car, routeIdx = 0) {
  const route = level.sections[0].routes[routeIdx];
  const start = level.plazas[0];
  const path = [{ x: route.x, z: start.z - 2, y: start.y }, ...route.segments.flat()];
  const gaps = route.breaks.filter((b) => b.kind === 'gap');
  const mine = (k) => phys.objects.filter((o) => o.kind === k && Math.abs(o.def.x - route.x) < 1);
  const elevators = mine('elevator');
  const gates = mine('gate');
  const sweepers = mine('sweeper');
  const pendulums = mine('pendulum');
  let i = 0;
  return () => {
    const p = car.position();
    while (i < path.length - 1 && path[i + 1].z < p.z) i++;
    // aim at the route line ahead (the plaza is wide; get onto the route first)
    let j = i;
    while (j < path.length - 1 && path[j].z < p.z + 9) j++;
    const tgt = { ...path[j] };
    for (const o of sweepers) if (tgt.z > o.def.z - 14 && tgt.z < o.def.z + 4) tgt.x = o.def.x - o.def.side * 3;
    const desired = Math.atan2(tgt.x - p.x, tgt.z - p.z);
    let err = desired - car.yaw();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const c = { left: false, right: false, throttle: false, brake: false, clutch: false };
    if (err > 0.03) c.left = true;
    if (err < -0.03) c.right = true;
    let target = 8;
    for (const g of gaps) if (p.z > g.from - 60 && p.z < g.to) target = 15;
    for (const e of elevators) {
      const d = e.def;
      if (p.z > d.z - d.len / 2 - 15 && p.z < d.z + d.len / 2 && e.state !== 'up') target = p.z > d.z - 2 ? 0 : 3;
    }
    for (const g of gates) {
      const d = g.def;
      if (p.z > d.z - 14 && p.z < d.z - 3 && g.lift < 4) target = 0;
    }
    // timing obstacles: wait short of them until the way is clear, like a careful team would
    for (const o of pendulums) {
      const d = o.def;
      if (p.z > d.z - 13 && p.z < d.z - 5 && Math.abs(o.phi ?? 0) < d.maxAngle * 0.8) target = 0;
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
    return { c, shifts };
  };
}

export function attempt(type, extreme, routeIdx = 0) {
  const level = generateLevel(11, { sections: 1, routes: 2, types: [type], extreme, piecesPerRoute: 1 });
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, level);
  const sp = phys.spawn(0);
  const car = createCar(R, world, { pos: { ...sp.pos, x: level.sections[0].routes[routeIdx].x }, yaw: 0 });
  car.gripFn = phys.gripFor;
  const drive = autopilot(level, phys, car, routeIdx);
  for (let t = 0; t < 120; t += DT) {
    const { c, shifts } = drive();
    car.update(DT, c, shifts);
    phys.update(DT, car);
    world.step();
    const pos = car.position();
    if (phys.plazaAt(pos) === phys.finishIndex) return { ok: true, t: Math.round(t) };
    if (phys.isFallen(pos)) return { ok: false, why: 'fell', z: Math.round(pos.z), t: Math.round(t) };
  }
  return { ok: false, why: 'timeout', z: Math.round(car.position().z) };
}

