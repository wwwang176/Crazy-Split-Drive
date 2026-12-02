import * as THREE from 'three';
import { buildTerrain, roadIndex } from '../../../shared/level/generate.js';
import { createRng } from '../../../shared/rng.js';
import { roadSkirt, roadTop } from './roadGeometry.js';

const textures = {};
function canvasTex(key, draw, size = 128) {
  if (textures[key]) return textures[key];
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (textures[key] = t);
}

const asphalt = () =>
  canvasTex('asphalt', (g, s) => {
    g.fillStyle = '#4a4e57';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = Math.random() < 0.5 ? '#545862' : '#41444c';
      g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
    }
    g.fillStyle = '#f4f4f4';
    g.fillRect(0, 0, s * 0.05, s);
    g.fillRect(s * 0.95, 0, s * 0.05, s);
    g.fillStyle = '#ffcc33';
    g.fillRect(s * 0.485, 0, s * 0.03, s * 0.5);
  });
const dirt = () =>
  canvasTex('dirt', (g, s) => {
    const img = g.createImageData(s, s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const u = x / (s - 1);
        const edge = Math.min(1, Math.min(u, 1 - u) / 0.16); // soft shoulders blend into the grass
        const rut = 1 - 0.12 * Math.exp(-(((u - 0.3) / 0.05) ** 2)) - 0.12 * Math.exp(-(((u - 0.7) / 0.05) ** 2));
        const n = 0.88 + Math.random() * 0.2;
        const i = (y * s + x) * 4;
        img.data[i] = 214 * n * rut;
        img.data[i + 1] = 186 * n * rut;
        img.data[i + 2] = 138 * n * rut;
        img.data[i + 3] = 255 * edge;
      }
    }
    g.putImageData(img, 0, 0);
  });
const planks = () =>
  canvasTex('planks', (g, s) => {
    for (let i = 0; i < 8; i++) {
      const v = 120 + Math.floor(Math.random() * 40);
      g.fillStyle = `rgb(${v + 40},${v},${v - 50})`;
      g.fillRect(0, (i * s) / 8, s, s / 8 - 2);
      g.fillStyle = '#3a2614';
      g.fillRect(0, ((i + 1) * s) / 8 - 2, s, 2);
    }
  });
const gravelTex = () =>
  canvasTex('gravel', (g, s) => {
    g.fillStyle = '#8a7556';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const v = 90 + Math.floor(Math.random() * 90);
      g.fillStyle = `rgb(${v + 30},${v + 10},${v - 20})`;
      g.fillRect(Math.random() * s, Math.random() * s, 3, 3);
    }
  });
const stripes = (a, b) =>
  canvasTex(`stripes${a}${b}`, (g, s) => {
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 2 ? a : b;
      g.fillRect((i * s) / 8, 0, s / 8, s);
    }
  });
const checker = () =>
  canvasTex('checker', (g, s) => {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#fff';
      g.fillRect((i * s) / 8, (j * s) / 2, s / 8, s / 2);
    }
  });

function geo(positions, indices, uvs) {
  const gm = new THREE.BufferGeometry();
  gm.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs) gm.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  gm.setIndex(indices);
  gm.computeVertexNormals();
  return gm;
}

