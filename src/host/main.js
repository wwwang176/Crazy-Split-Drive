import RAPIER from '@dimforge/rapier3d-compat';
import QRCode from 'qrcode';
import { connect, esc, fmtTime, storage } from '../common/socket.js';
import { LIMITS, MSG } from '../../shared/protocol.js';
import { rolesLabel } from '../../shared/roles.js';
import { InputBoard } from './inputs.js';
import { drawTacho } from './hud.js';
import { createAudio } from './audio.js';
import { chasePose, createScene } from './game/scene.js';
import { flyoverPose, planFlyover } from './game/flyover.js';
import { createTyreMarks } from './game/tyreMarks.js';
import { createCarView, createCargoView } from './game/carView.js';
import { createCargo } from './game/cargo.js';
import { createCar, createWorld, fixedStepper } from './game/vehicle.js';
import { createInterpolator, yawOf } from './game/interp.js';
import { buildLevelFor } from './game/levels.js';
import { createLevelLoader } from './game/levelLoader.js';
import { createLobbyView, PLAYER_COLORS } from './game/lobbyView.js';

await RAPIER.init();

const DEBUG = new URLSearchParams(location.search).has('debug');
const app = document.getElementById('app');
app.innerHTML = `
  <div class="conn-banner hidden" id="conn">連線中斷，重新連線中…</div>
  <div class="topbar hidden" id="topbar">
    <span id="t-level"></span><span id="t-time"></span><span id="t-resets"></span><span id="t-cargo"></span><span class="spacer"></span>
  </div>
  <div class="host-buttons">
    <button id="b-sound">音效：開</button>
    <button id="b-pause" class="hidden">暫停</button>
    <button id="b-skip" class="hidden">跳過這一關</button>
    <button id="b-reassign" class="hidden">重新分配角色</button>
    <button id="b-end" class="hidden">結束</button>
    <button id="b-full">全螢幕</button>
  </div>
  <div class="toasts" id="toasts"></div>
  <div class="chips hidden" id="chips"></div>
  <canvas id="tacho" class="hidden"></canvas>
  <div class="seed" id="seed"></div>
  <div class="center-msg hidden" id="center"></div>
  <div class="intro hidden" id="intro"><div class="intro-title" id="intro-title"></div><div class="intro-cards" id="intro-cards"></div></div>
  <div class="loading hidden" id="loading"><div class="spinner"></div><div>地圖生成中…</div></div>
  <div class="lobby-names hidden" id="lobby-names"></div>
  <section class="panel lobby hidden" id="p-lobby">
    <h1>Crazy Split Drive</h1>
    <div class="muted lobby-sub">掃 QR code 加入，${LIMITS.minPlayers}～${LIMITS.maxPlayers} 人一起開一台車</div>
    <div class="qr-box"><canvas id="qr"></canvas><div class="code" id="code"></div><div class="url" id="url"></div></div>
    <div class="lobby-status" id="lobby-players"></div>
    <button class="primary big-btn" id="b-start">開始</button>
  </section>
  <section class="panel summary hidden" id="p-summary"></section>
  <section class="panel summary hidden" id="p-final"></section>
`;
const $ = (id) => document.getElementById(id);
const saved = storage('csd.host');
const audio = createAudio();
const inputs = new InputBoard();
const gfx = createScene(document.getElementById('scene'));
const marks = createTyreMarks(gfx.scene);
const lobby = createLobbyView(gfx.scene, document.getElementById('lobby-names'));
const stepper = fixedStepper(1 / 60);
const interp = createInterpolator();
// debug: ?debug&types=twinRails,seesaw puts just these obstacles on every route
const DEBUG_TYPES = DEBUG ? new URLSearchParams(location.search).get('types') : null;
const loader = createLevelLoader(DEBUG_TYPES ? { types: DEBUG_TYPES.split(',') } : {});
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const movingBodies = () => [game.car.body, ...game.cargo.boxes.map((b) => b.body), ...game.level.bodies()];

