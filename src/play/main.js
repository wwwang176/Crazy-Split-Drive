import { connect, esc, fmtTime, storage } from '../common/socket.js';
import { LIMITS, MSG } from '../../shared/protocol.js';
import { rolesLabel } from '../../shared/roles.js';
import { createMapView } from './map.js';

const code = (location.pathname.match(/^\/r\/([A-Za-z0-9]+)/)?.[1] ?? '').toUpperCase();
const saved = storage(`csd.player.${code}`);
const app = document.getElementById('app');

app.innerHTML = `
  <div class="conn-banner hidden" id="conn">連線中斷，重新連線中…</div>
  <section id="v-join" class="join">
    <h1>Crazy Split Drive</h1>
    <p class="muted">房間 ${esc(code)}</p>
    <form id="join-form" autocomplete="off">
      <input id="name" maxlength="${LIMITS.nameMax}" placeholder="輸入你的暱稱" enterkeyhint="go" />
      <button class="primary" type="submit">加入</button>
      <div id="join-err" style="color:var(--warn)"></div>
    </form>
  </section>
  <section id="v-msg" class="msg hidden"></section>
  <section id="v-drive" class="drive hidden">
    <div class="drive-top">
      <div class="who"><span id="d-name"></span>　<span class="rolename" id="d-role"></span></div>
      <button class="reset-btn" id="reset"><div class="fill" id="reset-fill"></div><span>按住重置</span></button>
    </div>
    <div class="panels" id="panels"></div>
  </section>
  <div class="announce hidden" id="announce"></div>
  <div class="paused-cover hidden" id="paused"></div>
`;

const $ = (id) => document.getElementById(id);
let view = null;
let me = null; // {playerId, token}
let rolesKey = '';
let lastLevel = 0;
let rtt = null;
let mapView = null;
let lastMap = null;
let lastCar = null;
const held = new Set();
const ERRORS = {
  NAME_TAKEN: '這個暱稱有人在用了',
  NAME_INVALID: `暱稱請輸入 1～${LIMITS.nameMax} 個字`,
  ROOM_NOT_FOUND: '找不到這個房間，請重新掃 QR code',
  BAD_TOKEN: '請重新輸入暱稱',
};

const sock = connect(onMessage, (status) => {
  $('conn').classList.toggle('hidden', status === 'open');
  if (status !== 'open') return releaseAll(false);
  const s = saved.get();
  if (s?.token) sock.send({ t: MSG.PLAYER_JOIN, code, token: s.token });
});

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  $('join-err').textContent = '';
  sock.send({ t: MSG.PLAYER_JOIN, code, name: $('name').value, token: saved.get()?.token });
  wakeLock();
});

function onMessage(m) {
  if (m.t === MSG.JOINED) {
    me = { playerId: m.playerId, token: m.token };
    saved.set(me);
  } else if (m.t === MSG.STATE) {
    view = m.view;
    render();
  } else if (m.t === MSG.ERROR) {
    if (m.code === 'BAD_TOKEN') saved.clear();
    if (!me || m.code !== 'NOT_ALLOWED') $('join-err').textContent = ERRORS[m.code] ?? m.code;
    if (!me) show('v-join');
  } else if (m.t === MSG.PONG) {
    rtt = Math.round(performance.now() - m.ts);
  } else if (m.t === MSG.MAP) {
    lastMap = m.map;
    mapView?.setMap(m.map);
  } else if (m.t === MSG.CAR) {
    lastCar = m;
    mapView?.setCar(m);
  }
}

function show(id) {
  for (const s of ['v-join', 'v-msg', 'v-drive']) $(s).classList.toggle('hidden', s !== id);
  document.body.classList.toggle('driving', id === 'v-drive');
}

function msg(html) {
  $('v-msg').innerHTML = html;
  show('v-msg');
}

