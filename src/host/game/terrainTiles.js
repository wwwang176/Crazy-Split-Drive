// The terrain grid cut into square tiles (pure JS: used by the physics and the view). Each tile picks its
// own detail: the full grid near the trails and discs, where the banks and ridges have their shape, every
// 2nd or 4th grid point further out where the ground is smooth. The view draws a tile only when the
// camera can see it.
import { diag00 } from '../../../shared/level/generate.js';
import { APRON } from './roadGeometry.js';

export const TILE = 64; // m
// grid step (m) by how close the tile comes to a trail edge / disc apron
const DETAIL = [
  [20, 1],
  [60, 2],
  [Infinity, 4],
];
export const ZONE = { ground: 0, gravel: 1, ice: 2 };

/**
 * [{ c0, r0, c1, r1, step, cs, rs, tris, zone }]: cs / rs the grid columns / rows the tile samples, tris
 * vertex triples as grid indices, zone per triangle (ZONE: gravel and ice reach APRON past the trail edge).
 */
export function terrainTiles(t) {
  const n = Math.round(TILE / t.cellSize);
  const tiles = [];
  for (let r0 = 0; r0 < t.rows - 1; r0 += n)
    for (let c0 = 0; c0 < t.cols - 1; c0 += n) {
      const r1 = Math.min(t.rows - 1, r0 + n);
      const c1 = Math.min(t.cols - 1, c0 + n);
      let near = Infinity;
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) near = Math.min(near, t.clearance[r * t.cols + c]);
      const step = Math.max(1, Math.round(DETAIL.find(([d]) => near < d)[1] / t.cellSize));
      tiles.push(tile(t, c0, r0, c1, r1, step));
    }
  return tiles;
}

const samples = (a, b, step) => {
  const out = [];
  for (let v = a; v < b; v += step) out.push(v);
  out.push(b);
  return out;
};

const zoneOf = (t, i) => (t.trailEdge[i] <= APRON ? t.surface[i] : 0);

function tile(t, c0, r0, c1, r1, step) {
  const cs = samples(c0, c1, step);
  const rs = samples(r0, r1, step);
  const h = t.heights;
  const tris = [];
  const zone = [];
  const push = (a, b, c) => {
    tris.push(a, b, c);
    const za = zoneOf(t, a);
    const zb = zoneOf(t, b);
    const zc = zoneOf(t, c);
    zone.push(za && (za === zb || za === zc) ? za : zb && zb === zc ? zb : 0);
  };
  for (let y = 0; y < rs.length - 1; y++)
    for (let x = 0; x < cs.length - 1; x++) {
      const a = rs[y] * t.cols + cs[x]; // 00
      const b = rs[y] * t.cols + cs[x + 1]; // 10
      const d = rs[y + 1] * t.cols + cs[x]; // 01
      const e = rs[y + 1] * t.cols + cs[x + 1]; // 11
      if (diag00(h[a], h[b], h[d], h[e])) {
        push(a, d, e);
        push(a, e, b);
      } else {
        push(a, d, b);
        push(b, d, e);
      }
    }
  return { c0, r0, c1, r1, step, cs, rs, tris: Uint32Array.from(tris), zone: Uint8Array.from(zone) };
}

/**
 * The tiles' triangles of the zones asked for as one compact mesh over the grid: {vertices, indices}
 * (heights from `heights`, default the terrain's own).
 */
export function zoneMesh(t, tiles, zones, heights = t.heights) {
  const map = new Int32Array(t.cols * t.rows).fill(-1);
  const verts = [];
  const idx = [];
  for (const tl of tiles)
    for (let k = 0; k < tl.zone.length; k++) {
      if (!zones.includes(tl.zone[k])) continue;
      for (let j = 0; j < 3; j++) {
        const g = tl.tris[k * 3 + j];
        if (map[g] < 0) {
          map[g] = verts.length / 3;
          verts.push(t.minX + (g % t.cols) * t.cellSize, heights[g], t.minZ + Math.floor(g / t.cols) * t.cellSize);
        }
        idx.push(map[g]);
      }
    }
  return { vertices: new Float32Array(verts), indices: new Uint32Array(idx) };
}
