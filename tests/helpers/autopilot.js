import { createCar, createWorld } from '../../src/host/game/vehicle.js';
import { cannonballX, createLevelPhysics, elevatorTop, ferryLz, pileLift, seesawTilt, spinnerAngle } from '../../src/host/game/levelPhysics.js';
import { FERRY } from '../../shared/level/obstacles.js';
import { toLocal, toWorld } from '../../shared/level/generate.js';

const DT = 1 / 60;
const BOARD = 4.5; // m/s onto a ferry deck

/** Lateral line through a slalom: from the middle into each row's opening and back out. */
function slalomX(m, lz) {
  const rowZ = (k) => m.lead + k * m.gap;
  const open = (k) => m.first * (k % 2 ? -1 : 1) * m.amp;
  const ease = (t) => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, t)))) / 2;
  // line up with each opening well before its row, swing across in the middle of the gap
  // start drifting toward the first opening before the piece (the trail there is still 8 m wide)
  if (lz <= 0) return open(0) * 0.6 * ease((lz + 12) / 12);
  if (lz <= rowZ(0)) return open(0) * (0.6 + 0.4 * ease(lz / (m.lead - 3)));
  const last = m.rows - 1;
  if (lz >= rowZ(last)) return open(last) * (1 - ease((lz - rowZ(last) - 3) / (m.lead - 5)));
  const k = Math.floor((lz - m.lead) / m.gap);
  const f = (lz - rowZ(k)) / m.gap;
  return open(k) + (open(k + 1) - open(k)) * ease((f - 0.12) / 0.6);
}

