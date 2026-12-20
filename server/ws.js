import { WebSocketServer } from 'ws';
import { RoomError } from './room.js';
import { ERR, MSG } from '../shared/protocol.js';

const HOST_ACTIONS = {
  [MSG.HOST_START]: (room) => room.start(),
  [MSG.HOST_NEXT]: (room) => room.next(),
  [MSG.HOST_SKIP]: (room) => room.skip(),
  [MSG.HOST_PAUSE]: (room, m) => room.pause(m.paused),
  [MSG.HOST_END]: (room) => room.end(),
  [MSG.HOST_RESTART]: (room) => room.restart(),
  [MSG.HOST_REASSIGN]: (room) => room.reassign(),
  [MSG.HOST_PROGRESS]: (room, m) => room.hostProgress(m),
  [MSG.HOST_FINISH]: (room, m) => room.hostFinish(m),
  [MSG.HOST_AUTORESET]: (room) => room.hostAutoReset(),
  [MSG.HOST_GO]: (room) => room.hostGo(),
};

const MAX_MAP_BYTES = 200 * 1024;

export function attachWs(server, manager) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
  const conns = new Map(); // code -> Set<conn>
  const pending = new Map(); // code -> flush timeout

  const send = (conn, msg) => {
    if (conn.ws.readyState === 1) conn.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  };
  const roomConns = (code) => conns.get(code) ?? new Set();
  const toHosts = (room, msg) => {
    const s = JSON.stringify(msg);
    for (const c of roomConns(room.code)) if (c.role === 'host') send(c, s);
  };
  const toPlayers = (room, ids, msg) => {
    const s = JSON.stringify(msg);
    for (const c of roomConns(room.code)) if (c.role === 'player' && ids.includes(c.playerId)) send(c, s);
  };

  function sendMapIfNav(room, conn) {
    const r = room.run;
    if (!r?.map || conn.role !== 'player' || !room.navigators().includes(conn.playerId)) return;
    const key = `${r.levelNo}:${r.seed}`;
    if (conn.mapKey === key) return;
    conn.mapKey = key;
    send(conn, { t: MSG.MAP, map: r.map, levelNo: r.levelNo });
  }

  function sendState(room, conn) {
    const view = conn.role === 'host' ? room.viewForHost() : room.viewForPlayer(conn.playerId);
    if (view) send(conn, { t: MSG.STATE, view });
    sendMapIfNav(room, conn);
  }

  function flush(room) {
    pending.delete(room.code);
    for (const c of roomConns(room.code)) sendState(room, c);
  }

  manager.onCreate = (room) => {
    room.onChange = () => {
      room.lastActive = Date.now();
      if (!pending.has(room.code)) pending.set(room.code, setTimeout(() => flush(room), 30));
    };
  };

  function attach(conn, room, role, playerId = null) {
    detach(conn);
    conn.code = room.code;
    conn.role = role;
    conn.playerId = playerId;
    conn.mapKey = null;
    if (!conns.has(room.code)) conns.set(room.code, new Set());
    conns.get(room.code).add(conn);
    room.connCount = conns.get(room.code).size;
    room.lastActive = Date.now();
  }

  function detach(conn) {
    if (!conn.code) return;
    const set = conns.get(conn.code);
    const room = manager.get(conn.code);
    set?.delete(conn);
    if (room) {
      room.connCount = set?.size ?? 0;
      room.lastActive = Date.now();
      if (conn.playerId && ![...(set ?? [])].some((c) => c.playerId === conn.playerId)) {
        toHosts(room, { t: MSG.RELEASE, pid: conn.playerId });
        room.setConnected(conn.playerId, false);
      }
    }
    if (set && !set.size) conns.delete(conn.code);
    conn.code = null;
    conn.role = null;
    conn.playerId = null;
  }

  function handle(conn, m) {
    const fail = (code) => send(conn, { t: MSG.ERROR, code, message: code });

    if (m.t === MSG.PING) return send(conn, { t: MSG.PONG, ts: m.ts });

    if (m.t === MSG.HOST_CREATE || m.t === MSG.HOST_RESUME) {
      let room;
      if (m.t === MSG.HOST_CREATE) room = manager.create();
      else {
        room = manager.get(m.code);
        if (!room) return fail(ERR.ROOM_NOT_FOUND);
        if (m.hostToken !== room.hostToken) return fail(ERR.BAD_TOKEN);
      }
      attach(conn, room, 'host');
      send(conn, { t: MSG.HOST_CREATED, code: room.code, hostToken: room.hostToken });
      return sendState(room, conn);
    }

    if (m.t === MSG.PLAYER_JOIN) {
      const room = manager.get(m.code);
      if (!room) return fail(ERR.ROOM_NOT_FOUND);
      const player = room.join({ name: m.name, token: m.token });
      attach(conn, room, 'player', player.id);
      send(conn, { t: MSG.JOINED, playerId: player.id, token: player.token });
      return sendState(room, conn);
    }

    const room = conn.code && manager.get(conn.code);
    if (!room) return fail(ERR.NOT_ALLOWED);

    if (conn.role === 'host') {
      if (HOST_ACTIONS[m.t]) return HOST_ACTIONS[m.t](room, m);
      if (m.t === MSG.HOST_MAP) {
        if (!room.run || JSON.stringify(m.map ?? null).length > MAX_MAP_BYTES) return;
        room.run.map = m.map;
        for (const c of roomConns(room.code)) sendMapIfNav(room, c);
        return;
      }
      if (m.t === MSG.HOST_CAR) {
        const pos = { t: MSG.CAR, x: +m.x || 0, z: +m.z || 0, h: +m.h || 0, cp: Number.isInteger(m.cp) ? m.cp : 0 };
        return toPlayers(room, room.navigators(), pos);
      }
      return;
    }

    if (conn.role !== 'player') return fail(ERR.NOT_ALLOWED);
    const pid = conn.playerId;
    if (m.t === MSG.IN) {
      if (room.filterInput(pid, m.c)) toHosts(room, { t: MSG.IN, pid, c: m.c, d: !!m.d });
      return;
    }
    if (m.t === MSG.HELD) {
      const h = Array.isArray(m.h) ? m.h.filter((c) => room.filterInput(pid, c)) : [];
      toHosts(room, { t: MSG.HELD, pid, h, rtt: Number.isFinite(m.rtt) ? m.rtt : null });
      return;
    }
    if (m.t === MSG.SHIFT) {
      const dir = m.dir > 0 ? 1 : -1;
      if (room.filterInput(pid, dir > 0 ? 'shiftUp' : 'shiftDown')) toHosts(room, { t: MSG.SHIFT, pid, dir });
      return;
    }
    if (m.t === MSG.RESET) {
      const r = room.playerReset(pid);
      if (r) toHosts(room, { t: MSG.RESET, ...r });
    }
  }

  wss.on('connection', (ws) => {
    const conn = { ws, code: null, role: null, playerId: null, mapKey: null };
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('error', () => {});
    ws.on('message', (data) => {
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (!m || typeof m.t !== 'string') return;
      try {
        handle(conn, m);
      } catch (e) {
        if (e instanceof RoomError) send(conn, { t: MSG.ERROR, code: e.code, message: e.message });
        else console.error('ws handler error', e);
      }
    });
    ws.on('close', () => detach(conn));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);
  heartbeat.unref();

  return {
    close() {
      clearInterval(heartbeat);
      for (const t of pending.values()) clearTimeout(t);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
