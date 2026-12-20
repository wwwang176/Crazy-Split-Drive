import { randomBytes, randomInt } from 'node:crypto';
import { ERR, LIMITS } from '../shared/protocol.js';
import { allowedControls, assignRoles, clutchRequired } from '../shared/roles.js';

export class RoomError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

const token = () => randomBytes(12).toString('hex');
export const normalizeName = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export class Room {
  constructor({ code, onChange = () => {}, now = () => Date.now() }) {
    this.code = code;
    this.hostToken = token();
    this.onChange = onChange;
    this.now = now;
    this.players = new Map();
    this.seats = []; // pids in the car (max 7), in seat order
    this.queue = []; // pids waiting to get in
    this.nextJoinIndex = 0;
    this.graceTimers = new Map();
    this.missing = new Set(); // role holders gone for > disconnectPauseMs
    this.toLobby();
  }

  toLobby() {
    this.clearTimers();
    this.phase = 'lobby';
    this.run = null;
    this.roles = new Map();
    this.summary = null;
    this.final = null;
    this.missing.clear();
    for (const p of this.players.values()) p.resets = 0;
  }

  changed() {
    this.onChange();
  }

  clearTimers() {
    for (const t of this.graceTimers.values()) clearTimeout(t);
    this.graceTimers.clear();
  }

  // ---------- players ----------

  join({ name, token: tok } = {}) {
    if (tok) {
      const p = [...this.players.values()].find((x) => x.token === tok);
      if (p) {
        this.setConnected(p.id, true);
        return p;
      }
      if (name == null) throw new RoomError(ERR.BAD_TOKEN);
    }
    const trimmed = String(name ?? '').trim();
    const len = [...trimmed].length;
    if (len < 1 || len > LIMITS.nameMax) throw new RoomError(ERR.NAME_INVALID);
    const key = normalizeName(trimmed);
    const same = [...this.players.values()].find((x) => normalizeName(x.name) === key);
    if (same) {
      if (same.connected) throw new RoomError(ERR.NAME_TAKEN);
      same.token = token();
      this.setConnected(same.id, true);
      return same;
    }
    const p = {
      id: `p${this.nextJoinIndex}`,
      name: trimmed,
      token: token(),
      joinIndex: this.nextJoinIndex++,
      connected: true,
      disconnectedAt: 0,
      resets: 0,
    };
    this.players.set(p.id, p);
    if (this.seats.length < LIMITS.maxPlayers) this.seats.push(p.id);
    else this.queue.push(p.id);
    this.retryIfNotEnough();
    this.changed();
    return p;
  }

  setConnected(pid, connected) {
    const p = this.players.get(pid);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    p.disconnectedAt = connected ? 0 : this.now();
    clearTimeout(this.graceTimers.get(pid));
    this.graceTimers.delete(pid);
    if (connected) {
      if (this.missing.delete(pid)) this.updateMissingPause();
      this.retryIfNotEnough();
    } else if (this.phase === 'playing' && this.roles.has(pid)) {
      this.graceTimers.set(
        pid,
        setTimeout(() => {
          this.graceTimers.delete(pid);
          if (this.players.get(pid)?.connected) return;
          this.missing.add(pid);
          this.updateMissingPause();
        }, LIMITS.disconnectPauseMs),
      );
    }
    this.changed();
  }

  updateMissingPause() {
    if (!this.run) return;
    if (this.missing.size) {
      this.run.paused = true;
      this.run.pauseReason = 'players';
    } else if (this.run.pauseReason === 'players') {
      this.run.paused = false;
      this.run.pauseReason = null;
    }
    this.changed();
  }

  connectedSeats() {
    return this.seats.filter((id) => this.players.get(id)?.connected);
  }

  // Move long-gone seated players to the back of the queue, then fill seats from the queue.
  refillSeats({ unseatAllDisconnected = false } = {}) {
    const now = this.now();
    const gone = (id) => {
      const p = this.players.get(id);
      return !p.connected && (unseatAllDisconnected || now - p.disconnectedAt > LIMITS.unseatAfterMs);
    };
    const out = this.seats.filter(gone);
    this.seats = this.seats.filter((id) => !gone(id));
    this.queue.push(...out);
    while (this.seats.length < LIMITS.maxPlayers) {
      const i = this.queue.findIndex((id) => this.players.get(id).connected);
      if (i < 0) break;
      this.seats.push(...this.queue.splice(i, 1));
    }
  }

  assign(prev) {
    const ids = this.connectedSeats();
    this.roles = ids.length >= LIMITS.minPlayers ? assignRoles(ids, prev) : new Map();
    this.missing.clear();
    if (this.run) this.run.clutch = clutchRequired(this.roles.size);
  }

  retryIfNotEnough() {
    if (this.phase !== 'playing' || this.run?.pauseReason !== 'notEnough') return;
    this.refillSeats();
    this.assign(this.roles);
    if (this.roles.size) {
      this.run.paused = false;
      this.run.pauseReason = null;
    }
  }

  // ---------- game flow ----------

  start() {
    if (this.phase !== 'lobby') throw new RoomError(ERR.NOT_ALLOWED);
    this.refillSeats();
    if (this.connectedSeats().length < LIMITS.minPlayers) throw new RoomError(ERR.NOT_ENOUGH_PLAYERS);
    this.run = { levelNo: 0, cleared: 0, levels: [], totalResets: 0, lastResetAt: -Infinity, map: null, clutch: false };
    this.beginLevel({ rotate: false });
  }

  beginLevel({ rotate = true } = {}) {
    this.refillSeats();
    const prev = this.roles;
    this.assign(rotate || !prev.size ? prev : null);
    if (!rotate && prev.size && this.sameGroup(prev)) this.roles = prev;
    const r = this.run;
    r.levelNo++;
    // the next level's seed is drawn a level ahead, so the projector can build that level in the background
    r.seed = r.nextSeed ?? randomInt(1, 2 ** 31);
    r.nextSeed = randomInt(1, 2 ** 31);
    r.checkpoint = 0;
    r.elapsedMs = 0;
    r.cur = { resets: 0, resetBy: {} };
    r.started = false; // the countdown has not reached GO yet (flyover, role cards): no resets (spec §34)
    r.map = null;
    r.paused = !this.roles.size;
    r.pauseReason = this.roles.size ? null : 'notEnough';
    r.clutch = clutchRequired(this.roles.size);
    this.phase = 'playing';
    this.summary = null;
    this.changed();
  }

  sameGroup(prev) {
    const ids = this.connectedSeats();
    return ids.length === prev.size && ids.every((id) => prev.has(id));
  }

  record(skipped, timeMs, cargo = null) {
    const r = this.run;
    r.levels.push({ levelNo: r.levelNo, seed: r.seed, timeMs, resets: r.cur.resets, resetBy: { ...r.cur.resetBy }, skipped, cargo });
  }

  hostProgress({ elapsedMs, checkpoint } = {}) {
    if (this.phase !== 'playing') return;
    if (Number.isFinite(elapsedMs) && elapsedMs >= 0) this.run.elapsedMs = Math.round(elapsedMs);
    // the clock only runs after GO: a host page from before host:go existed (left open over a redeploy)
    // never sends it, and resets must not stay locked for the whole level
    if (elapsedMs > 0 && !this.run.started) {
      this.run.started = true;
      this.changed();
    }
    if (Number.isInteger(checkpoint) && checkpoint > this.run.checkpoint && checkpoint < 100) {
      this.run.checkpoint = checkpoint;
      this.changed();
    }
  }

  hostFinish({ timeMs, cargo } = {}) {
    if (this.phase !== 'playing') return;
    const t = Number.isFinite(timeMs) && timeMs >= 0 ? Math.round(timeMs) : this.run.elapsedMs;
    // boxes delivered: a fun stat only (spec §16), never a condition for clearing the level
    const okInt = (n) => Number.isInteger(n) && n >= 0 && n <= 50;
    const c = cargo && okInt(cargo.total) && okInt(cargo.delivered) && cargo.delivered <= cargo.total ? { delivered: cargo.delivered, total: cargo.total } : null;
    this.record(false, t, c);
    this.run.cleared++;
    this.run.elapsedMs = t;
    const top = this.topResetter(this.run.cur.resetBy);
    this.summary = { levelNo: this.run.levelNo, timeMs: t, resets: this.run.cur.resets, top, falls: this.run.cur.resetBy.fall ?? 0, cargo: c };
    this.phase = 'summary';
    // stays on the summary until the host presses 下一關 (no timer)
    this.changed();
  }

  next() {
    if (this.phase !== 'summary') return;
    this.beginLevel({ rotate: true });
  }

  skip() {
    if (this.phase !== 'playing') return;
    this.record(true, this.run.elapsedMs);
    this.beginLevel({ rotate: false });
  }

  pause(paused) {
    if (this.phase !== 'playing') return;
    this.run.paused = !!paused;
    this.run.pauseReason = paused ? 'host' : null;
    this.changed();
  }

  reassign() {
    if (this.phase !== 'playing') return;
    this.refillSeats({ unseatAllDisconnected: true });
    this.assign(this.roles);
    this.run.paused = !this.roles.size;
    this.run.pauseReason = this.roles.size ? null : 'notEnough';
    this.changed();
  }

  end() {
    if (this.phase !== 'playing' && this.phase !== 'summary') return;
    this.clearTimers();
    this.final = this.finalView();
    this.phase = 'final';
    this.changed();
  }

  restart() {
    this.toLobby();
    this.refillSeats();
    this.changed();
  }

  // ---------- in-level events ----------

  takeReset(by) {
    const r = this.run;
    const now = this.now();
    if (this.phase !== 'playing' || r.paused || !r.started || now - r.lastResetAt < LIMITS.resetDedupeMs) return false;
    r.lastResetAt = now;
    r.cur.resets++;
    r.totalResets++;
    r.cur.resetBy[by] = (r.cur.resetBy[by] ?? 0) + 1;
    return true;
  }

  playerReset(pid) {
    if (!this.roles.has(pid) || !this.takeReset(pid)) return null;
    const p = this.players.get(pid);
    p.resets++;
    this.changed();
    return { pid, name: p.name };
  }

  /** The host's countdown reached GO: the truck may be driven, and reset, from now on. */
  hostGo() {
    if (this.phase !== 'playing' || !this.run || this.run.started) return;
    this.run.started = true;
    this.changed();
  }

  hostAutoReset() {
    if (!this.run || !this.takeReset('fall')) return false;
    this.changed();
    return true;
  }

  filterInput(pid, control) {
    return this.phase === 'playing' && allowedControls(this.roles.get(pid)).has(control);
  }

  navigators() {
    return [...this.roles].filter(([, roles]) => roles.includes('nav')).map(([id]) => id);
  }

  // ---------- views ----------

  topResetter(resetBy) {
    let best = null;
    for (const [by, count] of Object.entries(resetBy)) {
      if (by === 'fall') continue;
      if (!best || count > best.count) best = { name: this.players.get(by)?.name ?? '?', count };
    }
    return best;
  }

  finalView() {
    const r = this.run;
    const done = r.levels.filter((l) => !l.skipped);
    const fastest = done.reduce((a, l) => (!a || l.timeMs < a.timeMs ? l : a), null);
    const players = [...this.players.values()]
      .filter((p) => p.resets > 0)
      .map((p) => ({ name: p.name, resets: p.resets }))
      .sort((a, b) => b.resets - a.resets);
    const falls = r.levels.reduce((n, l) => n + (l.resetBy.fall ?? 0), 0) + (this.phase === 'playing' ? r.cur.resetBy.fall ?? 0 : 0);
    return {
      cleared: r.cleared,
      totalTimeMs: done.reduce((n, l) => n + l.timeMs, 0),
      totalResets: r.totalResets,
      falls,
      resetKing: players[0] ?? null,
      fastest: fastest ? { levelNo: fastest.levelNo, timeMs: fastest.timeMs } : null,
      players,
      levels: done.map((l) => ({ levelNo: l.levelNo, timeMs: l.timeMs, resets: l.resets, cargo: l.cargo })),
      cargo: done.reduce((n, l) => ({ delivered: n.delivered + (l.cargo?.delivered ?? 0), total: n.total + (l.cargo?.total ?? 0) }), { delivered: 0, total: 0 }),
    };
  }

  publicPlayer(p) {
    return {
      id: p.id,
      name: p.name,
      connected: p.connected,
      seated: this.seats.includes(p.id),
      queuePos: this.queue.includes(p.id) ? this.queue.indexOf(p.id) + 1 : 0,
      roles: this.roles.get(p.id) ?? [],
      resets: p.resets,
    };
  }

  runView() {
    const r = this.run;
    if (!r) return null;
    return {
      levelNo: r.levelNo,
      seed: r.seed,
      nextSeed: r.nextSeed,
      cleared: r.cleared,
      checkpoint: r.checkpoint,
      elapsedMs: r.elapsedMs,
      paused: r.paused,
      started: !!r.started,
      pauseReason: r.pauseReason,
      missing: [...this.missing].map((id) => this.players.get(id)?.name),
      resets: r.cur.resets,
      totalResets: r.totalResets,
      clutch: r.clutch,
    };
  }

  viewForHost() {
    const order = [...this.seats, ...this.queue];
    return {
      phase: this.phase,
      code: this.code,
      players: order.map((id) => this.publicPlayer(this.players.get(id))),
      run: this.runView(),
      summary: this.summary,
      final: this.final,
    };
  }

  viewForPlayer(id) {
    const p = this.players.get(id);
    if (!p) return null;
    return {
      phase: this.phase,
      code: this.code,
      me: this.publicPlayer(p),
      run: this.runView(),
      summary: this.summary,
      final: this.final,
    };
  }
}
