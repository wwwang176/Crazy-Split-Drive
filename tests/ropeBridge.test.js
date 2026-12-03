import R from '@dimforge/rapier3d-compat';
import { generateLevel, toLocal, toWorld } from '../shared/level/generate.js';
import { createLevelPhysics } from '../src/host/game/levelPhysics.js';
import { createCar, createWorld } from '../src/host/game/vehicle.js';

beforeAll(async () => {
  await R.init();
});

// Spec §22: the rope bridge sinks and rocks under the truck at about 1 Hz (no shudder), and tips toward
// the side the truck drives on: off the middle by too much, the truck slides off.
const lvl = generateLevel(11, { sections: 1, routes: 2, types: ['ropeBridge'], extreme: 'max', piecesPerRoute: 1 });
const d = lvl.objects.find((o) => o.kind === 'ropeBridge' && o.route === '0:0');

function cross(off) {
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, lvl);
  const start = toWorld(d.x, d.z, d.yaw, off, -d.len / 2 - 4);
  const car = createCar(R, world, { pos: { x: start.x, y: d.y + 1.1, z: start.z }, yaw: d.yaw });
  const bridge = phys.objects.find((o) => o.kind === 'ropeBridge' && o.def === d);
  const shake = [];
  let lowest = 0;
  let prev = null;
  for (let i = 0; i < 60 * 20; i++) {
    const p = car.position();
    const lc = toLocal(d.x, d.z, d.yaw, p.x, p.z);
    if (lc.lz > d.len / 2 + 3) return { crossed: true, shake: shake.reduce((a, b) => a + b, 0) / shake.length, lowest };
    if (p.y < d.y - 4) return { crossed: false };
    let err = d.yaw - car.yaw();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    car.update(1 / 60, { throttle: car.speed() < 3, brake: false, left: err > 0.02, right: err < -0.02 });
    phys.update(1 / 60, car);
    world.step();
    if (Math.abs(lc.lz) < d.len / 2 - 1) {
      // the plank under the truck: how much its up/down speed changes from one step to the next
      const k = Math.max(0, Math.min(bridge.planks.length - 1, Math.floor(((lc.lz + d.len / 2) / d.len) * bridge.planks.length)));
      const vy = bridge.planks[k].translation().y;
      if (prev && prev.k === k) shake.push(Math.abs(vy - prev.y - prev.dy));
      prev = { k, y: vy, dy: prev && prev.k === k ? vy - prev.y : 0 };
      lowest = Math.min(lowest, vy - d.y);
    }
  }
  return { crossed: false };
}

test('rope bridge: sinks under the truck without shuddering', () => {
  const r = cross(0);
  expect(r.crossed).toBe(true);
  expect(r.lowest).toBeLessThan(-1.1); // its resting sag (0.77 m) plus the dip under the truck
  expect(r.shake).toBeLessThan(0.002); // m per step², i.e. smooth (the joint chain shook at ~0.01)
});

test('rope bridge: tips toward the load; too far off the middle and the truck slides off', () => {
  expect(cross(0.8).crossed).toBe(true);
  expect(cross(1.1).crossed).toBe(false);
});
