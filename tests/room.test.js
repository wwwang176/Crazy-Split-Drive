import { Room } from '../server/room.js';
import { LIMITS } from '../shared/protocol.js';

let clock;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
});
afterEach(() => vi.useRealTimers());

const mk = () => new Room({ code: 'TEST', now: () => clock });
const withPlayers = (n) => {
  const r = mk();
  const ps = Array.from({ length: n }, (_, i) => r.join({ name: `P${i}` }));
  return { r, ps };
};
const advance = (ms) => {
  clock += ms;
  vi.advanceTimersByTime(ms);
};

test('start needs 3 connected players', () => {
  const { r } = withPlayers(2);
  expect(() => r.start()).toThrow('NOT_ENOUGH_PLAYERS');
  r.join({ name: 'C' });
  r.start();
  expect(r.phase).toBe('playing');
  expect(r.run.levelNo).toBe(1);
  expect(r.roles.size).toBe(3);
});

test('9th player is queued and seated when a seat frees at the next level', () => {
  const { r, ps } = withPlayers(9);
  expect(r.seats).toHaveLength(8);
  expect(r.queue).toEqual([ps[8].id]);
  r.start();
  expect(r.run.clutch).toBe(true);
  r.setConnected(ps[0].id, false);
  advance(LIMITS.unseatAfterMs + 1);
  r.hostFinish({ timeMs: 1000 });
  r.next();
  expect(r.seats).toContain(ps[8].id);
  expect(r.seats).not.toContain(ps[0].id);
  expect(r.roles.has(ps[8].id)).toBe(true);
});

test('name recovery and duplicate names', () => {
  const { r, ps } = withPlayers(3);
  expect(() => r.join({ name: 'p0' })).toThrow('NAME_TAKEN');
  r.setConnected(ps[0].id, false);
  const again = r.join({ name: ' P0 ' });
  expect(again.id).toBe(ps[0].id);
  expect(again.connected).toBe(true);
});

test('reset: only role holders, deduped within 2 s, counted per player', () => {
  const { r, ps } = withPlayers(4);
  r.join({ name: 'late' }); // 5th, seated but joins at start → has role
  r.start();
  // not before the host's countdown reaches GO (the flyover and the role cards): refused, not counted
  expect(r.playerReset(ps[0].id)).toBeNull();
  expect(r.hostAutoReset()).toBe(false);
  expect(r.runView().started).toBe(false);
  r.hostGo();
  expect(r.runView().started).toBe(true);
  expect(r.playerReset(ps[0].id)).toMatchObject({ name: 'P0' });
  advance(1000);
  expect(r.playerReset(ps[1].id)).toBeNull();
  advance(1001);
  expect(r.playerReset(ps[1].id)).toMatchObject({ name: 'P1' });
  expect(r.run.cur.resets).toBe(2);
  expect(r.players.get(ps[0].id).resets).toBe(1);
  advance(2000);
  expect(r.hostAutoReset()).toBe(true);
  expect(r.run.cur.resetBy.fall).toBe(1);
});

test('a host that never says GO (an old page left open over a redeploy) unlocks resets once its clock runs', () => {
  const { r, ps } = withPlayers(3);
  r.start();
  r.hostProgress({ elapsedMs: 0, checkpoint: 0 });
  expect(r.playerReset(ps[0].id)).toBeNull();
  r.hostProgress({ elapsedMs: 1000, checkpoint: 0 });
  expect(r.runView().started).toBe(true);
  expect(r.playerReset(ps[0].id)).toMatchObject({ name: 'P0' });
});

test('finish → summary waits for the host → next level with rotated roles; skip does not count', () => {
  const { r, ps } = withPlayers(3);
  r.start();
  const before = r.roles.get(ps[0].id).join();
  r.hostGo();
  r.playerReset(ps[0].id);
  r.hostFinish({ timeMs: 90000 });
  expect(r.phase).toBe('summary');
  expect(r.summary).toMatchObject({ levelNo: 1, timeMs: 90000, resets: 1, top: { name: 'P0', count: 1 } });
  advance(60000);
  expect(r.phase).toBe('summary'); // no auto-advance
  r.next();
  expect(r.phase).toBe('playing');
  expect(r.run.levelNo).toBe(2);
  expect(r.roles.get(ps[0].id).join()).not.toBe(before);
  const roles2 = r.roles.get(ps[0].id).join();
  r.skip();
  expect(r.run.levelNo).toBe(3);
  expect(r.run.cleared).toBe(1);
  expect(r.roles.get(ps[0].id).join()).toBe(roles2);
});

