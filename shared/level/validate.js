import { LEVEL } from './config.js';
import { buildTerrain } from './generate.js';

/** Geometry rules from spec §7.6. Returns a list of problems (empty = OK). */
export function validateLevel(level, { terrain = true } = {}) {
  const errs = [];
  const err = (m) => errs.push(m);
  const { plazas, sections } = level;
  if (sections.length < LEVEL.sections[0] || sections.length > LEVEL.sections[1]) err(`section count ${sections.length}`);
  if (plazas[0].kind !== 'start' || plazas[plazas.length - 1].kind !== 'finish') err('plaza kinds');
  if (plazas.length !== sections.length + 1) err('plaza count');

  for (const s of sections) {
    const tag = `s${s.index}`;
    if (s.routes.length < 2 || s.routes.length > 3) err(`${tag}: ${s.routes.length} routes`);
    const pIn = plazas[s.index];
    const pOut = plazas[s.index + 1];
    s.routes.forEach((r, ri) => {
      const rt = `${tag}r${ri}`;
      const first = r.segments[0][0];
      const last = r.segments.at(-1).at(-1);
      if (Math.abs(first.z - (pIn.z + pIn.l / 2)) > 0.01 || Math.abs(first.y - pIn.y) > 0.01) err(`${rt}: start not on plaza`);
      if (Math.abs(last.z - (pOut.z - pOut.l / 2)) > 0.01 || Math.abs(last.y - pOut.y) > 0.01) err(`${rt}: end not on plaza`);
      if (Math.abs(first.x - r.x) > 0.01 || Math.abs(last.x - r.x) > 0.01) err(`${rt}: ends not on route line`);
      if (Math.abs(r.x) + r.envelope > pIn.w / 2 || Math.abs(r.x) + r.envelope > pOut.w / 2) err(`${rt}: wider than plaza`);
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
          const dz = p.z - q.z;
          if (!(dz > 0)) err(`${rt}: z not increasing at ${p.z.toFixed(1)}`);
          const run = Math.hypot(p.x - q.x, dz);
          const grade = Math.abs(p.y - q.y) / run;
          const max = p.steep || q.steep ? LEVEL.steepMax : LEVEL.gradeMax;
          if (grade > max + 1e-6) err(`${rt}: grade ${grade.toFixed(3)} at z ${p.z.toFixed(1)}`);
          if (i >= 2) {
            const o = seg[i - 2];
            const R = radius(o, q, p);
            if (R < LEVEL.minRadius) err(`${rt}: radius ${R.toFixed(1)} at z ${p.z.toFixed(1)}`);
          }
        }
      }
    });
    // neighbouring routes must not touch
    for (let a = 0; a < s.routes.length; a++) {
      for (let b = a + 1; b < s.routes.length; b++) {
        const A = s.routes[a];
        const B = s.routes[b];
        const minGap = Math.abs(A.x - B.x) - A.envelope - B.envelope;
        if (minGap < LEVEL.routeClearance) err(`${tag}: routes ${a},${b} too close (${minGap.toFixed(1)})`);
      }
    }
  }
  if (terrain) {
    const t = buildTerrain(level);
    for (const s of sections) {
      for (const r of s.routes) {
        for (const p of r.segments.flat()) {
          if (t.heightAt(p.x, p.z) > p.y - LEVEL.terrainBelow) {
            err(`terrain above road at ${p.x.toFixed(0)},${p.z.toFixed(0)}`);
            break;
          }
        }
      }
    }
  }
  return errs;
}

function radius(a, b, c) {
  const ab = Math.hypot(b.x - a.x, b.z - a.z);
  const bc = Math.hypot(c.x - b.x, c.z - b.z);
  const ca = Math.hypot(a.x - c.x, a.z - c.z);
  const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
  if (cross < 1e-9) return Infinity;
  return (ab * bc * ca) / (2 * cross);
}