function render() {
  if (!view) return;
  const p = view.me;
  const roles = p.roles;
  const run = view.run;
  $('paused').classList.add('hidden');

  if (view.phase === 'lobby') {
    releaseAll();
    if (p.queuePos) return msg(`<b>${esc(p.name)}</b><div>人數已滿（${LIMITS.maxPlayers} 人）</div><div class="muted">候補第 ${p.queuePos} 位，請在旁邊觀戰</div>`);
    return msg(`<b>✓ 已加入！</b><div>${esc(p.name)}</div><div class="muted">等主持人按開始…</div>`);
  }
  if (view.phase === 'summary') {
    releaseAll();
    const s = view.summary;
    return msg(`<b>第 ${s.levelNo} 關過關！</b><div>時間 ${fmtTime(s.timeMs)}・重置 ${s.resets} 次</div><div class="muted">等主持人按下一關，角色會輪換</div>`);
  }
  if (view.phase === 'final') {
    releaseAll();
    const f = view.final;
    return msg(`<b>遊戲結束</b><div>通過 ${f.cleared} 關・總時間 ${fmtTime(f.totalTimeMs)}</div><div>總共重置 ${f.totalResets} 次</div><div class="muted">請看大螢幕</div>`);
  }
  // playing
  if (!roles.length) {
    releaseAll();
    if (p.queuePos) return msg(`<b>人數已滿</b><div class="muted">候補第 ${p.queuePos} 位，請在旁邊觀戰</div>`);
    return msg(`<b>下一關加入</b><div class="muted">這一關進行中，等下一關就會分到角色</div>`);
  }
  const key = `${run.levelNo}:${roles.join('+')}:${run.clutch}`;
  if (key !== rolesKey) {
    rolesKey = key;
    releaseAll();
    buildPanels(roles);
  }
  show('v-drive');
  $('d-name').textContent = p.name;
  $('d-role').textContent = rolesLabel(roles);
  // no reset before the truck sets off (the flyover and role cards on the big screen, spec §34)
  resetBtn.disabled = !run.started;
  if (!run.started) cancelReset();
  if (run.levelNo !== lastLevel) {
    lastLevel = run.levelNo;
    announce(roles, run.levelNo);
  }
  if (run.paused) {
    releaseAll();
    const why = run.pauseReason === 'players' ? `等待 ${esc(run.missing.join('、'))} 回來…` : run.pauseReason === 'notEnough' ? '人數不足 3 人，等人加入…' : '暫停中';
    $('paused').innerHTML = why;
    $('paused').classList.remove('hidden');
  }
}

function announce(roles, levelNo) {
  const el = $('announce');
  el.innerHTML = `<div>第 ${levelNo} 關，你是</div><b>${esc(rolesLabel(roles))}</b>`;
  el.classList.remove('hidden');
  vibrate([80, 60, 80]);
  clearTimeout(announce.t);
  announce.t = setTimeout(() => el.classList.add('hidden'), 2500);
}

// ---------------- controls ----------------

const PAD = {
  steer: () => `<div class="pnl"><div class="pad steer" data-c="left">◄</div><div class="pad steer" data-c="right">►</div></div>`,
  left: () => `<div class="pnl"><div class="pad steer" data-c="left">◄<small>左轉</small></div></div>`,
  right: () => `<div class="pnl"><div class="pad steer" data-c="right">►<small>右轉</small></div></div>`,
  throttle: () => `<div class="pnl"><div class="pad throttle" data-c="throttle">油門<small>按住加速</small></div></div>`,
  brake: () => `<div class="pnl"><div class="pad brake" data-c="brake">煞車<small>按住煞車</small></div></div>`,
  clutch: () => `<div class="pnl"><div class="pad clutch" data-c="clutch">離合器<small>換檔時要踩住</small></div></div>`,
  shift: () =>
    `<div class="pnl"><div class="shift-col"><div class="pad shift" data-shift="1">▲ 升檔</div><div class="pad shift" data-shift="-1">▼ 降檔<small>1 檔再降 = 倒車</small></div></div></div>`,
  up: () => `<div class="pnl"><div class="pad shift" data-shift="1">▲ 升檔</div></div>`,
  down: () => `<div class="pnl"><div class="pad shift" data-shift="-1">▼ 降檔<small>1 檔再降 = 倒車</small></div></div>`,
  nav: () =>
    `<div class="pnl"><div class="nav-map"><canvas id="map"></canvas><div class="wait" id="map-wait">地圖準備中…</div><button class="map-recenter hidden" id="map-recenter">回到車子</button></div></div>`,
};

