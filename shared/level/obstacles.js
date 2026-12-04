import { LEVEL } from './config.js';

// Obstacle pieces (spec §7.4). Each build() returns geometry in piece-local coordinates:
// z runs 0..length along the route, x is lateral offset from the route line, y is height
// above the route's base. Every piece starts and ends at x=0, y=0 with normal road width.
// segments: continuous road runs; a gap between two segments is a jump.
// objects: moving / special things the host builds (gate, sweeper, ...).

const W = LEVEL.roadW;
/** Pile trap layout: 9 columns of 1.3 m piles, 0.25 m apart: across the 8 m trail and on past its dirt edges. */
export const PILE = { cols: 9, pitch: 1.55, half: 0.65 };
const S = LEVEL.sample;
/** Boost pad: length along the trail, the shove (m/s) along the trail, and the speed it never pushes past. */
/** Shuttle deck: width, length along the trail, gap to the trail end when docked, mean speed (m/s), stop at each side (s). */
export const FERRY = { w: 5.2, deck: 6.5, gap: 0.1, speed: 2.4, dwell: 1 };
/** Narrow bridge S: radius of its arcs (m) and how far each first/last arc turns (degrees). */
export const BRIDGE = { radius: [8, 9.5], turn: [28, 36] };
/** Elevator and seesaw run on their own clock (spec §26): stop at each end (s), move between (s). */
export const ELEVATOR = { dwell: 1, travel: 3 };
export const SEESAW = { dwell: 2, travel: 1.5 };
export const BOOST = { padLen: 4, kick: 14, maxSpeed: 24 };
export const smooth = (t) => t * t * (3 - 2 * t);

/** Sample z0..z1 (inclusive) every ≤ S metres; fn(t, z) → partial point. */
export function run(z0, z1, fn) {
  const n = Math.max(1, Math.ceil((z1 - z0) / S));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const z = z0 + (z1 - z0) * t;
    pts.push({ z, x: 0, y: 0, w: W, ...fn(t, z) });
  }
  return pts;
}

const straight = (z0, z1, y = 0, extra = {}) => run(z0, z1, () => ({ y, ...extra }));
/** Bend that leaves and returns to x=0: x = A(1−cos 2πt)/2. Peak curvature A·2π²/L². */
const bendAmp = (L, want) => Math.min(want, (L * L) / (2 * Math.PI * Math.PI * (LEVEL.minRadius + 2)));

export function minRadius(pts) {
  let m = Infinity;
  for (let i = 2; i < pts.length; i++) {
    const [a, b, c] = [pts[i - 2], pts[i - 1], pts[i]];
    const ab = Math.hypot(b.x - a.x, b.z - a.z);
    const bc = Math.hypot(c.x - b.x, c.z - b.z);
    const ca = Math.hypot(a.x - c.x, a.z - c.z);
    const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    if (cross > 1e-9) m = Math.min(m, (ab * bc * ca) / (2 * cross));
  }
  return m;
}

/** Shrink amplitude until the sampled curve keeps the minimum turning radius (with margin). */
function fitAmp(make, A) {
  const target = LEVEL.minRadius + 2;
  for (let k = 0; k < 8; k++) {
    const R = minRadius(make(A));
    if (R >= target) return A;
    A *= Math.max(0.5, (R / target) * 0.97);
  }
  return A;
}

