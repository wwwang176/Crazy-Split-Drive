import { createRng } from '../rng.js';
import { createNoise } from '../noise.js';
import { LEVEL } from './config.js';
import { OBSTACLE_TYPES, buildPiece, smooth } from './obstacles.js';

const W = LEVEL.roadW;
const S = LEVEL.sample;
const DEG = Math.PI / 180;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const bearing = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);

/** Piece-local (lx lateral, lz forward) → world for heading h (0 = +z, positive turns toward +x). */
export function toWorld(px, pz, h, lx, lz) {
  const c = Math.cos(h);
  const s = Math.sin(h);
  return { x: px + lx * c + lz * s, z: pz - lx * s + lz * c };
}
/** World → local of a frame at (px, pz) with heading h. */
export function toLocal(px, pz, h, x, z) {
  const dx = x - px;
  const dz = z - pz;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return { lx: dx * c - dz * s, lz: dx * s + dz * c };
}

// Surface / terrain hints per obstacle: deck = built structure (wood), carve = deep valley underneath.
const PIECE_TAGS = {
  narrowBridge: { deck: 'wood', carve: true },
  jump: { deck: 'wood' },
  elevator: { deck: 'wood' },
  seesaw: { deck: 'wood' },
  moguls: { deck: 'dirt' }, // a built dirt mound (its bumps are finer than the terrain grid)
};

/**
 * generateLevel(seed) → LevelData (pure, deterministic, never throws). Spec §7, §12, §13.
 * plazas: small discs [{index, kind:'start'|'cp'|'finish', x, y, z, r, spawnYaw}]
 * sections: [{ index, from, to, routes: [{ pieces, segments:[[{x,y,z,w,s,...}]], breaks:[{from,to,kind}], spans, crossings, icons, length }] }]
 * objects: [{kind, x, y, z, yaw, s, route, ...}]
 *
 * Order of construction: (1) lay every route of a section as plain trail (big turns, straights,
 * homing to the next disc) and settle the crossings; (2) drop obstacles onto straight stretches
 * that no crossing or other trail touches; (3) heights.
 */
export function generateLevel(seed, opts = {}) {
  // a level whose space got boxed in is regenerated from a derived seed (still deterministic)
  let level = null;
  for (let variant = 0; variant < 8; variant++) {
    level = tryLevel(seed, (seed + variant * 1000003) >>> 0, opts);
    if (level.clean) break;
  }
  delete level.clean;
  return level;
}

function tryLevel(seed, rngSeed, opts) {
  const rng = createRng(rngSeed);
  let clean = true;
  let nSections = opts.sections ?? rng.int(LEVEL.sections[0], LEVEL.sections[1]);
  const deck = makeDeck(rng);
  const usage = new Map(); // type → runs placed so far in this level (substitutes favour the rarest)
  const plazas = [disc(0, 'start', 0, LEVEL.startY, 0)];
  const sections = [];
  const objects = [];
  let dir = 0;
  for (let si = 0; si < nSections; si++) {
    const A = plazas[si];
    const last = si === nSections - 1;
    const prevGrid = { adj: pointGrid(sections.slice(-1).flatMap((s) => s.routes)), old: pointGrid(sections.slice(0, -1).flatMap((s) => s.routes)) };
    // the previous section's trails meet this one around the shared disc: obstacles keep clear of them
    const prevNear = sections.slice(-1).flatMap((s) => s.routes.flatMap((r) => r.segments.flat())).filter((p) => Math.hypot(p.x - A.x, p.z - A.z) < 140);
    const prevPieces = prevNear.filter((p) => p.piece);
    let built = null;
    // kinds dealt to an attempt that failed go back in hand for the next one: otherwise the sections that
    // survive are the ones dealt short, easy-to-place kinds, and those would crowd out the long ones
    const hand = [];
    let dealt = [];
    const take = () => {
      const t = hand.length ? hand.pop() : deck();
      dealt.push(t);
      return t;
    };
    for (let attempt = 0; attempt < (opts.types ? 120 : 30) && !built; attempt++) {
      hand.push(...dealt.reverse());
      dealt = [];
      const d = rng.range(...LEVEL.discDistance);
      const b = dir + rng.range(-LEVEL.discTurn, LEVEL.discTurn) * DEG;
      const B = disc(si + 1, last ? 'finish' : 'cp', A.x + Math.sin(b) * d, A.y + (last ? 0 : rng.int(-LEVEL.heightStep, LEVEL.heightStep)), A.z + Math.cos(b) * d);
      if (plazas.some((pl) => pl !== A && Math.hypot(B.x - pl.x, B.z - pl.z) < LEVEL.discDistance[0] * 0.7)) continue;
      if (nearPrev(prevGrid.adj, B, LEVEL.hubRadius + W) || nearPrev(prevGrid.old, B, LEVEL.hubRadius + W)) continue;
      const nRoutes = opts.routes ?? rng.pick([2, 3, 3]);
      const fan = nRoutes === 2 ? [-55, 55] : [-75, 0, 75];
      const ab = bearing(A, B);
      // (1) plain trails, one at a time, each retried until it fits the ones already laid
      const trails = [];
      for (let ri = 0; ri < nRoutes; ri++) {
        for (let tries = 0; tries < 12; tries++) {
          const tr = layTrail(rng, A, B, ab + (fan[ri] + rng.range(-20, 20)) * DEG);
          if (tr && clearOfPieces(tr, prevPieces) && checkSection([...trails, tr], A, B, prevGrid, plazas, true)) {
            trails.push(tr);
            break;
          }
        }
      }
      if (trails.length < 2) continue;
      checkSection(trails, A, B, prevGrid, plazas); // record every crossing before furnishing
      // (2) obstacles on clear straights
      const routes = trails.map((tr, ri) => {
        const count = opts.piecesPerRoute ?? rng.int(...LEVEL.piecesPerRoute);
        // longest first: short pieces fit anywhere, and placed first they would take the room a long one needs
        const wanted = opts.types ?? Array.from({ length: count }, take).sort((a, b) => TYPICAL_LEN[b] - TYPICAL_LEN[a]);
        const r = furnish(rng, tr, trails, wanted, opts, `${si}:${ri}`, A, prevNear, usage);
        if (r) r.wanted = wanted;
        return r;
      });
      if (!routes.every(Boolean)) continue;
      // every route gets obstacles (a bare route would just be the easy way round)
      if (!opts.types && routes.some((r) => r.spans.length === 0)) continue;
      if (!checkSection(routes, A, B, prevGrid, plazas)) continue;
      // (3) heights
      for (const r of routes) heights(r, A.y, B.y, rng, [A, B]);
      if (!routes.every((r) => r.segments.every(gradesOk))) continue;
      built = { routes, B, dir: b };
    }
    for (const t of hand) deck.owe(t);
    if (!built && si >= LEVEL.sections[0] && !opts.sections) {
      // no room for another section: the last disc becomes the finish
      nSections = si;
      A.kind = 'finish';
      break;
    }
    if (!built) {
      built = fallbackSection(rng, A, dir, last, si, opts, prevGrid, plazas, prevNear, usage);
      if (!built.valid) clean = false;
    }
    // keep the kinds even (spec §23): count what was placed; a wanted kind that found no room is asked for
    // again on the next route
    for (const r of built.routes) {
      const got = r.pieces ?? [];
      got.forEach((t, k) => k && got[k - 1] === t ? 0 : usage.set(t, (usage.get(t) ?? 0) + 1));
      if (!opts.types) for (const t of r.wanted ?? []) if (!got.includes(t)) deck.owe(t);
      delete r.wanted;
    }
    A.spawnYaw = built.routes[0].startH;
    plazas.push(built.B);
    dir = built.dir;
    for (const r of built.routes) {
      for (const o of r.objects) objects.push(o);
      delete r.objects;
      delete r._grid;
      delete r._pts;
    }
    sections.push({ index: si, from: si, to: si + 1, routes: built.routes });
  }
  plazas.at(-1).spawnYaw = dir;
  const bumps = relief(sections, plazas, rng, objects);

  const pts = sections.flatMap((s) => s.routes.flatMap((r) => r.segments.flat()));
  const allY = [...plazas.map((p) => p.y), ...pts.map((q) => q.y)];
  const water = Math.min(...allY) - 16;
  const xs = [...pts.map((q) => q.x), ...plazas.map((p) => p.x)];
  const zs = [...pts.map((q) => q.z), ...plazas.map((p) => p.z)];
  const pad = 14;
  const bounds = { minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad, minZ: Math.min(...zs) - pad, maxZ: Math.max(...zs) + pad };
  return { seed, plazas, sections, objects, water, bounds, bumps, terrainSeed: (seed * 2654435761) >>> 0, clean };
}

