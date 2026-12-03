import { generateLevel, toMapData } from '../../../shared/level/generate.js';
import { createLevelPhysics } from './levelPhysics.js';
import { createLevelView } from './levelView.js';

/** Build the level for a seed: physics + view behind one interface the host loop uses. */
export function buildLevelFor(R, world, scene, seed) {
  const level = generateLevel(seed);
  const phys = createLevelPhysics(R, world, level);
  const view = createLevelView(scene, level, phys);
  return {
    level,
    plazas: phys.plazas,
    finishIndex: phys.finishIndex,
    spawn: phys.spawn,
    plazaAt: phys.plazaAt,
    isFallen: phys.isFallen,
    gripFor: phys.gripFor,
    update: (dt, car) => phys.update(dt, car),
    track: (pos, dt, heading, speed) => phys.track(pos, dt, heading, speed),
    resetPose: (cp) => phys.resetPose(cp),
    syncView: (pose) => view.sync(pose),
    bodies: () => phys.objects.flatMap((o) => (o.body ? [o.body] : o.bodies ?? [])),
    mapData: toMapData(level),
    terrain: phys.terrain,
    objects: phys.objects,
    dispose: () => view.dispose(),
  };
}