export const OBSTACLES = {
  narrowBridge: {
    // an S of four arcs on a tight radius (spec §25): left, right across, back, so the team has to
    // steer the whole way over a deck about twice the truck's width
    params: (rng, ext) => ({
      width: ext === 'min' ? 4.2 : ext === 'max' ? 5.2 : rng.range(4.2, 5.2),
      radius: ext === 'max' ? BRIDGE.radius[0] : ext === 'min' ? BRIDGE.radius[1] : rng.range(...BRIDGE.radius),
      turn: ext === 'max' ? BRIDGE.turn[1] : ext === 'min' ? BRIDGE.turn[0] : rng.range(...BRIDGE.turn),
      side: rng.chance(0.5) ? 1 : -1,
      bend: 1, // 0 on a curve of the trail: the deck just follows the curve (same length, no S)
    }),
    build({ width, radius: R, turn, side, bend }) {
      const taper = 4;
      // arcs turn +θ, −(θ+φ), +(θ+φ), −θ: one lobe each side, crossing the centre line at −φ in the
      // middle, where cos φ = 2 cos θ − 1 brings it back to x = 0 at the halfway point
      const th = (turn * Math.PI) / 180;
      const ph = Math.acos(2 * Math.cos(th) - 1);
      const S4 = [[R * th, side], [R * (th + ph), -side], [R * (th + ph), side], [R * th, -side]];
      const arcs = bend ? S4.map(([len, sd]) => [len, sd / R]) : [[S4.reduce((n, [len]) => n + len, 0), 0]];
      // a point every ≤ 2 m of road, placed exactly on its arc (so the S closes back on x = 0)
      const total = arcs.reduce((n, [len]) => n + len, 0);
      const keep = Math.ceil(total / S);
      const mid = [];
      let [x, z, h] = [0, taper, 0];
      let [ai, into] = [0, 0];
      for (let j = 1; j <= keep; j++) {
        let left = total / keep;
        while (left > 1e-9) {
          const [len, k] = arcs[ai];
          const ds = Math.min(left, len - into);
          const h1 = h + k * ds;
          [x, z] = k ? [x + (Math.cos(h) - Math.cos(h1)) / k, z + (Math.sin(h1) - Math.sin(h)) / k] : [x + Math.sin(h) * ds, z + Math.cos(h) * ds];
          [h, into, left] = [h1, into + ds, left - ds];
          if (into >= len - 1e-9 && ai < arcs.length - 1) [ai, into] = [ai + 1, 0];
        }
        mid.push({ x: j === keep ? 0 : x, z, y: 0, w: width, tight: true });
      }
      const end = z;
      const peak = Math.max(...mid.map((q) => Math.abs(q.x)));
      return {
        length: end + taper,
        segments: [
          [
            ...run(0, taper, (t) => ({ w: W + (width - W) * smooth(t) })).slice(0, -1),
            { z: taper, x: 0, y: 0, w: width, tight: true },
            ...mid.slice(0, -1),
            ...run(end, end + taper, (t) => ({ w: width + (W - width) * smooth(t), ...(t === 0 ? { tight: true } : {}) })),
          ],
        ],
        objects: [],
        envelope: W / 2 + peak,
      };
    },
  },

  sCurve: {
    params: (rng, ext) => ({
      length: ext === 'min' ? 30 : ext === 'max' ? 45 : rng.range(30, 45),
      periods: ext === 'max' ? 1.5 : ext === 'min' ? 1 : rng.pick([1, 1.5]),
      amp: ext === 'max' ? 8 : ext === 'min' ? 5 : rng.range(5, 8),
    }),
    build({ length: L, periods, amp }) {
      const k = (2 * Math.PI * periods) / L;
      // windowed so it starts and ends straight
      const make = (A) =>
        run(0, L, (t, z) => {
          const env = Math.min(1, t * 6, (1 - t) * 6);
          return { x: A * Math.sin(k * z) * smooth(env) };
        });
      const A = fitAmp(make, amp);
      return { length: L, segments: [make(A)], objects: [], envelope: W / 2 + A };
    },
  },

  jump: {
    params: (rng, ext) => ({
      rise: ext === 'max' ? 2.6 : ext === 'min' ? 2 : rng.range(2, 2.6),
      gap: ext === 'max' ? 9 : ext === 'min' ? 6 : rng.range(6, 9),
    }),
    build({ rise, gap }) {
      const up = 18; // y = rise·t² → launches at ~16° (slope 2·rise/up)
      const drop = 1;
      const land = 6;
      const yLand = rise - drop;
      const down = (1.5 * yLand) / 0.12;
      const z1 = up;
      const z2 = up + gap;
      const z3 = z2 + land;
      const z4 = z3 + down;
      return {
        length: z4,
        segments: [
          run(0, z1, (t) => ({ y: rise * t * t, steep: true })),
          [...straight(z2, z3, yLand, { steep: true }).slice(0, -1), ...run(z3, z4, (t) => ({ y: yLand * (1 - smooth(t)) }))],
        ],
        objects: [],
        gaps: [gap],
        envelope: W / 2,
        iconAt: up,
      };
    },
  },

  steepSlope: {
    // a short, high hump with a long stretch at one steep grade (spec §23): too high to coast over and too
    // steep for 3rd gear to hold, so the team has to drop to 2nd or 1st (six gears, spec §32)
    params: (rng, ext) => ({
      // 45-50%: 3rd gear cannot hold it; 1st and 2nd climb it from about 2 m/s at the foot (from a dead stop
      // the engine is too weak at idle: roll back a little and take a run at it)
      height: ext === 'max' ? 6.5 : ext === 'min' ? 5.5 : rng.range(5.5, 6.5),
      grade: ext === 'max' ? 0.5 : ext === 'min' ? 0.45 : rng.range(0.45, 0.5),
    }),
    build({ height: H, grade: g }) {
      const ease = 3; // m of rounding at the foot and the crest
      const up = H / g + ease;
      const top = 3; // crest
      const gd = 0.5; // the way down
      const down = H / gd + ease;
      // height along a ramp of length L at grade k: eased in over `ease`, straight, eased out over `ease`
      const ramp = (z, L, k) => {
        if (z < ease) return (k * z * z) / (2 * ease);
        if (z > L - ease) return k * (L - ease) - (k * (L - z) * (L - z)) / (2 * ease);
        return k * (z - ease / 2);
      };
      return {
        length: up + top + down,
        segments: [
          [
            ...run(0, up, (t, z) => ({ y: ramp(z, up, g), steep: true })).slice(0, -1),
            ...straight(up, up + top, H).slice(0, -1),
            ...run(up + top, up + top + down, (t, z) => ({ y: H - ramp(z - up - top, down, gd), steep: true })),
          ],
        ],
        objects: [],
        envelope: W / 2,
        iconAt: up / 2,
      };
    },
  },

  timedGate: {
    params: (rng, ext) => ({
      period: ext === 'min' ? 4 : ext === 'max' ? 7 : rng.range(4, 7),
      phase: rng.next(),
    }),
    build({ period, phase }) {
      const L = 12; // timed gate
      return {
        length: L,
        segments: [straight(0, L)],
        // the bar reaches past the dirt edges into the ground beside: no way round its ends
        objects: [{ kind: 'gate', z: L / 2, x: 0, y: 0, w: W + 5, period, phase, openFrac: 0.45 }],
        envelope: W / 2 + 0.5,
      };
    },
  },

  sweeper: {
    params: (rng, ext) => ({
      flip: rng.chance(0.5) ? 1 : -1,
      bars: ext === 'max' ? 3 : ext === 'min' ? 1 : rng.int(1, 3),
      period: ext === 'min' ? 3 : ext === 'max' ? 5 : rng.range(3, 5),
      phase: rng.next(),
    }),
    build({ bars, period, phase, flip }) {
      const w = 12; // bars sweep one half (+0.5 m over the middle) → the other half is a ≥3.7 m lane
      const L = 12 + bars * 16;
      return {
        length: L,
        segments: [
          [
            ...run(0, 4, (t) => ({ w: W + (w - W) * smooth(t) })).slice(0, -1),
            ...straight(4, L - 4, 0, { w }).slice(0, -1),
            ...run(L - 4, L, (t) => ({ w: w + (W - w) * smooth(t) })),
          ],
        ],
        objects: Array.from({ length: bars }, (_, i) => ({
          kind: 'sweeper',
          z: 12 + i * 16,
          x: 0,
          y: 0,
          roadW: w,
          side: (i % 2 ? -1 : 1) * flip, // each bar sweeps one half (+ 1 m over the middle): weave through
          period: period * (1 + 0.15 * i),
          phase: (phase + i * 0.37) % 1,
        })),
        envelope: w / 2,
      };
    },
  },

  elevator: {
    params: (rng, ext) => ({ height: ext === 'max' ? 4.5 : ext === 'min' ? 3 : rng.range(3, 4.5), phase: rng.next() }),
    build({ height: H, phase }) {
      // shortened (spec §23) so it finds room on more straights
      const lead = 5;
      const plat = 8;
      const z1 = lead;
      const z2 = lead + plat;
      const top = 4;
      const down = (1.5 * H) / 0.28;
      return {
        length: z2 + top + down,
        segments: [
          straight(0, z1),
          [...straight(z2, z2 + top, H).slice(0, -1), ...run(z2 + top, z2 + top + down, (t) => ({ y: H * (1 - smooth(t)), steep: true }))],
        ],
        objects: [
          { kind: 'elevator', z: (z1 + z2) / 2, x: 0, y: 0, y1: H, len: plat, w: W + 1, ...ELEVATOR, phase },
          { kind: 'wall', z: z2 + 0.6, x: 0, y: H / 2 - 0.6, hx: W / 2 + 1, hy: H / 2 + 0.55, hz: 0.6 },
        ],
        platform: true,
        envelope: W / 2 + 1,
        iconAt: (z1 + z2) / 2,
      };
    },
  },

  seesaw: {
    params: (rng) => ({ phase: rng.next() }),
    build({ phase }) {
      const lead = 5; // shortened (spec §23) so it finds room on more straights
      const len = 14;
      const angle = 0.18;
      const lift = (len / 2) * Math.sin(angle);
      const z1 = lead;
      const z2 = lead + len;
      const L = z2 + lead;
      return {
        length: L,
        segments: [straight(0, z1), straight(z2, L)],
        objects: [{ kind: 'seesaw', z: (z1 + z2) / 2, x: 0, y: lift, len, w: 6.5, angle, ...SEESAW, phase }],
        platform: true,
        envelope: W / 2,
        iconAt: (z1 + z2) / 2,
      };
    },
  },

  pendulum: {
    params: (rng, ext) => ({
      period: ext === 'min' ? 4 : ext === 'max' ? 6 : rng.range(4, 6),
      phase: rng.next(),
    }),
    build({ period, phase }) {
      const L = 14; // pendulum
      return {
        length: L,
        segments: [straight(0, L)],
        objects: [{ kind: 'pendulum', z: L / 2, x: 0, y: 0, arm: 7.5, pivotH: 9.0, maxAngle: 1.1, radius: 1.3, period, phase, postX: 8.8 }],
        envelope: 8.2, // the ball's swing; the posts stand on the ground beside, leaving no lane round them
      };
    },
  },

  mud: {
    // a wallow of mud across the trail and the ground beside it: it drags at the wheels (spec §22), so
    // the truck slows to a crawl; in 1st gear it pulls through, in a higher gear it bogs down
    params: (rng, ext) => ({
      length: ext === 'max' ? 28 : ext === 'min' ? 16 : rng.range(16, 28),
      bend: ext === 'max' ? 4 : ext === 'min' ? 2 : rng.range(2, 4),
    }),
    build({ length: L, bend }) {
      const A = bendAmp(L, bend);
      return {
        length: L,
        segments: [run(0, L, (t) => ({ x: (A * (1 - Math.cos(2 * Math.PI * t))) / 2, surface: 'mud' }))],
        objects: [],
        envelope: W / 2 + A,
      };
    },
  },

  ice: {
    // a sheet of ice across the trail: the tyres barely grip (spec §17)
    params: (rng, ext) => ({ length: ext === 'min' ? 16 : ext === 'max' ? 30 : rng.range(16, 30) }),
    build({ length: L }) {
      return { length: L, segments: [run(0, L, () => ({ surface: 'ice' }))], objects: [], envelope: W / 2 };
    },
  },

  // ---- spec §19 ----

  twinRails: {
    // two planks a wheel wide over a pit, set at the truck's track: steer straight or drop between them
    params: (rng, ext) => ({ len: ext === 'min' ? 12 : ext === 'max' ? 20 : rng.range(12, 20) }),
    build({ len }) {
      const lead = 4;
      const z1 = lead;
      const z2 = lead + len;
      const L = z2 + lead;
      return {
        length: L,
        segments: [straight(0, z1), straight(z2, L)],
        objects: [{ kind: 'rails', z: (z1 + z2) / 2, x: 0, y: 0, len, gauge: 1.7, railW: 0.8 }],
        platform: true,
        envelope: W / 2,
        iconAt: (z1 + z2) / 2,
      };
    },
  },

  piles: {
    // a field of tight square piles flush with the trail; each one rises on its own rhythm (up to
    // 0.5–1.2 m, below the truck's height), stays up a while, sinks back. Rising under the truck lifts it;
    // a raised one ahead blocks it. Every pile keeps its own period.
    params: (rng, ext) => {
      const len = ext === 'min' ? 12 : ext === 'max' ? 20 : rng.range(12, 20);
      const pitch = PILE.pitch;
      const rows = Math.floor(len / pitch);
      const cols = PILE.cols;
      const piles = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          piles.push({
            lx: (c - (cols - 1) / 2) * pitch,
            lz: (r - (rows - 1) / 2) * pitch,
            h: rng.range(0.5, 1.2),
            period: rng.range(6, 9),
            phase: rng.next(),
          });
      return { len: rows * pitch, piles };
    },
    build({ len, piles }) {
      const lead = 4;
      const L = lead * 2 + len;
      return {
        length: L,
        segments: [straight(0, L)],
        objects: [{ kind: 'piles', z: L / 2, x: 0, y: 0, len, half: PILE.half, piles }],
        envelope: W / 2,
      };
    },
  },

  wind: {
    // a big fan beside the trail blows across it without a break: it carries the truck (and anything
    // loose) sideways at `strength` m/s, so the team has to keep steering a little into the wind
    params: (rng, ext) => ({
      length: ext === 'min' ? 18 : ext === 'max' ? 30 : rng.range(18, 30),
      side: rng.chance(0.5) ? 1 : -1,
      strength: ext === 'min' ? 2.2 : ext === 'max' ? 3.2 : rng.range(2.2, 3.2),
    }),
    build({ length: L, side, strength }) {
      return {
        length: L,
        segments: [straight(0, L)],
        // the fan stands on the upwind side (side = the way the wind blows, +1 toward +x)
        objects: [{ kind: 'fan', z: L / 2, x: -side * (W / 2 + 3), y: 0, side, len: L, strength }],
        envelope: W / 2 + 4.5,
      };
    },
  },

  turntable: {
    // a slowly spinning disc: it turns the truck as it crosses, so the team must steer against it (or
    // ride it round) to leave in the right direction
    params: (rng, ext) => ({
      period: ext === 'min' ? 7 : ext === 'max' ? 11 : rng.range(7, 11),
      phase: rng.next(),
      dir: rng.chance(0.5) ? 1 : -1,
    }),
    build({ period, phase, dir }) {
      const R = 8; // the disc runs on past the trail's edges: no driving round it
      const lead = 4;
      const w = 13;
      const L = lead + 2 * R + lead;
      return {
        length: L,
        segments: [
          [
            ...run(0, 3, (t) => ({ w: W + (w - W) * smooth(t) })).slice(0, -1),
            ...straight(3, L - 3, 0, { w }).slice(0, -1),
            ...run(L - 3, L, (t) => ({ w: w + (W - w) * smooth(t) })),
          ],
        ],
        objects: [{ kind: 'turntable', z: L / 2, x: 0, y: 0.02, radius: R, lane: 5, period, phase, dir }],
        envelope: w / 2,
      };
    },
  },

  ferry: {
    // a flat deck shuttling across a pit on its own rhythm, stopping a second at each side (spec §23):
    // drive on while it waits, stop on it, and drive off when it reaches the far side
    params: (rng, ext) => ({
      len: ext === 'min' ? 14 : ext === 'max' ? 24 : rng.range(14, 24),
      phase: rng.next(),
    }),
    build({ len, phase }) {
      const lead = 4;
      const z1 = lead;
      const z2 = lead + len;
      const L = z2 + lead;
      return {
        length: L,
        segments: [straight(0, z1), straight(z2, L)],
        objects: [{ kind: 'ferry', z: (z1 + z2) / 2, x: 0, y: 0, len, w: FERRY.w, deck: FERRY.deck, travel: (len - FERRY.deck - 2 * FERRY.gap) / FERRY.speed, dwell: FERRY.dwell, phase }],
        platform: true,
        envelope: W / 2 + 0.5,
        iconAt: (z1 + z2) / 2,
      };
    },
  },

  boost: {
    // a pad across the trail with arrows along it (spec §22, §23): drive onto it and the truck is shoved
    // ahead, a burst of speed to brake off before what comes next
    params: () => ({}),
    build() {
      const L = 10;
      return {
        length: L,
        segments: [straight(0, L)],
        // it acts 2 m past the dirt edges (no way round it); drawn a little past them
        objects: [{ kind: 'boost', z: L / 2, x: 0, y: 0, w: W + 4, drawW: W + 1, len: BOOST.padLen }],
        envelope: W / 2 + 2,
      };
    },
  },

  // ---- added in the density pass (spec §14) ----

  moguls: {
    params: (rng, ext) => ({
      length: ext === 'min' ? 16 : ext === 'max' ? 28 : rng.range(16, 28),
      lambda: ext === 'min' ? 7 : ext === 'max' ? 9 : rng.range(7, 9),
      amp: ext === 'min' ? 0.45 : ext === 'max' ? 0.7 : rng.range(0.45, 0.7),
    }),
    build({ length, lambda, amp }) {
      const n = Math.max(3, Math.round(length / lambda));
      const L = n * lambda;
      const A = Math.min(amp, (0.29 * lambda) / Math.PI); // peak grade ≤ 0.29
      // 1 m samples so the bumps keep their shape
      const N = Math.ceil(L);
      const pts = Array.from({ length: N + 1 }, (_, i) => {
        const z = (L * i) / N;
        const y = i === N ? 0 : A * Math.sin((Math.PI * z) / lambda) ** 2;
        return { z, x: 0, y, bump: y, w: W, steep: true };
      });
      return { length: L, segments: [pts], objects: [], envelope: W / 2 };
    },
  },

  spinner: {
    // revolving door turning on its own: three arms round a hub. On one side the arms move with
    // the car (ride a compartment through, with timing); on the other side they come at you.
    params: (rng, ext) => ({
      arm: ext === 'min' ? 7.8 : ext === 'max' ? 8.2 : rng.range(7.8, 8.2), // the tips sweep past the dirt edges
      period: ext === 'min' ? 8 : ext === 'max' ? 12 : rng.range(8, 12),
      phase: rng.next(),
      dir: rng.chance(0.5) ? 1 : -1,
    }),
    build({ arm, period, phase, dir }) {
      const w = 13;
      const L = 18; // revolving door
      return {
        length: L,
        segments: [
          [
            ...run(0, 4, (t) => ({ w: W + (w - W) * smooth(t) })).slice(0, -1),
            ...straight(4, L - 4, 0, { w }).slice(0, -1),
            ...run(L - 4, L, (t) => ({ w: w + (W - w) * smooth(t) })),
          ],
        ],
        objects: [{ kind: 'spinner', z: L / 2, x: 0, y: 0, arm, period, phase, dir }],
        envelope: w / 2,
      };
    },
  },

  slalom: {
    params: (rng, ext) => ({
      rows: ext === 'min' ? 2 : ext === 'max' ? 3 : rng.int(2, 3),
      first: rng.chance(0.5) ? 1 : -1,
    }),
    build({ rows, first }) {
      const w = 13;
      // short (spec §23): a team that swings too late backs up and tries again
      const gap = 16; // m between rows of posts; the way through alternates sides
      const lead = 8;
      const L = lead + (rows - 1) * gap + lead;
      const objects = [];
      for (let k = 0; k < rows; k++) {
        const open = first * (k % 2 ? -1 : 1) * 3; // centre of the 5.4 m opening
        // the row runs on past the dirt edges, so the opening is the only way through
        for (let i = 0; i < 15; i++) {
          const x = (i - 7) * 1.15;
          if (Math.abs(x - open) < 2.7) continue;
          objects.push({ kind: 'post', z: lead + k * gap, x, y: 0, hx: 0.25, hy: 0.7, hz: 0.25 });
        }
      }
      return {
        length: L,
        segments: [
          [
            ...run(0, 5, (t) => ({ w: W + (w - W) * smooth(t) })).slice(0, -1),
            ...straight(5, L - 5, 0, { w }).slice(0, -1),
            ...run(L - 5, L, (t) => ({ w: w + (W - w) * smooth(t) })),
          ],
        ],
        // marker (no body) at the piece start: the way through, for the autopilot
        objects: [...objects, { kind: 'slalom', z: 0, x: 0, y: 0, lead, gap, rows, first, amp: 3 }],
        envelope: w / 2,
      };
    },
  },

  cannons: {
    // a cannon at the trail edge, muzzle across the trail, fires a ball over it every few seconds
    params: (rng, ext) => ({
      count: ext === 'min' ? 1 : ext === 'max' ? 3 : rng.int(1, 3),
      period: ext === 'min' ? 3 : ext === 'max' ? 5 : rng.range(3, 5),
      phase: rng.next(),
      dir: rng.chance(0.5) ? 1 : -1,
    }),
    build({ count, period, phase, dir }) {
      const L = 6 + count * 10;
      const w = 13; // wide enough that each cannon stands on the dirt beside the way through
      return {
        length: L,
        segments: [
          [
            ...run(0, 4, (t) => ({ w: W + (w - W) * smooth(t) })).slice(0, -1),
            ...straight(4, L - 4, 0, { w }).slice(0, -1),
            ...run(L - 4, L, (t) => ({ w: w + (W - w) * smooth(t) })),
          ],
        ],
        objects: Array.from({ length: count }, (_, i) => {
          const side = i % 2 ? -dir : dir; // the way this cannon fires (+1: toward +x)
          return {
            kind: 'cannonball',
            z: 6 + i * 10,
            x: 0,
            y: 0,
            radius: 0.8,
            height: 1.1, // ball centre above the trail
            cannonX: -side * 7.4, // the cannon stands on the ground past the dirt edge (no lane behind it)
            from: -side * 6.2, // muzzle
            to: side * 9, // gone into the far side
            speed: 11,
            period: period * (1 + 0.13 * i),
            phase: (phase + i * 0.41) % 1,
            side,
          };
        }),
        envelope: w / 2,
      };
    },
  },

  crates: {
    params: (rng, ext) => ({ walls: ext === 'min' ? 1 : ext === 'max' ? 3 : rng.int(1, 3) }),
    build({ walls }) {
      const L = 4 + walls * 8;
      const objects = [];
      for (let k = 0; k < walls; k++) {
        const z = 4 + k * 8;
        // big crates (spec §28): six across, over the dirt edges (no farther: past them the ground rises
        // or falls away and would tip the end ones over); five on top, taller than the truck
        for (let i = 0; i < 6; i++) objects.push({ kind: 'crate', z, x: (i - 2.5) * 1.75, y: 0.8, size: 1.6, mass: 50 });
        for (let i = 0; i < 5; i++) objects.push({ kind: 'crate', z, x: (i - 2) * 1.75, y: 2.4, size: 1.6, mass: 50 });
      }
      return { length: L, segments: [straight(0, L)], objects, envelope: W / 2 };
    },
  },
};

export const OBSTACLE_TYPES = Object.keys(OBSTACLES);

export function buildPiece(type, rng, ext, overrides = null) {
  const def = OBSTACLES[type];
  const params = { ...def.params(rng, ext), ...overrides };
  const piece = { type, params, ...def.build(params) };
  // every moving thing keeps its own rhythm: each period ±10% (so the cannons of one run, a run of
  // pendulums, the bars of a sweeper ... never tick together). Extremes stay exact for the tests.
  if (!ext) for (const o of piece.objects) if (o.period) o.period *= rng.range(0.9, 1.1);
  return piece;
}