function disc(index, kind, x, y, z) {
  const r = LEVEL.discR;
  return { index, kind, x, y, z, r, w: r * 2, l: r * 2, spawnYaw: 0 };
}

/** Turtle that lays a trail in 2 m steps and records its moves so it can be replayed with obstacles. */
function turtle(x, z, h) {
  const first = [{ x, z, y: 0, w: W, s: 0 }];
  const t = { x, z, h, s: 0, segs: [first], cur: first, breaks: [], spans: [], icons: [], objects: [], moves: [], straights: [], arcs: [] };
  t.step = (nx, nz, extra = {}) => {
    t.lastLen = Math.hypot(nx - t.x, nz - t.z);
    t.s += t.lastLen;
    t.x = nx;
    t.z = nz;
    t.cur.push({ x: nx, z: nz, y: 0, w: W, s: t.s, ...extra });
  };
  t.straight = (len, record = false) => {
    if (len <= 0.01) return;
    if (len < 0.5 && !record && t.cur.length > 1) {
      // a sliver between two pieces: slide the last point forward instead of adding a tiny step
      const last = t.cur[t.cur.length - 1];
      t.moves.push({ k: 'S', len });
      t.x += Math.sin(t.h) * len;
      t.z += Math.cos(t.h) * len;
      t.s += len;
      Object.assign(last, { x: t.x, z: t.z, s: t.s });
      return;
    }
    if (record) t.straights.push({ move: t.moves.length, s0: t.s, x: t.x, z: t.z, h: t.h, len });
    t.moves.push({ k: 'S', len });
    const n = Math.max(1, Math.ceil(len / S));
    for (let i = 0; i < n; i++) t.step(t.x + (Math.sin(t.h) * len) / n, t.z + (Math.cos(t.h) * len) / n);
  };
  t.arc = (turn, R) => {
    if (Math.abs(turn) * R <= 0.01) return;
    t.arcs.push({ move: t.moves.length, s0: t.s, len: Math.abs(turn) * R, turn, R });
    t.moves.push({ k: 'A', turn, R });
    const len = Math.abs(turn) * R;
    const n = Math.max(1, Math.ceil(len / S));
    const st = len / n;
    for (let i = 0; i < n; i++) {
      t.h += turn / n / 2;
      t.step(t.x + Math.sin(t.h) * st, t.z + Math.cos(t.h) * st);
      t.h += turn / n / 2;
    }
  };
  /**
   * Lay a one-segment, straight-line piece along an arc instead (spec §16): its height / width /
   * surface profile follows the curve, and its objects stand across the trail at their distance.
   */
  t.arcPiece = (turn, R, piece, routeId) => {
    const len = Math.abs(turn) * R;
    const prof = piece.segments[0];
    const at = (z) => {
      let i = 1;
      while (i < prof.length - 1 && prof[i].z < z) i++;
      const [a, b] = [prof[i - 1], prof[i]];
      const f = Math.max(0, Math.min(1, (z - a.z) / ((b.z - a.z) || 1)));
      const { x: _x, z: _z, ...rest } = f < 0.5 ? a : b;
      return { ...rest, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f };
    };
    const tag = PIECE_TAGS[piece.type] ?? {};
    const env = piece.objects.length ? { env: piece.envelope } : {};
    const s0 = t.s;
    Object.assign(t.cur[t.cur.length - 1], at(0), tag, env, { piece: piece.type, y: 0 });
    const frames = [{ z: 0, x: t.x, zz: t.z, h: t.h }];
    const n = Math.max(1, Math.ceil(len / S));
    const st = len / n;
    for (let i = 0; i < n; i++) {
      t.h += turn / n / 2;
      const z = ((i + 1) * len) / n;
      t.step(t.x + Math.sin(t.h) * st, t.z + Math.cos(t.h) * st, { ...at(z), ...tag, ...env, piece: piece.type });
      t.h += turn / n / 2;
      frames.push({ z, x: t.x, zz: t.z, h: t.h });
    }
    const frameAt = (z) => {
      let i = 1;
      while (i < frames.length - 1 && frames[i].z < z) i++;
      const [a, b] = [frames[i - 1], frames[i]];
      const f = Math.max(0, Math.min(1, (z - a.z) / ((b.z - a.z) || 1)));
      return { x: a.x + (b.x - a.x) * f, z: a.zz + (b.zz - a.zz) * f, h: a.h + (b.h - a.h) * f };
    };
    t.spans.push([s0, t.s]);
    const ic = frameAt(piece.iconAt ?? piece.length / 2);
    t.icons.push({ type: piece.type, x: ic.x, z: ic.z, s: s0 + (piece.iconAt ?? piece.length / 2) });
    for (const o of piece.objects) {
      const f = frameAt(o.z);
      const w = toWorld(f.x, f.z, f.h, o.x, 0);
      t.objects.push({ ...o, x: w.x, z: w.z, yaw: f.h, s: s0 + o.z, route: routeId, ly: o.y });
    }
  };
  t.homeStep = (dh, st) => {
    t.moves.push({ k: 'H', dh, st });
    t.h += dh;
    t.step(t.x + Math.sin(t.h) * st, t.z + Math.cos(t.h) * st);
  };
  return t;
}

/** Plain trail from disc A to disc B: leave, a few big turns with straights, then home in. */
function layTrail(rng, A, B, startH) {
  const t = turtle(A.x, A.z, startH);
  t.straight(LEVEL.leaveDisc);
  const AB = Math.hypot(B.x - A.x, B.z - A.z);
  const ux = (B.x - A.x) / AB;
  const uz = (B.z - A.z) / AB;
  const n = rng.int(...LEVEL.turns);
  for (let i = 0; i < n; i++) {
    let turn = rng.range(...LEVEL.turnDeg) * DEG * (rng.chance(0.5) ? 1 : -1);
    const R = rng.range(...LEVEL.turnRadius);
    const along = (t.x - A.x) * ux + (t.z - A.z) * uz;
    const lat = -(t.x - A.x) * uz + (t.z - A.z) * ux;
    // stay in this section's corridor: ahead of A (the last section lies behind it), short of overshooting B
    if (Math.abs(lat) > LEVEL.corridorHalf || along < 10 || along > AB - 5) {
      const want = wrap(bearing(t, B) - t.h);
      turn = Math.sign(want || 1) * Math.max(Math.abs(want), 30 * DEG);
    }
    t.arc(turn, R);
    t.straight(rng.range(...LEVEL.straightLen), true);
  }
  if (!homeIn(t, B)) return null;
  return { moves: t.moves, straights: t.straights, arcs: t.arcs, startH, A, segments: t.segs, spans: [], breaks: [], crossings: [], length: t.s };
}