let view = null;
let qrFor = null;
let hostRtt = null;
const game = {
  key: null, // `${levelNo}:${seed}` of the built level
  world: null,
  level: null,
  car: null,
  carView: null,
  running: false,
  countdownEnd: 0,
  lastCount: 0,
  elapsedMs: 0,
  checkpoint: 0,
  finished: false,
  fallSince: 0,
  wasPaused: false,
  lastProgress: 0,
  lastCarSent: 0,
  pendingShifts: { up: 0, down: 0 },
  centerUntil: 0,
  intro: null, // { start, n }: who does what, shown card by card before the countdown (spec §27)
  fly: null, // { t, plan, run }: the opening flyover, finish to truck, before the cards (spec §34)
};
const INTRO = { step: 700, hold: 1200 }; // ms per card; ms after the last one
const PARKED = { left: false, right: false, throttle: false, brake: true, clutch: false }; // the truck before GO

/** A player's colour: by seat, the same in the lobby, the role cards and the chips. */
function colorOf(pid) {
  const i = (view?.players ?? []).filter((p) => p.seated).findIndex((p) => p.id === pid);
  return i < 0 ? '#8a8f9c' : PLAYER_COLORS[i % PLAYER_COLORS.length];
}

// ---------------- connection ----------------

const sock = connect(onMessage, (status) => {
  $('conn').classList.toggle('hidden', status === 'open');
  if (status !== 'open') return;
  const s = saved.get();
  if (s?.code && s?.hostToken) sock.send({ t: MSG.HOST_RESUME, code: s.code, hostToken: s.hostToken });
  else sock.send({ t: MSG.HOST_CREATE });
});
setInterval(() => sock.send({ t: MSG.PING, ts: performance.now() }), 2000);

function onMessage(m) {
  const now = performance.now();
  switch (m.t) {
    case MSG.HOST_CREATED:
      saved.set({ code: m.code, hostToken: m.hostToken });
      break;
    case MSG.ERROR:
      if (m.code === 'ROOM_NOT_FOUND' || m.code === 'BAD_TOKEN') {
        saved.clear();
        sock.send({ t: MSG.HOST_CREATE });
      } else if (m.code === 'NOT_ENOUGH_PLAYERS') toast(`至少要 ${LIMITS.minPlayers} 個人才能開始`, 'info');
      break;
    case MSG.STATE:
      onState(m.view);
      break;
    case MSG.PONG:
      hostRtt = Math.round(now - m.ts);
      break;
    case MSG.IN:
      inputs.down(m.pid, m.c, m.d, now);
      break;
    case MSG.HELD:
      inputs.held(m.pid, m.h, now, m.rtt);
      break;
    case MSG.SHIFT:
      if (game.running) inputs.shift(m.pid, m.dir, now);
      break;
    case MSG.RELEASE:
      inputs.release(m.pid);
      break;
    case MSG.RESET:
      doReset(`${m.name} 按了重置！`);
      break;
  }
}

// ---------------- state ----------------

function onState(v) {
  view = v;
  const run = v.run;
  if (v.phase === 'playing') {
    const key = `${run.levelNo}:${run.seed}`;
    if (key !== game.key) startLevel(run);
    if (game.loading) {
      // the level is still being built: startLevel picks up the pause state when it is done
    } else if (run.paused) {
      game.running = false;
      game.countdownEnd = 0;
      endIntro();
      endFlyover();
      inputs.releaseAll();
    } else if (game.wasPaused && !game.finished) beginCountdown();
    game.wasPaused = run.paused;
  } else {
    game.running = false;
    game.countdownEnd = 0;
    endIntro();
    endFlyover();
  }
  renderUi();
}

