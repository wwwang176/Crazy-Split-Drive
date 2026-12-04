import { LEVEL } from './config.js';
import { buildTerrain } from './generate.js';

const DEG = Math.PI / 180;

/** Geometry rules from spec §7.6 / §12 / §13. Returns a list of problems (empty = OK). */
export function validateLevel(level, { terrain = true } = {}) {
  const errs = [];
  const err = (m) => errs.push(m);
  const { plazas, sections } = level;
  if (sections.length < LEVEL.sections[0] || sections.length > LEVEL.sections[1]) err(`section count ${sections.length}`);
  if (plazas[0].kind !== 'start' || plazas.at(-1).kind !== 'finish') err('plaza kinds');
  if (plazas.length !== sections.length + 1) err('plaza count');

  for (const s of sections) {
    const tag = `s${s.index}`;
    const A = plazas[s.from];
    const B = plazas[s.to];
    if (s.routes.length < 2 || s.routes.length > 3) err(`${tag}: ${s.routes.length} routes`);
    s.routes.forEach((r, ri) => {
      const rt = `${tag}r${ri}`;
      const first = r.segments[0][0];
      const last = r.segments.at(-1).at(-1);
      if (Math.hypot(first.x - A.x, first.z - A.z) > 0.01 || Math.abs(first.y - A.y) > 0.01) err(`${rt}: does not start on its disc`);
      if (Math.hypot(last.x - B.x, last.z - B.z) > 0.01 || Math.abs(last.y - B.y) > 0.01) err(`${rt}: does not end on the next disc`);
      if (r.segments.length !== r.breaks.length + 1) err(`${rt}: breaks mismatch`);
      for (const b of r.breaks) {
        const len = b.to - b.from;
        if (b.kind === 'gap' && (len < 4 || len > LEVEL.maxGap)) err(`${rt}: gap ${len.toFixed(1)}`);
      }
      for (const seg of r.segments) {
        for (let i = 0; i < seg.length; i++) {
          const p = seg[i];
          if (p.w < LEVEL.minWidth) err(`${rt}: width ${p.w}`);
          if (i === 0) continue;
          const q = seg[i - 1];
          const run = Math.hypot(p.x - q.x, p.z - q.z);
          if (run < 0.05 || run > LEVEL.sample * 1.6) err(`${rt}: sample spacing ${run.toFixed(2)} at s ${p.s.toFixed(0)}`);
          const grade = Math.abs(p.y - q.y) / Math.max(run, 0.05);
          const max = p.steep || q.steep ? LEVEL.steepMax : LEVEL.gradeMax;
          if (grade > max + 1e-6) err(`${rt}: grade ${grade.toFixed(3)} at s ${p.s.toFixed(0)}`);
          if (i >= 2 && i < seg.length - 1) {
            const R = radius(seg[i - 2], q, p);
            const lim = seg[i - 2].tight && q.tight && p.tight ? LEVEL.tightRadius : LEVEL.minRadius;
            if (R < lim) err(`${rt}: radius ${R.toFixed(1)} at s ${p.s.toFixed(0)}`);
          }
        }
      }
    });
    crossingRules(s, A, B, err, tag);
  }
  sectionSeparation(level, err);

  if (terrain) {
    const t = buildTerrain(level);
    outer: for (const s of sections) {
      for (const r of s.routes) {
        for (let si = 0; si < r.segments.length; si++) {
          const seg = r.segments[si];
          for (let i = 0; i < seg.length; i++) {
            const p = seg[i];
            const h = t.heightAt(p.x, p.z);
            // the very end of a trail at a pit is the lip of the drop: the ground sampled there takes in the pit
            const lip = (i === 0 && si > 0) || (i === seg.length - 1 && si < r.segments.length - 1);
            if (h > p.y - 0.02) {
              err(`terrain above trail at ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
              break outer;
            }
            // banks must not creep onto the trail's width either
            const nb = seg[i + 1] ?? seg[i - 1];
            if (nb && !p.deck) {
              const L = Math.hypot(nb.x - p.x, nb.z - p.z) || 1;
              const [nx, nz] = [(nb.z - p.z) / L, -(nb.x - p.x) / L];
              const lean = ((p.gx ?? 0) * nx + (p.gz ?? 0) * nz) * (p.w / 2); // trails lean with the hillside
              for (const side of [-1, 1]) {
                const he = t.heightAt(p.x + nx * side * (p.w / 2), p.z + nz * side * (p.w / 2));
                if (he > p.y + side * lean + 0.15) {
                  err(`terrain on the trail edge at ${p.x.toFixed(0)},${p.z.toFixed(0)} (+${(he - p.y).toFixed(2)})`);
                  break outer;
                }
              }
            }
            // the middle of a bridge: more than 6 m from either end (its abutments stand on raised ground)
            const midBridge = p.carve && seg.every((q) => Math.abs(q.s - p.s) > 6 || q.carve) && seg.some((q) => q.carve && q.s < p.s - 6) && seg.some((q) => q.carve && q.s > p.s + 6);
            if (midBridge && h > p.y - 4) {
              err(`no valley under bridge at ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
              break outer;
            }
            if (!p.deck && !lip && h < p.y - 0.8) {
              err(`trail not on its ridge at ${p.x.toFixed(0)},${p.z.toFixed(0)} (${(p.y - h).toFixed(2)})`);
              break outer;
            }
          }
        }
      }
    }
  }
  return errs;
}

/** Wherever two trails of a section touch (away from the discs) it must be a clean crossing. */
function crossingRules(s, A, B, err, tag) {
  const hub = (p) => Math.hypot(p.x - A.x, p.z - A.z) < LEVEL.hubRadius || Math.hypot(p.x - B.x, p.z - B.z) < LEVEL.hubRadius;
  const half = (p) => Math.max(p.w / 2, p.env ?? 0);
  const routes = s.routes.map((r) => r.segments.flat());
  const tangent = (pts, i) => {
    const a = pts[Math.max(0, i - 2)];
    const b = pts[Math.min(pts.length - 1, i + 2)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.x - a.x) / L, (b.z - a.z) / L];
  };
  for (let a = 0; a < routes.length; a++) {
    for (let b = a; b < routes.length; b++) {
      const P = routes[a];
      const Q = routes[b];
      const clusters = new Map();
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        if (hub(p)) continue;
        for (let j = a === b ? i + 1 : 0; j < Q.length; j++) {
          const q = Q[j];
          if (a === b && Math.abs(q.s - p.s) < 45) continue;
          if (Math.abs(q.x - p.x) > 20 || Math.abs(q.z - p.z) > 20 || hub(q)) continue;
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          if (d > half(p) + half(q) + LEVEL.crossClear) continue;
          const k = Math.round(p.s / 30);
          if (!clusters.has(k)) clusters.set(k, []);
          clusters.get(k).push([i, j, d]);
        }
      }
      for (const list of clusters.values()) {
        const [i, j] = list.reduce((m, c) => (c[2] < m[2] ? c : m));
        const p = P[i];
        const q = Q[j];
        const where = `${tag} routes ${a}/${b} at ${p.x.toFixed(0)},${p.z.toFixed(0)}`;
        if (list.some(([x, y]) => P[x].piece || Q[y].piece || P[x].env || Q[y].env)) return err(`${where}: touches an obstacle`);
        const [ax, az] = tangent(P, i);
        const [bx, bz] = tangent(Q, j);
        if (Math.acos(Math.min(1, Math.abs(ax * bx + az * bz))) < LEVEL.crossMinDeg * DEG - 1e-6) return err(`${where}: shallow crossing`);
        // the closest samples can sit a few metres apart on sloping ground: allow the grade over that gap
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (Math.abs(p.y - q.y) > 0.25 + (LEVEL.gradeMax + 0.05) * d) return err(`${where}: crossing heights differ (${p.y.toFixed(2)} vs ${q.y.toFixed(2)} at ${d.toFixed(1)} m)`);
      }
    }
  }
}

