import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../shared/level/generate.js';
import { driveLevel } from './helpers/autopilot.js';

beforeAll(async () => {
  await R.init();
});

// Full levels from the start disc through every section (spec §7.6 spirit): a scripted team with
// the players' binary buttons finishes; resets allowed like real play.
const SEEDS = [104729, 209458, 314187, 418916, 523645, 628374];
for (const seed of SEEDS) {
  for (const side of ['first', 'last']) {
    test(`autopilot finishes level ${seed} taking the ${side} route each section`, () => {
      const lvl = generateLevel(seed);
      const r = driveLevel(R, lvl, (s, n) => (side === 'first' ? 0 : n - 1));
      expect(r).toMatchObject({ ok: true });
      expect(r.resets).toBeLessThanOrEqual(3);
    }, 180000);
  }
}

test('seesaw: cross it, reset back before it, drive it again', () => {
  const lvl = generateLevel(3, { sections: 1, routes: 2, types: ['seesaw'], piecesPerRoute: 1 });
  const saw = lvl.objects.find((o) => o.kind === 'seesaw' && o.route === '0:0');
  const r = driveLevel(R, lvl, () => 0, { resetFrom: { route: '0:0', s: saw.s + saw.len / 2 + 3 } });
  expect(r).toMatchObject({ ok: true });
  expect(r.resets).toBeGreaterThanOrEqual(1);
}, 180000);
