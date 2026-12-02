import { createRng } from '../rng.js';
import { createNoise } from '../noise.js';
import { LEVEL } from './config.js';
import { OBSTACLE_TYPES, buildPiece, run, smooth } from './obstacles.js';

const W = LEVEL.roadW;

/**
 * generateLevel(seed) → LevelData (pure, deterministic). Spec §7.
 * {
 *   seed, plazas: [{index, kind:'start'|'cp'|'finish', x, y, z, w, l}],
 *   sections: [{ index, routes: [{ x, pieces:[type], segments:[[{x,y,z,w,steep?,surface?}]], gaps:[], icons:[{type,x,y,z}], envelope }] }],
 *   objects: [{kind, x, y, z, ...}], water, bounds
 * }
 * Coordinates: world, +z is the driving direction.
 */
export function generateLevel(seed, opts = {}) {
  const rng = createRng(seed);
  const nSections = opts.sections ?? rng.int(LEVEL.sections[0], LEVEL.sections[1]);
  const PL = LEVEL.plazaL;
  const deck = makeDeck(rng);

  const plazas = [];
  const sections = [];
  const objects = [];
  let y = LEVEL.startY;
  let z = 0;
  plazas.push({ index: 0, kind: 'start', x: 0, y, z, w: 0, l: PL });

  for (let s = 0; s < nSections; s++) {
    const nRoutes = opts.routes ?? rng.pick([2, 3, 3]);
    const offsets = LEVEL.routeOffsets[nRoutes];
    const yNext = s === nSections - 1 ? y : y + rng.int(-LEVEL.heightStep, LEVEL.heightStep);
    const dh = yNext - y;
    // build each route's pieces (local), then pad to the same length
    const routes = offsets.map((x) => {
      const count = opts.piecesPerRoute ?? (rng.chance(0.55) ? 2 : 1);
      const types = opts.types ?? Array.from({ length: count }, () => deck());
      const pieces = types.map((t) => buildPiece(t, rng, opts.extreme));
      return { x, types, pieces };
    });
    const rampLen = dh === 0 ? 0 : (1.5 * Math.abs(dh)) / LEVEL.rampPeak;
    for (const r of routes) {
      r.len = LEVEL.leadIn + r.pieces.reduce((n, p) => n + p.length, 0) + LEVEL.between * (r.pieces.length - 1) + LEVEL.leadOut + rampLen;
    }
    const L = Math.ceil(Math.max(...routes.map((r) => r.len)) / 2) * 2;
    const z0 = z + PL / 2;
    const z1 = z0 + L;
    const sec = { index: s, z0, z1, y0: y, y1: yNext, routes: [] };

    for (const r of routes) {
      const pad = L - r.len;
      const out = { x: r.x, pieces: r.types, segments: [], breaks: [], icons: [], envelope: W / 2 };
      let cur = []; // current continuous segment (world points)
      let lz = z0; // world z cursor
      const push = (pts, dz, yBase) => {
        for (const p of pts) {
          const q = { ...p, x: r.x + p.x, y: yBase + p.y, z: dz + p.z };
          const last = cur[cur.length - 1];
          if (last && Math.abs(last.z - q.z) < 1e-6) continue;
          cur.push(q);
        }
      };
      const flat = (len) => {
        if (len <= 0) return;
        push(run(0, len, () => ({})), lz, y);
        lz += len;
      };
      flat(LEVEL.leadIn + pad / 2);
      r.pieces.forEach((p, i) => {
        if (i) flat(LEVEL.between);
        p.segments.forEach((seg, k) => {
          if (k) {
            const from = cur[cur.length - 1].z;
            out.segments.push(cur);
            cur = [];
            out.breaks.push({ from, to: lz + seg[0].z, kind: p.platform ? 'platform' : 'gap' });
          }
          push(seg, lz, y);
        });
        for (const o of p.objects) objects.push({ ...o, x: r.x + o.x, y: y + o.y, z: lz + o.z, ...(o.y1 != null ? { y1: y + o.y1 } : {}) });
        const iz = lz + (p.iconAt ?? p.length / 2);
        out.icons.push({ type: p.type, x: r.x, y, z: iz });
        out.envelope = Math.max(out.envelope, p.envelope);
        lz += p.length;
      });
      flat(LEVEL.leadOut + pad / 2);
      if (rampLen) {
        push(run(0, rampLen, (t) => ({ y: dh * smooth(t) })), lz, y);
        lz += rampLen;
      }
      // float error: snap last point exactly to the plaza edge
      const last = cur[cur.length - 1];
      last.z = z1;
      last.y = yNext;
      out.segments.push(cur);
      sec.routes.push(out);
    }
    sections.push(sec);
    z = z1 + PL / 2;
    y = yNext;
    plazas.push({ index: s + 1, kind: s === nSections - 1 ? 'finish' : 'cp', x: 0, y, z, w: 0, l: PL });
  }

  // plaza widths cover the routes on both sides
  for (const p of plazas) {
    const touching = sections.filter((s) => s.index === p.index - 1 || s.index === p.index);
    const span = Math.max(...touching.flatMap((s) => s.routes.map((r) => Math.abs(r.x) + r.envelope)));
    p.w = 2 * (span + LEVEL.plazaMargin - W / 2);
  }

  const allY = [...plazas.map((p) => p.y), ...sections.flatMap((s) => s.routes.flatMap((r) => r.segments.flat().map((q) => q.y)))];
  const water = Math.min(...allY) - 16;
  const xs = plazas.map((p) => p.w / 2);
  const bounds = { minX: -Math.max(...xs), maxX: Math.max(...xs), minZ: -PL / 2, maxZ: z - PL / 2 + PL };
  return { seed, plazas, sections, objects, water, bounds, terrainSeed: (seed * 2654435761) >>> 0 };
}

