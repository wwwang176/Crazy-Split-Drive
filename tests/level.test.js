import { generateLevel, toMapData, buildTerrain } from '../shared/level/generate.js';
import { validateLevel } from '../shared/level/validate.js';
import { OBSTACLE_TYPES } from '../shared/level/obstacles.js';

test('same seed → identical level; different seeds differ', () => {
  expect(JSON.stringify(generateLevel(42))).toBe(JSON.stringify(generateLevel(42)));
  expect(JSON.stringify(generateLevel(42))).not.toBe(JSON.stringify(generateLevel(43)));
});

test('200 seeds: never throws, always valid, tangled (terrain checked on 8)', () => {
  const seen = new Set();
  const failures = [];
  let crossings = 0;
  let worst = 0;
  for (let k = 1; k <= 200; k++) {
    const seed = k * 7919;
    const t0 = Date.now();
    const lvl = generateLevel(seed);
    worst = Math.max(worst, Date.now() - t0);
    for (const s of lvl.sections) for (const r of s.routes) r.pieces.forEach((t) => seen.add(t));
    crossings += lvl.sections.reduce((n, s) => n + s.routes.reduce((m, r) => m + r.crossings.length, 0) / 2, 0);
    const errs = validateLevel(lvl, { terrain: k <= 8 });
    if (errs.length) failures.push(`${seed}: ${errs.slice(0, 2).join('; ')}`);
  }
  expect(failures.slice(0, 5)).toEqual([]);
  expect([...seen].sort()).toEqual([...OBSTACLE_TYPES].sort());
  expect(crossings / 200).toBeGreaterThan(5); // routes really do cross (spec §13)
  expect(worst).toBeLessThan(8000);
}, 600000);

test('every obstacle at its parameter extremes passes the rules', () => {
  for (const type of OBSTACLE_TYPES) {
    for (const extreme of ['min', 'max']) {
      const lvl = generateLevel(5, { sections: 3, routes: 2, types: [type], piecesPerRoute: 1, extreme });
      expect({ type, extreme, errs: validateLevel(lvl, { terrain: false }) }).toEqual({ type, extreme, errs: [] });
    }
  }
}, 600000);

test('discs are small, routes start and end on them; map data is compact', () => {
  const lvl = generateLevel(99);
  for (const p of lvl.plazas) expect(p.r).toBeLessThan(4.5);
  for (const s of lvl.sections) expect(s.routes.length).toBeGreaterThanOrEqual(2);
  const map = toMapData(lvl);
  expect(map.routes.length).toBe(lvl.sections.reduce((n, s) => n + s.routes.length, 0));
  expect(JSON.stringify(map).length).toBeLessThan(120000);
  const t = buildTerrain(lvl);
  expect(t.heights.length).toBe(t.rows * t.cols);
});

// Spec §23: every kind of obstacle turns up about as often as the others (it used to be 13% gates and
// 0.6% elevators: long pieces rarely found room and short ones filled in).
test('obstacle kinds are spread evenly over many levels', () => {
  const runs = {};
  let total = 0;
  for (let seed = 1; seed <= 60; seed++) {
    for (const s of generateLevel(seed * 7919).sections)
      for (const r of s.routes)
        (r.icons ?? []).forEach((ic, k, all) => {
          if (k && all[k - 1].type === ic.type) return; // a run of the same kind counts once
          runs[ic.type] = (runs[ic.type] ?? 0) + 1;
          total++;
        });
  }
  for (const type of OBSTACLE_TYPES) {
    const share = (runs[type] ?? 0) / total;
    expect({ type, share }).toEqual({ type, share: expect.any(Number) });
    expect(share, type).toBeGreaterThan(0.02);
    expect(share, type).toBeLessThan(0.085);
  }
}, 120000);
