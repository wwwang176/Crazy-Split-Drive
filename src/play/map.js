import { OBSTACLE_ICONS } from '../../shared/icons.js';

// Navigator map (spec §13): centred on the car and rotated so the car's heading points up,
// like a satnav. All trails share one colour; the navigator has to trace the tangle.
const VIEW_RADIUS = 120; // metres from the car to the top edge

export function createMapView(canvas) {
  const ctx = canvas.getContext('2d');
  let map = null;
  let car = null;

  function fit() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    draw();
  }

  function draw() {
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!map) return;
    const unit = W / 360;
    const start = map.plazas[0];
    const c = car ?? { x: start.x, z: start.z, h: 0, cp: 0 };
    const cx = W / 2;
    const cy = H * 0.62;
    const scale = (H * 0.6) / VIEW_RADIUS;
    // world → screen: translate to the car, rotate so heading is up; world +x is screen-left when heading +z
    const cos = Math.cos(c.h);
    const sin = Math.sin(c.h);
    const P = (x, z) => {
      const dx = x - c.x;
      const dz = z - c.z;
      const lx = dx * cos - dz * sin; // across (+ = left)
      const lz = dx * sin + dz * cos; // ahead
      return [cx - lx * scale, cy - lz * scale];
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#d9c08c';
    for (const r of map.routes) {
      ctx.lineWidth = Math.max(5 * unit, (r.width ?? 8) * scale);
      for (const seg of r.segments) {
        ctx.beginPath();
        seg.forEach(([x, z], i) => {
          const [u, v] = P(x, z);
          if (i) ctx.lineTo(u, v);
          else ctx.moveTo(u, v);
        });
        ctx.stroke();
      }
    }
    const label = (p) => (p.kind === 'finish' ? '終點' : p.kind === 'start' ? '起點' : `CP${p.index}`);
    const colorOf = (p) => (p.kind === 'finish' ? '#ffcc33' : p.kind === 'start' ? '#4da3ff' : '#4cd480');
    for (const p of map.plazas) {
      const [u, v] = P(p.x, p.z);
      ctx.fillStyle = colorOf(p);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.arc(u, v, Math.max(9 * unit, p.r * scale), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `900 ${Math.round(13 * unit)}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label(p), u + 12 * unit, v - 10 * unit);
    }
    const r = 14 * unit;
    for (const route of map.routes) {
      for (const ic of route.icons) {
        const icon = OBSTACLE_ICONS[ic.type] ?? { glyph: '?', color: '#888' };
        const [u, v] = P(ic.x, ic.z);
        ctx.fillStyle = icon.color;
        ctx.beginPath();
        ctx.arc(u, v, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `900 ${Math.round(15 * unit)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(icon.glyph, u, v + unit);
      }
    }
    // next disc: arrow on the edge when it is off screen
    const next = map.plazas.find((p) => p.index === (c.cp ?? 0) + 1);
    if (next) {
      const [u, v] = P(next.x, next.z);
      const m = 18 * unit;
      if (u < m || u > W - m || v < m || v > H - m) {
        const ang = Math.atan2(v - cy, u - cx);
        const k = Math.min(Math.abs((W / 2 - m) / Math.cos(ang) || Infinity), Math.abs((v < cy ? cy - m : H - m - cy) / Math.sin(ang) || Infinity));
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
    // the car (always at the centre, pointing up)
    ctx.save();
    ctx.translate(cx, cy);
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

  window.addEventListener('resize', fit);
  return {
    fit,
    setMap(m) {
      map = m;
      fit();
    },
    setCar(c) {
      car = c;
      draw();
    },
    hasMap: () => !!map,
  };
}