export function driveLevel(R, level, pick, { maxSecs = 500, resetFrom = null, trace = null, onReset = null } = {}) {
  const world = createWorld(R);
  const phys = createLevelPhysics(R, world, level);
  const sp = phys.spawn(0);
  const car = createCar(R, world, sp);
  car.gripFn = phys.gripFor;
  car.dragFn = phys.dragFor;
  globalThis.__apHook?.({ world, phys, car }); // scratch scripts: look inside a run
  // one long path: every point remembers its section, route id and distance along that route
  const path = [];
  const ids = [];
  level.sections.forEach((s) => {
    const ri = pick(s.index, s.routes.length);
    const r = s.routes[ri];
    ids.push(`${s.index}:${ri}`);
    for (const q of r.segments.flat()) path.push({ ...q, sec: s.index, route: `${s.index}:${ri}` });
  });
  const mine = (o) => ids.includes(o.def.route);
  const objs = (k) => phys.objects.filter((o) => o.kind === k && mine(o));
  const [elevators, gates, sweepers, pendulums, spinners, cannonballs] = ['elevator', 'gate', 'sweeper', 'pendulum', 'spinner', 'cannonball'].map(objs);
  const slaloms = level.objects.filter((o) => o.kind === 'slalom' && ids.includes(o.route));
  const turntables = objs('turntable');
  // boost pads with another obstacle close behind: roll onto them slowly, so the shove can be braked off in time
  const routeOf = (id) => level.sections.flatMap((x) => x.routes).find((r) => r.id === id);
  const tightBoosts = level.objects.filter((o) => {
    if (o.kind !== 'boost' || !ids.includes(o.route)) return false;
    const r = routeOf(o.route);
    return (r?.spans ?? []).some(([a], k) => r.pieces[k] !== 'boost' && a > o.s && a < o.s + 45);
  });
  const seesaws = objs('seesaw');
  const pileFields = objs('piles');
  const PILE_LANE = 0.775; // between two columns: the truck spans exactly two piles
  const narrows = level.objects.filter((o) => (o.kind === 'ferry' || o.kind === 'rails') && ids.includes(o.route));
  const ferries = objs('ferry');
  const pieceAt = (route, s) => level.sections.flatMap((x) => x.routes).find((r) => r.id === route)?.segments.flat().find((q) => q.s >= s)?.piece;
  const gaps = level.sections.flatMap((s, k) => s.routes[pick(k, s.routes.length)].breaks.filter((b) => b.kind === 'gap').map((b) => ({ ...b, route: ids[k] })));
  let i = 0;
  let checkpoint = 0;
  let resets = 0;
  let stuck = 0;
  const committed = new Set();
  const restart = () => {
    const s2 = phys.resetPose(checkpoint);
    car.place(s2.pos, s2.yaw);
    committed.clear();
    stuck = 0;
    const back = s2.route ? path.findIndex((q) => q.route === s2.route && q.s >= s2.s - 0.01) : -1;
    i = back >= 0 ? back : Math.max(0, path.findIndex((q) => q.sec === checkpoint));
    if (onReset) onReset(s2);
  };
  for (let t = 0; t < maxSecs; t += DT) {
    const p = car.position();
    let best = i;
    for (let k = i; k < Math.min(path.length, i + 25); k++) {
      if (path[k].sec > checkpoint) break; // reach the disc before taking the next section's trail
      if (Math.hypot(path[k].x - p.x, path[k].z - p.z) < Math.hypot(path[best].x - p.x, path[best].z - p.z)) best = k;
    }
    i = best;
    const here = path[i];
    // closing in on the disc at the end of this section: short look-ahead, so it drives onto the
    // centre instead of cutting the corner and circling it
    let toEnd = 0;
    for (let k = i; k < path.length - 1 && path[k + 1].sec === here.sec && toEnd < 16; k++) toEnd += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
    const arriving = toEnd < 15 && here.sec === checkpoint;
    // a narrow deck on or just ahead: short look-ahead, so it does not cut the inside of a curved bridge
    let narrowAhead = (here.w ?? 8) < 6;
    for (let k = i, run = 0; k < path.length - 1 && run < 14 && !narrowAhead; k++) {
      run += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
      narrowAhead = (path[k + 1].w ?? 8) < 6;
    }
    // weaving through a slalom: aim close, or it cuts toward the far opening (or the exit) too early
    const weaving = slaloms.some((m) => m.route === here.route && here.s > m.s - 10 && here.s < m.s + m.lead * 2 + (m.rows - 1) * m.gap);
    const look = arriving ? 3 : narrowAhead || weaving ? 4 : 8;
    let j = i;
    let acc = 0;
    while (j < path.length - 1 && acc < look) {
      acc += Math.hypot(path[j + 1].x - path[j].x, path[j + 1].z - path[j].z);
      j++;
    }
    let tgt = { x: path[j].x, z: path[j].z };
    const sNow = here.s;
    const onMine = (o) => o.def.route === here.route;
    for (const o of sweepers) {
      if (!onMine(o) || path[j].route !== here.route || path[j].s < o.def.s - 12 || path[j].s > o.def.s + 4) continue;
      const lp = toLocal(o.def.x, o.def.z, o.def.yaw, tgt.x, tgt.z);
      tgt = toWorld(o.def.x, o.def.z, o.def.yaw, -o.def.side * 4, lp.lz);
    }
    for (const o of spinners) {
      const d = o.def;
      if (!onMine(o) || path[j].route !== here.route || path[j].s < d.s - 16 || path[j].s > d.s + 10) continue;
      const lp = toLocal(d.x, d.z, d.yaw, tgt.x, tgt.z);
      tgt = toWorld(d.x, d.z, d.yaw, -d.dir * 4.2, lp.lz); // the side where the arms move with the car
    }
    for (const o of pileFields) {
      const d = o.def;
      if (d.route !== here.route) continue;
      const lc = toLocal(d.x, d.z, d.yaw, p.x, p.z);
      if (lc.lz < -d.len / 2 - 10 || lc.lz > d.len / 2 + 1 || Math.abs(lc.lx) > 6) continue;
      tgt = toWorld(d.x, d.z, d.yaw, PILE_LANE, Math.min(lc.lz + 3.5, d.len / 2 + 5));
    }
    for (const b of narrows) {
      // a rope bridge tips toward the heavy side and the rails are a wheel wide: line up on the centre
      // line well before it and hold it to the far end
      if (b.route !== here.route) continue;
      const lc = toLocal(b.x, b.z, b.yaw, p.x, p.z);
      if (lc.lz < -b.len / 2 - 12 || lc.lz > b.len / 2 + 1 || Math.abs(lc.lx) > 6) continue;
      tgt = toWorld(b.x, b.z, b.yaw, 0, Math.min(lc.lz + 3.5, b.len / 2 + 5));
    }
    for (const m of slaloms) {
      if (m.route !== here.route || path[j].route !== here.route) continue;
      const end = m.lead * 2 + (m.rows - 1) * m.gap;
      if (path[j].s < m.s - 12 || path[j].s > m.s + end) continue;
      // offset across the trail at the aim point (the slalom may lie on a curve)
      const [a, b] = [path[Math.max(0, j - 1)], path[Math.min(path.length - 1, j + 1)]];
      const hj = Math.atan2(b.x - a.x, b.z - a.z);
      const off = slalomX(m, path[j].s - m.s);
      tgt = { x: path[j].x + Math.cos(hj) * off, z: path[j].z - Math.sin(hj) * off };
    }
    let err = Math.atan2(tgt.x - p.x, tgt.z - p.z) - car.yaw();
    if (narrowAhead && (here.w ?? 8) < 6 && i + 1 < path.length && path[i + 1].route === here.route) {
      // on a narrow deck round a bend, also steer back toward the centre line (aiming at a point ahead
      // alone lets the truck drift wide of a tight curve)
      const a = path[i];
      const b = path[i + 1];
      const lat = toLocal(a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z), p.x, p.z).lx;
      err -= Math.atan((1.2 * lat) / Math.max(1.5, Math.abs(car.speed())));
    }
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const c = { left: err > 0.03, right: err < -0.03, throttle: false, brake: false, clutch: false };
    let target = Math.abs(err) > 0.5 || (here.w ?? 8) < 6 ? 5 : sNow < 20 ? 6 : 8;
    if (Math.abs(err) > 1 && sNow < 30) target = 2.5; // swing round on the disc apron at full lock
    // a hairpin ahead (typically leaving a disc the other way): slow down before it, not in it
    {
      let k = i;
      let run = 0;
      while (k < path.length - 2 && run < 22) {
        run += Math.hypot(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
        k++;
      }
      const h0 = Math.atan2(path[Math.min(i + 1, path.length - 1)].x - here.x, path[Math.min(i + 1, path.length - 1)].z - here.z);
      const h1 = Math.atan2(path[k + 1].x - path[k].x, path[k + 1].z - path[k].z);
      const turn = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)));
      if (turn > 1.6) target = Math.min(target, 3);
    }
    for (const g of gaps) if (g.route === here.route && sNow > g.from - 45 && sNow < g.to) target = 15;
    // seconds to cover `dist` m from the current speed, accelerating (≈4 m/s²) up to boarding speed
    const v0 = Math.max(0, car.speed());
    const reach = (dist) => {
      const tAcc = Math.max(0, (BOARD - v0) / 4);
      const dAcc = v0 * tAcc + 2 * tAcc * tAcc;
      return dist <= dAcc ? (-v0 + Math.sqrt(v0 * v0 + 8 * Math.max(0, dist))) / 4 : tAcc + (dist - dAcc) / BOARD;
    };
    /** true if ready(dt) holds all the way from when the bumper reaches the edge (`nose` m ahead) until the tailgate is past it */
    const holds = (nose, ready, extra = 0) => {
      const [t0, t1] = [reach(nose), reach(nose + 4.6 + extra)];
      for (let k = 0; k <= 8; k++) if (!ready(t0 + ((t1 - t0) * k) / 8)) return false;
      return true;
    };
    const now = phys.time();
    // timed floors (spec §26): wait short of it, roll on while it sits at this end, stop on it, and drive off
    // as it arrives at the other end (it only waits there a moment)
    const floors = [
      ...elevators.map((o) => ({
        o,
        atStart: (dt) => elevatorTop(o.def, now + dt) < o.def.y + 0.04,
        atEnd: (dt) => elevatorTop(o.def, now + dt) > o.def.y1 - 0.12,
        aboard: (lc) => p.y > o.top - 0.6,
        stop: o.def.len / 2 - 0.3 - 2.1, // bumper just short of the far end
      })),
      ...seesaws.map((o) => ({
        o,
        atStart: (dt) => seesawTilt(o.def, now + dt) < -o.def.angle + 0.01,
        atEnd: (dt) => seesawTilt(o.def, now + dt) > 0,
        aboard: () => true,
        stop: 2,
      })),
    ];
    for (const f of floors) {
      const d = f.o.def;
      if (!onMine(f.o)) continue;
      const lc = toLocal(d.x, d.z, d.yaw, p.x, p.z);
      if (lc.lz < -d.len / 2 - 16 || lc.lz > d.len / 2 + 2 || Math.abs(lc.lx) > 6) continue;
      if (lc.lz < -d.len / 2 + 1.7) {
        const nose = -d.len / 2 - (lc.lz + 2.1);
        if (!committed.has(f.o) && holds(Math.max(0, nose), f.atStart)) committed.add(f.o);
        if (committed.has(f.o)) target = BOARD;
        else target = nose > 4 ? Math.min(target, 3) : 0;
      } else if (lc.lz < d.len / 2 && f.aboard(lc)) {
        committed.delete(f.o);
        // go once it will be at the far end for the time it takes to roll off
        const off = d.len / 2 + 1.7 - lc.lz;
        const go = f.atEnd(0.3) && holds(0, (dt) => f.atEnd(dt + 0.3), off - 4.6);
        target = go ? 4 : lc.lz < f.stop - 0.4 ? 1.5 : 0;
      }
    }
    let vBase = 0; // the speed of the floor under the truck (a moving ferry deck): speeds are kept relative to it
    for (const f of ferries) {
      // wait at the edge; start rolling as the deck comes in (it only waits a second), stop in its middle,
      // and start rolling off as it comes in at the far side
      const d = f.def;
      if (!onMine(f)) continue;
      const lc = toLocal(d.x, d.z, d.yaw, p.x, p.z);
      if (lc.lz < -d.len / 2 - 14 || lc.lz > d.len / 2 + 1 || Math.abs(lc.lx) > 6) continue;
      const near = -d.len / 2 + FERRY.gap + d.deck / 2;
      const far = d.len / 2 - FERRY.gap - d.deck / 2;
      const at = (end, dt) => Math.abs(ferryLz(d, now + dt) - end) < 0.05;
      const onDeck = Math.abs(lc.lz - f.lz) < d.deck / 2 + 0.2 && p.y > d.y - 0.5;
      if (onDeck && lc.lz > -d.len / 2 + 0.5) {
        committed.delete(f);
        vBase = (ferryLz(d, now + 0.05) - ferryLz(d, now)) / 0.05;
        if (at(far, 1.0) || (at(far, 0) && f.lz > far - 0.05)) target = 3;
        else target = lc.lz < f.lz - 0.3 ? 1.2 : 0;
      } else if (lc.lz < -d.len / 2 + 0.5) {
        const nose = -d.len / 2 - (lc.lz + 2.1); // m from the bumper to the pit edge
        // roll on at boarding speed: commit only if the deck sits at this bank from when the bumper reaches
        // the edge until the tailgate is past it (a 1 s stop is too short to board from a standstill)
        if (!committed.has(f)) {
          const [t0, t1] = [reach(nose), reach(nose + 4.6)];
          let ok = true;
          for (let k = 0; k <= 8 && ok; k++) ok = Math.abs(ferryLz(d, now + t0 + ((t1 - t0) * k) / 8) - near) < 0.25;
          if (ok) committed.add(f);
        }
        if (committed.has(f)) target = BOARD;
        else target = nose > 4 ? Math.min(target, 3) : 0;
      }
    }
    for (const g of gates) {
      const d = g.def;
      if (!onMine(g) || sNow < d.s - 14 || sNow > d.s - 3 || committed.has(g)) continue;
      if (g.lift >= 4) committed.add(g);
      else target = 0;
    }
    for (const o of pendulums) {
      const d = o.def;
      if (!onMine(o) || sNow < d.s - 22 || sNow > d.s + 4 || committed.has(o)) continue;
      const v0 = Math.max(0, car.speed());
      const tAt = (dist) => {
        if (dist <= 0) return 0;
        const tCap = Math.max(0, (8 - v0) / 4);
        const dCap = v0 * tCap + 2 * tCap * tCap;
        if (dist <= dCap) return (-v0 + Math.sqrt(v0 * v0 + 8 * dist)) / 4;
        return tCap + (dist - dCap) / 8;
      };
      const t0 = phys.time();
      const enter = tAt(d.s - d.radius - 3 - sNow);
      const exit = tAt(d.s + d.radius + 3 - sNow);
      let clear = true;
      for (let k = 0; k <= 20; k++) {
        const tt = t0 + Math.max(0, enter) + ((exit - Math.max(0, enter)) * k) / 20;
        const phi = d.maxAngle * Math.sin(2 * Math.PI * (tt / d.period + d.phase));
        if (Math.abs(d.arm * Math.sin(phi)) < d.radius + 2.4) clear = false; // truck + stacked boxes are wide and tall
      }
      // already standing in its swing (a run of pendulums): waiting there is never safe, so go
      if ((clear && enter < 2) || d.s - d.radius - 3 - sNow < 0) committed.add(o);
      else if (!clear) target = sNow > d.s - 10 ? 0 : 4;
    }
    const tAt = (dist) => {
      if (dist <= 0) return 0;
      const tCap = Math.max(0, (8 - v0) / 4);
      const dCap = v0 * tCap + 2 * tCap * tCap;
      if (dist <= dCap) return (-v0 + Math.sqrt(v0 * v0 + 8 * dist)) / 4;
      return tCap + (dist - dCap) / 8;
    };
    // wait for a gap: sample the crossing ahead, go only when the hazard keeps clear of the car throughout
    const timed = (o, reach, waitAt, hit) => {
      const d = o.def;
      if (!onMine(o) || sNow < d.s - reach - 16 || sNow > d.s + 4 || committed.has(o)) return;
      const t0 = phys.time();
      const enter = Math.max(0, tAt(d.s - reach - sNow));
      const exit = tAt(d.s + reach - sNow);
      let clear = true;
      for (let k = 0; k <= 16; k++) {
        const f = k / 16;
        const tt = t0 + enter + (exit - enter) * f;
        const lz = -reach + 2 * reach * f;
        if (hit(d, tt, lz)) clear = false;
      }
      if (clear && enter < 2.5) committed.add(o);
      else if (!clear) target = sNow > d.s - waitAt ? 0 : 4;
    };
    for (const o of spinners) {
      timed(o, 8, 11, (d, tt, lz) => {
        const lane = -d.dir * 4.2;
        for (let a = 0; a < 3; a++) {
          const th = spinnerAngle(d, tt) + (a * 2 * Math.PI) / 3;
          const [ux, uz] = [Math.sin(th), Math.cos(th)];
          for (const [cx, cz] of [[lane - 1.1, lz - 2.4], [lane + 1.1, lz - 2.4], [lane - 1.1, lz + 2.4], [lane + 1.1, lz + 2.4], [lane - 1.1, lz], [lane + 1.1, lz]]) {
            const along = cx * ux + cz * uz;
            if (along > 0.7 && along < d.arm + 0.8 && Math.abs(cx * uz - cz * ux) < 1.1) return true;
          }
        }
        return false;
      });
    }
    for (const o of cannonballs) {
      timed(o, o.def.radius + 2.6, 8, (d, tt) => {
        const x = cannonballX(d, tt);
        return x !== null && Math.abs(x) < d.radius + 1.6;
      });
    }
    for (const o of pileFields) {
      // creep through; stop short of any pile in the lane ahead that is up, or about to come up
      const d = o.def;
      if (!onMine(o)) continue;
      const lc = toLocal(d.x, d.z, d.yaw, p.x, p.z);
      if (Math.abs(lc.lx) > 6 || lc.lz < -d.len / 2 - 6 || lc.lz > d.len / 2 + 2.5) continue;
      target = Math.min(target, 2.5);
      const nose = lc.lz + 2.3;
      const now = phys.time();
      for (const q of d.piles) {
        if (Math.abs(q.lx - lc.lx) > d.half + 1.05) continue;
        const gap = q.lz - d.half - nose;
        if (gap < 0 || gap > 1.0) continue; // only the next row
        if (pileLift(q, now) > 0.1 || pileLift(q, now + 0.5) > 0.1) target = 0;
      }
    }
    for (const o of turntables) {
      // a spinning floor: cross it briskly, so it has little time to turn the truck
      if (onMine(o) && Math.abs(sNow - o.def.s) < o.def.radius + 4) target = Math.min(target, 6);
    }
    const piece = pieceAt(here.route, sNow + 6);
    if (piece === 'moguls' || pieceAt(here.route, sNow) === 'moguls') target = Math.min(target, 5);
    if (piece === 'ice' || pieceAt(here.route, sNow) === 'ice') target = Math.min(target, 4);
    // creep onto the twin planks, and stay slow until off them
    const careful = (k) => k === 'twinRails';
    if (careful(piece) || careful(pieceAt(here.route, sNow)) || careful(pieceAt(here.route, sNow + 12))) target = Math.min(target, 3);
    if (piece === 'crates' || pieceAt(here.route, sNow) === 'crates') target = Math.max(target, 14); // big crates (spec §28): ram them
    if (piece === 'slalom' || pieceAt(here.route, sNow) === 'slalom') target = Math.min(target, 4.5);
    for (const b of tightBoosts) if (b.route === here.route && sNow > b.s - 14 && sNow < b.s) target = Math.min(target, 1.5);
    if (arriving) target = Math.min(target, 3.5);
    const v = car.speed() - vBase;
    if (v < target - 0.5) c.throttle = true;
    if (v > target + 1.5 || (target === 0 && v > 0.3)) c.brake = true;
    const g = car.dt;
    const shifts = { up: 0, down: 0 };
    if (g.gear !== 'R' && g.engaged) {
      if (g.rpm > 6200 && g.gear < 6) shifts.up = 1;
      else if (g.rpm < 2600 && g.gear > 1) shifts.down = 1;
    }
    car.update(DT, c, shifts);
    phys.update(DT, car);
    world.step();
    const pos = car.position();
    phys.track(pos, DT, car.yaw(), car.speed());
    if (trace && Math.round(t * 60) % 30 === 0) trace(`${t.toFixed(1)} i${i}/${path.length} s${sNow.toFixed(0)} ${here.route} pos(${pos.x.toFixed(1)},${pos.y.toFixed(1)},${pos.z.toFixed(1)}) err ${err.toFixed(2)} v ${v.toFixed(1)} tgtV ${target} g${g.gear} roll ${(Math.asin(Math.max(-1, Math.min(1, 2 * (car.body.rotation().x * car.body.rotation().y + car.body.rotation().w * car.body.rotation().z)))) * 57.3).toFixed(0)}`);
    const at = phys.plazaAt(pos);
    if (at === phys.finishIndex) return { ok: true, t: Math.round(t), resets };
    if (at > checkpoint && at === checkpoint + 1) checkpoint = at;
    if (resetFrom && !resetFrom.done && here.route === resetFrom.route && sNow > resetFrom.s) {
      resetFrom.done = true;
      resets++;
      restart();
      continue;
    }
    stuck = c.throttle && Math.abs(car.speed()) < 0.3 ? stuck + DT : 0;
    if (phys.isFallen(pos) || stuck > 6) {
      if (++resets > 3) return { ok: false, why: stuck > 6 ? 'stuck' : 'fell', x: Math.round(pos.x), z: Math.round(pos.z), route: here.route, s: Math.round(sNow), t: Math.round(t), resets };
      restart();
    }
  }
  return { ok: false, why: 'timeout', route: path[i].route, s: Math.round(path[i].s), resets };
}
