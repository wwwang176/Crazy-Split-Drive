import * as THREE from 'three';
import { buildTerrain, roadIndex, toWorld } from '../../../shared/level/generate.js';
import { createRng } from '../../../shared/rng.js';
import { roadSkirt, roadTop } from './roadGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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
  const moundMat = new THREE.MeshStandardMaterial({ map: dirt(), color: 0xd8c39a, roughness: 1 });
  const moundSide = new THREE.MeshStandardMaterial({ color: 0x9c7c55, roughness: 1 });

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
              const dirtDeck = first.deck === 'dirt';
              add(new THREE.Mesh(geo(t.positions, t.indices, t.uvs), dirtDeck ? moundMat : deckMat), true, true);
              const k = roadSkirt(part, 0.8);
              add(new THREE.Mesh(geo(k.positions, k.indices), dirtDeck ? moundSide : beamMat), true, true);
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

  // ---- discs: a small painted circle on a flat dirt apron (no gantry) ----
  const padMat = new THREE.MeshStandardMaterial({ color: 0xcdb48a, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  for (const p of level.plazas) {
    const pad = add(new THREE.Mesh(new THREE.CircleGeometry(p.r + 7, 40), padMat), false, true);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(p.x, p.y - 0.02, p.z);
    const color = p.kind === 'finish' ? 0xffcc33 : p.kind === 'start' ? 0x4da3ff : 0x4cd480;
    const fill = add(
      new THREE.Mesh(
        new THREE.CircleGeometry(p.r, 40),
        p.kind === 'finish' ? new THREE.MeshBasicMaterial({ map: checker() }) : new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35 }),
      ),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(p.x, p.y + 0.04, p.z);
    const ring = add(new THREE.Mesh(new THREE.RingGeometry(p.r - 0.5, p.r, 48), new THREE.MeshBasicMaterial({ color })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, p.y + 0.05, p.z);
    const label = textSprite(p.kind === 'finish' ? '終點' : p.kind === 'start' ? '起點' : `CP ${p.index}`, color);
    label.scale.set(3.6, 1.35, 1);
    label.position.set(p.x, p.y + 11, p.z);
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
    spinner: new THREE.MeshStandardMaterial({ map: stripes('#d9a020', '#2b2b2b') }),
    post: new THREE.MeshStandardMaterial({ map: stripes('#d23a3a', '#f2f2f2') }),
    cannonball: new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.4, metalness: 0.6 }),
    crate: new THREE.MeshStandardMaterial({ map: planks(), color: 0xe0b070 }),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1 });
  for (const o of phys.objects) {
    const sh = o.shape;
    const g = sh.type === 'ball' ? new THREE.DodecahedronGeometry(sh.r * 1.05, 1) : sh.type === 'cross' ? crossGeometry(sh) : new THREE.BoxGeometry(sh.hx * 2, sh.hy * 2, sh.hz * 2);
    if (sh.oy) g.translate(0, sh.oy, 0);
    const mesh = add(new THREE.Mesh(g, mats[o.kind] ?? mats.wall), true, true);
    const d = o.def;
    const yaw = d.yaw ?? 0;
    const place = (m, lx, y, lz) => {
      const w = toWorld(d.x, d.z, yaw, lx, lz);
      m.position.set(w.x, y, w.z);
      m.rotation.y = yaw;
      return m;
    };
    if (o.kind === 'wall') place(mesh, 0, d.y, 0);
    if (o.kind === 'post') place(mesh, 0, d.y + d.hy, 0);
    if (o.kind === 'cannonball') {
      // carriage + wheels + barrel aimed across the trail
      const gun = new THREE.Group();
      const iron = new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.5, metalness: 0.5 });
      const carriage = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 1.2), postMat);
      carriage.position.y = 0.5;
      gun.add(carriage);
      for (const sz of [-0.7, 0.7]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.2, 12), postMat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(0, 0.55, sz);
        gun.add(wheel);
      }
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 2.4, 14), iron);
      barrel.rotation.z = (-Math.PI / 2) * d.side; // muzzle toward the trail
      barrel.position.set(0.6 * d.side, d.height, 0);
      gun.add(barrel);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.08, 8, 16), iron);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(1.8 * d.side, d.height, 0);
      gun.add(ring);
      gun.traverse((n) => n.isMesh && (n.castShadow = true));
      place(gun, d.cannonX, d.y, 0);
      root.add(gun);
      o.barrel = barrel;
    }
    if (o.kind === 'spinner') {
      place(add(new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 2.8, 10), postMat), true), 0, d.y + 1.4, 0);
    }
    if (o.kind === 'gate') {
      for (const sx of [-1, 1]) place(add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 8, 0.6), postMat), true), sx * (d.w / 2 + 0.4), d.y + 4, 0);
    }
    if (o.kind === 'pendulum') {
      for (const sx of [-1, 1]) place(add(new THREE.Mesh(new THREE.BoxGeometry(0.8, d.pivotH, 0.8), postMat), true), sx * d.postX, d.y + d.pivotH / 2, 0);
      place(add(new THREE.Mesh(new THREE.BoxGeometry(d.postX * 2 + 0.8, 0.6, 0.8), postMat), true), 0, d.y + d.pivotH, 0);
      const arm = add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, d.arm, 6), postMat), true);
      arm.rotation.order = 'YXZ';
      o.arm = arm;
    }
    if (o.kind === 'elevator') {
      const sign = textSprite('停住就會上升', 0xffcc33, 512);
      sign.position.set(d.x, d.y1 + 4, d.z);
      root.add(sign);
    }
    if (o.kind === 'seesaw') {
      const pivot = add(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.2, 6, 8), postMat), true);
      pivot.position.set(d.x, d.y - 3.3, d.z);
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
        if (o.barrel) {
          // recoil for a moment after each shot
          const since = o.fired == null ? 9 : phys.time() - o.fired;
          o.barrel.position.x = (0.6 - 0.5 * Math.max(0, 1 - since / 0.4)) * o.def.side;
        }
        if (o.arm) {
          const d = o.def;
          o.arm.position.set((d.x + p.x) / 2, (d.y + d.pivotH + p.y) / 2, (d.z + p.z) / 2);
          o.arm.rotation.set(0, d.yaw ?? 0, o.phi ?? 0);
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

/** Revolving door: three arms round the hub, as one geometry. */
function crossGeometry({ arm, inner, hy, hw }) {
  const parts = [];
  const half = (arm - inner) / 2;
  for (let k = 0; k < 3; k++) {
    const a = (k * 2 * Math.PI) / 3;
    const g = new THREE.BoxGeometry(hw * 2, hy * 2, half * 2);
    g.translate(0, 0, inner + half);
    g.rotateY(a);
    parts.push(g);
  }
  return mergeGeometries(parts);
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