function homeIn(t, B) {
  const Rh = LEVEL.homeRadius;
  for (let i = 0; i < 700; i++) {
    const d = Math.hypot(B.x - t.x, B.z - t.z);
    const want = wrap(bearing(t, B) - t.h);
    if (d < S * 1.2 && Math.abs(want) < 8 * DEG) {
      t.moves.push({ k: 'E', x: B.x, z: B.z });
      t.step(B.x, B.z);
      return true;
    }
    // turn no tighter than the homing radius for the length actually stepped (short last steps used
    // to take a full step's turn and kink the trail below the minimum radius)
    const st = Math.min(S, Math.max(0.6, d));
    // the turn at a sample point spans half of each neighbouring step: after a short step (a sliver
    // next to an obstacle) turn less, or the trail kinks below the minimum radius
    const span = (st + Math.min(st, t.lastLen ?? st)) / 2;
    t.homeStep(Math.max(-span / Rh, Math.min(span / Rh, want)), st);
  }
  return false;
}

/**
 * Re-lay a trail with obstacles dropped onto its straights (several per straight when they fit,
 * ≥ PIECE_GAP apart, never within 16 m of a crossing). Returns a full route or null.
 */
const PIECE_GAP = 4;
const SURFACE_CODE = { mud: 1, ice: 2 };
const CROSS_CLEAR = 9; // m of plain trail either side of a crossing
const PIECE_CLEAR = 4; // m between an obstacle's envelope and another trail
/** Obstacles that can come as a tight run of two or three of the same kind. */
/** Pieces that can bend round a curve (one stretch of road, nothing that needs a straight line). */
const CURVES = new Set(['timedGate', 'pendulum', 'cannons', 'crates', 'moguls', 'spinner', 'sweeper', 'mud']); // not steepSlope: 1st gear barely holds 50% while steering // not wind: its blowing zone is a straight box // not ice: with almost no grip a truck cannot follow a curve
/** Pieces whose sideways wiggle is dropped when they go on a curve. */
const FLATTEN = new Set(['mud']); // (the narrow bridge is its own S: straight trail only)
const CLUSTERS = new Set(OBSTACLE_TYPES.filter((t) => t !== 'elevator' && t !== 'steepSlope')); // too long to repeat
function furnish(rng, tr, trails, wanted, opts, routeId, A, prevNear = [], usage = new Map()) {
  const others = [...trails.filter((o) => o !== tr).flatMap((o) => o.segments.flat()), ...prevNear];
  const own = tr.segments.flat();
  const lo = LEVEL.leaveDisc + 4;
  const hi = tr.length - Math.max(LEVEL.approach, LEVEL.hubRadius + 4);
  // free stretches of each straight, as offsets from the straight's start
  const free = [];
  for (const st of tr.straights) {
    let parts = [[Math.max(0, lo - st.s0), Math.min(st.len, hi - st.s0)]];
    for (const c of tr.crossings) {
      const [a, b] = [c - CROSS_CLEAR - st.s0, c + CROSS_CLEAR - st.s0];
      parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]]));
    }
    for (const [x, y] of parts) if (y - x > 10) free.push({ st, from: x, to: y });
  }
  // curves too, for pieces that can bend round them (spec §16)
  for (const ar of tr.arcs) {
    let parts = [[Math.max(0, lo - ar.s0), Math.min(ar.len, hi - ar.s0)]];
    for (const c of tr.crossings) {
      const [a, b] = [c - CROSS_CLEAR - ar.s0, c + CROSS_CLEAR - ar.s0];
      parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]]));
    }
    for (const [x, y] of parts) if (y - x > 10) free.push({ st: { move: ar.move, s0: ar.s0, arc: ar }, from: x, to: y });
  }
  const placements = new Map(); // move index → [{offset, piece}]
  const taken = new Map(); // move index → [[a, b]] offsets in use
  // asked-for types only (tests / fallback); otherwise anything that fits is a fine substitute
  // substitutes for wanted pieces that do not fit: other kinds first (short ones such as gates fit
  // anywhere and would otherwise take over), repeats only on the second pass
  // the kinds this level has had least of come first
  // (ties: the kinds dealt more often first, so a short one that fits anywhere is the last resort)
  const subs = rng.shuffle(OBSTACLE_TYPES).sort((a, b) => (usage.get(a) ?? 0) - (usage.get(b) ?? 0) || (DEAL_WEIGHT[b] ?? 1) - (DEAL_WEIGHT[a] ?? 1));
  const pool = opts.types ? [...wanted] : [...wanted, ...subs, ...subs];
  const placedTypes = new Set();
  let need = wanted.length;
  for (let pi = 0; pi < pool.length; pi++) {
    const type = pool[pi];
    if (need === 0) break;
    const firstSubPass = pi >= wanted.length && pi < wanted.length + subs.length;
    if (firstSubPass && placedTypes.has(type)) continue;
    const before = need;
    // obstacles come in runs of the same kind, a few metres apart (three cannons in a row, ...);
    // a run that does not fit anywhere is tried one shorter
    const n = !opts.types && CLUSTERS.has(type) ? rng.pick(LEVEL.runSizes) : 1;
    const pieces = Array.from({ length: n }, () => buildPiece(type, rng, opts.extreme));
    const gaps = Array.from({ length: n }, () => rng.range(...LEVEL.clusterGap));
    // mud loses its wiggle on a curve (the curve is the wiggle)
    const flat = FLATTEN.has(type) ? Array.from({ length: n }, () => buildPiece(type, rng, opts.extreme, { bend: 0 })) : null;
    for (let size = n; size >= 1 && !tryPlace(pieces.slice(0, size), gaps, flat?.slice(0, size)); size--);
    if (need < before) placedTypes.add(type);
  }
  function tryPlace(straightPieces, gaps, curvePieces = null) {
    const layout = (list) => {
      const unit = [];
      let length = 0;
      list.forEach((piece, k) => {
        if (k) length += gaps[k];
        unit.push({ at: length, piece });
        length += piece.length;
      });
      const bends = unit.every((u) => CURVES.has(u.piece.type) && u.piece.segments.length === 1 && u.piece.segments[0].every((q) => Math.abs(q.x) < 1e-6));
      return { unit, length, envelope: Math.max(...unit.map((u) => u.piece.envelope)), bends };
    };
    const onStraight = layout(straightPieces);
    const onCurve = layout(curvePieces ?? straightPieces);
    for (const fr of rng.shuffle([...free])) {
      const st = fr.st;
      const { unit, length, envelope, bends } = st.arc ? onCurve : onStraight;
      const room = fr.to - fr.from - length - 4;
      if (room < 0) continue;
      if (st.arc && !bends) continue;
      for (let k = 0; k < 4; k++) {
        const offset = fr.from + 2 + rng.next() * room;
        const used = taken.get(st.move) ?? [];
        if (used.some(([a, b]) => offset < b + PIECE_GAP && offset + length > a - PIECE_GAP)) continue;
        // clear of other trails, and of their obstacles' own envelopes (the previous section's)
        let near;
        if (st.arc) {
          const path = own.filter((q) => q.s >= st.s0 + offset - 1 && q.s <= st.s0 + offset + length + 1);
          near = (p) => path.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < envelope + Math.max(p.w / 2, p.env ?? 0) + PIECE_CLEAR);
        } else {
          const a = toWorld(st.x, st.z, st.h, 0, offset);
          const b = toWorld(st.x, st.z, st.h, 0, offset + length);
          near = (p) => segDist(p.x, p.z, a, b) < envelope + Math.max(p.w / 2, p.env ?? 0) + PIECE_CLEAR;
        }
        if (others.some(near)) continue;
        const s0 = st.s0 + offset;
        if (own.some((p) => (p.s < s0 - 20 || p.s > s0 + length + 20) && near(p))) continue;
        if (!placements.has(st.move)) placements.set(st.move, []);
        for (const u of unit) placements.get(st.move).push({ offset: offset + u.at, piece: u.piece });
        taken.set(st.move, [...used, [offset, offset + length]]);
        need--;
        return true;
      }
    }
    return false;
  }
  if (opts.types && need > 0) return null;
  // replay
  const t = turtle(A.x, A.z, tr.startH);
  tr.moves.forEach((m, i) => {
    if (m.k === 'S') {
      const pls = (placements.get(i) ?? []).sort((p, q) => p.offset - q.offset);
      let at = 0;
      for (const pl of pls) {
        t.straight(pl.offset - at);
        placePiece(t, pl.piece, routeId);
        at = pl.offset + pl.piece.length;
      }
      t.straight(m.len - at);
    } else if (m.k === 'A') {
      const pls = (placements.get(i) ?? []).sort((p, q) => p.offset - q.offset);
      const L = Math.abs(m.turn) * m.R;
      const part = (len) => (m.turn * len) / L;
      let at = 0;
      for (const pl of pls) {
        t.arc(part(pl.offset - at), m.R);
        t.arcPiece(part(pl.piece.length), m.R, pl.piece, routeId);
        at = pl.offset + pl.piece.length;
      }
      t.arc(part(L - at), m.R);
    } else if (m.k === 'H') t.homeStep(m.dh, m.st);
    else if (m.k === 'E') t.step(m.x, m.z);
  });
  return { pieces: t.icons.map((ic) => ic.type), segments: t.segs, breaks: t.breaks, spans: t.spans, icons: t.icons, objects: t.objects, length: t.s, crossings: [], id: routeId, startH: tr.startH };
}