// the level comes from the loader's worker while a loading screen shows; then the physics and meshes are
// made here (a second or so)
async function startLevel(run) {
  disposeLevel();
  const key = `${run.levelNo}:${run.seed}`;
  game.key = key;
  game.loading = true;
  $('loading').classList.remove('hidden');
  const t0 = performance.now();
  const pre = await loader.get(run.seed);
  const t1 = performance.now();
  await nextFrame(); // let the loading screen show before the main thread is busy
  await nextFrame();
  if (game.key !== key) return; // a newer level was asked for meanwhile
  run = view?.run && `${view.run.levelNo}:${view.run.seed}` === key ? view.run : run; // the latest state
  game.world = createWorld(RAPIER);
  marks.clear();
  game.level = buildLevelFor(RAPIER, game.world, gfx.scene, run.seed, pre);
  if (DEBUG) console.info(`level ${key}: waited ${Math.round(t1 - t0)} ms for the worker, built in ${Math.round(performance.now() - t1)} ms`);
  game.loading = false;
  $('loading').classList.add('hidden');
  loader.keep([run.seed, run.nextSeed]);
  loader.prefetch(run.nextSeed);
  game.checkpoint = Math.min(run.checkpoint, game.level.finishIndex - 1);
  game.elapsedMs = run.elapsedMs;
  game.finished = false;
  game.fallSince = 0;
  const sp = game.level.spawn(game.checkpoint);
  game.car = createCar(RAPIER, game.world, sp);
  game.car.gripFn = game.level.gripFor;
  game.car.dragFn = game.level.dragFor;
  game.carView = createCarView(gfx.scene);
  game.carView.sync(game.car);
  game.cargo = createCargo(RAPIER, game.world, game.car);
  game.cargoView = createCargoView(gfx.scene, game.cargo);
  interp.clear();
  interp.capture(movingBodies());
  gfx.follow(sp.pos, sp.yaw, 0, true);
  inputs.releaseAll();
  sock.send({ t: MSG.HOST_MAP, map: game.level.mapData });
  game.wasPaused = run.paused;
  if (run.paused) {
    game.running = false;
    game.countdownEnd = 0;
  } else beginFlyover(run, sp);
  $('seed').textContent = `seed ${run.seed.toString(16)}`;
}

function disposeLevel() {
  game.level?.dispose();
  if (game.carView) gfx.scene.remove(game.carView.group);
  if (game.cargoView) gfx.scene.remove(game.cargoView.group);
  game.world?.free();
  game.world = game.level = game.car = game.carView = game.cargo = game.cargoView = null;
  game.running = false;
  endIntro();
  endFlyover();
}

// first a look at where to go: high over the finish, circling, then over to the truck (spec §34)
function beginFlyover(run, sp) {
  const f = game.level.plazas[game.level.finishIndex];
  const plan = planFlyover({ x: f.x, y: f.y, z: f.z }, chasePose(sp.pos, sp.yaw), game.level.terrain?.heightAt);
  game.running = false;
  game.countdownEnd = 0;
  inputs.releaseAll();
  game.fly = { t: 0, plan, run }; // its own clock, in real seconds (see the loop)
  document.body.classList.add('fly-on');
}

function endFlyover() {
  if (game.fly) gfx.release(); // cut short (a pause): glide back to the truck, not a jump
  game.fly = null;
  document.body.classList.remove('fly-on');
}

// who does what this level, one card at a time; then the countdown (spec §27)
function beginIntro(run) {
  const list = (view?.players ?? []).filter((p) => p.seated && p.roles.length);
  if (!list.length) return beginCountdown();
  game.running = false;
  game.countdownEnd = 0;
  inputs.releaseAll();
  $('intro-title').textContent = `第 ${run.levelNo} 關　分工`;
  $('intro-cards').innerHTML = list
    .map((p) => `<div class="intro-card"><span class="sw" style="background:${colorOf(p.id)}"></span><span class="nm">${esc(p.name)}</span><span class="role">${esc(rolesLabel(p.roles))}</span></div>`)
    .join('');
  $('intro').classList.remove('hidden');
  document.body.classList.add('intro-on');
  game.intro = { start: performance.now(), n: list.length, shown: 0 };
}

function endIntro() {
  game.intro = null;
  $('intro')?.classList.add('hidden');
  document.body.classList.remove('intro-on');
}

function beginCountdown() {
  game.running = false;
  game.countdownEnd = performance.now() + 3000;
  game.lastCount = 4;
  inputs.releaseAll();
}

function doReset(text) {
  if (!game.car || game.finished || (!game.running && !view?.run?.started)) return; // not before the level's first GO (spec §34)
  const sp = game.level.resetPose(game.checkpoint);
  const aboard = game.cargo.onBoard(); // boxes that fell out stay where they are
  game.car.place(sp.pos, sp.yaw);
  marks.cut();
  game.cargo.stack(aboard);
  interp.capture(movingBodies()); // no blending across the teleport
  game.fallSince = 0;
  gfx.follow(sp.pos, sp.yaw, 0, true);
  toast(text);
  audio.reset();
}