/** Deal obstacle types so a level shows variety before repeating. */
function makeDeck(rng) {
  let pile = [];
  return () => {
    if (!pile.length) pile = rng.shuffle(OBSTACLE_TYPES);
    return pile.pop();
  };
}

// ---------------- helpers shared by host, map and validator ----------------

export function allRoadPoints(level) {
  return level.sections.flatMap((s) => s.routes.flatMap((r) => r.segments.flat()));
}

/** Spatial index of road points for "nearest road" lookups. */
export function roadIndex(level, cell = 12) {
  const grid = new Map();
  const key = (i, j) => `${i},${j}`;
  const add = (p) => {
    const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(p);
  };
  for (const p of allRoadPoints(level)) add(p);
  for (const pl of level.plazas) {
    for (let x = -pl.w / 2; x <= pl.w / 2; x += 4) for (let dz = -pl.l / 2; dz <= pl.l / 2; dz += 4) add({ x: pl.x + x, y: pl.y, z: pl.z + dz, w: 8 });
  }
  for (const o of level.objects) {
    if (o.kind === 'elevator' || o.kind === 'seesaw') {
      for (let dz = -o.len / 2; dz <= o.len / 2; dz += 2) {
        add({ x: o.x, y: o.y, z: o.z + dz, w: o.w, platform: true });
        if (o.kind === 'elevator') add({ x: o.x, y: o.y1, z: o.z + dz, w: o.w, platform: true });
      }
    }
  }
  const within = (x, z, r) => {
    const out = [];
    const n = Math.ceil(r / cell);
    const ci = Math.floor(x / cell);
    const cj = Math.floor(z / cell);
    for (let i = ci - n; i <= ci + n; i++) {
      for (let j = cj - n; j <= cj + n; j++) {
        for (const p of grid.get(key(i, j)) ?? []) {
          const d = Math.hypot(p.x - x, p.z - z);
          if (d <= r) out.push({ p, d });
        }
      }
    }
    return out;
  };
  return {
    within,
    /** Lowest road surface within r metres (null if none). */
    minYWithin(x, z, r) {
      let m = null;
      for (const { p } of within(x, z, r)) if (m === null || p.y < m) m = p.y;
      return m;
    },
    nearest(x, z, radius = 2) {
      let best = null;
      let bd = Infinity;
      const ci = Math.floor(x / cell);
      const cj = Math.floor(z / cell);
      for (let i = ci - radius; i <= ci + radius; i++) {
        for (let j = cj - radius; j <= cj + radius; j++) {
          for (const p of grid.get(key(i, j)) ?? []) {
            const d = (p.x - x) ** 2 + (p.z - z) ** 2;
            if (d < bd) [bd, best] = [d, p];
          }
        }
      }
      return best ? { p: best, d: Math.sqrt(bd) } : null;
    },
  };
}

