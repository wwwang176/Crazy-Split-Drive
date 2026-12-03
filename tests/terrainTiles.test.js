import R from '@dimforge/rapier3d-compat';
import { buildTerrain, generateLevel } from '../shared/level/generate.js';
import { createWorld } from '../src/host/game/vehicle.js';
import { createLevelPhysics } from '../src/host/game/levelPhysics.js';
import { terrainTiles, ZONE } from '../src/host/game/terrainTiles.js';

beforeAll(async () => {
  await R.init();
});

// Spec §21: the terrain is cut into tiles, full detail near the trails and coarser further out.
test('the tiles cover the whole grid once, at full detail wherever a trail is near', () => {
  const lvl = generateLevel(5);
  const t = buildTerrain(lvl);
  const tiles = terrainTiles(t);
  const area = tiles.reduce((a, tl) => a + (tl.c1 - tl.c0) * (tl.r1 - tl.r0), 0);
  expect(area).toBe((t.cols - 1) * (t.rows - 1));
  for (const tl of tiles) {
    let near = Infinity;
    for (let r = tl.r0; r <= tl.r1; r++) for (let c = tl.c0; c <= tl.c1; c++) near = Math.min(near, t.clearance[r * t.cols + c]);
    if (near < 20) expect(tl.step).toBe(1);
  }
  // the coarse tiles save most of the triangles
  const tris = tiles.reduce((a, tl) => a + tl.zone.length, 0);
  expect(tris).toBeLessThan(0.7 * 2 * (t.cols - 1) * (t.rows - 1));
});

// The ground collider is the drawn terrain: next to the trails it is exactly heightAt.
test('the terrain collider follows heightAt beside the trails', () => {
  const lvl = generateLevel(9);
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, lvl);
  const t = phys.terrain;
  world.step();
  let checked = 0;
  for (const s of lvl.sections)
    for (const r of s.routes)
      for (const p of r.segments.flat().filter((_, i) => i % 7 === 0)) {
        if (p.deck || p.carve) continue;
        const [x, z] = [p.x + p.w / 2 + 3, p.z]; // just off the trail, on the ground
        const hit = world.castRay(new R.Ray({ x, y: p.y + 30, z }, { x: 0, y: -1, z: 0 }), 80, true);
        if (!hit) continue;
        const y = p.y + 30 - hit.timeOfImpact;
        if (y > t.heightAt(x, z) + 0.05) continue; // something else on top (an obstacle, another trail)
        expect(Math.abs(y - t.heightAt(x, z))).toBeLessThan(0.05);
        checked++;
      }
  expect(checked).toBeGreaterThan(30);
});

// Spec §21: beside an icy trail the ground is ice too (no grippy strip to drive round it on).
test('the ground beside an icy trail is ice', () => {
  const lvl = generateLevel(11, { sections: 1, routes: 2, types: ['ice'], piecesPerRoute: 1 });
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, lvl);
  world.step();
  const r = lvl.sections[0].routes[0];
  const [a, b] = r.spans[0];
  const pts = r.segments.flat();
  const i = pts.findIndex((q) => q.s >= (a + b) / 2);
  const [p, n] = [pts[i], pts[i + 1]];
  const L = Math.hypot(n.x - p.x, n.z - p.z);
  const [nx, nz] = [(n.z - p.z) / L, -(n.x - p.x) / L];
  const grips = [-1, 1].map((side) => {
    const off = p.w / 2 + 1.5; // on the dirt edge, 1.5 m past the trail
    const o = { x: p.x + nx * off * side, y: p.y + 5, z: p.z + nz * off * side };
    const hit = world.castRay(new R.Ray(o, { x: 0, y: -1, z: 0 }), 20, true);
    return phys.gripFor(hit && world.getCollider(hit.collider.handle));
  });
  expect(grips).toEqual([0.04, 0.04]);
  expect(terrainTiles(phys.terrain).some((tl) => tl.zone.includes(ZONE.ice))).toBe(true);
});