test('role holder gone > 5 s pauses; coming back resumes; reassign drops them', () => {
  const { r, ps } = withPlayers(4);
  r.start();
  r.setConnected(ps[1].id, false);
  advance(4000);
  expect(r.run.paused).toBe(false);
  r.setConnected(ps[1].id, true);
  advance(2000);
  expect(r.run.paused).toBe(false);
  r.setConnected(ps[1].id, false);
  advance(LIMITS.disconnectPauseMs + 1);
  expect(r.run).toMatchObject({ paused: true, pauseReason: 'players' });
  expect(r.runView().missing).toEqual(['P1']);
  r.reassign();
  expect(r.run.paused).toBe(false);
  expect(r.roles.size).toBe(3);
  expect(r.roles.has(ps[1].id)).toBe(false);
});

test('reassign below 3 waits for players, then resumes when someone joins', () => {
  const { r, ps } = withPlayers(3);
  r.start();
  r.setConnected(ps[2].id, false);
  r.reassign();
  expect(r.run).toMatchObject({ paused: true, pauseReason: 'notEnough' });
  r.join({ name: 'new' });
  expect(r.run.paused).toBe(false);
  expect(r.roles.size).toBe(3);
});

test('inputs are filtered by current roles', () => {
  const { r, ps } = withPlayers(5);
  r.start();
  for (const p of ps) {
    const roles = r.roles.get(p.id);
    expect(r.filterInput(p.id, 'throttle')).toBe(roles.includes('throttle'));
    expect(r.filterInput(p.id, 'shiftUp')).toBe(roles.includes('shift'));
  }
  expect(r.navigators()).toHaveLength(1);
});

test('eight players: one shifts up, another shifts down (spec §29)', () => {
  const { r, ps } = withPlayers(8);
  r.start();
  expect(r.run.clutch).toBe(true);
  const who = (role) => ps.find((p) => r.roles.get(p.id).includes(role)).id;
  expect(r.filterInput(who('up'), 'shiftUp')).toBe(true);
  expect(r.filterInput(who('up'), 'shiftDown')).toBe(false);
  expect(r.filterInput(who('down'), 'shiftDown')).toBe(true);
  expect(r.filterInput(who('down'), 'shiftUp')).toBe(false);
});

test('progress keeps the furthest checkpoint; final view sums levels', () => {
  const { r, ps } = withPlayers(3);
  r.start();
  r.hostProgress({ elapsedMs: 5000, checkpoint: 2 });
  r.hostProgress({ elapsedMs: 6000, checkpoint: 1 });
  expect(r.run).toMatchObject({ checkpoint: 2, elapsedMs: 6000 });
  r.hostGo();
  r.playerReset(ps[2].id);
  r.hostFinish({ timeMs: 60000 });
  r.next();
  r.hostFinish({ timeMs: 30000 });
  r.end();
  expect(r.final).toMatchObject({ cleared: 2, totalTimeMs: 90000, totalResets: 1, fastest: { levelNo: 2, timeMs: 30000 }, resetKing: { name: 'P2', resets: 1 } });
  r.restart();
  expect(r.phase).toBe('lobby');
  expect(r.players.get(ps[2].id).resets).toBe(0);
});

test('boxes delivered are a stat on the summary and the final screen, never a pass condition', () => {
  const { r } = withPlayers(3);
  r.start();
  r.hostFinish({ timeMs: 50000, cargo: { delivered: 5, total: 8 } });
  expect(r.phase).toBe('summary');
  expect(r.summary.cargo).toEqual({ delivered: 5, total: 8 });
  r.next();
  r.hostFinish({ timeMs: 40000, cargo: { delivered: 99, total: 8 } }); // nonsense is ignored, level still cleared
  expect(r.phase).toBe('summary');
  expect(r.summary.cargo).toBeNull();
  r.next();
  r.end();
  const f = r.finalView();
  expect(f.cleared).toBe(2);
  expect(f.cargo).toEqual({ delivered: 5, total: 8 });
});