/** A new plain trail keeps the same clearance from the previous section's obstacles as obstacles keep from trails. */
function clearOfPieces(tr, pieces) {
  if (!pieces.length) return true;
  if (!pieces._grid) {
    const g = new Map();
    for (const q of pieces) {
      const k = gkey(Math.floor(q.x / 20), Math.floor(q.z / 20));
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(q);
    }
    pieces._grid = g;
  }
  for (const p of tr.segments.flat()) {
    const ci = Math.floor(p.x / 20);
    const cj = Math.floor(p.z / 20);
    for (let u = ci - 1; u <= ci + 1; u++)
      for (let v = cj - 1; v <= cj + 1; v++)
        for (const q of pieces._grid.get(gkey(u, v)) ?? []) {
          if (Math.hypot(q.x - p.x, q.z - p.z) < Math.max(q.w / 2, q.env ?? 0) + W / 2 + 4) return false;
        }
  }
  return true;
}

function segDist(x, z, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const L2 = dx * dx + dz * dz || 1;
  const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
  return Math.hypot(a.x + dx * u - x, a.z + dz * u - z);
}

/** Guaranteed layout if the search fails: two mirrored bows, one short obstacle each. */
function fallbackSection(rng, A, dir, last, si, opts, prevGrid, plazas, prevNear = [], usage = new Map()) {
  // try a few headings and keep the first that stays clear of earlier sections
  let pick = null;
  for (const d of [LEVEL.discDistance[1], LEVEL.discDistance[0]]) {
    for (let turn = 0; turn < 360; turn += 20) {
      const cand = fallbackLayout(rng, A, dir + (turn > 180 ? turn - 360 : turn) * DEG, last, si, opts, d, prevNear, usage);
      const prevPieces = prevNear.filter((p) => p.piece);
      if (
        !plazas.some((pl) => pl !== A && Math.hypot(cand.B.x - pl.x, cand.B.z - pl.z) < LEVEL.discDistance[0] * 0.7) &&
        cand.routes.every((r) => clearOfPieces(r, prevPieces)) &&
        checkSection(cand.routes, A, cand.B, prevGrid, plazas)
      )
        return { ...cand, valid: true };
      pick ??= cand;
    }
  }
  return { ...pick, valid: false };
}

function fallbackLayout(rng, A, dir, last, si, opts, d = 190, prevNear = [], usage = new Map()) {
  const B = disc(si + 1, last ? 'finish' : 'cp', A.x + Math.sin(dir) * d, A.y, A.z + Math.cos(dir) * d);
  const routes = [-1, 1].map((side, ri) => {
    const t = turtle(A.x, A.z, dir + side * 40 * DEG);
    t.straight(LEVEL.leaveDisc);
    t.arc(-side * 40 * DEG, 30);
    t.straight(Math.max(20, d * 0.35), true);
    homeIn(t, B);
    const tr = { moves: t.moves, straights: t.straights, arcs: t.arcs, startH: dir + side * 40 * DEG, A, segments: t.segs, spans: [], breaks: [], crossings: [], length: t.s };
    // the kind this level has had least of (if it does not fit, furnish falls back to the next rarest)
    const rare = rng.shuffle(OBSTACLE_TYPES).sort((a, b) => (usage.get(a) ?? 0) - (usage.get(b) ?? 0) || (DEAL_WEIGHT[b] ?? 1) - (DEAL_WEIGHT[a] ?? 1))[0];
    const r = furnish(rng, tr, [], [rare], { ...opts, types: null }, `${si}:${ri}`, A, prevNear, usage);
    heights(r, A.y, B.y, rng, [A, B]);
    return r;
  });
  return { routes, B, dir };
}

const gkey = (i, j) => (i + 50000) * 100000 + (j + 50000);
function pointGrid(routes, cell = 16) {
  const grid = new Map();
  for (const r of routes)
    for (const seg of r.segments)
      for (const p of seg) {
        const k = gkey(Math.floor(p.x / cell), Math.floor(p.z / cell));
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(p);
      }
  return { grid, cell };
}

/** Is p within `reach` + the other trail's own half-width of an earlier trail? (skips points near `shared`) */
function nearPrev(pg, p, reach, shared = null) {
  const { grid, cell } = pg;
  if (!grid.size) return false;
  const n = Math.ceil((reach + 10) / cell);
  const ci = Math.floor(p.x / cell);
  const cj = Math.floor(p.z / cell);
  for (let i = ci - n; i <= ci + n; i++)
    for (let j = cj - n; j <= cj + n; j++)
      for (const q of grid.get(gkey(i, j)) ?? []) {
        if (shared && Math.hypot(q.x - shared.x, q.z - shared.z) < LEVEL.sharedDiscFree) continue;
        if (Math.hypot(q.x - p.x, q.z - p.z) < reach + Math.max(q.w / 2, q.env ?? 0)) return true;
      }
  return false;
}

