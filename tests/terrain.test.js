import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../shared/level/generate.js';
import { createCar, createWorld } from '../src/host/game/vehicle.js';
import { createLevelPhysics } from '../src/host/game/levelPhysics.js';

beforeAll(async () => {
  await R.init();
});

const seeds = Array.from({ length: 30 }, (_, k) => (k + 1) * 7919);

// Spec §14: trails roll up and down (relief field), not only at obstacles.
test('trails roll: a good share of trail length is on a slope', () => {
  let sloped = 0;
  let total = 0;
  for (const seed of seeds) {
    const lvl = generateLevel(seed);
    for (const s of lvl.sections)
      for (const r of s.routes)
        for (const seg of r.segments)
          for (let i = 1; i < seg.length; i++) {
            const run = Math.hypot(seg[i].x - seg[i - 1].x, seg[i].z - seg[i - 1].z);
            total += run;
            if (!seg[i].piece && Math.abs(seg[i].y - seg[i - 1].y) / (run || 1) > 0.04) sloped += run;
          }
  }
  expect(sloped / total).toBeGreaterThan(0.2);
});

// Spec §14: about three times the obstacles of the first version (≈1 per route then).
test('obstacles are dense: at least 3 per route on average', () => {
  let routes = 0;
  let pieces = 0;
  for (const seed of seeds) {
    for (const s of generateLevel(seed).sections) for (const r of s.routes) [routes, pieces] = [routes + 1, pieces + r.pieces.length];
  }
  expect(pieces / routes).toBeGreaterThanOrEqual(3);
});

// Spec §14: banks beside a trail are too steep to drive up.
test('a car at full throttle cannot climb a bank', () => {
  let tried = 0;
  for (const seed of [11, 3, 7]) {
    const lvl = generateLevel(seed);
    const world = createWorld(R);
    const phys = createLevelPhysics(R, world, lvl);
    const t = phys.terrain;
    let found = null;
    for (const s of lvl.sections)
      for (const r of s.routes) {
        const seg = r.segments.flat();
        for (let i = 5; i < seg.length - 5 && !found; i++) {
          const [p, nb] = [seg[i], seg[i + 1]];
          if (p.piece || p.deck || nb.piece) continue;
          const h = Math.atan2(nb.x - p.x, nb.z - p.z);
          const [lx, lz] = [Math.cos(h), -Math.sin(h)];
          if (t.heightAt(p.x + lx * 11, p.z + lz * 11) > p.y + 4) found = { p, lx, lz };
        }
      }
    if (!found) continue;
    tried++;
    const { p, lx, lz } = found;
    const car = createCar(R, world, { pos: { x: p.x, y: p.y + 1.1, z: p.z }, yaw: Math.atan2(lx, lz) });
    car.gripFn = phys.gripFor;
    let climb = 0;
    for (let k = 0; k < 60 * 8; k++) {
      car.update(1 / 60, { throttle: true, brake: false, left: false, right: false, clutch: false }, { up: 0, down: 0 });
      phys.update(1 / 60, car);
      world.step();
      climb = Math.max(climb, car.position().y - p.y);
    }
    expect(climb).toBeLessThan(3.5);
  }
  expect(tried).toBeGreaterThan(0);
}, 60000);
