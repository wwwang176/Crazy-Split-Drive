// Levels come from a background worker (spec §21): ask for one with get(seed); prefetch(seed) starts the
// next level while this one is played, so moving on is quick. Without workers it works in place.
import { buildTerrain, generateLevel, withHeightAt } from '../../../shared/level/generate.js';

const inPlace = (seed) => {
  const level = generateLevel(seed);
  return { level, terrain: buildTerrain(level) };
};

export function createLevelLoader() {
  const cache = new Map(); // seed → Promise<{ level, terrain }>
  const waiting = new Map(); // seed → resolve
  let worker = null;
  const fallBack = () => {
    worker?.terminate();
    worker = null;
    for (const [seed, resolve] of waiting) resolve(inPlace(seed));
    waiting.clear();
  };
  try {
    worker = new Worker(new URL('./levelWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const resolve = waiting.get(data.seed);
      waiting.delete(data.seed);
      if (!resolve) return;
      if (data.error) {
        console.warn('level worker failed, building in place', data.error);
        resolve(inPlace(data.seed));
      } else resolve({ level: data.level, terrain: withHeightAt(data.terrain) });
    };
    worker.onerror = (e) => {
      console.warn('level worker unavailable, building in place', e.message);
      fallBack();
    };
  } catch {
    worker = null;
  }
  const compute = (seed) =>
    new Promise((resolve) => {
      if (!worker) return resolve(inPlace(seed));
      waiting.set(seed, resolve);
      worker.postMessage({ seed });
    });
  return {
    get(seed) {
      if (!cache.has(seed)) cache.set(seed, compute(seed));
      return cache.get(seed);
    },
    prefetch(seed) {
      if (Number.isInteger(seed) && !cache.has(seed)) this.get(seed);
    },
    /** Drop every cached level except these seeds. */
    keep(seeds) {
      for (const k of [...cache.keys()]) if (!seeds.includes(k)) cache.delete(k);
    },
  };
}
