import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createServer } from '../server/index.js';

let srv;
let base;
const clients = [];

beforeAll(async () => {
  const dist = mkdtempSync(join(tmpdir(), 'csd-'));
  writeFileSync(join(dist, 'host.html'), '<title>HOST</title>');
  writeFileSync(join(dist, 'play.html'), '<title>PLAY</title>');
  srv = await createServer({ port: 0, distDir: dist });
  base = `127.0.0.1:${srv.port}`;
});
afterAll(async () => {
  for (const c of clients) c.ws.close();
  await srv.close();
});

function client() {
  const ws = new WebSocket(`ws://${base}/ws`);
  const c = { ws, msgs: [] };
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    c.msgs.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  c.open = new Promise((r) => ws.on('open', r));
  c.send = (m) => ws.send(JSON.stringify(m));
  c.wait = (pred, ms = 2000) =>
    new Promise((resolve, reject) => {
      const hit = c.msgs.find(pred);
      if (hit) return resolve(hit);
      const w = { pred, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error('timeout; last: ' + JSON.stringify(c.msgs.slice(-4)))), ms);
    });
  c.clear = () => { c.msgs.length = 0; };
  clients.push(c);
  return c;
}

const isState = (pred) => (m) => m.t === 'state' && pred(m.view);

async function game(n) {
  const h = client(); await h.open;
  h.send({ t: 'host:create' });
  const { code, hostToken } = await h.wait((m) => m.t === 'host:created');
  const ps = [];
  for (let i = 0; i < n; i++) {
    const p = client(); await p.open;
    p.send({ t: 'player:join', code, name: `玩家${i}` });
    Object.assign(p, await p.wait((m) => m.t === 'joined'));
    ps.push(p);
  }
  h.send({ t: 'host:start' });
  const st = await h.wait(isState((v) => v.phase === 'playing'));
  const roleOf = (p) => st.view.players.find((x) => x.id === p.playerId).roles;
  return { h, code, hostToken, ps, roleOf, st };
}

test('static routes', async () => {
  const r = await fetch(`http://${base}/r/ABCD`);
  expect(await r.text()).toContain('PLAY');
  const h = await fetch(`http://${base}/`, { redirect: 'manual' });
  expect(h.headers.get('location')).toBe('/host');
});

test('inputs are relayed to the host only for the player\'s roles', async () => {
  const { h, ps, roleOf } = await game(3);
  const thr = ps.find((p) => roleOf(p).includes('throttle'));
  const other = ps.find((p) => !roleOf(p).includes('throttle'));
  other.send({ t: 'in', c: 'throttle', d: true });
  thr.send({ t: 'in', c: 'throttle', d: true });
  const m = await h.wait((x) => x.t === 'in');
  expect(m).toEqual({ t: 'in', pid: thr.playerId, c: 'throttle', d: true });
  expect(h.msgs.filter((x) => x.t === 'in')).toHaveLength(1);
  thr.send({ t: 'held', h: ['throttle', 'brake'], rtt: 42 });
  const held = await h.wait((x) => x.t === 'held');
  expect(held).toEqual({ t: 'held', pid: thr.playerId, h: ['throttle'], rtt: 42 });
  thr.send({ t: 'shift', dir: 1 });
  await h.wait((x) => x.t === 'shift' && x.dir === 1);
});

test('player socket closing sends release to host', async () => {
  const { h, ps } = await game(3);
  ps[1].ws.close();
  const m = await h.wait((x) => x.t === 'release');
  expect(m.pid).toBe(ps[1].playerId);
});

test('reset is forwarded with the name and deduped', async () => {
  const { h, ps } = await game(3);
  ps[2].send({ t: 'reset' }); // before GO: dropped
  ps[2].send({ t: 'ping', ts: 1 });
  await ps[2].wait((x) => x.t === 'pong'); // the reset has been handled
  h.send({ t: 'host:go' });
  await h.wait(isState((v) => v.run?.started === true));
  ps[0].send({ t: 'reset' });
  ps[1].send({ t: 'reset' });
  const m = await h.wait((x) => x.t === 'reset');
  expect(m.name).toBe('玩家0');
  await h.wait(isState((v) => v.run?.resets === 1));
  await new Promise((r) => setTimeout(r, 100));
  expect(h.msgs.filter((x) => x.t === 'reset')).toHaveLength(1);
});

test('host refresh resumes the same level, checkpoint and time', async () => {
  const { h, code, hostToken } = await game(3);
  h.send({ t: 'host:progress', elapsedMs: 12345, checkpoint: 1 });
  await h.wait(isState((v) => v.run?.checkpoint === 1));
  const seed = h.msgs.filter((m) => m.t === 'state').pop().view.run.seed;
  h.ws.close();
  const h2 = client(); await h2.open;
  h2.send({ t: 'host:resume', code, hostToken });
  const s = await h2.wait(isState((v) => v.phase === 'playing'));
  expect(s.view.run).toMatchObject({ seed, checkpoint: 1, elapsedMs: 12345, levelNo: 1 });
});

test('map goes to the navigator (also on reconnect); car position too', async () => {
  const { h, ps, roleOf, code } = await game(3);
  const nav = ps.find((p) => roleOf(p).includes('nav'));
  h.send({ t: 'host:map', map: { routes: [1, 2] } });
  expect((await nav.wait((m) => m.t === 'map')).map).toEqual({ routes: [1, 2] });
  h.send({ t: 'host:car', x: 3, z: 4, h: 1 });
  expect(await nav.wait((m) => m.t === 'car')).toEqual({ t: 'car', x: 3, z: 4, h: 1, cp: 0 });
  const token = nav.token;
  nav.ws.close();
  const again = client(); await again.open;
  again.send({ t: 'player:join', code, token });
  await again.wait((m) => m.t === 'map');
});

test('ping → pong', async () => {
  const c = client(); await c.open;
  c.send({ t: 'ping', ts: 7 });
  expect(await c.wait((m) => m.t === 'pong')).toEqual({ t: 'pong', ts: 7 });
});

test('static files are gzipped when the client accepts it', async () => {
  const r = await fetch(`http://${base}/host`, { headers: { 'accept-encoding': 'gzip' } });
  expect(r.headers.get('content-encoding')).toBe('gzip');
  expect(await r.text()).toContain('HOST');
});
