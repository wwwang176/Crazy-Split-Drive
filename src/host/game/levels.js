import { generateLevel, toMapData } from '../../../shared/level/generate.js';
import { createLevelPhysics } from './levelPhysics.js';
import { createLevelView } from './levelView.js';

/**
 * Build the level for a seed: physics + view behind one interface the host loop uses. pre: the level and
 * terrain already generated (by the loader's worker); otherwise they are generated here.
 */
export function buildLevelFor(R, world, scene, seed, pre = null) {
  const level = pre?.level ?? generateLevel(seed);
  const phys = createLevelPhysics(R, world, level, { terrain: pre?.terrain });
  const view = createLevelView(scene, level, phys);
  return {
    level,
    plazas: phys.plazas,
    finishIndex: phys.finishIndex,
    spawn: phys.spawn,
    plazaAt: phys.plazaAt,
    isFallen: phys.isFallen,
    gripFor: phys.gripFor,
    dragFor: phys.dragFor,
    /** 'mud' | 'ice' | null: what a wheel's ground leaves marks in */
    surfaceOf: (col) => (phys.dragFor(col) > 0 ? 'mud' : phys.gripFor(col) < 1 ? 'ice' : null),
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
