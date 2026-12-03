// Turns a road segment (centreline points with width) into triangle arrays.
// Pure JS: used for the Rapier trimesh collider and the Three.js mesh.
export const ROAD_THICKNESS = 1.4;

function frames(seg) {
  return seg.map((p, i) => {
    const a = seg[Math.max(0, i - 1)];
    const b = seg[Math.min(seg.length - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = tz; // left normal (+x when heading +z)
    const nz = -tx;
    const h = p.w / 2;
    // trails on a hillside lean with it (gx, gz: slope of the relief field), so crossing trails meet flush
    const lean = ((p.gx ?? 0) * nx + (p.gz ?? 0) * nz) * h;
    return {
      L: [p.x + nx * h, p.y + lean, p.z + nz * h],
      R: [p.x - nx * h, p.y - lean, p.z - nz * h],
    };
  });
}

/** Top surface: {positions, uvs, indices}. u across (0 left → 1 right), v = metres / 8. */
export function roadTop(seg) {
  const f = frames(seg);
  const positions = [];
  const uvs = [];
  const indices = [];
  let dist = 0;
  f.forEach((fr, i) => {
    if (i) dist += Math.hypot(seg[i].x - seg[i - 1].x, seg[i].z - seg[i - 1].z);
    positions.push(...fr.L, ...fr.R);
    uvs.push(0, dist / 8, 1, dist / 8);
    if (i) {
      const l0 = (i - 1) * 2;
      const r0 = l0 + 1;
      const l1 = i * 2;
      const r1 = l1 + 1;
      indices.push(l0, r0, l1, r0, r1, l1);
    }
  });
  return { positions, uvs, indices };
}

/** Sides, bottom and end caps of the road slab. */
export function roadSkirt(seg, thickness = ROAD_THICKNESS) {
  const f = frames(seg);
  const positions = [];
  const indices = [];
  const quad = (a, b, c, d) => {
    const i = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const down = (v) => [v[0], v[1] - thickness, v[2]];
  for (let i = 1; i < f.length; i++) {
    const [a, b] = [f[i - 1], f[i]];
    quad(a.L, b.L, down(b.L), down(a.L));
    quad(b.R, a.R, down(a.R), down(b.R));
    quad(down(a.L), down(b.L), down(b.R), down(a.R));
  }
  const s = f[0];
  const e = f[f.length - 1];
  quad(s.R, s.L, down(s.L), down(s.R));
  quad(e.L, e.R, down(e.R), down(e.L));
  return { positions, indices };
}

/** Merge top + skirt for a collider. */
export function roadCollider(seg) {
  const t = roadTop(seg);
  const k = roadSkirt(seg);
  const base = t.positions.length / 3;
  return {
    vertices: new Float32Array([...t.positions, ...k.positions]),
    indices: new Uint32Array([...t.indices, ...k.indices.map((i) => i + base)]),
  };
}

/** How far a surface obstacle (ice, gravel, moguls) runs on past the trail edge, over the ground beside. */
export const APRON = 2.6;

/**
 * A surface laid on the ground either side of a trail, from its edge out APRON metres: draped on
 * heightAt (+ lift), plus the trail's mogul bumps when it has them. {positions, uvs, indices}.
 */
export function apron(seg, heightAt, lift = 0.04) {
  // flat with the trail for the first 0.4 m (the ground there is drawn at road height), then on the ground
  const offs = [0, 0.4, 1.1, 1.85, APRON];
  const steps = offs.length - 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const f = frames(seg);
  for (const side of [1, -1]) {
    let dist = 0;
    seg.forEach((p, i) => {
      if (i) dist += Math.hypot(p.x - seg[i - 1].x, p.z - seg[i - 1].z);
      const edge = side > 0 ? f[i].L : f[i].R;
      const [nx, nz] = [(edge[0] - p.x) / (p.w / 2), (edge[2] - p.z) / (p.w / 2)];
      const base = positions.length / 3;
      for (let k = 0; k <= steps; k++) {
        const o = offs[k];
        const x = edge[0] + nx * o;
        const z = edge[2] + nz * o;
        const y = k <= 1 ? edge[1] + lift : heightAt(x, z) + lift + (p.bump ?? 0) * (1 - (o / APRON) ** 2); // bumps die away at the outer edge
        positions.push(x, y, z);
        uvs.push(k / steps, dist / 8);
      }
      if (i) {
        const prev = base - (steps + 1);
        for (let k = 0; k < steps; k++) {
          const [a, b, c, d] = [prev + k, prev + k + 1, base + k, base + k + 1];
          if (side > 0) indices.push(a, c, b, b, c, d);
          else indices.push(a, b, c, b, d, c);
        }
      }
    });
  }
  return { positions, uvs, indices };
}