// ---------------- loop ----------------

let last = performance.now();
function frame(t) {
  const raw = (t - last) / 1000; // real time since the last frame
  const dt = Math.min(0.1, raw);
  last = t;
  const now = performance.now();
  inputs.tick(now);
  const controls = inputs.state();

  if (game.intro) {
    const it = game.intro;
    const k = Math.min(it.n, Math.floor((now - it.start) / INTRO.step) + 1);
    if (k > it.shown) {
      it.shown = k;
      $('intro-cards').children[k - 1]?.classList.add('in');
      audio.card();
    }
    if (now > it.start + it.n * INTRO.step + INTRO.hold) {
      endIntro();
      beginCountdown();
    }
  }

  if (game.countdownEnd) {
    const left = Math.ceil((game.countdownEnd - now) / 1000);
    if (left !== game.lastCount) {
      game.lastCount = left;
      if (left > 0) audio.count(false);
      else audio.count(true);
    }
    if (left <= 0) {
      game.countdownEnd = 0;
      game.running = true;
      sock.send({ t: MSG.HOST_GO }); // resets count from here on
      showCenter('GO!', 700);
    } else showCenter(String(left), 300);
  }

  const inLobby = view?.phase === 'lobby';
  lobby.show(inLobby, gfx);
  if (inLobby) {
    lobby.update(dt, gfx);
    audio.engine(0, 0, false);
  } else if (game.car) {
    // before GO (the flyover, the role cards, the countdown) the obstacles already run; the truck waits
    // on its disc with the brake on, nobody's controls reach it and the clock has not started (spec §34)
    const before = !game.running && !game.finished && view?.phase === 'playing' && !view.run?.paused && !!(game.fly || game.intro || game.countdownEnd);
    if (game.running || before) {
      if (game.running) {
        const s = inputs.takeShifts();
        game.pendingShifts.up += s.up;
        game.pendingShifts.down += s.down;
      } else inputs.takeShifts();
      stepper(dt, (h) => {
        interp.capture(movingBodies());
        if (game.running) {
          const events = game.car.update(h, controls, game.pendingShifts, view?.run?.clutch);
          game.pendingShifts = { up: 0, down: 0 };
          for (const e of events) if (e === 'grind') onGrind();
        } else game.car.update(h, PARKED);
        game.level.update(h, game.car);
        game.world.step();
        if (game.running) {
          marks.record(game.car, game.level.surfaceOf);
          game.level.track(game.car.position(), h, game.car.yaw(), game.car.speed());
        }
      });
      if (game.running) {
        game.elapsedMs += dt * 1000;
        checkProgress(now);
      }
    } else {
      inputs.takeShifts();
    }
    interp.setAlpha(game.running || before ? stepper.alpha() : 1);
    const pose = (b) => interp.pose(b);
    game.carView.sync(game.car, pose);
    // lamps show who is pressing what (spec §30): brake, reverse gear, the turn signals
    game.carView.lights({ brake: controls.brake, reverse: game.car.dt.gear === 'R', left: controls.left, right: controls.right }, now);
    game.cargoView.sync(pose);
    game.level.syncView(pose);
    marks.update(dt);
    const p = game.car.position();
    const drawn = pose(game.car.body); // the camera follows the car as drawn, not the raw physics pose
    gfx.follow(drawn.p, yawOf(drawn.q), dt);
    if (game.fly) {
      const f = flyoverPose(game.fly.plan, game.fly.t);
      game.fly.t += raw > 0.25 ? 1 / 60 : raw; // real time; a hitch (shaders compiling) waits, never skips
      gfx.aim(f.pos, f.look);
      if (f.done) {
        const run = view?.run ?? game.fly.run;
        endFlyover();
        gfx.follow(drawn.p, yawOf(drawn.q), 0, true);
        beginIntro(run);
      }
    }
    if (DEBUG && window.__freecam) {
      // debug: look at the level from anywhere ({pos, look} in world coordinates)
      gfx.camera.position.set(...window.__freecam.pos);
      gfx.camera.lookAt(...window.__freecam.look);
    }
    const d = game.car.dt;
    audio.engine(d.rpm, d.throttle, view?.phase === 'playing');
    if (!$('tacho').classList.contains('hidden')) {
      drawTacho($('tacho'), { rpm: d.rpm, gear: d.gear, speed: game.car.speed(), limiter: d.limiter, clutch: view?.run?.clutch && controls.clutch, engaged: d.engaged });
    }
    if (game.running && now - game.lastCarSent > 1000 / LIMITS.carPosHz) {
      game.lastCarSent = now;
      sock.send({ t: MSG.HOST_CAR, x: +p.x.toFixed(1), z: +p.z.toFixed(1), h: +game.car.yaw().toFixed(2), cp: game.checkpoint });
    }
  }
  if (view?.phase === 'playing') {
    $('t-time').textContent = `⏱ ${fmtTime(game.elapsedMs)}`;
    if (game.cargo) $('t-cargo').textContent = `貨物 ${game.cargo.count()}/${game.cargo.total}`;
    renderChips(controls);
  }
  if (game.centerUntil && now > game.centerUntil && !game.fallSince) {
    game.centerUntil = 0;
    if (!(view?.run?.paused && view.phase === 'playing')) $('center').classList.add('hidden');
  }
  gfx.render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function checkProgress(now) {
  const pos = game.car.position();
  const idx = game.level.plazaAt(pos);
  if (idx > game.checkpoint) {
    if (idx === game.level.finishIndex) {
      game.finished = true;
      game.running = false;
      sock.send({ t: MSG.HOST_FINISH, timeMs: Math.round(game.elapsedMs), cargo: { delivered: game.cargo.count(), total: game.cargo.total } });
      audio.finish();
      showCenter('過關！', 3000);
      return;
    }
    game.checkpoint = idx;
    sock.send({ t: MSG.HOST_PROGRESS, elapsedMs: Math.round(game.elapsedMs), checkpoint: idx });
    // junctions on the way are not announced (spec §14): progress is only kept for reset and recovery
  }
  if (now - game.lastProgress > 1000) {
    game.lastProgress = now;
    sock.send({ t: MSG.HOST_PROGRESS, elapsedMs: Math.round(game.elapsedMs), checkpoint: game.checkpoint });
  }
  if (game.level.isFallen(pos)) {
    if (!game.fallSince) {
      game.fallSince = now;
      audio.thud();
    }
    const left = Math.ceil((game.fallSince + LIMITS.fallAutoResetMs - now) / 1000);
    showCenter(`掉下去了！<small>${left} 秒後自動重置，或按住重置</small>`, 200);
    if (now - game.fallSince > LIMITS.fallAutoResetMs) {
      sock.send({ t: MSG.HOST_AUTORESET });
      doReset('掉下去了！自動重置');
    }
  } else if (game.fallSince) game.fallSince = 0;
}

let grindAt = 0;
function onGrind() {
  const now = performance.now();
  if (now - grindAt < 300) return;
  grindAt = now;
  audio.grind();
  toast('喀！換檔失敗', 'info');
}

// ---------------- UI ----------------

function showCenter(html, ms) {
  $('center').innerHTML = html;
  $('center').classList.remove('hidden');
  game.centerUntil = performance.now() + ms;
}

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('toasts').append(el);
  setTimeout(() => el.remove(), 2600);
}

