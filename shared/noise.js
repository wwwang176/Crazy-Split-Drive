import { createRng } from './rng.js';

// Seeded 2D value noise + fBm for scenery terrain.
export function createNoise(seed) {
  const rng = createRng(seed ^ 0x9e3779b9);
  const N = 256;
  const perm = rng.shuffle([...Array(N).keys()]);
  const vals = Array.from({ length: N }, () => rng.next() * 2 - 1);
  const h = (x, y) => vals[perm[(perm[x & 255] + y) & 255]];
  const fade = (t) => t * t * (3 - 2 * t);
  function value(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = fade(x - xi);
    const fy = fade(y - yi);
    const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * fx;
    const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * fx;
    return a + (b - a) * fy;
  }
  return function fbm(x, y, octaves = 4) {
    let sum = 0;
    let amp = 1;
    let f = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += value(x * f, y * f) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  };
}
