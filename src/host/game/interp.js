// Render interpolation (spec §17): physics steps at a fixed 60 Hz, the screen draws at its own rate.
// Drawing the latest physics pose made motion stutter (some frames show two steps of movement, some
// none), and the camera followed that stutter. Each frame instead shows a blend between the last two
// physics poses, `alpha` of the way from the previous one to the current one.
export function createInterpolator() {
  const prev = new Map(); // rigid-body handle → { p, q } before the latest step
  let alpha = 1;
  return {
    /** Call just before each physics step (and after teleports, so nothing smears across them). */
    capture(bodies) {
      for (const b of bodies) prev.set(b.handle, { p: b.translation(), q: b.rotation() });
    },
    setAlpha(a) {
      alpha = Math.max(0, Math.min(1, a));
    },
    clear() {
      prev.clear();
    },
    /** Interpolated { p, q } of a body for drawing. */
    pose(b) {
      const p = b.translation();
      const q = b.rotation();
      const o = prev.get(b.handle);
      if (!o) return { p, q };
      const t = alpha;
      // shortest-arc normalised lerp between the two rotations
      const s = o.q.x * q.x + o.q.y * q.y + o.q.z * q.z + o.q.w * q.w < 0 ? -1 : 1;
      const r = {
        x: o.q.x + (q.x * s - o.q.x) * t,
        y: o.q.y + (q.y * s - o.q.y) * t,
        z: o.q.z + (q.z * s - o.q.z) * t,
        w: o.q.w + (q.w * s - o.q.w) * t,
      };
      const n = Math.hypot(r.x, r.y, r.z, r.w) || 1;
      return {
        p: { x: o.p.x + (p.x - o.p.x) * t, y: o.p.y + (p.y - o.p.y) * t, z: o.p.z + (p.z - o.p.z) * t },
        q: { x: r.x / n, y: r.y / n, z: r.z / n, w: r.w / n },
      };
    },
  };
}

/** Heading (rotation about y, 0 = facing +z) of a quaternion. */
export function yawOf(q) {
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
}
