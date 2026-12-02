import { OBSTACLE_ICONS } from '../../shared/icons.js';

// Draws the navigator map. World +z (driving direction) is up; screen-right is world −x
// (same as the chase camera on the projector).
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

  // Schematic: a window of ~260 m that follows the car; x stretched to the full width
  // so parallel routes are easy to tell apart.
  const WINDOW = 260;
  function transform() {
    const b = map.bounds;
    const dpr = canvas.width / (canvas.getBoundingClientRect().width || 1);
    const pad = 26 * dpr;
    const w = canvas.width - pad * 2;
    const h = canvas.height - pad * 2;
    const span = Math.min(WINDOW, b.maxZ - b.minZ);
    const carZ = car?.z ?? b.minZ;
    const zMin = Math.max(b.minZ, Math.min(b.maxZ - span, carZ - 50));
    const sx = w / Math.max(1, b.maxX - b.minX + 6);
    const sz = h / span;
    const mx = (b.minX + b.maxX) / 2;
    return { s: Math.min(sx, sz * 3), sx, sz, px: (x) => canvas.width / 2 - (x - mx) * sx, py: (z) => canvas.height - pad - (z - zMin) * sz };
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!map) return;
    const { sx, sz, px, py } = transform();
    const unit = canvas.width / 360;
    // routes
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of map.routes) {
      ctx.strokeStyle = '#d9c08c';
      ctx.lineWidth = Math.max(5 * unit, (r.width ?? 8) * sx * 0.8);
      for (const seg of r.segments) {
        ctx.beginPath();
        seg.forEach(([x, z], i) => (i ? ctx.lineTo(px(x), py(z)) : ctx.moveTo(px(x), py(z))));
        ctx.stroke();
      }
    }
    // plazas
    for (const p of map.plazas) {
      ctx.fillStyle = p.kind === 'finish' ? '#ffcc33' : p.kind === 'start' ? '#4da3ff' : '#4cd480';
      const w = p.w * sx;
      const l = Math.max(p.l * sz, 16 * unit);
      ctx.fillRect(px(p.x) - w / 2, py(p.z) - l / 2, w, l);
      ctx.fillStyle = '#111';
      ctx.font = `900 ${Math.round(13 * unit)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.kind === 'finish' ? '終點' : p.kind === 'start' ? '起點' : `CP${p.index}`, px(p.x), py(p.z));
    }
    // obstacle icons
    const r = 15 * unit;
    for (const route of map.routes) {
      for (const ic of route.icons) {
        const icon = OBSTACLE_ICONS[ic.type] ?? { glyph: '?', color: '#888' };
        ctx.fillStyle = icon.color;
        ctx.beginPath();
        ctx.arc(px(ic.x), py(ic.z), r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `900 ${Math.round(16 * unit)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(icon.glyph, px(ic.x), py(ic.z) + unit);
      }
    }
    // car
    if (car) {
      const x = px(car.x);
      const y = py(car.z);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-car.h); // yaw 0 = +z (up); positive yaw turns toward +x, which is screen-left
      ctx.fillStyle = '#ff3b6b';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * unit;
      ctx.beginPath();
      ctx.moveTo(0, -13 * unit);
      ctx.lineTo(9 * unit, 10 * unit);
      ctx.lineTo(-9 * unit, 10 * unit);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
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