function placePiece(t, piece, routeId) {
  const [px, pz, h, s0] = [t.x, t.z, t.h, t.s];
  const tag = PIECE_TAGS[piece.type] ?? {};
  const env = piece.objects.length ? { env: piece.envelope } : {};
  piece.segments.forEach((seg, k) => {
    seg.forEach((q, i) => {
      const w = toWorld(px, pz, h, q.x, q.z);
      const extra = { ...q, ...tag, ...env, piece: piece.type };
      delete extra.x;
      delete extra.z;
      if (k > 0 && i === 0) {
        // a break (jump gap / platform): start a new segment
        const from = t.s;
        t.s = s0 + q.z;
        t.x = w.x;
        t.z = w.z;
        t.cur = [{ x: w.x, z: w.z, w: q.w, ...extra, s: t.s }];
        t.segs.push(t.cur);
        t.breaks.push({ from, to: t.s, kind: piece.platform ? 'platform' : 'gap' });
        return;
      }
      if (k === 0 && i === 0) {
        Object.assign(t.cur[t.cur.length - 1], extra, { x: t.x, z: t.z, w: q.w, y: 0 });
        return;
      }
      t.step(w.x, w.z, extra);
      t.cur[t.cur.length - 1].w = q.w;
    });
  });
  const end = toWorld(px, pz, h, 0, piece.length);
  t.x = end.x;
  t.z = end.z;
  t.h = h;
  t.spans.push([s0, t.s]);
  const ic = toWorld(px, pz, h, 0, piece.iconAt ?? piece.length / 2);
  t.icons.push({ type: piece.type, x: ic.x, z: ic.z, s: s0 + (piece.iconAt ?? piece.length / 2) });
  for (const o of piece.objects) {
    const w = toWorld(px, pz, h, o.x, o.z);
    t.objects.push({ ...o, x: w.x, z: w.z, yaw: h, s: s0 + o.z, route: routeId, ly: o.y });
  }
}

/**
 * Section rules (spec §13): crossings only on plain trail, at ≥ 35°, away from obstacles and the
 * climb-in to the next disc; no running alongside; never near other sections or other discs.
 * Records crossing positions (s) on each route so the hills flatten there.
 */
function checkSection(routes, A, B, prevGrid, plazas, onlyLast = false) {
  for (const r of routes) r.crossings = onlyLast ? r.crossings : [];
  const cell = 10;
  const key = (i, j) => (i + 50000) * 100000 + (j + 50000);
  const gridOf = (r) => {
    if (r._grid) return r._grid;
    const g = new Map();
    const pts = r.segments.flat();
    pts.forEach((p, i) => {
      const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(i);
    });
    r._pts = pts;
    r._maxHalf = pts.reduce((m, p) => Math.max(m, p.w / 2, p.env ?? 0), 0);
    return (r._grid = g);
  };
  const hub = (p) => Math.hypot(p.x - A.x, p.z - A.z) < LEVEL.hubRadius || Math.hypot(p.x - B.x, p.z - B.z) < LEVEL.hubRadius;
  const half = (p) => Math.max(p.w / 2, p.env ?? 0);
  const inPiece = (r, s, m) => r.spans.some(([a, b]) => s > a - m && s < b + m);
  const tangent = (pts, i) => {
    const a = pts[Math.max(0, i - 2)];
    const b = pts[Math.min(pts.length - 1, i + 2)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.x - a.x) / L, (b.z - a.z) / L];
  };
  routes.forEach(gridOf);
  const pairs = [];
  for (let a = 0; a < routes.length; a++) for (let b = a; b < routes.length; b++) if (!onlyLast || b === routes.length - 1) pairs.push([a, b]);
  for (const [ia, ib] of pairs) {
    const ra = routes[ia];
    const rb = routes[ib];
    const clusters = new Map();
    ra._pts.forEach((p, i) => {
      if (hub(p)) return;
      const ci = Math.floor(p.x / cell);
      const cj = Math.floor(p.z / cell);
      const n = Math.ceil((half(p) + rb._maxHalf + LEVEL.crossClear) / cell);
      for (let u = ci - n; u <= ci + n; u++) {
        for (let v = cj - n; v <= cj + n; v++) {
          for (const j of rb._grid.get(key(u, v)) ?? []) {
            if (ia === ib && j <= i) continue;
            const q = rb._pts[j];
            if (ia === ib && Math.abs(q.s - p.s) < 45) continue;
            if (hub(q)) continue;
            const d = Math.hypot(q.x - p.x, q.z - p.z);
            if (d > half(p) + half(q) + LEVEL.crossClear) continue;
            const k = Math.round(p.s / 30);
            if (!clusters.has(k)) clusters.set(k, []);
            clusters.get(k).push([i, j, d]);
          }
        }
      }
    });
    for (const list of clusters.values()) {
      const [i, j] = list.reduce((m, c) => (c[2] < m[2] ? c : m));
      const p = ra._pts[i];
      const q = rb._pts[j];
      const sA = list.map(([x]) => ra._pts[x].s);
      if (Math.max(...sA) - Math.min(...sA) > 26) return null; // running alongside, not crossing
      for (const [x, r] of [[p, ra], [q, rb]]) {
        if (inPiece(r, x.s, 14) || x.env || x.piece) return null;
        if (x.s < LEVEL.leaveDisc + 10 || x.s > r.length - 12) return null;
      }
      const [ax, az] = tangent(ra._pts, i);
      const [bx, bz] = tangent(rb._pts, j);
      const angle = Math.acos(Math.min(1, Math.abs(ax * bx + az * bz)));
      if (angle < LEVEL.crossMinDeg * DEG) return null;
      ra.crossings.push(p.s);
      rb.crossings.push(q.s);
    }
  }
  // other sections' routes and other discs stay clear; no looping back through a disc mid-route
  const fresh = onlyLast ? [routes.at(-1)] : routes;
  for (const r of fresh) {
    const L = r._pts.at(-1).s;
    for (const p of r._pts) {
      if (p.s > LEVEL.hubRadius + 15 && Math.hypot(p.x - A.x, p.z - A.z) < LEVEL.hubRadius + 6) return null;
      if (p.s < L - LEVEL.hubRadius - 15 && Math.hypot(p.x - B.x, p.z - B.z) < LEVEL.hubRadius + 6) return null;
      for (const pl of plazas) {
        if (pl === A) continue;
        if (Math.hypot(p.x - pl.x, p.z - pl.z) < LEVEL.hubRadius) return null;
      }
      const reach = half(p) + LEVEL.sectionClear;
      if (nearPrev(prevGrid.old, p, reach)) return null;
      if (Math.hypot(p.x - A.x, p.z - A.z) < LEVEL.sharedDiscFree) continue;
      if (nearPrev(prevGrid.adj, p, reach, A)) return null;
    }
  }
  return true;
}

/**
 * Heights along one route: disc height y0, climbing to y1 over the last `approach` metres, with the
 * piece shapes on top. Rolling hills come afterwards from the level-wide relief field (relief()).
 */
function heights(route, y0, y1) {
  const L = route.length;
  const ap = LEVEL.approach;
  const base = (s) => y0 + (y1 - y0) * smooth(Math.max(0, Math.min(1, (s - (L - ap)) / ap)));
  route.segments = route.segments.map((seg) => seg.map((q) => ({ ...q, y: base(q.s) + q.y })));
  route.segments.at(-1).at(-1).y = y1;
  route.segments[0][0].y = y0;
  for (const o of route.objects) {
    o.y = base(o.s) + o.ly;
    if (o.y1 != null) o.y1 = base(o.s) + o.y1;
  }
  for (const ic of route.icons) ic.y = base(ic.s);
}

/**
 * Hills and dips (spec §14): one height field over world (x, z), so wherever trails meet they agree.
 * Bumps (cos² profile, flat at their rim) go only where they stay clear of every obstacle and disc
 * apron, which keep the level's base height; one scale for the whole level keeps every grade legal.
 */
