import { TUNING as T } from '../../shared/tuning.js';

// Big tachometer for the projector (spec §8.1): green shift band, red line, gear, km/h.
export function drawTacho(canvas, { rpm, gear, speed, limiter, clutch, engaged }) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = canvas.clientWidth || 300;
  if (canvas.width !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2 + 10;
  const R = size * 0.42;
  const max = 8000;
  const a0 = Math.PI * 0.75;
  const a1 = Math.PI * 2.25;
  const ang = (v) => a0 + (a1 - a0) * Math.min(1, Math.max(0, v / max));

  c.fillStyle = '#000b';
  c.beginPath();
  c.arc(cx, cy, R + 16, 0, Math.PI * 2);
  c.fill();
  const band = (from, to, color) => {
    c.strokeStyle = color;
    c.lineWidth = 16;
    c.beginPath();
    c.arc(cx, cy, R, ang(from), ang(to));
    c.stroke();
  };
  band(0, max, '#ffffff22');
  band(T.greenLoRpm, T.greenHiRpm, '#4cd480');
  band(T.redlineRpm, max, '#ff4b4b');
  c.fillStyle = '#fff';
  c.font = '700 16px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (let k = 0; k <= 8; k++) {
    const a = ang(k * 1000);
    c.fillText(String(k), cx + Math.cos(a) * (R - 26), cy + Math.sin(a) * (R - 26));
  }
  const a = ang(rpm);
  c.strokeStyle = limiter ? '#ff4b4b' : '#ffcc33';
  c.lineWidth = 6;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(cx, cy);
  c.lineTo(cx + Math.cos(a) * (R - 8), cy + Math.sin(a) * (R - 8));
  c.stroke();
  c.fillStyle = engaged ? '#fff' : '#ffcc33';
  c.font = '900 86px sans-serif';
  c.fillText(gear === 'R' ? 'R' : String(gear), cx, cy + 4);
  c.font = '700 22px sans-serif';
  c.fillStyle = '#ddd';
  c.fillText(`${Math.round(Math.abs(speed) * 3.6)} km/h`, cx, cy + R * 0.62);
  if (clutch) {
    c.font = '700 16px sans-serif';
    c.fillStyle = '#ffcc33';
    c.fillText('離合器', cx, cy - R * 0.5);
  }
}