/** Trails of different sections never meet, except near the disc they share. */
function sectionSeparation(level, err) {
  const { sections, plazas } = level;
  for (let a = 0; a < sections.length; a++) {
    for (let b = a + 1; b < sections.length; b++) {
      const shared = b === a + 1 ? plazas[sections[b].from] : null;
      const P = sections[a].routes.flatMap((r) => r.segments.flat());
      const Q = sections[b].routes.flatMap((r) => r.segments.flat());
      for (const p of P) {
        // near the shared disc plain trails may meet, but obstacles still keep clear of the other section
        const pShared = shared && Math.hypot(p.x - shared.x, p.z - shared.z) < LEVEL.sharedDiscFree;
        for (const q of Q) {
          if (Math.abs(q.x - p.x) > 25 || Math.abs(q.z - p.z) > 25) continue;
          const qShared = shared && Math.hypot(q.x - shared.x, q.z - shared.z) < LEVEL.sharedDiscFree;
          if ((pShared || qShared) && !p.piece && !q.piece) continue;
          if (Math.hypot(q.x - p.x, q.z - p.z) < Math.max(p.w / 2, p.env ?? 0) + Math.max(q.w / 2, q.env ?? 0) + 2) {
            return err(`sections ${a}/${b} touch at ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
          }
        }
      }
    }
  }
}

function radius(a, b, c) {
  const ab = Math.hypot(b.x - a.x, b.z - a.z);
  const bc = Math.hypot(c.x - b.x, c.z - b.z);
  const ca = Math.hypot(a.x - c.x, a.z - c.z);
  const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  if (cross < 1e-9) return Infinity;
  return (ab * bc * ca) / (2 * cross);
}
