// Background thread: generates a level and its terrain (the slow, pure part) so the projector never
// freezes while a level is built. The physics and the meshes are made on the main thread from this.
import { buildTerrain, generateLevel } from '../../../shared/level/generate.js';
import { terrainTiles } from './terrainTiles.js';

self.onmessage = ({ data: { seed, opts } }) => {
  try {
    const level = generateLevel(seed, opts ?? {});
    const terrain = buildTerrain(level);
    delete terrain.heightAt; // a function: re-attached on the main thread
    terrain.tiles = terrainTiles(terrain);
    const buffers = [terrain.heights, terrain.clearance, terrain.trailEdge, terrain.roadY, terrain.surface].map((a) => a.buffer);
    for (const tl of terrain.tiles) buffers.push(tl.tris.buffer, tl.zone.buffer);
    self.postMessage({ seed, level, terrain }, buffers);
  } catch (e) {
    self.postMessage({ seed, error: String(e?.stack ?? e) });
  }
};
