import * as THREE from 'three';
import { buildTerrain, plazaWalls } from '../../../shared/level/generate.js';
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
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt(), roughness: 0.9 });
  const gravelMat = new THREE.MeshStandardMaterial({ map: gravelTex(), roughness: 1 });
  const skirtMat = new THREE.MeshStandardMaterial({ color: 0x7b6a58, roughness: 1 });

  // ---- roads ----
  for (const s of level.sections) {
    for (const r of s.routes) {
      for (const seg of r.segments) {
        let start = 0;
        for (let i = 1; i <= seg.length; i++) {
          const end = i === seg.length || (seg[i].surface ?? '') !== (seg[start].surface ?? '');
          if (!end) continue;
          const part = seg.slice(start, Math.min(seg.length, i + 1));
          if (part.length >= 2) {
            const t = roadTop(part);
            add(new THREE.Mesh(geo(t.positions, t.indices, t.uvs), seg[start].surface === 'gravel' ? gravelMat : roadMat));
          }
          start = i;
        }
        const k = roadSkirt(seg);
        add(new THREE.Mesh(geo(k.positions, k.indices), skirtMat), true, true);
      }
    }
  }

  // ---- plazas + arches ----
  const plazaMat = new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.95 });
  for (const p of level.plazas) {
    const box = add(new THREE.Mesh(new THREE.BoxGeometry(p.w, 2, p.l), plazaMat), false, true);
    box.position.set(p.x, p.y - 1, p.z);
    const color = p.kind === 'finish' ? 0xffcc33 : p.kind === 'start' ? 0x4da3ff : 0x4cd480;
    const mat = new THREE.MeshStandardMaterial({ color });
    // start arch at the exit, CP / finish arches at the entrance (you drive under them on arrival)
    const az = p.kind === 'start' ? p.z + p.l / 2 - 0.6 : p.z - p.l / 2 + 0.6;
    for (const sx of [-1, 1]) {
      const pole = add(new THREE.Mesh(new THREE.BoxGeometry(0.8, 8, 0.8), mat), true);
      pole.position.set(p.x + sx * (p.w / 2 - 0.5), p.y + 4, az);
    }
    const bannerMat = p.kind === 'finish' ? new THREE.MeshStandardMaterial({ map: checker() }) : mat;
    const banner = add(new THREE.Mesh(new THREE.BoxGeometry(p.w, 1.6, 0.4), bannerMat), true);
    banner.position.set(p.x, p.y + 8, az);
    const label = textSprite(p.kind === 'finish' ? '終點' : p.kind === 'start' ? '起點' : `CP ${p.index}`, color);
    label.position.set(p.x, p.y + 10.5, az);
    root.add(label);
  }

  const curbMat = new THREE.MeshStandardMaterial({ map: stripes('#e53935', '#ffffff') });
  for (const w of plazaWalls(level)) {
    const m = add(new THREE.Mesh(new THREE.BoxGeometry(w.hx * 2, w.hy * 2, w.hz * 2), curbMat), true, true);
    m.position.set(w.x, w.y, w.z);
  }

  // ---- moving / special objects ----
  const mirrors = [];
  const mats = {
    gate: new THREE.MeshStandardMaterial({ map: stripes('#e53935', '#ffffff') }),
    sweeper: new THREE.MeshStandardMaterial({ map: stripes('#ff9800', '#222222') }),
    elevator: new THREE.MeshStandardMaterial({ map: stripes('#ffcc33', '#333333') }),
    wall: new THREE.MeshStandardMaterial({ color: 0x8d8d8d }),
    seesaw: new THREE.MeshStandardMaterial({ color: 0xb07a45 }),
    pendulum: new THREE.MeshStandardMaterial({ color: 0x3a3f58, metalness: 0.4, roughness: 0.4 }),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x666b7a });
  for (const o of phys.objects) {
    const sh = o.shape;
    const g = sh.type === 'ball' ? new THREE.SphereGeometry(sh.r, 24, 16) : new THREE.BoxGeometry(sh.hx * 2, sh.hy * 2, sh.hz * 2);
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
  const t = buildTerrain(level);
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
      if (rel < 1.5) c.set(0xd9c98f);
      else if (rel < 22) c.set(0x5f9e4a).lerp(new THREE.Color(0x3f7a35), rel / 22);
      else c.set(0x7d7466).lerp(new THREE.Color(0xeeeeee), Math.min(1, (rel - 22) / 30));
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
  add(new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true })), false, true);

  const water = add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(t.cols * t.cellSize * 3, t.rows * t.cellSize * 3),
      new THREE.MeshStandardMaterial({ color: 0x2f7fc1, transparent: true, opacity: 0.85, roughness: 0.2, metalness: 0.1 }),
    ),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set((level.bounds.minX + level.bounds.maxX) / 2, level.water, (level.bounds.minZ + level.bounds.maxZ) / 2);

  const rng = createRng(level.seed ^ 0x51ed);
  const trees = [];
  for (let n = 0; n < 2500 && trees.length < 450; n++) {
    const x = t.minX + rng.next() * t.cols * t.cellSize;
    const z = t.minZ + rng.next() * t.rows * t.cellSize;
    const h = t.heightAt(x, z);
    const rel = h - level.water;
    if (rel < 2 || rel > 24) continue;
    if (nearRoad(level, x, z)) continue;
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

function nearRoad(level, x, z) {
  for (const s of level.sections) {
    if (z < s.z0 - 40 || z > s.z1 + 40) continue;
    for (const r of s.routes) if (Math.abs(x - r.x) < 30) return true;
  }
  for (const p of level.plazas) if (Math.abs(z - p.z) < 40 && Math.abs(x - p.x) < p.w / 2 + 20) return true;
  return false;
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
