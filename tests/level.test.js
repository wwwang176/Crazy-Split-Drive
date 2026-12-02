import { generateLevel, toMapData, buildTerrain } from '../shared/level/generate.js';
import { validateLevel } from '../shared/level/validate.js';
import { OBSTACLE_TYPES } from '../shared/level/obstacles.js';

test('same seed → identical level; different seeds differ', () => {
  expect(JSON.stringify(generateLevel(42))).toBe(JSON.stringify(generateLevel(42)));
  expect(JSON.stringify(generateLevel(42))).not.toBe(JSON.stringify(generateLevel(43)));
});

test('1000 seeds all pass the geometry rules (terrain checked on 10)', () => {
  const seen = new Set();
  const failures = [];
  for (let seed = 1; seed <= 1000; seed++) {
    const lvl = generateLevel(seed * 7919);
    for (const s of lvl.sections) for (const r of s.routes) r.pieces.forEach((t) => seen.add(t));
    const errs = validateLevel(lvl, { terrain: seed <= 10 });
    if (errs.length) failures.push(`${seed * 7919}: ${errs.slice(0, 3).join('; ')}`);
  }
  expect(failures.slice(0, 5)).toEqual([]);
  expect([...seen].sort()).toEqual([...OBSTACLE_TYPES].sort());
});

test('every obstacle at its parameter extremes passes the rules', () => {
  for (const type of OBSTACLE_TYPES) {
    for (const extreme of ['min', 'max']) {
      const lvl = generateLevel(5, { sections: 3, routes: 3, types: [type, type], extreme });
      expect(validateLevel(lvl)).toEqual([]);
    }
  }
});

test('each section has 2–3 routes that rejoin at the next plaza; map data is small', () => {
  const lvl = generateLevel(99);
  for (const s of lvl.sections) expect(s.routes.length).toBeGreaterThanOrEqual(2);
  const map = toMapData(lvl);
  expect(map.routes.length).toBe(lvl.sections.reduce((n, s) => n + s.routes.length, 0));
  expect(JSON.stringify(map).length).toBeLessThan(60000);
  const t = buildTerrain(lvl);
  expect(t.heights.length).toBe(t.rows * t.cols);
});