function relief(sections, plazas, rng, objects) {
  const routes = sections.flatMap((s) => s.routes);
  const L = LEVEL;
  const cell = 24;
  const grid = new Map();
  const protect = (x, z, r) => {
    const k = gkey(Math.floor(x / cell), Math.floor(z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x, z, r });
  };
  const plain = [];
  for (const r of routes)
    for (const p of r.segments.flat()) {
      if (p.piece) protect(p.x, p.z, Math.max(p.w / 2, p.env ?? 0) + L.reliefClear);
      else if (!p.piece) plain.push(p);
    }
  for (const pl of plazas) protect(pl.x, pl.z, pl.r + L.apron + L.reliefClear);
  const maxProtect = 9.3 + L.reliefClear + 2;
  // room for a bump centred at (x, z): distance to the nearest protected zone, capped at want
  const roomAt = (x, z, want) => {
    let room = want;
    const n = Math.ceil((want + maxProtect) / cell);
    const ci = Math.floor(x / cell);
    const cj = Math.floor(z / cell);
    for (let u = ci - n; u <= ci + n; u++)
      for (let v = cj - n; v <= cj + n; v++)
        for (const q of grid.get(gkey(u, v)) ?? []) room = Math.min(room, Math.hypot(q.x - x, q.z - z) - q.r);
    return room;
  };
  const bumps = [];
  for (let n = 0; n < L.reliefTries && bumps.length < L.reliefMax && plain.length; n++) {
    const p = rng.pick(plain);
    const x = p.x + rng.range(-20, 20);
    const z = p.z + rng.range(-20, 20);
    const room = roomAt(x, z, rng.range(...L.reliefRadius));
    if (room < L.reliefRadius[0]) continue;
    if (bumps.some((b) => Math.hypot(b.x - x, b.z - z) < 0.6 * (b.r + room))) continue;
    const grade = rng.range(...L.reliefGrade);
    bumps.push({ x, z, r: room, a: (rng.chance(0.6) ? 1 : -1) * ((grade * 2 * room) / Math.PI) });
  }
  const orig = routes.map((r) => r.segments.map((seg) => seg.map((q) => q.y)));
  const apply = () => routes.forEach((r, ri) => r.segments.forEach((seg, si) => seg.forEach((q, qi) => (q.y = orig[ri][si][qi] + bumpHeight(bumps, q.x, q.z)))));
  // too steep somewhere: shrink only the bumps under that spot, and try again
  for (let pass = 0; pass < 14; pass++) {
    apply();
    const steep = [];
    for (const r of routes) for (const seg of r.segments) steep.push(...tooSteep(seg));
    if (!steep.length) break;
    for (const b of bumps) if (steep.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < b.r + 2)) b.a *= pass < 12 ? 0.7 : 0;
  }
  const kept = bumps.filter((b) => b.a !== 0);
  apply();
  // the slope of the field under each trail point: the road leans with the hillside
  for (const r of routes)
    for (const p of r.segments.flat()) {
      const gx = (bumpHeight(kept, p.x + 0.5, p.z) - bumpHeight(kept, p.x - 0.5, p.z)) / 1;
      const gz = (bumpHeight(kept, p.x, p.z + 0.5) - bumpHeight(kept, p.x, p.z - 0.5)) / 1;
      if (Math.abs(gx) + Math.abs(gz) > 1e-4) Object.assign(p, { gx, gz });
    }
  return kept;
}


/** Height of the relief field at (x, z). */
export function bumpHeight(bumps, x, z) {
  let h = 0;
  for (const b of bumps ?? []) {
    const dx = x - b.x;
    const dz = z - b.z;
    if (Math.abs(dx) >= b.r || Math.abs(dz) >= b.r) continue;
    const d = Math.hypot(dx, dz);
    if (d < b.r) h += b.a * Math.cos((Math.PI * d) / (2 * b.r)) ** 2;
  }
  return h;
}

function tooSteep(seg) {
  const out = [];
  for (let i = 1; i < seg.length; i++) {
    const [p, q] = [seg[i], seg[i - 1]];
    const run = Math.hypot(p.x - q.x, p.z - q.z) || 1;
    const max = p.steep || q.steep ? LEVEL.steepMax : LEVEL.gradeMax;
    if (Math.abs(p.y - q.y) / run > max * 0.97) out.push(p);
  }
  return out;
}

function gradesOk(seg) {
  for (let i = 1; i < seg.length; i++) {
    const [p, q] = [seg[i], seg[i - 1]];
    const run = Math.hypot(p.x - q.x, p.z - q.z) || 1;
    const max = p.steep || q.steep ? LEVEL.steepMax : LEVEL.gradeMax;
    if (Math.abs(p.y - q.y) / run > max * 0.97) return false;
  }
  return true;
}

/** Deal obstacle types so a level shows variety before repeating. */
/**
 * How often each kind is dealt, so that each ends up about as common in the levels (spec §23). Short kinds
 * that fit anywhere (and on curves) get placed nearly every time they are dealt and fill the room the long
 * ones could not use, so they are dealt less; long ones that often find no room are dealt more. Measured
 * over 100 levels and adjusted twice: placed shares come out within about ±30% of even.
 */
const DEAL_WEIGHT = {
  timedGate: 0.41, boost: 0.55, crates: 0.58, pendulum: 0.63, mud: 0.85, spinner: 0.74, narrowBridge: 2.3,
  moguls: 0.79, cannons: 0.85, sweeper: 1.07, turntable: 1.9, ferry: 1.39, ice: 1.41, twinRails: 1.42,
  seesaw: 1.48, piles: 1.51, elevator: 1.59, wind: 1.67, slalom: 1.75, sCurve: 1.87, steepSlope: 2.2,
  jump: 2.19,
};
const DEAL = OBSTACLE_TYPES.flatMap((t) => Array(Math.max(1, Math.round((DEAL_WEIGHT[t] ?? 1) * 4))).fill(t));

/** Obstacle kinds dealt like cards from a shuffled pile; owe(t) puts a kind back on top to be dealt next. */
function makeDeck(rng) {
  let pile = [];
  const draw = () => {
    if (!pile.length) pile = rng.shuffle(DEAL);
    return pile.pop();
  };
  draw.owe = (t) => pile.push(t);
  return draw;
}

