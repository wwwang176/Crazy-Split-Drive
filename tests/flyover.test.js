import { FLY, flyoverPose, planFlyover } from '../src/host/game/flyover.js';
import { chasePose } from '../src/host/game/scene.js';

// Spec §34: the opening flyover. Circle the finish from high up at 70°, glide to the truck, hand over to
// the chase camera; every change of the camera eased, nothing jumps.
const finish = { x: 40, y: 3, z: 230 };
const chase = chasePose({ x: 0, y: 1.1, z: 0 }, 0.4);
const len = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

// the flight sampled at 60 fps: positions, and how much the velocity changes from one frame to the next
function fly(plan) {
  const h = 1 / 60;
  const frames = [];
  for (let t = 0; t < plan.total + h; t += h) frames.push(flyoverPose(plan, t));
  let jerk = 0;
  let jerkLook = 0;
  for (let k = 2; k < frames.length; k++) {
    const [a, b, c] = [frames[k - 2], frames[k - 1], frames[k]];
    jerk = Math.max(jerk, len(sub(c.pos, b.pos), sub(b.pos, a.pos)) / h); // m/s gained or lost in a frame
    jerkLook = Math.max(jerkLook, len(sub(c.look, b.look), sub(b.look, a.look)) / h);
  }
  return { frames, jerk, jerkLook };
}

test('it opens high over the finish, looking down at 70°, and takes 3 s circling plus 5 s gliding', () => {
  const plan = planFlyover(finish, chase);
  const p = flyoverPose(plan, 0);
  expect(p.look).toEqual(finish);
  const d = sub(p.pos, p.look);
  expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(FLY.dist, 6);
  expect((Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180) / Math.PI).toBeCloseTo(70, 6);
  expect(plan.total).toBe(8);
  // still circling the finish at 2.9 s
  expect(flyoverPose(plan, 2.9).look).toEqual(finish);
});

test('the circling stops on the side the chase camera will be, so the glide does not turn', () => {
  const plan = planFlyover(finish, chase);
  const p = flyoverPose(plan, FLY.orbitS);
  const a = sub(p.pos, p.look);
  const b = sub(chase.pos, chase.look);
  expect(Math.atan2(a.x, a.z)).toBeCloseTo(Math.atan2(b.x, b.z), 6);
});

test('it ends exactly on the chase camera behind the truck', () => {
  const plan = planFlyover(finish, chase);
  const end = flyoverPose(plan, plan.total);
  expect(end.done).toBe(true);
  expect(end.pos).toEqual(chase.pos);
  expect(end.look).toEqual(chase.look);
  const before = flyoverPose(plan, plan.total - 1 / 60);
  expect(before.done).toBe(false);
  expect(len(before.pos, chase.pos)).toBeLessThan(0.05);
  expect(len(before.look, chase.look)).toBeLessThan(0.05);
});

test('every change is eased: the camera and where it looks never jump or jolt from one frame to the next', () => {
  const { frames, jerk, jerkLook } = fly(planFlyover(finish, chase));
  for (let k = 1; k < frames.length; k++) expect(len(frames[k].pos, frames[k - 1].pos)).toBeLessThan(1.5); // < 90 m/s
  expect(jerk).toBeLessThan(2); // m/s per frame, even where circling hands over to gliding
  expect(jerkLook).toBeLessThan(2);
});

test('over a hill on the way the whole high part rises, still one smooth path', () => {
  const hill = (x, z) => 60 * Math.exp(-((x - 20) ** 2 + (z - 120) ** 2) / 1500); // 60 m high, halfway
  const plan = planFlyover(finish, chase, hill);
  expect(plan.lift).toBeGreaterThan(0);
  const { frames, jerk } = fly(plan);
  for (const f of frames.slice(0, -20)) expect(f.pos.y).toBeGreaterThan(hill(f.pos.x, f.pos.z) + FLY.clearance - 0.01);
  expect(jerk).toBeLessThan(2);
});