/** Three.js side of a generated level: static meshes + meshes that mirror the physics objects. */
export function createLevelView(scene, level, phys) {
  const root = new THREE.Group();
  scene.add(root);
  const add = (m, cast = false, receive = true) => {
    m.castShadow = cast;
    m.receiveShadow = receive;
    root.add(m);
    return m;
  };
  const trailMat = new THREE.MeshStandardMaterial({ map: dirt(), roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const gravelMat = new THREE.MeshStandardMaterial({ map: gravelTex(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 });
  const deckMat = new THREE.MeshStandardMaterial({ map: planks(), roughness: 0.9 });
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1 });

  // ---- trails (dirt on the terrain) and built decks (wood) ----
  for (const s of level.sections) {
    for (const r of s.routes) {
      for (const seg of r.segments) {
        const key = (p) => `${p.surface ?? ''}|${p.deck ?? ''}`;
        let start = 0;
        for (let i = 1; i <= seg.length; i++) {
          if (i < seg.length && key(seg[i]) === key(seg[start])) continue;
          const part = seg.slice(start, Math.min(seg.length, i + 1));
          const first = seg[start];
          if (part.length >= 2) {
            if (first.deck) {
              const t = roadTop(part);
              add(new THREE.Mesh(geo(t.positions, t.indices, t.uvs), deckMat), true, true);
              const k = roadSkirt(part, 0.8);
              add(new THREE.Mesh(geo(k.positions, k.indices), beamMat), true, true);
            } else {
              const wide = part.map((p) => ({ ...p, y: p.y + 0.03, w: p.w + 2.4 }));
              const t = roadTop(wide);
              add(new THREE.Mesh(geo(t.positions, t.indices, t.uvs), first.surface === 'gravel' ? gravelMat : trailMat), false, true);
            }
          }
          start = i;
        }
      }
    }
  }

  // ---- plazas: a flat dirt pad with a painted frame and label (no gantry) ----
  const padMat = new THREE.MeshStandardMaterial({ color: 0xcdb48a, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 });
  for (const p of level.plazas) {
    const pad = add(new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.l), padMat), false, true);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(p.x, p.y + 0.02, p.z);
    const color = p.kind === 'finish' ? 0xffcc33 : p.kind === 'start' ? 0x4da3ff : 0x4cd480;
    const lineMat = new THREE.MeshBasicMaterial({ color });
    const t = 0.7;
    for (const [w, l, x, z] of [
      [p.w, t, p.x, p.z - p.l / 2 + t / 2],
      [p.w, t, p.x, p.z + p.l / 2 - t / 2],
      [t, p.l, p.x - p.w / 2 + t / 2, p.z],
      [t, p.l, p.x + p.w / 2 - t / 2, p.z],
    ]) {
      const line = add(new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat));
      line.rotation.x = -Math.PI / 2;
      line.position.set(x, p.y + 0.05, z);
    }
    if (p.kind === 'finish') {
      const strip = add(new THREE.Mesh(new THREE.PlaneGeometry(p.w - 2 * t, 3), new THREE.MeshBasicMaterial({ map: checker() })));
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(p.x, p.y + 0.06, p.z - p.l / 2 + t + 1.5);
    }
    const label = groundText(p.kind === 'finish' ? '終點' : p.kind === 'start' ? '起點' : `CP ${p.index}`, color);
    label.position.set(p.x, p.y + 0.07, p.kind === 'start' ? p.z + p.l / 2 - 7 : p.z);
    root.add(label);
  }

  // ---- moving / special objects ----
  const mirrors = [];
  const mats = {
    gate: new THREE.MeshStandardMaterial({ map: stripes('#b5452c', '#e8d9b5') }),
    sweeper: new THREE.MeshStandardMaterial({ map: planks() }),
    elevator: new THREE.MeshStandardMaterial({ map: planks() }),
    wall: new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 1, flatShading: true }),
    seesaw: new THREE.MeshStandardMaterial({ map: planks() }),
    pendulum: new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 1, flatShading: true }),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1 });
  for (const o of phys.objects) {
    const sh = o.shape;
    const g = sh.type === 'ball' ? new THREE.DodecahedronGeometry(sh.r * 1.05, 1) : new THREE.BoxGeometry(sh.hx * 2, sh.hy * 2, sh.hz * 2);
    if (sh.oy) g.translate(0, sh.oy, 0);
    const mesh = add(new THREE.Mesh(g, mats[o.kind] ?? mats.wall), true, true);
    const d = o.def;
    if (o.kind === 'wall') mesh.position.set(d.x, d.y, d.z);
    if (o.kind === 'gate') {
      for (const sx of [-1, 1]) {
        const post = add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 8, 0.6), postMat), true);
        post.position.set(d.x + sx * (d.w / 2 + 0.4), d.y + 4, d.z);
      }
    }
    if (o.kind === 'pendulum') {
      for (const sx of [-1, 1]) {
        const post = add(new THREE.Mesh(new THREE.BoxGeometry(0.8, d.pivotH, 0.8), postMat), true);
        post.position.set(d.x + sx * d.postX, d.y + d.pivotH / 2, d.z);
      }
      const beam = add(new THREE.Mesh(new THREE.BoxGeometry(d.postX * 2 + 0.8, 0.6, 0.8), postMat), true);
      beam.position.set(d.x, d.y + d.pivotH, d.z);
      const arm = add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, d.arm, 6), postMat), true);
      o.arm = arm;
    }
    if (o.kind === 'elevator') {
      const sign = textSprite('停住就會上升', 0xffcc33, 512);
      sign.position.set(d.x, d.y1 + 4, d.z);
      root.add(sign);
    }
    if (o.kind === 'seesaw') {
      const pivot = add(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.2, d.y + 1.5, 8), postMat), true);
      pivot.position.set(d.x, d.y - (d.y + 1.5) / 2, d.z);
    }
    if (o.body) mirrors.push({ o, mesh });
  }

  // ---- terrain + water + trees ----
  const t = phys.terrain ?? buildTerrain(level);
  const tg = new THREE.BufferGeometry();
  const pos = new Float32Array(t.cols * t.rows * 3);
  const col = new Float32Array(t.cols * t.rows * 3);
  const c = new THREE.Color();
  for (let r = 0; r < t.rows; r++) {
    for (let k = 0; k < t.cols; k++) {
      const i = r * t.cols + k;
      const h = t.heights[i];
      pos.set([t.minX + k * t.cellSize, h, t.minZ + r * t.cellSize], i * 3);
      const rel = h - level.water;
      const hx = t.heights[r * t.cols + Math.min(t.cols - 1, k + 1)] - t.heights[r * t.cols + Math.max(0, k - 1)];
      const hz = t.heights[Math.min(t.rows - 1, r + 1) * t.cols + k] - t.heights[Math.max(0, r - 1) * t.cols + k];
      const slope = Math.hypot(hx, hz) / (2 * t.cellSize);
      if (rel < 1.2) c.set(0xd9c98f);
      else if (slope > 0.75) c.set(0x8a7a66).lerp(new THREE.Color(0x6f655a), Math.min(1, slope - 0.75));
      else if (rel < 26) c.set(0x6aa84f).lerp(new THREE.Color(0x3f7a35), rel / 26).lerp(new THREE.Color(0x8c7a56), Math.max(0, slope - 0.45));
      else c.set(0x7d7466).lerp(new THREE.Color(0xeeeeee), Math.min(1, (rel - 26) / 30));
      col.set([c.r, c.g, c.b], i * 3);
    }
  }
  const idx = [];
  for (let r = 0; r < t.rows - 1; r++) {
    for (let k = 0; k < t.cols - 1; k++) {
      const a = r * t.cols + k;
      idx.push(a, a + t.cols, a + 1, a + 1, a + t.cols, a + t.cols + 1);
    }
  }
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  tg.setIndex(idx);
  tg.computeVertexNormals();
  add(new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })), false, true);

  const water = add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(t.cols * t.cellSize * 3, t.rows * t.cellSize * 3),
      new THREE.MeshStandardMaterial({ color: 0x2f7fc1, transparent: true, opacity: 0.85, roughness: 0.2, metalness: 0.1 }),
    ),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set((level.bounds.minX + level.bounds.maxX) / 2, level.water, (level.bounds.minZ + level.bounds.maxZ) / 2);

  const rng = createRng(level.seed ^ 0x51ed);
  const ridx = roadIndex(level, 16);
  const trees = [];
  for (let n = 0; n < 4000 && trees.length < 600; n++) {
    const x = t.minX + rng.next() * t.cols * t.cellSize;
    const z = t.minZ + rng.next() * t.rows * t.cellSize;
    const h = t.heightAt(x, z);
    const rel = h - level.water;
    if (rel < 2 || rel > 28) continue;
    if (Math.abs(t.heightAt(x + 2, z) - t.heightAt(x - 2, z)) + Math.abs(t.heightAt(x, z + 2) - t.heightAt(x, z - 2)) > 3) continue;
    const near = ridx.nearest(x, z, 1);
    if (near && near.d < 12) continue;
    trees.push([x, h, z, 0.7 + rng.next() * 0.8]);
  }
  const treeGeo = new THREE.ConeGeometry(2.2, 7, 7);
  treeGeo.translate(0, 3.5 + 1.5, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.35, 0.45, 2, 6);
  trunkGeo.translate(0, 1, 0);
  const leaves = new THREE.InstancedMesh(treeGeo, new THREE.MeshStandardMaterial({ color: 0x2e6b34, flatShading: true }), trees.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x6b4a2e }), trees.length);
  const m = new THREE.Matrix4();
  trees.forEach(([x, y, z, s], i) => {
    m.makeScale(s, s, s).setPosition(x, y, z);
    leaves.setMatrixAt(i, m);
    trunks.setMatrixAt(i, m);
  });
  add(leaves, false, false);
  add(trunks, false, false);

  return {
    sync() {
      for (const { o, mesh } of mirrors) {
        const p = o.body.translation();
        const q = o.body.rotation();
        mesh.position.set(p.x, p.y, p.z);
        mesh.quaternion.set(q.x, q.y, q.z, q.w);
        if (o.arm) {
          const d = o.def;
          const top = new THREE.Vector3(d.x, d.y + d.pivotH, d.z);
          o.arm.position.set((top.x + p.x) / 2, (top.y + p.y) / 2, d.z);
          o.arm.rotation.z = o.phi ?? 0;
        }
      }
    },
    dispose() {
      scene.remove(root);
      root.traverse((n) => {
        n.geometry?.dispose();
      });
    },
  };
}

function groundText(text, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
  g.font = '900 120px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 84);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 5), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = Math.PI; // readable from behind the car (looking toward +z)
  return m;
}

function textSprite(text, color, width = 256) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#000a';
  g.fillRect(0, 0, width, 96);
  g.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
  g.font = '900 64px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, width / 2, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t }));
  s.scale.set((8 * width) / 256, 3, 1);
  return s;
}
