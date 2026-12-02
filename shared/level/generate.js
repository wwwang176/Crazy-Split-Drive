import { createRng } from '../rng.js';
import { createNoise } from '../noise.js';
import { LEVEL } from './config.js';
import { OBSTACLE_TYPES, buildPiece, minRadius, run, smooth } from './obstacles.js';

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
    const spread = rng.range(...LEVEL.routeSpread[nRoutes]);
    const offsets = nRoutes === 2 ? [-spread, spread] : [-spread, 0, spread];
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
      const spans = []; // [z0, z1] where the meander must be zero (obstacles, height ramp)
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
        spans.push([lz, lz + p.length]);
        const tag = PIECE_TAGS[p.type] ?? {};
        p.segments.forEach((seg, k) => {
          if (k) {
            const from = cur[cur.length - 1].z;
            out.segments.push(cur);
            cur = [];
            out.breaks.push({ from, to: lz + seg[0].z, kind: p.platform ? 'platform' : 'gap' });
          }
          push(
            seg.map((q) => ({ ...q, ...tag, ...(p.objects.length ? { env: p.envelope } : {}) })),
            lz,
            y,
          );
        });
        for (const o of p.objects) objects.push({ ...o, x: r.x + o.x, y: y + o.y, z: lz + o.z, ...(o.y1 != null ? { y1: y + o.y1 } : {}) });
        const iz = lz + (p.iconAt ?? p.length / 2);
        out.icons.push({ type: p.type, x: r.x, y, z: iz });
        out.envelope = Math.max(out.envelope, p.envelope);
        lz += p.length;
      });
      flat(LEVEL.leadOut + pad / 2);
      if (rampLen) {
        spans.push([lz, lz + rampLen]);
        push(run(0, rampLen, (t) => ({ y: dh * smooth(t) })), lz, y);
        lz += rampLen;
      }
      // float error: snap last point exactly to the plaza edge
      const last = cur[cur.length - 1];
      last.z = z1;
      last.y = yNext;
      out.segments.push(cur);
      meander(out, spans, z0, z1, rng);
      sec.routes.push(out);
    }
    sections.push(sec);
    z = z1 + PL / 2;
    y = yNext;
    plazas.push({ index: s + 1, kind: s === nSections - 1 ? 'finish' : 'cp', x: 0, y, z, w: 0, l: PL });
  }

  // plaza widths cover where the routes start / end on both sides
  for (const p of plazas) {
    const touching = sections.filter((s) => s.index === p.index - 1 || s.index === p.index);
    const span = Math.max(...touching.flatMap((s) => s.routes.map((r) => Math.abs(r.x) + W / 2)));
    p.w = 2 * (span + LEVEL.plazaMargin);
  }

  const allY = [...plazas.map((p) => p.y), ...sections.flatMap((s) => s.routes.flatMap((r) => r.segments.flat().map((q) => q.y)))];
  const water = Math.min(...allY) - 16;
  const pts = sections.flatMap((s) => s.routes.flatMap((r) => r.segments.flat()));
  const xs = [...plazas.map((p) => p.w / 2), ...pts.map((q) => Math.abs(q.x) + q.w / 2)];
  const bounds = { minX: -Math.max(...xs), maxX: Math.max(...xs), minZ: -PL / 2, maxZ: z - PL / 2 + PL };
  return { seed, plazas, sections, objects, water, bounds, terrainSeed: (seed * 2654435761) >>> 0 };
}

// Surface / terrain hints per obstacle: deck = built structure (wood), carve = deep valley underneath.
const PIECE_TAGS = {
  narrowBridge: { deck: 'wood', carve: true },
  jump: { deck: 'wood' },
  elevator: { deck: 'wood' },
  seesaw: { deck: 'wood' },
};

/**
 * Meander a route between its obstacles: lateral wiggle + rolling hills, blended to zero
 * inside spans (obstacles, height ramp) and at both plazas. Scaled down until the
 * radius / grade rules hold.
 */
function meander(route, spans, z0, z1, rng) {
  const ramp = LEVEL.wanderRamp;
  const mask = (z) => {
    let m = Math.min(1, Math.max(0, (z - z0) / ramp), Math.max(0, (z1 - z) / ramp));
    for (const [a, b] of spans) {
      if (z >= a - 2 && z <= b + 2) return 0;
      const d = z < a ? a - 2 - z : z - b - 2;
      m = Math.min(m, Math.min(1, d / ramp));
    }
    return smooth(Math.max(0, m));
  };
  const comps = (count, amp, isY) =>
    Array.from({ length: count }, () => {
      const lambda = rng.range(...LEVEL.wanderLambda);
      const a = isY ? rng.range(0.4, 1) * (LEVEL.hillGrade / count) * (lambda / (2 * Math.PI)) : amp / count;
      return { a, k: (2 * Math.PI) / lambda, ph: rng.range(0, Math.PI * 2) };
    });
  const xs = comps(rng.int(1, 2), rng.range(...LEVEL.wanderX), false);
  const ys = comps(2, 0, true);
  const f = (cs, z) => cs.reduce((n, c) => n + c.a * Math.sin(c.k * z + c.ph), 0);
  const base = route.segments.map((seg) => seg.map((q) => ({ ...q })));
  for (let scale = 1; scale > 0.05; scale *= 0.75) {
    const segs = base.map((seg) =>
      seg.map((q) => {
        const m = mask(q.z) * scale;
        return m ? { ...q, x: q.x + f(xs, q.z) * m, y: q.y + f(ys, q.z) * m } : q;
      }),
    );
    if (segs.every(okSegment)) {
      route.segments = segs;
      return;
    }
  }
  route.segments = base;
}

