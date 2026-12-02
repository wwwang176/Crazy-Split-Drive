import { OBSTACLE_ICONS } from '../../shared/icons.js';

// Navigator map: north-up (world +z is up; screen-right is world −x, matching the chase camera
// when the car heads +z). One finger pans, two fingers pinch-zoom, wheel zooms on desktop.
// It follows the car until the navigator drags it; recenter() goes back to following.
const MIN_SCALE = 0.25; // px per metre (× devicePixelRatio)
const MAX_SCALE = 12;

export function createMapView(canvas, { onFollowChange = () => {} } = {}) {
  const ctx = canvas.getContext('2d');
  let map = null;
  let car = null;
  let dpr = 1;
  const view = { x: 0, z: 0, scale: 1.6, follow: true };
  const pointers = new Map(); // pointerId → {x, y}
  let pinch = null;

  const setFollow = (f) => {
    if (view.follow !== f) {
      view.follow = f;
      onFollowChange(f);
    }
  };

  function fit() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    draw();
  }

  // world ↔ screen (canvas pixels)
  const S = () => view.scale * dpr;
  const toScreen = (x, z) => [canvas.width / 2 - (x - view.x) * S(), canvas.height / 2 - (z - view.z) * S()];
  const toWorld = (u, v) => ({ x: view.x - (u - canvas.width / 2) / S(), z: view.z - (v - canvas.height / 2) / S() });

  function zoomAt(u, v, factor) {
    const before = toWorld(u, v);
    view.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale * factor));
    const after = toWorld(u, v);
    view.x += before.x - after.x;
    view.z += before.z - after.z;
  }

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * dpr, y: (e.clientY - r.top) * dpr };
  };

  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    pointers.set(e.pointerId, local(e));
    pinch = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const cur = local(e);
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
      view.x += dx / S();
      view.z += dy / S();
      setFollow(false);
    } else if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch && pinch.dist > 0) {
        zoomAt(mid.x, mid.y, dist / pinch.dist);
        view.x += (mid.x - pinch.mid.x) / S();
        view.z += (mid.y - pinch.mid.y) / S();
        setFollow(false);
      }
      pinch = { mid, dist };
    }
    draw();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(ev, (e) => {
      pointers.delete(e.pointerId);
      pinch = null;
    });
  }
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const p = local(e);
      zoomAt(p.x, p.y, e.deltaY < 0 ? 1.15 : 1 / 1.15);
      draw();
    },
    { passive: false },
  );

  function draw() {
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!map) return;
    if (view.follow && car) {
      view.x = car.x;
      view.z = car.z;
    }
    const unit = W / 360;
    const sc = S();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#d9c08c';
    for (const r of map.routes) {
      ctx.lineWidth = Math.max(3 * unit, (r.width ?? 8) * sc);
      for (const seg of r.segments) {
        ctx.beginPath();
        seg.forEach(([x, z], i) => {
          const [u, v] = toScreen(x, z);
          if (i) ctx.lineTo(u, v);
          else ctx.moveTo(u, v);
        });
        ctx.stroke();
      }
    }
    // only start and finish are marked; the junctions on the way are just where trails meet
    const label = (p) => (p.kind === 'finish' ? '終點' : '起點');
    const colorOf = (p) => (p.kind === 'finish' ? '#ffcc33' : '#4da3ff');
    for (const p of map.plazas) {
      if (p.kind === 'cp') continue;
      const [u, v] = toScreen(p.x, p.z);
      ctx.fillStyle = colorOf(p);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.arc(u, v, Math.max(8 * unit, p.r * sc), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `900 ${Math.round(13 * unit)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label(p), u + 11 * unit, v - 10 * unit);
    }
    const r = Math.max(8, Math.min(14, 5 * view.scale)) * unit;
    for (const route of map.routes) {
      for (const ic of route.icons) {
        const icon = OBSTACLE_ICONS[ic.type] ?? { glyph: '?', color: '#888' };
        const [u, v] = toScreen(ic.x, ic.z);
        ctx.fillStyle = icon.color;
        ctx.beginPath();
        ctx.arc(u, v, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `900 ${Math.round(r * 1.05)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(icon.glyph, u, v + unit);
      }
    }
    // the finish: arrow on the edge when it is off screen
    const next = map.plazas.at(-1);
    if (next) {
      const [u, v] = toScreen(next.x, next.z);
      const m = 18 * unit;
      if (u < m || u > W - m || v < m || v > H - m) {
        const cx = W / 2;
        const cy = H / 2;
        const ang = Math.atan2(v - cy, u - cx);
        const k = Math.min(Math.abs((W / 2 - m) / Math.cos(ang)) || Infinity, Math.abs((H / 2 - m) / Math.sin(ang)) || Infinity);
        const ax = cx + Math.cos(ang) * k;
        const ay = cy + Math.sin(ang) * k;
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(ang);
        ctx.fillStyle = colorOf(next);
        ctx.beginPath();
        ctx.moveTo(14 * unit, 0);
        ctx.lineTo(-8 * unit, -10 * unit);
        ctx.lineTo(-8 * unit, 10 * unit);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#fff';
        ctx.font = `900 ${Math.round(12 * unit)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(label(next), ax - Math.cos(ang) * 26 * unit, ay - Math.sin(ang) * 22 * unit);
      }
    }
    // the car, pointing where it is heading (yaw 0 = up; positive yaw turns toward +x = screen-left)
    if (car) {
      const [u, v] = toScreen(car.x, car.z);
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(-car.h);
      ctx.fillStyle = '#ff3b6b';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.moveTo(0, -14 * unit);
      ctx.lineTo(10 * unit, 11 * unit);
      ctx.lineTo(-10 * unit, 11 * unit);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // north marker
    ctx.fillStyle = '#ffffffcc';
    ctx.font = `900 ${Math.round(14 * unit)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('▲N', W - 22 * unit, 8 * unit);
  }

  window.addEventListener('resize', fit);
  return {
    fit,
    setMap(m) {
      const first = !map;
      map = m;
      if (first && !car) {
        view.x = m.plazas[0].x;
        view.z = m.plazas[0].z;
      }
      fit();
    },
    setCar(c) {
      car = c;
      draw();
    },
    recenter() {
      setFollow(true);
      draw();
    },
    hasMap: () => !!map,
  };
}
