import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../shared/level/generate.js';
import { LEVEL } from '../shared/level/config.js';
import { createCar, createWorld } from '../src/host/game/vehicle.js';
import { createLevelPhysics } from '../src/host/game/levelPhysics.js';

beforeAll(async () => {
  await R.init();
});

const seeds = Array.from({ length: 30 }, (_, k) => (k + 1) * 7919);

// Spec §14: trails roll up and down (relief field), not only at obstacles.
test('trails roll: a good share of the plain trail between obstacles is on a slope', () => {
  let sloped = 0;
  let total = 0;
  for (const seed of seeds) {
    const lvl = generateLevel(seed);
    for (const s of lvl.sections)
      for (const r of s.routes)
        for (const seg of r.segments)
          for (let i = 1; i < seg.length; i++) {
            if (seg[i].piece) continue; // obstacles sit on level ground by design
            const run = Math.hypot(seg[i].x - seg[i - 1].x, seg[i].z - seg[i - 1].z);
            total += run;
            if (Math.abs(seg[i].y - seg[i - 1].y) / (run || 1) > 0.04) sloped += run;
          }
  }
  expect(sloped / total).toBeGreaterThan(0.15);
});

// Spec §14 / §16: obstacles are dense — about one per 100 m of trail (three times the first version's density)
test('obstacles are dense: about one every 100 m of trail', () => {
  let length = 0;
  let pieces = 0;
  for (const seed of seeds) {
    for (const s of generateLevel(seed).sections) for (const r of s.routes) [length, pieces] = [length + r.length, pieces + r.pieces.length];
  }
  expect((100 * pieces) / length).toBeGreaterThan(0.85);
});

// Spec §14: banks beside a trail are too steep to drive up, head-on or at an angle.
for (const angle of [90, 45]) {
  test(`a car at full throttle cannot climb a bank (${angle}° to the trail)`, () => {
    let tried = 0;
    for (const seed of [11, 3, 7]) {
      const lvl = generateLevel(seed);
      const world = createWorld(R);
      const phys = createLevelPhysics(R, world, lvl);
      const t = phys.terrain;
      const all = lvl.sections.flatMap((s) => s.routes);
      let found = null;
      for (const r of all) {
        const seg = r.segments.flat();
        for (let i = 5; i < seg.length - 5 && !found; i++) {
          const [p, nb] = [seg[i], seg[i + 1]];
          if (p.piece || p.deck || nb.piece) continue;
          const h = Math.atan2(nb.x - p.x, nb.z - p.z);
          const [lx, lz] = [Math.cos(h), -Math.sin(h)];
          if (t.heightAt(p.x + lx * 11, p.z + lz * 11) < p.y + 4) continue;
          // a plain stretch: no other trail or disc within 25 m
          // head-on: the first bank found (seed 3's sits by a crossing, where 1.4 let the car over);
          // 45°: a plain stretch, no other trail or disc nearby
          const lonely = all.every((o) => o === r || o.segments.flat().every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 25));
          if (angle === 90 || (lonely && lvl.plazas.every((d) => Math.hypot(d.x - p.x, d.z - p.z) > 40))) found = { p, h, lx, lz };
        }
      }
      if (!found) continue;
      tried++;
      const { p, h, lx, lz } = found;
      // head-on: face the bank; 45°: halfway between the trail heading and the bank
      const [dx, dz] = angle === 90 ? [lx, lz] : [lx + Math.sin(h), lz + Math.cos(h)];
      const car = createCar(R, world, { pos: { x: p.x, y: p.y + 1.1, z: p.z }, yaw: Math.atan2(dx, dz) });
      car.gripFn = phys.gripFor;
      let climb = 0;
      for (let k = 0; k < 60 * 8; k++) {
        car.update(1 / 60, { throttle: true, brake: false, left: false, right: false, clutch: false }, { up: 0, down: 0 });
        phys.update(1 / 60, car);
        world.step();
        climb = Math.max(climb, car.position().y - p.y);
      }
      expect(climb).toBeLessThan(LEVEL.bankHeight - 1); // never over the crest
    }
    expect(tried).toBeGreaterThan(0);
  }, 60000);
}