/** Each kind's longest length (m): the long ones are placed first. */
const TYPICAL_LEN = Object.fromEntries(OBSTACLE_TYPES.map((t) => [t, buildPiece(t, createRng(7), 'max').length]));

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
    add({ x: pl.x, y: pl.y, z: pl.z, w: pl.r * 2 });
    for (let a = 0; a < 6; a++) add({ x: pl.x + Math.sin(a) * pl.r, y: pl.y, z: pl.z + Math.cos(a) * pl.r, w: 2 });
  }
  for (const o of level.objects) {
    if (o.kind === 'elevator' || o.kind === 'seesaw') {
      for (let dz = -o.len / 2; dz <= o.len / 2; dz += 2) {
        const w = toWorld(o.x, o.z, o.yaw ?? 0, 0, dz);
        add({ x: w.x, y: o.y, z: w.z, w: o.w, platform: true });
        if (o.kind === 'elevator') add({ x: w.x, y: o.y1, z: w.z, w: o.w, platform: true });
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
  const key = (i, j) => (i + 32768) * 65536 + (j + 32768); // numeric: no string per lookup
  let stamp = 0; // per query: a segment listed in several grid cells is measured once
  const add = (sg) => {
    sg.seen = 0;
    const i0 = Math.floor(Math.min(sg.ax, sg.bx) / cell);
    const i1 = Math.floor(Math.max(sg.ax, sg.bx) / cell);
    const j0 = Math.floor(Math.min(sg.az, sg.bz) / cell);
    const j1 = Math.floor(Math.max(sg.az, sg.bz) / cell);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(sg);
      }
  };
  for (const s of level.sections) {
    for (const r of s.routes) {
      r.segments.forEach((seg, si) => {
        for (let i = 1; i < seg.length; i++) {
          const [a, b] = [seg[i - 1], seg[i]];
          // the ends of a trail that stops at a gap (bridge, rails, platform): the ground beyond the end
          // belongs to the pit, not to the trail
          const openA = i === 1 && si > 0;
          const openB = i === seg.length - 1 && si < r.segments.length - 1;
          // mounds (moguls) sit on ground at their base height, not on top of each bump
          add({ openA, openB, ax: a.x, az: a.z, bx: b.x, bz: b.z, ay: a.y - (a.bump ?? 0), by: b.y - (b.bump ?? 0), gx: ((a.gx ?? 0) + (b.gx ?? 0)) / 2, gz: ((a.gz ?? 0) + (b.gz ?? 0)) / 2, w: (a.w + b.w) / 2, half: Math.max((a.w + b.w) / 4, a.env ?? 0, b.env ?? 0), carve: !!(a.carve && b.carve), deck: !!(a.deck || b.deck), surface: a.surface === b.surface ? SURFACE_CODE[a.surface] ?? 0 : 0 });
        }
        // breaks (jump gaps, platforms) are carved valleys between two segments
        if (si < r.segments.length - 1) {
          const a = seg[seg.length - 1];
          const b = r.segments[si + 1][0];
          add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, ay: Math.min(a.y, b.y), by: Math.min(a.y, b.y), w: 10, half: 5, carve: true, gap: true });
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
      const st = ++stamp;
      for (let i = ci - n; i <= ci + n; i++)
        for (let j = cj - n; j <= cj + n; j++) {
          const list = grid.get(key(i, j));
          if (!list) continue;
          for (const sg of list) {
            if (sg.seen === st) continue;
            sg.seen = st;
            const dx = sg.bx - sg.ax;
            const dz = sg.bz - sg.az;
            const L2 = dx * dx + dz * dz || 1;
            const raw = ((x - sg.ax) * dx + (z - sg.az) * dz) / L2;
            const t = Math.max(0, Math.min(1, raw));
            if ((t <= 0 && sg.openA) || (t >= 1 && sg.openB)) {
              // past the end of a trail that stops at a pit: keep only its "nothing rises onto me" cap
              const cx0 = t <= 0 ? sg.ax : sg.bx;
              const cz0 = t <= 0 ? sg.az : sg.bz;
              const d0 = Math.hypot(cx0 - x, cz0 - z);
              // past: how far out over the pit, along the trail
              if (d0 <= radius) out.push({ sg, d: d0, y: t <= 0 ? sg.ay : sg.by, beyond: true, past: (t <= 0 ? -raw : raw - 1) * Math.sqrt(L2) });
              continue;
            }
            const cx = sg.ax + dx * t;
            const cz = sg.az + dz * t;
            const d = Math.hypot(cx - x, cz - z);
            // road height carried sideways along the hillside slope (zero on level trails)
            if (d <= radius) out.push({ sg, d, y: sg.ay + (sg.by - sg.ay) * t + (sg.gx ?? 0) * (x - cx) + (sg.gz ?? 0) * (z - cz) });
          }
        }
      return out;
    },
  };
}

/**
 * Terrain heightfield (spec §12): natural hills; beside the trails either a ridge (the trail runs on
 * an embankment above valleys) or banks (the trail runs between hillsides too steep to climb),
 * chosen by slow world-space noise so neighbouring trails agree; flat aprons at the discs; deep
 * cuts under bridges / gaps / platforms. heights[r * cols + c], r along z, c along x.
 */
// Rounded versions of max(0, x), min and max: the banks, ridges and valleys beside a trail get a soft toe
// and a rounded crest instead of a crease (k: how far the rounding reaches, in metres)
const sramp = (x, k) => (x <= -k ? 0 : x >= k ? x : ((x + k) * (x + k)) / (4 * k));
const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
const smax = (a, b, k) => -smin(-a, -b, k);

/**
 * Terrain on a fine grid (cellSize) is worked out exactly only near the trails and discs; further out the
 * ground is smooth, so it is filled in from a coarse pass (COARSE m) — most of the cost of a 1 m grid saved.
 */
const COARSE = 4;
const EXACT_WITHIN = 24; // m from a trail edge / disc apron: closer than this a fine cell is computed exactly

export function buildTerrain(level, cellSize = LEVEL.terrainCell, margin = LEVEL.terrainMargin) {
  const noise = createNoise(level.terrainSeed);
  const modeNoise = createNoise((level.terrainSeed ^ 0x5bd1e995) >>> 0);
  const idx = segmentIndex(level);
  const b = level.bounds;
  const minX = b.minX - margin;
  const minZ = b.minZ - margin;
  const cols = Math.ceil((b.maxX - b.minX + 2 * margin) / cellSize) + 1;
  const rows = Math.ceil((b.maxZ - b.minZ + 2 * margin) / cellSize) + 1;
  const heights = new Float32Array(cols * rows);
  const clearance = new Float32Array(cols * rows).fill(1e9); // m from the nearest trail edge / disc apron
  // painting the trails into the ground (spec §17): m outside the nearest plain trail's edge (negative =
  // on it), that trail's surface height here, and its surface (0 dirt, 1 mud, 2 ice)
  const trailEdge = new Float32Array(cols * rows).fill(1e9);
  const roadY = new Float32Array(cols * rows).fill(NaN);
  const surface = new Uint8Array(cols * rows);
  const L = LEVEL;
  const R = 42;
  // one grid point: height, plus clearance / trailEdge / roadY / surface written at index i of the arrays
  const point = (x, z, i, clearance, trailEdge, roadY, surface) => {
    const nat = level.water - 6 + (noise(x / 110, z / 110, 3) + 0.35) * 55 + bumpHeight(level.bumps, x, z);
    let h = nat;
    let emb = -Infinity;
    let cut = Infinity;
    let cap = Infinity; // nothing may rise onto any trail or its dirt edge
    let nearest = null;
    let pitD = Infinity; // m to the nearest trail end this point lies out past (over its pit)
    for (const q of idx.near(x, z, R)) {
      const { sg, d, y } = q;
      clearance[i] = Math.min(clearance[i], d - sg.half);
      if (q.beyond) {
        if (q.past > 0.3) pitD = Math.min(pitD, d);
        cap = Math.min(cap, y - 0.12 + Math.max(0, d - 0.3) * L.bankCapSlope);
        continue;
      }
      if (!sg.carve && !sg.deck && !sg.gap && d - sg.w / 2 < trailEdge[i]) {
        trailEdge[i] = d - sg.w / 2;
        roadY[i] = y;
        surface[i] = sg.surface;
      }
      if (sg.carve) {
        cut = Math.min(cut, y - L.carveDepth + Math.max(0, d - (sg.w / 2 + 2)) * 1.4);
        continue;
      }
      h = smin(h, y - L.terrainBelow + sramp(d - 14, 3) * 0.9, 3); // valley beside the ridge
      // rounded at the foot like the banks, so high ground meets the trail in a curve, not a corner
      cap = Math.min(cap, y - 0.05 + sramp(d - (sg.half + L.bankEdge + L.bankRound), L.bankRound) * L.bankCapSlope);
      if (!nearest || d < nearest.d) nearest = q;
    }
    // the ridge follows the nearest trail only (a max over all would spill a crest onto a descending trail)
    if (nearest) emb = nearest.y - 0.12 - sramp(nearest.d - (nearest.sg.w / 2 + 0.3), 1) * L.ridgeSlope;
    let pad = -Infinity;
    for (const p of level.plazas) {
      const d = Math.max(0, Math.hypot(x - p.x, z - p.z) - p.r - L.apron);
      clearance[i] = Math.min(clearance[i], d);
      const dd = Math.hypot(x - p.x, z - p.z) - p.r - L.apron; // the disc clearing is bare dirt too
      if (dd < trailEdge[i]) {
        trailEdge[i] = dd;
        roadY[i] = p.y;
        surface[i] = 0;
      }
      if (d > R) continue;
      h = Math.min(h, p.y - L.terrainBelow + Math.max(0, d - 20) * 0.9);
      pad = Math.max(pad, p.y - 0.05 - d * L.plazaSlope);
      cap = Math.min(cap, p.y - 0.05 + d * L.bankCapSlope);
    }
    const ridge = smax(smax(h, emb, 2), pad, 1);
    let v = ridge;
    if (nearest) {
      // banks: rise beside the trail to a crest, then natural ground (no higher than a gentle climb)
      // sharp hand-over between ridge and bank regions: a blend of the two would be a gentle, climbable slope
      const m = smoothstep((modeNoise(x / L.bankModeScale, z / L.bankModeScale, 2) - L.bankShare) * 25 + 0.5);
      if (m > 0) {
        const { y, d } = nearest;
        // the foot of the bank curves up from the trail's edge into the steep wall (spec §24)
        const d0 = nearest.sg.half + L.bankEdge + L.bankRound;
        const d2 = d0 + L.bankHeight / L.bankSlope + L.bankCrest;
        const berm = y - 0.12 + smin(sramp(d - d0, L.bankRound) * L.bankSlope, L.bankHeight - sramp(d - d2, 2) * 0.7, 2.5);
        const bank = smax(pad, smin(smax(nat, berm, 2.5), y - 0.12 + L.bankHeight + sramp(d - d2, 2) * 0.6, 2.5), 1);
        v = ridge + (bank - ridge) * m;
      }
    }
    // the cap only presses down ground that would rise above it: a smooth min would also sink ground lying
    // just under it, which left a sunken strip along every trail edge (spec §24)
    v = smin(v - sramp(v - cap, 0.05), cut, 1.5);
    // never carve away the ground right under a normal trail (bridge abutments), but past the end of a
    // trail that stops at a pit the ground drops away at once (a ledge there would catch a bridge's planks)
    if (nearest && pitD >= nearest.d && nearest.d <= nearest.sg.w / 2 + 0.3) v = Math.max(v, emb);
    return v;
  };
  const k = Math.round(COARSE / cellSize);
  if (k >= 2) {
    // coarse pass, its nodes on every k-th fine node
    const cc = Math.ceil((cols - 1) / k) + 1;
    const cr = Math.ceil((rows - 1) / k) + 1;
    const ch = new Float32Array(cc * cr);
    const cClear = new Float32Array(cc * cr).fill(1e9);
    const cEdge = new Float32Array(cc * cr).fill(1e9);
    const cRoad = new Float32Array(cc * cr);
    const cSurf = new Uint8Array(cc * cr);
    for (let r = 0; r < cr; r++)
      for (let c = 0; c < cc; c++) ch[r * cc + c] = point(minX + c * COARSE, minZ + r * COARSE, r * cc + c, cClear, cEdge, cRoad, cSurf);
    for (let r = 0; r < rows; r++) {
      const r0 = Math.min(cr - 2, Math.floor(r / k));
      const fz = r / k - r0;
      for (let c = 0; c < cols; c++) {
        const c0 = Math.min(cc - 2, Math.floor(c / k));
        const fx = c / k - c0;
        const j = r0 * cc + c0;
        const near = Math.min(cClear[j], cClear[j + 1], cClear[j + cc], cClear[j + cc + 1]);
        const i = r * cols + c;
        if (near < EXACT_WITHIN) {
          heights[i] = point(minX + c * cellSize, minZ + r * cellSize, i, clearance, trailEdge, roadY, surface);
          continue;
        }
        const lerp2 = (a) => (a[j] * (1 - fx) + a[j + 1] * fx) * (1 - fz) + (a[j + cc] * (1 - fx) + a[j + cc + 1] * fx) * fz;
        heights[i] = lerp2(ch);
        clearance[i] = lerp2(cClear);
      }
    }
  } else {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        heights[i] = point(minX + c * cellSize, minZ + r * cellSize, i, clearance, trailEdge, roadY, surface);
      }
  }
  // soften peaks, ridges and V-shaped valleys away from the trails (the ground next to a trail keeps
  // its exact shape: banks, ridges, aprons and the rule that nothing rises onto a trail)
  for (let pass = 0; pass < L.terrainSmoothPasses; pass++) {
    const src = heights.slice();
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        const w = smoothstep((clearance[i] - L.smoothFrom) / L.smoothRamp);
        if (w <= 0) continue;
        const avg = (src[i] * 4 + src[i - 1] + src[i + 1] + src[i - cols] + src[i + cols] + (src[i - cols - 1] + src[i - cols + 1] + src[i + cols - 1] + src[i + cols + 1]) * 0.5) / 10;
        heights[i] = src[i] + (avg - src[i]) * w;
      }
    }
  }
  return withHeightAt({ minX, minZ, cols, rows, cellSize, heights, clearance, trailEdge, roadY, surface });
}