function buildPanels(roles) {
  const order = ['nav', 'steer', 'left', 'right', 'shift', 'up', 'down', 'throttle', 'clutch', 'brake'];
  const sorted = [...roles].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  $('panels').innerHTML = sorted.map((r) => PAD[r]()).join('');
  for (const el of $('panels').querySelectorAll('[data-c]')) bindHold(el, el.dataset.c);
  for (const el of $('panels').querySelectorAll('[data-shift]')) bindTap(el, Number(el.dataset.shift));
  mapView = null;
  const canvas = $('map');
  if (canvas) {
    const recenter = $('map-recenter');
    mapView = createMapView(canvas, { onFollowChange: (follow) => recenter.classList.toggle('hidden', follow) });
    recenter.addEventListener('click', () => mapView.recenter());
    requestAnimationFrame(() => {
      mapView.fit();
      if (lastMap) mapView.setMap(lastMap);
      if (lastCar) mapView.setCar(lastCar);
    });
    const waitEl = $('map-wait');
    const poll = setInterval(() => {
      if (!document.body.contains(canvas)) return clearInterval(poll);
      waitEl.classList.toggle('hidden', mapView.hasMap());
    }, 300);
  }
}

function setHeld(c, down) {
  if (down === held.has(c)) return;
  if (down) held.add(c);
  else held.delete(c);
  sock.send({ t: MSG.IN, c, d: down });
  for (const el of document.querySelectorAll(`[data-c="${c}"]`)) el.classList.toggle('on', down);
}

function bindHold(el, c) {
  const pointers = new Set();
  const update = () => setHeld(c, pointers.size > 0);
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
    pointers.add(e.pointerId);
    update();
    wakeLock();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.addEventListener(ev, (e) => {
      pointers.delete(e.pointerId);
      update();
    });
  }
  el._release = () => {
    pointers.clear();
  };
}

function bindTap(el, dir) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.classList.add('on');
    sock.send({ t: MSG.SHIFT, dir });
    vibrate(25);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => el.classList.remove('on'));
}

function releaseAll(send = true) {
  for (const el of document.querySelectorAll('[data-c]')) el._release?.();
  for (const c of [...held]) {
    held.delete(c);
    if (send) sock.send({ t: MSG.IN, c, d: false });
    for (const el of document.querySelectorAll(`[data-c="${c}"]`)) el.classList.remove('on');
  }
  cancelReset();
}

// Heartbeat: full held state every 250 ms so a lost "release" heals quickly.
setInterval(() => {
  if (view?.phase === 'playing' && view.me.roles.length) sock.send({ t: MSG.HELD, h: [...held], rtt });
}, LIMITS.heartbeatMs);
setInterval(() => sock.send({ t: MSG.PING, ts: performance.now() }), 2000);

for (const ev of ['blur', 'pagehide']) window.addEventListener(ev, () => releaseAll());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') releaseAll();
  else wakeLock();
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

// ---------------- reset (hold 1 s) ----------------

let resetTimer = null;
let resetStart = 0;
let resetRaf = 0;
const resetBtn = $('reset');
resetBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try {
    resetBtn.setPointerCapture(e.pointerId);
  } catch {}
  resetStart = performance.now();
  const tick = () => {
    const k = Math.min(1, (performance.now() - resetStart) / LIMITS.resetHoldMs);
    $('reset-fill').style.width = `${k * 100}%`;
    if (k < 1) resetRaf = requestAnimationFrame(tick);
  };
  tick();
  resetTimer = setTimeout(() => {
    sock.send({ t: MSG.RESET });
    vibrate(120);
    cancelReset();
  }, LIMITS.resetHoldMs);
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) resetBtn.addEventListener(ev, cancelReset);
function cancelReset() {
  clearTimeout(resetTimer);
  cancelAnimationFrame(resetRaf);
  resetTimer = null;
  $('reset-fill').style.width = '0';
}

// ---------------- device helpers (guarded: iOS has no vibrate, http has no wakeLock) ----------------

function vibrate(p) {
  try {
    navigator.vibrate?.(p);
  } catch {}
}

let lock = null;
async function wakeLock() {
  try {
    if (!lock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => (lock = null));
    }
  } catch {
    lock = null;
  }
}

if (!saved.get()?.token) show('v-join');
else msg('<div class="muted">連線中…</div>');