function okSegment(seg) {
  for (let i = 1; i < seg.length; i++) {
    const [p, q] = [seg[i], seg[i - 1]];
    const run = Math.hypot(p.x - q.x, p.z - q.z);
    const max = p.steep || q.steep ? LEVEL.steepMax : LEVEL.gradeMax;
    if (Math.abs(p.y - q.y) / run > max * 0.95) return false;
  }
  return minRadius(seg) >= LEVEL.minRadius + 1;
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

/** Path pieces as short segments for distance queries: [{ax,az,bx,bz,ay,by,w,carve}] in a hash grid. */
function segmentIndex(level, cell = 12) {
  const grid = new Map();
  const add = (sg) => {
    const i0 = Math.floor(Math.min(sg.ax, sg.bx) / cell);
    const i1 = Math.floor(Math.max(sg.ax, sg.bx) / cell);
    const j0 = Math.floor(Math.min(sg.az, sg.bz) / cell);
    const j1 = Math.floor(Math.max(sg.az, sg.bz) / cell);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = `${i},${j}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(sg);
      }
  };
  for (const s of level.sections) {
    for (const r of s.routes) {
      r.segments.forEach((seg, si) => {
        for (let i = 1; i < seg.length; i++) {
          const [a, b] = [seg[i - 1], seg[i]];
          add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, ay: a.y, by: b.y, w: (a.w + b.w) / 2, carve: !!(a.carve && b.carve) });
        }
        // breaks (jump gaps, platforms) are carved valleys between two segments
        if (si < r.segments.length - 1) {
          const a = seg[seg.length - 1];
          const b = r.segments[si + 1][0];
          add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, ay: Math.min(a.y, b.y), by: Math.min(a.y, b.y), w: 10, carve: true, gap: true });
        }
      });
    }
  }
  return {
    near(x, z, radius) {
      const out = [];
      const n = Math.ceil(radius / cell);
      const ci = Math.floor(x / cell);
      const cj = Math.floor(z / cell);
      const seen = new Set();
      for (let i = ci - n; i <= ci + n; i++)
        for (let j = cj - n; j <= cj + n; j++)
          for (const sg of grid.get(`${i},${j}`) ?? []) {
            if (seen.has(sg)) continue;
            seen.add(sg);
            const dx = sg.bx - sg.ax;
            const dz = sg.bz - sg.az;
            const L2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((x - sg.ax) * dx + (z - sg.az) * dz) / L2));
            const d = Math.hypot(sg.ax + dx * t - x, sg.az + dz * t - z);
            if (d <= radius) out.push({ sg, d, y: sg.ay + (sg.by - sg.ay) * t });
          }
      return out;
    },
  };
}

/**
 * Terrain heightfield (spec §12): natural hills, pressed into valleys beside the trails,
 * ridge embankments carrying the trails, gentle pads at the plazas, deep cuts under
 * bridges / gaps / platforms. heights[r * cols + c], r along z, c along x.
 */
export function buildTerrain(level, cellSize = LEVEL.terrainCell, margin = LEVEL.terrainMargin) {
  const noise = createNoise(level.terrainSeed);
  const idx = segmentIndex(level);
  const b = level.bounds;
  const minX = b.minX - margin;
  const minZ = b.minZ - margin;
  const cols = Math.ceil((b.maxX - b.minX + 2 * margin) / cellSize) + 1;
  const rows = Math.ceil((b.maxZ - b.minZ + 2 * margin) / cellSize) + 1;
  const heights = new Float32Array(cols * rows);
  const L = LEVEL;
  const R = 42;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = minX + c * cellSize;
      const z = minZ + r * cellSize;
      let h = level.water - 6 + (noise(x / 90, z / 90, 4) + 0.35) * 55;
      let emb = -Infinity;
      let cut = Infinity;
      let nearest = null;
      for (const q of idx.near(x, z, R)) {
        const { sg, d, y } = q;
        if (sg.carve) {
          cut = Math.min(cut, y - L.carveDepth + Math.max(0, d - (sg.w / 2 + 2)) * 1.4);
          continue;
        }
        h = Math.min(h, y - L.terrainBelow + Math.max(0, d - 14) * 0.9); // valley beside the ridge
        if (!nearest || d < nearest.d) nearest = q;
      }
      // the ridge follows the nearest trail only (a max over all would spill a crest onto a descending trail)
      if (nearest) emb = nearest.y - 0.12 - Math.max(0, nearest.d - (nearest.sg.w / 2 + 0.3)) * L.ridgeSlope;
      for (const p of level.plazas) {
        const dx = Math.max(0, Math.abs(x - p.x) - p.w / 2);
        const dz = Math.max(0, Math.abs(z - p.z) - p.l / 2);
        const d = Math.hypot(dx, dz);
        if (d > R) continue;
        h = Math.min(h, p.y - L.terrainBelow + Math.max(0, d - 20) * 0.9);
        emb = Math.max(emb, p.y - 0.12 - d * L.plazaSlope);
      }
      let v = Math.min(Math.max(h, emb), cut);
      // never carve away the ground right under a normal trail (bridge abutments)
      if (nearest && nearest.d <= nearest.sg.w / 2 + 0.3) v = Math.max(v, emb);
      heights[r * cols + c] = v;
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