function renderUi() {
  const v = view;
  const playing = v.phase === 'playing';
  $('p-lobby').classList.toggle('hidden', v.phase !== 'lobby');
  $('p-summary').classList.toggle('hidden', v.phase !== 'summary');
  $('p-final').classList.toggle('hidden', v.phase !== 'final');
  $('topbar').classList.toggle('hidden', !playing);
  $('chips').classList.toggle('hidden', !playing);
  $('tacho').classList.toggle('hidden', !playing);
  for (const id of ['b-pause', 'b-skip', 'b-reassign', 'b-end']) $(id).classList.toggle('hidden', !playing);
  if (v.phase === 'summary') $('b-end').classList.remove('hidden');

  if (v.phase === 'lobby') renderLobby(v);
  if (v.phase === 'summary') renderSummary(v.summary);
  if (v.phase === 'final') renderFinal(v.final);
  if (playing) {
    const r = v.run;
    $('t-level').textContent = `第 ${r.levelNo} 關`;
    $('t-resets').textContent = `重置 ${r.resets} 次`;
    $('b-pause').textContent = r.paused && r.pauseReason === 'host' ? '繼續' : '暫停';
    $('b-reassign').classList.toggle('primary', r.pauseReason === 'players' || r.pauseReason === 'notEnough');
    if (r.paused) {
      const why =
        r.pauseReason === 'players'
          ? `等待 ${esc(r.missing.join('、'))} 回來…<small>或按右上角「重新分配角色」</small>`
          : r.pauseReason === 'notEnough'
            ? `人數不足 ${LIMITS.minPlayers} 人<small>等人加入…</small>`
            : '暫停中';
      $('center').innerHTML = why;
      $('center').classList.remove('hidden');
    }
  }
}