/** Scenery heightfield, carved well below the roads (spec §7.3). */
export function buildTerrain(level, cellSize = 6, margin = 160) {
  const noise = createNoise(level.terrainSeed);
  const idx = roadIndex(level, 16);
  const b = level.bounds;
  const minX = b.minX - margin;
  const minZ = b.minZ - margin;
  const cols = Math.ceil((b.maxX - b.minX + 2 * margin) / cellSize) + 1;
  const rows = Math.ceil((b.maxZ - b.minZ + 2 * margin) / cellSize) + 1;
  const heights = new Float32Array(cols * rows);
  const base = level.water;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = minX + c * cellSize;
      const z = minZ + r * cellSize;
      let h = base - 6 + (noise(x / 90, z / 90, 4) + 0.35) * 55;
      // every road point caps the terrain with a cone: deep under the road, rising 0.9 m per m away
      for (const { p, d } of idx.within(x, z, 70)) {
        const cap = p.y - LEVEL.terrainBelow - 3 + Math.max(0, d - 20) * 0.9;
        if (cap < h) h = cap;
      }
      heights[r * cols + c] = h;
    }
  }
  return { minX, minZ, cols, rows, cellSize, heights, heightAt: (x, z) => sampleGrid(heights, cols, rows, minX, minZ, cellSize, x, z) };
}

function sampleGrid(hs, cols, rows, minX, minZ, cs, x, z) {
  const fx = (x - minX) / cs;
  const fz = (z - minZ) / cs;
  const c = Math.max(0, Math.min(cols - 2, Math.floor(fx)));
  const r = Math.max(0, Math.min(rows - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - c));
  const tz = Math.min(1, Math.max(0, fz - r));
  const h00 = hs[r * cols + c];
  const h10 = hs[r * cols + c + 1];
  const h01 = hs[(r + 1) * cols + c];
  const h11 = hs[(r + 1) * cols + c + 1];
  return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
}

/** Compact map for the navigator phone (spec §7.5). */
export function toMapData(level) {
  const dec = (seg) => seg.filter((_, i) => i % 3 === 0 || i === seg.length - 1).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10]);
  return {
    bounds: level.bounds,
    plazas: level.plazas.map(({ index, kind, x, z, w, l }) => ({ index, kind, x, z, w, l })),
    routes: level.sections.flatMap((s) =>
      s.routes.map((r) => ({
        width: W,
        segments: r.segments.map(dec),
        icons: r.icons.map(({ type, x, z }) => ({ type, x, z: Math.round(z) })),
      })),
    ),
  };
}

/** Low guard walls around each plaza, open only where routes leave / arrive. */
export function plazaWalls(level, h = 0.45, t = 0.3) {
  const walls = [];
  const openingsAt = (sectionIndex) => level.sections[sectionIndex]?.routes.map((r) => [r.x - W / 2 - 2.5, r.x + W / 2 + 2.5]) ?? [];
  const edge = (p, z, openings) => {
    let x = p.x - p.w / 2;
    const end = p.x + p.w / 2;
    for (const [a, b] of [...openings].sort((u, v) => u[0] - v[0])) {
      if (a > x) walls.push({ x: (x + a) / 2, y: p.y + h, z, hx: (a - x) / 2, hy: h, hz: t });
      x = Math.max(x, b);
    }
    if (end > x) walls.push({ x: (x + end) / 2, y: p.y + h, z, hx: (end - x) / 2, hy: h, hz: t });
  };
  for (const p of level.plazas) {
    edge(p, p.z + p.l / 2 - t, openingsAt(p.index));
    edge(p, p.z - p.l / 2 + t, openingsAt(p.index - 1));
    for (const s of [-1, 1]) walls.push({ x: p.x + s * (p.w / 2 - t), y: p.y + h, z: p.z, hx: t, hy: h, hz: p.l / 2 });
  }
  return walls;
}
