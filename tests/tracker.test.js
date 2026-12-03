import { generateLevel } from '../shared/level/generate.js';
import { createTracker } from '../src/host/game/levelPhysics.js';

// Reset goes back onto the trail the team was last driving (not the nearest trail, not the disc).
const at = (p) => ({ x: p.x, y: p.y + 0.6, z: p.z });

function findCrossing() {
  for (let seed = 1; seed < 60; seed++) {
    const lvl = generateLevel(seed);
    for (const sec of lvl.sections) {
      for (let a = 0; a < sec.routes.length; a++) {
        const A = sec.routes[a];
        for (const s of A.crossings ?? []) {
          const pa = A.segments.flat().find((q) => q.s >= s);
          for (let b = 0; b < sec.routes.length; b++) {
            if (b === a) continue;
            const pb = sec.routes[b].segments.flat().find((q) => Math.hypot(q.x - pa.x, q.z - pa.z) < 1.5);
            // room on both sides of the crossing for the tests' 40 m drives
            if (pb && s > 45 && s < A.length - 45 && !A.spans.some(([x, y]) => s > x - 30 && s < y + 30)) return { lvl, sec, a, b, s };
          }
        }
      }
    }
  }
  throw new Error('no crossing found');
}

test('after a crossing, a reset lands back on the route the car came in on', () => {
  const { lvl, sec, a, s } = findCrossing();
  const tr = createTracker(lvl);
  const pts = sec.routes[a].segments.flat();
  const drive = pts.filter((q) => q.s > s - 40 && q.s < s + 10);
  for (const q of drive) tr.update(at(q), 0.1);
  // off the edge: nothing under the car, tracker keeps the last trail
  const last = drive.at(-1);
  tr.update({ x: last.x + 30, y: last.y - 10, z: last.z + 30 }, 0.1);
  const pose = tr.pose();
  expect(pose.route).toBe(`${sec.index}:${a}`);
  expect(pose.s).toBeCloseTo(last.s, 5); // the last point it was on
});

test('pressing reset again lands in the same spot (it does not creep backwards)', () => {
  const { lvl, sec, a, s } = findCrossing();
  const tr = createTracker(lvl);
  for (const q of sec.routes[a].segments.flat().filter((q) => q.s > s + 5 && q.s < s + 25)) tr.update(at(q), 0.1);
  const first = tr.pose();
  const again = tr.pose();
  tr.update(first.pos, 0.1); // the car sits where it was put
  const third = tr.pose();
  expect(again.s).toBeCloseTo(first.s, 5);
  expect(third.s).toBeCloseTo(first.s, 1);
});

// the trail's own direction (increasing s) at a reset pose
const tangentAt = (pts, s) => {
  const i = Math.max(1, pts.findIndex((q) => q.s >= s));
  return Math.atan2(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
};
const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

test('a reset faces the way the car was driving along the trail', () => {
  const { lvl, sec, a, s } = findCrossing();
  const pts = sec.routes[a].segments.flat();
  const stretch = pts.filter((q) => q.s > s + 10 && q.s < s + 40);
  const fwd = createTracker(lvl);
  for (const q of stretch) fwd.update(at(q), 0.1);
  const back = createTracker(lvl);
  for (const q of [...stretch].reverse()) back.update(at(q), 0.1);
  const pf = fwd.pose();
  const pb = back.pose();
  expect(angle(pf.yaw, tangentAt(pts, pf.s))).toBeLessThan(0.4);
  expect(angle(pb.yaw, tangentAt(pts, pb.s) + Math.PI)).toBeLessThan(0.4);
});

test('sliding backwards before leaving the trail does not turn the reset round', () => {
  const { lvl, sec, a, s } = findCrossing();
  const pts = sec.routes[a].segments.flat();
  const tr = createTracker(lvl);
  const fwd = pts.filter((q) => q.s > s + 10 && q.s < s + 40);
  const yawAt = (i) => tangentAt(pts, fwd[i].s + 0.5);
  fwd.forEach((q, i) => tr.update(at(q), 0.1, yawAt(i), 8)); // driving forward
  // then rolls back a few metres (still pointing forward, speed negative) and goes off the edge
  fwd.slice(-6).reverse().forEach((q, i) => tr.update(at(q), 0.1, yawAt(fwd.length - 1 - i), -2));
  const p = tr.pose();
  expect(angle(p.yaw, tangentAt(pts, p.s))).toBeLessThan(0.4); // still facing forward
});

test('staying on another trail for a while makes it the trail driven', () => {
  const { lvl, sec, a, b, s } = findCrossing();
  const tr = createTracker(lvl);
  for (const q of sec.routes[a].segments.flat().filter((q) => q.s > s - 30 && q.s < s)) tr.update(at(q), 0.1);
  // 20 m of the other trail well clear of the first one (they may cross again somewhere)
  const A = sec.routes[a].segments.flat();
  const B = sec.routes[b].segments.flat();
  const clear = (q) => A.every((r) => Math.hypot(r.x - q.x, r.z - q.z) > 10);
  const from = B.find((p) => p.s > 20 && B.filter((q) => q.s >= p.s && q.s < p.s + 20).every(clear));
  for (const q of B.filter((q) => q.s >= from.s && q.s < from.s + 20)) tr.update(at(q), 0.1);
  expect(tr.state().route).toBe(`${sec.index}:${b}`);
});

test('a reset never lands on an obstacle: it backs up to before the piece', () => {
  const lvl = generateLevel(3, { sections: 1, routes: 2, types: ['seesaw'], piecesPerRoute: 1 });
  const r = lvl.sections[0].routes[0];
  const [s0, s1] = r.spans[0];
  const tr = createTracker(lvl);
  for (const q of r.segments.flat().filter((q) => q.s > s0 - 30 && q.s < (s0 + s1) / 2)) tr.update(at(q), 0.1);
  const pose = tr.pose();
  expect(pose.route).toBe('0:0');
  expect(pose.s).toBeLessThan(s0 - 2); // just before the piece, its nose clear of it
  expect(pose.s).toBeGreaterThan(s0 - 5);
});

test('on a disc the reset goes to that disc', () => {
  const lvl = generateLevel(5);
  const tr = createTracker(lvl);
  tr.onDisc(1);
  expect(tr.pose()).toBeNull();
  expect(tr.state()).toEqual({ disc: 1 });
});