function renderLobby(v) {
  const url = `${location.origin}/r/${v.code}`;
  if (qrFor !== url) {
    qrFor = url;
    QRCode.toCanvas($('qr'), url, { width: 340, margin: 1 });
    $('code').textContent = v.code;
    $('url').textContent = url;
  }
  const seated = v.players.filter((p) => p.seated);
  const queued = v.players.filter((p) => !p.seated);
  // everyone stands in front of the truck (spec §27); here just how many
  lobby.setPlayers(v.players.map((p) => ({ id: p.id, name: p.name, color: colorOf(p.id), connected: p.connected, queued: !p.seated })));
  $('lobby-players').innerHTML = seated.length
    ? `已加入 ${seated.length} 人${queued.length ? `<span class="muted">　候補 ${queued.length} 人</span>` : ''}`
    : '<span class="muted">還沒有人加入</span>';
  const n = seated.filter((p) => p.connected).length;
  $('b-start').disabled = n < LIMITS.minPlayers;
  $('b-start').textContent = n < LIMITS.minPlayers ? `開始（還差 ${LIMITS.minPlayers - n} 人）` : `開始（${n} 人）`;
}

function renderChips(controls) {
  const html = view.players
    .filter((p) => p.roles.length)
    .map((p) => {
      const on = inputs.heldBy(p.id).size > 0;
      const r = inputs.rttOf(p.id);
      const ms = r != null && hostRtt != null ? `<span class="ms">${Math.round((r + hostRtt) / 2)}ms</span>` : '';
      const nav = p.roles.length === 1 && p.roles[0] === 'nav';
      return `<div class="chip ${p.connected ? '' : 'off'}" style="border-color:${colorOf(p.id)}">${nav ? '' : `<span class="dot ${on ? 'on' : ''}"></span>`}${esc(p.name)} <span class="role">${esc(rolesLabel(p.roles))}</span>${ms}</div>`;
    })
    .join('');
  if ($('chips').innerHTML !== html) $('chips').innerHTML = html;
}

function stat(v, k) {
  return `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`;
}

function renderSummary(s) {
  $('p-summary').innerHTML = `
    <h1>第 ${s.levelNo} 關過關！</h1>
    <div class="stats">${stat(fmtTime(s.timeMs), '時間')}${stat(s.resets, '重置次數')}${stat(s.falls, '掉下去')}${s.cargo ? stat(`${s.cargo.delivered}/${s.cargo.total}`, '送達貨物') : ''}</div>
    <div class="awards">${s.top ? `這一關最常按重置：<b>${esc(s.top.name)}</b>（${s.top.count} 次）` : '這一關沒有人按重置，太強了！'}</div>
    <div class="muted" style="text-align:center;font-size:22px">按「下一關」繼續，所有人會輪換角色</div>
    <div class="row-buttons"><button class="primary big-btn" id="b-next">下一關</button></div>`;
  $('b-next').onclick = () => sock.send({ t: MSG.HOST_NEXT });
}

