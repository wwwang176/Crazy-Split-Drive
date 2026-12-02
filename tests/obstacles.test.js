import R from '@dimforge/rapier3d-compat';
import { OBSTACLE_TYPES } from '../shared/level/obstacles.js';
import { attempt } from './helpers/autopilot.js';

beforeAll(async () => {
  await R.init();
});

for (const type of OBSTACLE_TYPES) {
  for (const extreme of ['min', 'max']) {
    test(`autopilot clears ${type} (${extreme})`, () => {
      // moving obstacles may knock the car off once; allow one retry like players would reset
      const r = attempt(type, extreme);
      const ok = r.ok || attempt(type, extreme, 1).ok;
      expect({ type, extreme, ok, first: r }).toMatchObject({ ok: true });
    });
  }
}
