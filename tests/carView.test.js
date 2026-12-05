import * as THREE from 'three';
import { createCarView } from '../src/host/game/carView.js';

// Two parts with faces in the same plane, facing the same way, flicker (z-fighting): the depth test
// can't tell which is in front. The truck's chassis bottom and its sill once shared y = -0.35.
test('no two parts of the truck model share a face plane where they overlap', () => {
  const scene = new THREE.Scene();
  const view = createCarView(scene);
  view.park(0, 0, 0, 0);
  scene.updateMatrixWorld(true);

  const meshes = [];
  view.group.traverse((o) => o.isMesh && meshes.push(o));
  const tris = meshes.map((m) => {
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const p = g.attributes.position;
    const out = [];
    for (let i = 0; i < p.count; i += 3) {
      const t = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k).applyMatrix4(m.matrixWorld));
      const n = new THREE.Vector3().subVectors(t[1], t[0]).cross(new THREE.Vector3().subVectors(t[2], t[0]));
      if (n.length() < 1e-9) continue;
      n.normalize();
      out.push({ t, n, d: n.dot(t[0]) });
    }
    return out;
  });

  // does a sample point inside triangle a fall strictly inside triangle b (both flattened onto a's plane)?
  const overlaps = (a, b) => {
    const u = new THREE.Vector3().crossVectors(a.n, Math.abs(a.n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
    const w = new THREE.Vector3().crossVectors(a.n, u);
    const flat = (tri) => tri.t.map((p) => [p.dot(u), p.dot(w)]);
    const [A, B] = [flat(a), flat(b)];
    const inside = (q) => {
      let s = 0;
      for (let i = 0; i < 3; i++) {
        const [[x1, y1], [x2, y2]] = [B[i], B[(i + 1) % 3]];
        const c = (x2 - x1) * (q[1] - y1) - (y2 - y1) * (q[0] - x1);
        s += c > 1e-9 ? 1 : c < -1e-9 ? -1 : 0;
      }
      return Math.abs(s) === 3;
    };
    const N = 12;
    for (let i = 1; i < N; i++)
      for (let j = 1; j < N - i; j++) if (inside([0, 1].map((k) => (A[0][k] * i + A[1][k] * j + A[2][k] * (N - i - j)) / N))) return true;
    return false;
  };

  const clashes = [];
  for (let i = 0; i < meshes.length; i++)
    for (let j = i + 1; j < meshes.length; j++)
      for (const a of tris[i])
        for (const b of tris[j])
          if (a.n.dot(b.n) > 0.9999 && Math.abs(a.d - b.d) < 0.002 && (overlaps(a, b) || overlaps(b, a))) clashes.push([i, j]);
  expect(clashes).toEqual([]);
});
