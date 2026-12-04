import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../shared/level/generate.js';
import { driveLevel } from './helpers/autopilot.js';

beforeAll(async () => {
  await R.init();
});

// Full levels from the start disc through every section (spec §7.6 spirit): a scripted team with
// the players' binary buttons finishes; resets allowed like real play.
const SEEDS = [104729, 209458, 314187, 418916, 523645, 628374];

// A jump straight out of mud or ice cannot be flown (no speed): players pick another route there, or back up
// for a run-up (spec §23). A boost pad just before one (on a curve it can throw the truck off) leaves the
// same trap after a reset: the truck lands 2 m before the ramp. The scripted team cannot back up, so it
// takes another route.
const SLOW = new Set(['mud', 'ice', 'boost']);
// A long run of big crate walls (spec §28) piles the burst crates up ahead; players back up and ram again,
// the scripted team cannot, so it takes another route there too.
const crateRun = (r) => r.pieces.some((t, k) => t === 'crates' && r.pieces[k + 1] === 'crates' && r.pieces[k + 2] === 'crates');
const trapped = (r) =>
  crateRun(r) || r.pieces.some((t, k) => t === 'jump' && k > 0 && SLOW.has(r.pieces[k - 1]) && r.spans[k][0] - r.spans[k - 1][1] < 25);
const choose = (lvl, side) => (s, n) => {
  const routes = lvl.sections[s].routes;
  const order = side === 'first' ? [...routes.keys()] : [...routes.keys()].reverse();
  return order.find((k) => !trapped(routes[k])) ?? order[0];
};

for (const seed of SEEDS) {
  for (const side of ['first', 'last']) {
    test(`autopilot finishes level ${seed} taking the ${side} route each section`, () => {
      const lvl = generateLevel(seed);
      const r = driveLevel(R, lvl, choose(lvl, side));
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
