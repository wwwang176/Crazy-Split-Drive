// The opening flyover (spec §34): before the role cards, the camera looks down on the finish from high up
// at 70°, circles it, then glides over to the truck on the start disc and settles into the chase camera.
// Every part eases in and out of the next: no jumps, no sudden turns. Pure: a plan in, a camera pose for
// any time out; main.js drives the clock.

export const FLY = {
  pitch: (70 * Math.PI) / 180, // looking down this steeply at the finish
  dist: 55, // m from the finish to the camera while circling
  orbitS: 3, // s of circling
  sweep: Math.PI * 0.6, // rad turned while circling
  panS: 5, // s for the glide to the truck
  clearance: 6, // m: on the way the camera stays at least this far over the ground under it
};

const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });

/**
 * finish: {x, y, z} the point to circle; chase: {pos, look} the chase camera's pose behind the truck at the
 * start, where the flight ends; heightAt(x, z): the ground (optional, to fly over hills).
 */
export function planFlyover(finish, chase, heightAt = null) {
  // end the circling with the camera on the side it will be on behind the truck, so the glide only moves
  // and descends, never spins
  const endAz = Math.atan2(chase.pos.x - chase.look.x, chase.pos.z - chase.look.z);
  const plan = { finish, chase, endAz, lift: 0, total: FLY.orbitS + FLY.panS };
  if (heightAt) {
    // a hill on the way: lift the whole high part of the flight by enough, fading out as it comes down,
    // so the path stays one smooth curve
    for (let k = 0; k <= 240; k++) {
      const b = base(plan, FLY.orbitS + (k / 240) * FLY.panS);
      const high = 1 - b.d;
      if (high < 0.05) continue; // right behind the truck: the chase pose itself
      const need = heightAt(b.pos.x, b.pos.z) + FLY.clearance - b.pos.y;
      plan.lift = Math.max(plan.lift, need / high);
    }
  }
  return plan;
}

// the flight without the lift: the pose, and d, how far it has come down (0 high up .. 1 at the truck)
function base(plan, t) {
  const { finish, chase, endAz } = plan;
  const R = FLY.dist * Math.cos(FLY.pitch);
  const H = FLY.dist * Math.sin(FLY.pitch);
  const orbitAt = (az) => ({ x: Math.sin(az) * R, y: H, z: Math.cos(az) * R });
  let look;
  let off;
  let d = 0;
  if (t < FLY.orbitS) {
    // circling, slowing to a stop where the glide starts
    const turned = Math.sin(((Math.max(0, t) / FLY.orbitS) * Math.PI) / 2); // 0..1
    look = { ...finish };
    off = orbitAt(endAz - FLY.sweep * (1 - turned));
  } else {
    const s = ss(0, 1, (t - FLY.orbitS) / FLY.panS); // along the way: from a stop, to a stop
    d = ss(0.45, 1, s); // coming down: stays high until past halfway
    const o1 = { x: chase.pos.x - chase.look.x, y: chase.pos.y - chase.look.y, z: chase.pos.z - chase.look.z };
    look = mix(finish, chase.look, s);
    off = mix(orbitAt(endAz), o1, d);
  }
  return { pos: { x: look.x + off.x, y: look.y + off.y, z: look.z + off.z }, look, d };
}

/** The camera at t seconds into the flight: {pos, look, done}. */
export function flyoverPose(plan, t) {
  if (t >= plan.total) return { pos: { ...plan.chase.pos }, look: { ...plan.chase.look }, done: true };
  const b = base(plan, t);
  b.pos.y += plan.lift * (1 - b.d);
  return { pos: b.pos, look: b.look, done: false };
}
