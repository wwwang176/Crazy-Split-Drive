import R from '@dimforge/rapier3d-compat';
import { generateLevel } from '../shared/level/generate.js';
import { OBSTACLE_TYPES } from '../shared/level/obstacles.js';
import { driveLevel } from './helpers/autopilot.js';

beforeAll(async () => {
  await R.init();
});

// Spec §7.4: every obstacle must be passable at the extremes of its parameter ranges.
for (const type of OBSTACLE_TYPES) {
  for (const extreme of ['min', 'max']) {
    test(`autopilot clears ${type} (${extreme}) from the start plaza`, () => {
      const lvl = generateLevel(11, { sections: 1, routes: 2, types: [type], extreme, piecesPerRoute: 1 });
      for (const route of [0, 1]) {
        const r = driveLevel(R, lvl, () => route, { maxSecs: 300 });
        expect({ type, extreme, route, ...r }).toMatchObject({ ok: true });
        expect(r.resets).toBeLessThanOrEqual(1);
      }
    });
  }
}
