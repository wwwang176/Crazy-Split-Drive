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
            if (pb && !A.spans.some(([x, y]) => s > x - 30 && s < y + 30)) return { lvl, sec, a, b, s };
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
  expect(pose.s).toBeGreaterThan(last.s - 20);
  expect(pose.s).toBeLessThan(last.s);
});

test('a reset faces the way the car was driving along the trail', () => {
  const { lvl, sec, a, s } = findCrossing();
  const pts = sec.routes[a].segments.flat();
  const fwd = createTracker(lvl);
  for (const q of pts.filter((q) => q.s > s + 10 && q.s < s + 40)) fwd.update(at(q), 0.1);
  const back = createTracker(lvl);
  for (const q of pts.filter((q) => q.s > s + 10 && q.s < s + 40).reverse()) back.update(at(q), 0.1);
  const d = Math.abs(Math.atan2(Math.sin(fwd.pose().yaw - back.pose().yaw), Math.cos(fwd.pose().yaw - back.pose().yaw)));
  expect(d).toBeGreaterThan(Math.PI * 0.8);
});

test('staying on another trail for a while makes it the trail driven', () => {
  const { lvl, sec, a, b, s } = findCrossing();
  const tr = createTracker(lvl);
  for (const q of sec.routes[a].segments.flat().filter((q) => q.s > s - 30 && q.s < s)) tr.update(at(q), 0.1);
  const B = sec.routes[b].segments.flat();
  const mid = B[Math.floor(B.length / 2)];
  for (const q of B.filter((q) => q.s > mid.s && q.s < mid.s + 20)) tr.update(at(q), 0.1);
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
  expect(pose.s).toBeLessThan(s0 - 7);
  expect(pose.s).toBeGreaterThan(s0 - 30);
});

test('on a disc the reset goes to that disc', () => {
  const lvl = generateLevel(5);
  const tr = createTracker(lvl);
  tr.onDisc(1);
  expect(tr.pose()).toBeNull();
  expect(tr.state()).toEqual({ disc: 1 });
});
