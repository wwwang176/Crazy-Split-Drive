import { CONTROLS, LIMITS } from '../../shared/protocol.js';

// Per-phone held buttons on the projector. A phone that goes quiet for
// inputTimeoutMs has everything released (spec anti-goal: stuck buttons).
export class InputBoard {
  constructor(timeoutMs = LIMITS.inputTimeoutMs) {
    this.timeoutMs = timeoutMs;
    this.players = new Map();
    this.shifts = { up: 0, down: 0 };
  }

  entry(pid, now) {
    let e = this.players.get(pid);
    if (!e) this.players.set(pid, (e = { held: new Set(), last: now, rtt: null }));
    e.last = now;
    return e;
  }

  down(pid, control, isDown, now) {
    if (!CONTROLS.includes(control)) return;
    const e = this.entry(pid, now);
    if (isDown) e.held.add(control);
    else e.held.delete(control);
  }

  held(pid, list, now, rtt = null) {
    const e = this.entry(pid, now);
    e.held = new Set((list ?? []).filter((c) => CONTROLS.includes(c)));
    if (rtt != null) e.rtt = rtt;
  }

  shift(pid, dir, now) {
    this.entry(pid, now);
    if (dir > 0) this.shifts.up++;
    else if (dir < 0) this.shifts.down++;
  }

  release(pid) {
    this.players.get(pid)?.held.clear();
  }

  releaseAll() {
    for (const e of this.players.values()) e.held.clear();
    this.shifts = { up: 0, down: 0 };
  }

  tick(now) {
    for (const e of this.players.values()) if (now - e.last > this.timeoutMs) e.held.clear();
  }

  state() {
    const s = Object.fromEntries(CONTROLS.map((c) => [c, false]));
    for (const e of this.players.values()) for (const c of e.held) s[c] = true;
    return s;
  }

  heldBy(pid) {
    return this.players.get(pid)?.held ?? new Set();
  }

  rttOf(pid) {
    return this.players.get(pid)?.rtt ?? null;
  }

  takeShifts() {
    const s = this.shifts;
    this.shifts = { up: 0, down: 0 };
    return s;
  }
}