function renderFinal(f) {
  $('p-final').innerHTML = `
    <h1>今日紀錄</h1>
    <div class="stats">${stat(f.cleared, '通過關數')}${stat(fmtTime(f.totalTimeMs), '總時間')}${stat(f.totalResets, '總重置次數')}${stat(f.falls, '掉下去')}${f.cargo?.total ? stat(`${f.cargo.delivered}/${f.cargo.total}`, '送達貨物') : ''}</div>
    <div class="awards">
      ${f.resetKing ? `<div>重置之王：<b>${esc(f.resetKing.name)}</b>（${f.resetKing.resets} 次）</div>` : ''}
      ${f.fastest ? `<div>最快的一關：第 ${f.fastest.levelNo} 關 ${fmtTime(f.fastest.timeMs)}</div>` : ''}
    </div>
    <table class="levels-table">${f.levels.map((l) => `<tr><td>第 ${l.levelNo} 關</td><td>${fmtTime(l.timeMs)}</td><td>重置 ${l.resets} 次</td><td>${l.cargo ? `貨物 ${l.cargo.delivered}/${l.cargo.total}` : ''}</td></tr>`).join('')}</table>
    <div class="row-buttons"><button class="primary big-btn" id="b-restart">再玩一場</button><button class="big-btn" id="b-newroom">開新房間</button></div>`;
  $('b-restart').onclick = () => sock.send({ t: MSG.HOST_RESTART });
  $('b-newroom').onclick = () => {
    saved.clear();
    location.reload();
  };
}

$('b-start').onclick = () => {
  audio.ensure();
  sock.send({ t: MSG.HOST_START });
};
$('b-pause').onclick = () => sock.send({ t: MSG.HOST_PAUSE, paused: !(view?.run?.paused && view.run.pauseReason === 'host') });
$('b-skip').onclick = () => confirm('跳過這一關，直接換一關新的？') && sock.send({ t: MSG.HOST_SKIP });
$('b-reassign').onclick = () => sock.send({ t: MSG.HOST_REASSIGN });
$('b-end').onclick = () => confirm('結束這場遊戲，看總結算？') && sock.send({ t: MSG.HOST_END });
$('b-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
$('b-sound').onclick = () => {
  audio.ensure();
  $('b-sound').textContent = audio.toggle() ? '音效：關' : '音效：開';
};
document.addEventListener('pointerdown', () => audio.ensure(), { once: true });

// ---------------- keyboard (debug: ?debug) ----------------

if (DEBUG) {
  const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'throttle', ArrowDown: 'brake', KeyC: 'clutch' };
  const kb = new Set();
  const pushKb = () => inputs.held('kbd', [...kb], performance.now());
  setInterval(pushKb, 200);
  addEventListener('keydown', (e) => {
    if (KEYS[e.code]) kb.add(KEYS[e.code]), pushKb();
    if (e.code === 'KeyE' && !e.repeat) inputs.shift('kbd', 1, performance.now());
    if (e.code === 'KeyQ' && !e.repeat) inputs.shift('kbd', -1, performance.now());
    if (e.code === 'KeyR' && !e.repeat) doReset('鍵盤 按了重置！');
  });
  addEventListener('keyup', (e) => {
    if (KEYS[e.code]) kb.delete(KEYS[e.code]), pushKb();
  });
  window.__game = game;
  // debug views for checking the scenery: __view('side' | 'top' | 'far' | 'chase', n)
  window.__view = (kind, i = 0) => {
    const L = game.level?.level;
    if (!L || kind === 'chase') return (window.__freecam = null);
    const routes = L.sections.flatMap((s) => s.routes);
    if (kind === 'side') {
      const r = routes[i % routes.length];
      const pts = r.segments.flat().filter((q) => !q.piece);
      const k = Math.floor(pts.length * 0.45);
      const [p, n] = [pts[k], pts[k + 1]];
      const h = Math.atan2(n.x - p.x, n.z - p.z);
      window.__freecam = { pos: [p.x + Math.cos(h) * 14, p.y + 3, p.z - Math.sin(h) * 14], look: [p.x, p.y, p.z] };
    } else if (kind === 'top') {
      const r = routes.find((x) => x.crossings.length) ?? routes[0];
      const s = r.crossings[i % Math.max(1, r.crossings.length)] ?? 100;
      const p = r.segments.flat().find((q) => q.s >= s);
      window.__freecam = { pos: [p.x + 18, p.y + 26, p.z - 18], look: [p.x, p.y, p.z] };
    } else if (kind === 'far') {
      const p = L.plazas[Math.min(i, L.plazas.length - 1)];
      window.__freecam = { pos: [p.x - 90, p.y + 60, p.z - 90], look: [p.x, p.y, p.z] };
    }
  };
}