/** (Re)attach heightAt to terrain data (it is plain arrays when it comes back from a worker). */
export function withHeightAt(t) {
  t.heightAt = (x, z) => sampleGrid(t.heights, t.cols, t.rows, t.minX, t.minZ, t.cellSize, x, z);
  return t;
}

const smoothstep = (t) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * Each grid square is split along the diagonal that follows the ground (the pair of corners closer in
 * height), so steep banks running across the grid do not turn into saw teeth. The mesh, the collider
 * and heightAt all use this same split.
 */
export const diag00 = (h00, h10, h01, h11) => Math.abs(h00 - h11) <= Math.abs(h10 - h01);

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
  if (diag00(h00, h10, h01, h11)) {
    return tx >= tz ? h00 + (h10 - h00) * tx + (h11 - h10) * tz : h00 + (h01 - h00) * tz + (h11 - h01) * tx;
  }
  return tx + tz <= 1 ? h00 + (h10 - h00) * tx + (h01 - h00) * tz : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}

/** Triangle indices over the terrain grid (vertex i = r * cols + c), split as in sampleGrid. */
export function terrainTriangles({ cols, rows, heights: hs }) {
  const out = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let n = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c; // 00
      const b = a + 1; // 10
      const d = a + cols; // 01
      const e = d + 1; // 11
      if (diag00(hs[a], hs[b], hs[d], hs[e])) out.set([a, d, e, a, e, b], n);
      else out.set([a, d, b, b, d, e], n);
      n += 6;
    }
  }
  return out;
}

/** Compact map for the navigator phone (spec §7.5, §13). */
export function toMapData(level) {
  const r1 = (v) => Math.round(v * 10) / 10;
  const dec = (seg) => seg.filter((_, i) => i % 2 === 0 || i === seg.length - 1).map((p) => [r1(p.x), r1(p.z)]);
  return {
    bounds: level.bounds,
    plazas: level.plazas.map(({ index, kind, x, z, r }) => ({ index, kind, x, z, r })),
    routes: level.sections.flatMap((s) =>
      s.routes.map((r) => ({
        width: W,
        segments: r.segments.map(dec),
        icons: r.icons.map(({ type, x, z }) => ({ type, x: r1(x), z: r1(z) })),
      })),
    ),
  };
}
