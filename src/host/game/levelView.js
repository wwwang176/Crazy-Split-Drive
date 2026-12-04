import * as THREE from 'three';
import { buildTerrain, roadIndex, toWorld } from '../../../shared/level/generate.js';
import { terrainTiles, ZONE } from './terrainTiles.js';
import { createRng } from '../../../shared/rng.js';
import { APRON, apron, roadSkirt, roadTop } from './roadGeometry.js';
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
        const edge = Math.min(1, Math.min(u, 1 - u) / 0.07); // short fade: a clean edge on the grass
        const rut = 1 - 0.07 * Math.exp(-(((u - 0.3) / 0.05) ** 2)) - 0.07 * Math.exp(-(((u - 0.7) / 0.05) ** 2));
        const n = 0.95 + Math.random() * 0.07; // matte, barely grainy
        const i = (y * s + x) * 4;
        img.data[i] = 206 * n * rut;
        img.data[i + 1] = 184 * n * rut;
        img.data[i + 2] = 148 * n * rut;
        img.data[i + 3] = 255 * edge;
      }
    }
    g.putImageData(img, 0, 0);
  });
const planks = () =>
  canvasTex('planks', (g, s) => {
    for (let i = 0; i < 8; i++) {
      const v = 150 + Math.floor(Math.random() * 20);
      g.fillStyle = `rgb(${v + 30},${v + 8},${v - 25})`;
      g.fillRect(0, (i * s) / 8, s, s / 8 - 2);
      g.fillStyle = '#8a6c50';
      g.fillRect(0, ((i + 1) * s) / 8 - 2, s, 2);
    }
  });
/** Ice on the ground: pale blue with cloudy patches and fine white cracks; tiles seamlessly. */
const iceGroundTex = () =>
  canvasTex(
    'iceGround',
    (g, s) => {
      g.fillStyle = '#cfe6ef';
      g.fillRect(0, 0, s, s);
      const wrap = (draw) => {
        for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) draw(ox, oy);
      };
      // cloudy patches: frosty white and deeper clear blue
      for (let k = 0; k < 26; k++) {
        const [x, y, r] = [Math.random() * s, Math.random() * s, s * (0.06 + Math.random() * 0.16)];
        const white = k % 3 !== 0;
        wrap((ox, oy) => {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          gr.addColorStop(0, white ? 'rgba(245,251,255,0.55)' : 'rgba(150,196,218,0.45)');
          gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        });
      }
      // cracks
      g.lineWidth = 1.1;
      for (let k = 0; k < 6; k++) {
        const pts = [[Math.random() * s, Math.random() * s]];
        for (let j = 0; j < 5; j++) {
          const [x, y] = pts[pts.length - 1];
          pts.push([x + (Math.random() - 0.5) * s * 0.18, y + (Math.random() - 0.5) * s * 0.18]);
        }
        g.strokeStyle = k % 2 ? 'rgba(255,255,255,0.85)' : 'rgba(120,165,190,0.55)';
        wrap((ox, oy) => {
          g.beginPath();
          pts.forEach(([x, y], j) => (j ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy)));
          g.stroke();
        });
      }
    },
    256,
  );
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
  const t = phys.terrain ?? buildTerrain(level);
  const chunkGeo = new THREE.IcosahedronGeometry(1, 0);
  const chunkMat = new THREE.MeshStandardMaterial({ color: 0xf2fbff, emissive: 0x2a4652, roughness: 0.1, flatShading: true, transparent: true, opacity: 0.85 });
  // wooden decks are drawn just in front of the ground where they meet it at the same height (bridge
  // ends, the narrow bridge's widening ends over solid ground), so the two never flicker
  const onTop = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
  const deckMat = new THREE.MeshStandardMaterial({ map: planks(), roughness: 1, ...onTop });
  const puddleGeo = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
  const puddleMat = new THREE.MeshStandardMaterial({ color: 0x9a8364, roughness: 0.25, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x8a6c50, roughness: 1 });
  const moundMat = new THREE.MeshStandardMaterial({ map: dirt(), roughness: 1, flatShading: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const moundSide = new THREE.MeshStandardMaterial({ color: 0xa8916f, roughness: 1, flatShading: true });
  const moundSideMat = new THREE.MeshStandardMaterial({ map: dirt(), roughness: 1, flatShading: true, side: THREE.DoubleSide });
  // overlapping see-through strips (crossings, around the discs) are drawn in one fixed order,
  // otherwise the order flips with the camera and the overlap flickers
  let order = 10;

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
            if (first.deck === 'dirt') {
              // a dirt mound (moguls): its shoulders slope down onto the ground like any trail edge
              const rb = drapedRibbon(part, t, 0.25);
              const mesh = add(new THREE.Mesh(geo(rb.positions, rb.indices, rb.uvs), moundMat), true, true);
              mesh.renderOrder = order++;
              // the bumps carry on over the ground beside the trail (no smooth lane round them)
              const ap = apron(part, t.heightAt, 0.06);
              add(new THREE.Mesh(geo(ap.positions, ap.indices, ap.uvs), moundSideMat), true, true);
            } else if (first.deck) {
              const t = roadTop(part);
              const dirtDeck = first.deck === 'dirt';
              add(new THREE.Mesh(geo(t.positions, t.indices, t.uvs), dirtDeck ? moundMat : deckMat), true, true);
              const k = roadSkirt(part, 0.8);
              add(new THREE.Mesh(geo(k.positions, k.indices), dirtDeck ? moundSide : beamMat), true, true);
            } else if (first.surface === 'ice') {
              // ice: the ground itself is drawn as ice (terrain tiles); a few chunks of ice along its outer edge
              part.forEach((p, k) => {
                if (k % 2) return;
                const a = part[Math.max(0, k - 1)];
                const b = part[Math.min(part.length - 1, k + 1)];
                const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
                for (const side of [-1, 1]) {
                  const off = p.w / 2 + APRON - 0.7 + ((k * 7919) % 10) / 20; // along the outer edge of the sheet
                  const x = p.x + ((b.z - a.z) / L) * off * side;
                  const z = p.z - ((b.x - a.x) / L) * off * side;
                  const r = 0.25 + ((k * 31 + (side > 0 ? 7 : 0)) % 5) * 0.08;
                  const chunk = add(new THREE.Mesh(chunkGeo, chunkMat), true, true);
                  chunk.position.set(x, t.heightAt(x, z) + r * 0.4, z);
                  chunk.scale.setScalar(r);
                  chunk.rotation.set(k, k * 2.3, side);
                }
              });
            }
            if (first.surface === 'mud') {
              // mud: the ground is painted brown (below); dark wet puddles lie about on it
              part.forEach((p, k) => {
                if (k % 2) return;
                const a = part[Math.max(0, k - 1)];
                const b = part[Math.min(part.length - 1, k + 1)];
                const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
                const off = (((k * 7919) % 13) / 12 - 0.5) * (p.w + 2); // across the trail, a little past its edges
                const x = p.x + ((b.z - a.z) / L) * off;
                const z = p.z - ((b.x - a.x) / L) * off;
                const pud = add(new THREE.Mesh(puddleGeo, puddleMat), false, true);
                pud.position.set(x, Math.max(p.y, t.heightAt(x, z)) + 0.04, z);
                pud.scale.set(0.9 + ((k * 31) % 7) * 0.12, 1, 0.6 + ((k * 17) % 5) * 0.1);
                pud.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) + ((k * 13) % 7) * 0.2;
              });
            }
            // plain trail (dirt / mud) is painted into the terrain itself (spec §17)
          }
          start = i;
        }
      }
    }
  }

  // ---- discs: a dirt clearing; only start and finish are marked (junctions on the way are unmarked) ----
  for (const p of level.plazas) {
    if (p.kind === 'cp') continue; // the clearing itself is painted ground
    const color = p.kind === 'finish' ? 0xe2c46a : 0x86a9cc;
    const fill = add(
      new THREE.Mesh(
        new THREE.CircleGeometry(p.r, 40),
        p.kind === 'finish' ? new THREE.MeshBasicMaterial({ map: checker() }) : new THREE.MeshStandardMaterial({ color, roughness: 1, transparent: true, opacity: 0.45 }),
      ),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(p.x, p.y + 0.04, p.z);
    fill.renderOrder = 100000;
    const ring = add(new THREE.Mesh(new THREE.RingGeometry(p.r - 0.5, p.r, 48), new THREE.MeshStandardMaterial({ color, roughness: 1 })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, p.y + 0.05, p.z);
    // a small flag at the rim (about 1.5× the truck's height): enough to spot the disc up close, not a
    // beacon across the map (finding it is the navigator's job)
    const side = (p.spawnYaw ?? 0) + Math.PI / 2;
    const fx = p.x + Math.sin(side) * (p.r + 0.7);
    const fz = p.z + Math.cos(side) * (p.r + 0.7);
    const poleH = 3.2;
    const pole = add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, poleH, 6), new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 1 })), true);
    pole.position.set(fx, p.y + poleH / 2, fz);
    const cloth = add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(1.1, 0.7),
        p.kind === 'finish' ? new THREE.MeshStandardMaterial({ map: checker(), roughness: 1, side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide }),
      ),
      true,
    );
    cloth.position.set(fx + Math.sin(side) * 0.55, p.y + poleH - 0.4, fz + Math.cos(side) * 0.55);
    cloth.rotation.y = side - Math.PI / 2;
  }

  // ---- moving / special objects ----
  const mirrors = [];
  const mats = {
    gate: new THREE.MeshStandardMaterial({ map: stripes('#c0705a', '#ece5d6'), roughness: 1 }),
    sweeper: new THREE.MeshStandardMaterial({ map: planks() }),
    elevator: new THREE.MeshStandardMaterial({ map: planks(), ...onTop }),
    wall: new THREE.MeshStandardMaterial({ color: 0xbdb6aa, roughness: 1, flatShading: true }),
    seesaw: new THREE.MeshStandardMaterial({ map: planks(), ...onTop }),
    pendulum: new THREE.MeshStandardMaterial({ color: 0xa39d94, roughness: 1, flatShading: true }),
    spinner: new THREE.MeshStandardMaterial({ map: stripes('#d3b25c', '#5a5652'), roughness: 1 }),
    post: new THREE.MeshStandardMaterial({ map: stripes('#c96b5f', '#efe9df'), roughness: 1 }),
    cannonball: new THREE.MeshStandardMaterial({ color: 0x4a4744, roughness: 0.8, flatShading: true }),
    crate: new THREE.MeshStandardMaterial({ map: planks(), color: 0xf0dcc0, roughness: 1 }),
    ferry: new THREE.MeshStandardMaterial({ map: planks(), color: 0xd8c8b0, roughness: 1, ...onTop }),
  };
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8a6c50, roughness: 1, flatShading: true });
  const specials = []; // per-frame updates for things that are not a single mirrored body
  // the lowest ground round (x, z) out to r: posts and walls reach down into it, so none hangs over a pit
  const floorUnder = (x, z, r = 0.5) => Math.min(t.heightAt(x, z), t.heightAt(x + r, z), t.heightAt(x - r, z), t.heightAt(x, z + r), t.heightAt(x, z - r)) - 0.4;
  for (const o of phys.objects) {
    const sh = o.shape;
    if (sh.type === 'none') {
      buildSpecial(o);
      continue;
    }
    const d = o.def;
    const yaw = d.yaw ?? 0;
    let g = sh.type === 'ball' ? new THREE.IcosahedronGeometry(sh.r * 1.05, 1) : sh.type === 'cross' ? crossGeometry(sh) : new THREE.BoxGeometry(sh.hx * 2, sh.hy * 2, sh.hz * 2);
    if (o.kind === 'wall') {
      // a wall's face goes on down to the ground in front of it (the elevator's far side stands over its pit)
      let floor = Infinity;
      for (const lx of [-sh.hx, 0, sh.hx]) {
        for (const lz of [-sh.hz, sh.hz]) {
          const w = toWorld(d.x, d.z, yaw, lx, lz);
          floor = Math.min(floor, floorUnder(w.x, w.z, 0.3));
        }
      }
      const extra = d.y - sh.hy - floor;
      if (extra > 0) g = new THREE.BoxGeometry(sh.hx * 2, sh.hy * 2 + extra, sh.hz * 2).translate(0, -extra / 2, 0);
    }
    if (sh.oy) g.translate(0, sh.oy, 0);
    const mesh = add(new THREE.Mesh(g, mats[o.kind] ?? mats.wall), true, true);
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
      const iron = new THREE.MeshStandardMaterial({ color: 0x55524e, roughness: 0.8, flatShading: true });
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
      place(add(new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 2.8, 10), postMat), true), 0, d.y + 1.4, 0);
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
    if (o.kind === 'seesaw') {
      // the pivot post stands on the floor of the pit, however deep it is there
      const top = d.y - 0.3;
      const h = Math.max(1, top - floorUnder(d.x, d.z, 1.2));
      const pivot = add(new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, h, 8), postMat), true);
      pivot.position.set(d.x, top - h / 2, d.z);
    }
    if (o.kind === 'elevator') {
      // a hydraulic ram under the deck: a sleeve standing in the pit, and the ram rising out of it with the deck
      const c = toWorld(d.x, d.z, yaw, 0, 0);
      const floor = floorUnder(c.x, c.z, 1);
      const metal = new THREE.MeshStandardMaterial({ color: 0x8f969a, roughness: 0.5, metalness: 0.3, flatShading: true });
      const low = d.y - 1.1; // just under the deck at its lowest
      if (low - floor > 0.2) add(new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, low - floor, 12), postMat), true).position.set(c.x, (low + floor) / 2, c.z);
      const ram = add(new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1, 12).translate(0, -0.5, 0), metal), true);
      specials.push((pose) => {
        const under = pose(o.body).p.y - 0.5;
        ram.position.set(c.x, under, c.z);
        ram.scale.y = Math.max(0.01, under - floor);
      });
    }
    if (o.body) mirrors.push({ o, mesh });
  }

  function buildSpecial(o) {
    const d = o.def;
    const yaw = d.yaw ?? 0;
    const at = (lx, lz) => toWorld(d.x, d.z, yaw, lx, lz);
    const wood = new THREE.MeshStandardMaterial({ map: planks(), roughness: 1, ...onTop });
    const box = (w, h, l, mat, lx, y, lz, rot = yaw) => {
      const m = add(new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat), true, true);
      const p = at(lx, lz);
      m.position.set(p.x, y, p.z);
      m.rotation.y = rot;
      return m;
    };
    if (o.kind === 'boost') {
      // a dark pad across the trail with a yellow rim and three chevrons the way it shoves; they glow in a
      // running wave, and flash when the truck sets it off
      const pad = box(d.drawW, 0.08, d.len, new THREE.MeshStandardMaterial({ color: 0x3d4248, roughness: 0.9 }), 0, d.y + 0.02, 0);
      pad.castShadow = false;
      for (const sz of [-1, 1]) box(d.drawW, 0.1, 0.25, new THREE.MeshStandardMaterial({ color: 0xe8b23a, roughness: 0.9 }), 0, d.y + 0.03, (sz * (d.len - 0.25)) / 2).castShadow = false;
      const shape = new THREE.Shape();
      // a chevron pointing +y: 2.4 m wide, 0.55 m thick
      shape.moveTo(-1.2, -0.5);
      shape.lineTo(0, 0.45);
      shape.lineTo(1.2, -0.5);
      shape.lineTo(1.2, -1.05);
      shape.lineTo(0, -0.1);
      shape.lineTo(-1.2, -1.05);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2); // lie flat, pointing local +z
      const chevrons = [-1, 0, 1].map((k) => {
        const mat = new THREE.MeshBasicMaterial({ color: 0xffc93c, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const m = add(new THREE.Mesh(geo, mat), false, false);
        const p = at(0, k + 0.3); // chevrons 1 m apart along the trail, kept on the pad
        m.position.set(p.x, d.y + 0.075, p.z);
        m.rotation.y = yaw;
        return { m, mat, k };
      });
      const dim = new THREE.Color(0x8a6a2a);
      const lit = new THREE.Color(0xffd24a);
      const flash = new THREE.Color(0xffffff);
      specials.push(() => {
        const t = phys.time();
        const since = t - o.fired;
        for (const c of chevrons) {
          const wave = 0.5 + 0.5 * Math.sin(t * 7 - c.k * 1.6); // runs the way the arrow points
          c.mat.color.copy(dim).lerp(lit, wave);
          if (since >= 0 && since < 0.5) c.mat.color.lerp(flash, 1 - since / 0.5);
        }
      });
    } else if (o.kind === 'rails') {
      // two planks a wheel wide, on beams and posts down into the pit
      // drawn 0.6 m longer at each end, lying on the trail, so they sit on the ground instead of stopping at its edge
      for (const sx of [-1, 1]) box(d.railW, 0.16, d.len + 1.2, wood, (sx * d.gauge) / 2, d.y - 0.08, 0);
      for (let z = -d.len / 2 + 1; z <= d.len / 2 - 1 + 1e-6; z += 3) {
        box(d.gauge + d.railW + 0.4, 0.14, 0.3, postMat, 0, d.y - 0.25, z);
        for (const sx of [-1, 1]) {
          // each post stands on the floor of the pit under it
          const lx = sx * (d.gauge / 2 + d.railW / 2 + 0.1);
          const w = at(lx, z);
          const h = Math.max(1, d.y - 0.3 - floorUnder(w.x, w.z, 0.2));
          box(0.22, h, 0.22, postMat, lx, d.y - 0.3 - h / 2, z);
        }
      }
    } else if (o.kind === 'fan') {
      // a big fan on a mast facing across the trail, and streaks of wind blowing over it
      const toRoad = yaw + (d.side > 0 ? Math.PI / 2 : -Math.PI / 2); // facing +x·side
      const mast = box(0.35, 3.2, 0.35, postMat, 0, d.y + 1.6, 0);
      void mast;
      const head = new THREE.Group();
      const p0 = at(0, 0);
      head.position.set(p0.x, d.y + 3.4, p0.z);
      head.rotation.y = toRoad;
      root.add(head);
      const metal = new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.7, flatShading: true });
      const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 1.2, 10), metal);
      housing.rotation.x = Math.PI / 2;
      housing.position.z = -0.4;
      head.add(housing);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.08, 6, 24), metal);
      ring.position.z = 0.35;
      head.add(ring);
      const rotor = new THREE.Group();
      rotor.position.z = 0.35;
      head.add(rotor);
      const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.8, flatShading: true, side: THREE.DoubleSide });
      for (let k = 0; k < 3; k++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.5, 0.06), bladeMat);
        blade.position.y = 0.8;
        const arm = new THREE.Group();
        arm.rotation.z = (k * 2 * Math.PI) / 3;
        arm.add(blade);
        rotor.add(arm);
      }
      head.traverse((n) => n.isMesh && (n.castShadow = true));
      // wind streaks: thin white dashes drifting across, as many and as bright as the gust is strong
      const streakMat = new THREE.MeshBasicMaterial({ color: 0xf6fbff, transparent: true, opacity: 0, depthWrite: false });
      const streaks = [];
      const across = 8 / 2 + 3 + 6; // from the fan to past the far edge
      for (let k = 0; k < 28; k++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.2), streakMat);
        m.rotation.y = toRoad;
        root.add(m);
        streaks.push({ m, lz: ((k * 0.618) % 1 - 0.5) * d.len, y: 0.5 + ((k * 0.37) % 1) * 2.4, off: (k * 0.29) % 1 });
      }
      specials.push(() => {
        const t = phys.time();
        rotor.rotation.z -= 0.05 + o.gust * 0.6;
        streakMat.opacity = 0.15 + 0.55 * o.gust; // the wind never stops
        for (const st of streaks) {
          const u = (t * (0.45 + 0.9 * o.gust) + st.off) % 1; // position across, fan → far side
          const p = at(d.side * (1.5 + u * across), st.lz);
          st.m.position.set(p.x, d.y + st.y, p.z);
        }
      });
    } else if (o.kind === 'turntable') {
      // the disc (follows its body) on a stone ring
      const disc = add(new THREE.Mesh(new THREE.CylinderGeometry(d.radius, d.radius, 0.4, 40), new THREE.MeshStandardMaterial({ map: planks(), roughness: 1 })), false, true);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.02, d.radius * 2 - 0.6), new THREE.MeshStandardMaterial({ color: 0xd8c27a, roughness: 1 }));
      stripe.position.y = 0.21; // a painted band across: shows which way it is pointing
      disc.add(stripe);
      const base = add(new THREE.Mesh(new THREE.TorusGeometry(d.radius + 0.15, 0.25, 6, 40), new THREE.MeshStandardMaterial({ color: 0xbdb6aa, roughness: 1, flatShading: true })), false, true);
      const c = at(0, 0);
      base.position.set(c.x, d.y - 0.15, c.z);
      base.rotation.x = Math.PI / 2;
      specials.push((pose) => {
        const { p, q } = pose(o.body);
        disc.position.set(p.x, p.y - 0.2, p.z);
        disc.quaternion.set(q.x, q.y, q.z, q.w);
      });
    } else if (o.kind === 'piles') {
      // square steel piles: dark sides, a top with a yellow/grey hazard border so the field shows even
      // when every pile is flush with the trail. One instanced mesh per field.
      const top = (() => {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.fillStyle = '#8a8780';
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = '#d6b44a';
        for (let k = -64; k < 128; k += 16) {
          g.beginPath();
          g.moveTo(k, 0);
          g.lineTo(k + 8, 0);
          g.lineTo(k + 8 - 64, 64);
          g.lineTo(k - 64, 64);
          g.fill();
        }
        g.fillStyle = '#8a8780';
        g.fillRect(10, 10, 44, 44);
        g.strokeStyle = '#5f5c56';
        g.lineWidth = 3;
        g.strokeRect(1.5, 1.5, 61, 61);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
      })();
      const side = new THREE.MeshStandardMaterial({ color: 0x9a958b, roughness: 0.9, flatShading: true });
      // drawn only as deep as it stands out (plus a little), so it never pokes out of an embankment below
      const geo = new THREE.BoxGeometry(d.half * 2, 1, d.half * 2);
      geo.translate(0, -0.5, 0); // origin at the top face; scaled in y to the visible height
      const mesh = new THREE.InstancedMesh(geo, [side, side, top, side, side, side], o.bodies.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      root.add(mesh);
      const m4 = new THREE.Matrix4();
      const qt = new THREE.Quaternion();
      const scale = new THREE.Vector3(1, 1, 1);
      const v = new THREE.Vector3();
      const surface = 0.03; // a hair above the painted trail, so flush tops do not flicker
      specials.push((pose) => {
        o.bodies.forEach((b, i) => {
          const { p, q } = pose(b);
          const top = p.y + 1.5; // the body centre is 1.5 m below its top
          v.set(p.x, top + surface, p.z);
          scale.y = Math.max(0, top - d.y) + 0.25;
          m4.compose(v, qt.set(q.x, q.y, q.z, q.w), scale);
          mesh.setMatrixAt(i, m4);
        });
        mesh.instanceMatrix.needsUpdate = true;
      });
    }
  }

  // ---- terrain + water + trees ----
  const N = t.cols * t.rows;
  const vh = new Float32Array(N); // drawn height of each grid point
  const col = new Float32Array(N * 3);
  const c = new THREE.Color();
  const grassLo = new THREE.Color(0x93b177);
  const grassHi = new THREE.Color(0x7c9e64);
  const earth = new THREE.Color(0xb59d7c);
  const rock = new THREE.Color(0xd6d0c4);
  const rockDark = new THREE.Color(0xc1b9ab);
  const sand = new THREE.Color(0xd9ceb0);
  const snow = new THREE.Color(0xeeece6);
  const H = (k, r) => t.heights[r * t.cols + k];
  const ss = (e0, e1, v) => {
    const u = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
    return u * u * (3 - 2 * u);
  };
  // colour per vertex from slope and height, blended smoothly (no sawtooth); flat shading gives the facets
  const colourAt = (ay, slope) => {
    const rel = ay - level.water;
    c.copy(grassLo).lerp(grassHi, Math.min(1, Math.max(0, rel) / 28));
    c.lerp(earth, ss(0.5, 1.0, slope) * 0.55);
    c.lerp(rock, ss(1.1, 1.6, slope));
    c.lerp(rockDark, ss(1.8, 2.6, slope) * 0.5);
    c.lerp(snow, ss(30, 48, rel) * (1 - ss(1.1, 1.6, slope) * 0.5));
    c.lerp(sand, 1 - ss(0.6, 1.8, rel));
    return c;
  };
  const dirtCol = new THREE.Color(0xc8bb9f); // soft, greyish dirt that sits quietly in the landscape
  const mudCol = new THREE.Color(0xb09c7b); // a little darker and browner than the dirt (spec §26)
  for (let r = 0; r < t.rows; r++) {
    for (let k = 0; k < t.cols; k++) {
      const i = r * t.cols + k;
      let h = H(k, r);
      // under a trail the ground is drawn at the road's own height (the collider there is the road)
      const edge = t.trailEdge[i];
      // ...but not where the ground has dropped away: past the end of a trail that stops at a pit (rails,
      // rope bridge, seesaw, platforms) or under a bridge deck, a point can be near the trail's end yet
      // over the pit. Lifting it hung a sheet of ground over the pit, level with (and flickering against)
      // the planks
      const below = Number.isFinite(t.roadY[i]) ? t.roadY[i] - h : 0; // how far the ground lies under the road
      if (edge <= 0.3 && Number.isFinite(t.roadY[i]) && below < 0.5) h = Math.max(h, t.roadY[i]);
      vh[i] = h;
      const sx = (H(Math.min(t.cols - 1, k + 1), r) - H(Math.max(0, k - 1), r)) / (2 * t.cellSize);
      const sz = (H(k, Math.min(t.rows - 1, r + 1)) - H(k, Math.max(0, r - 1))) / (2 * t.cellSize);
      const fc = colourAt(h, Math.hypot(sx, sz));
      // trails and disc clearings are painted: bare dirt (or mud) fading out past the edge
      const mud = t.surface[i] === ZONE.mud;
      // mud: as far as its drag runs; none down a pit wall
      const paint = 0.92 * (1 - ss(-0.6, mud ? 3.2 : 2.2, edge)) * (1 - ss(0.5, 2, below));
      if (paint > 0) fc.lerp(mud ? mudCol : dirtCol, paint);
      col.set([fc.r, fc.g, fc.b], i * 3);
    }
  }
  // one mesh per tile (the camera only draws the tiles it can see); icy ground is the terrain's own
  // triangles drawn in ice, so the ice lies exactly on the ground with nothing to flicker against it
  const groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const skirtMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
  const iceGround = new THREE.MeshStandardMaterial({ map: iceGroundTex(), roughness: 0.12, metalness: 0.08, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  // how much ice a grid point shows: solid on an icy trail and out to APRON past its edge, then fading
  const iceA = (i) => (t.surface[i] === ZONE.ice ? 1 - ss(APRON - 0.7, APRON + 0.3, t.trailEdge[i]) : 0);
  const tiles = (t.tiles ??= terrainTiles(t));
  for (const tl of tiles) {
    const g = new THREE.BufferGeometry();
    const local = new Map();
    const P = [];
    const Nm = [];
    const C = [];
    const U = [];
    const vert = (gi, drop = 0) => {
      const key = drop ? -gi - 1 : gi;
      if (local.has(key)) return local.get(key);
      const c = gi % t.cols;
      const r = Math.floor(gi / t.cols);
      const x = t.minX + c * t.cellSize;
      const z = t.minZ + r * t.cellSize;
      P.push(x, vh[gi] - drop, z);
      // normals from the grid (at this tile's step), the same on both sides of a tile edge
      const s = tl.step;
      const hx = vh[r * t.cols + Math.min(t.cols - 1, c + s)] - vh[r * t.cols + Math.max(0, c - s)];
      const hz = vh[Math.min(t.rows - 1, r + s) * t.cols + c] - vh[Math.max(0, r - s) * t.cols + c];
      const n = new THREE.Vector3(-hx, 2 * s * t.cellSize, -hz).normalize();
      Nm.push(n.x, n.y, n.z);
      C.push(col[gi * 3], col[gi * 3 + 1], col[gi * 3 + 2]);
      U.push(x / 6, z / 6);
      local.set(key, P.length / 3 - 1);
      return P.length / 3 - 1;
    };
    const ground = [];
    const ice = [];
    for (let k = 0; k < tl.zone.length; k++) {
      const [a, b, c] = [tl.tris[k * 3], tl.tris[k * 3 + 1], tl.tris[k * 3 + 2]];
      ground.push(vert(a), vert(b), vert(c));
      if (iceA(a) > 0 || iceA(b) > 0 || iceA(c) > 0) ice.push(local.get(a), local.get(b), local.get(c));
    }
    // a skirt hanging from the tile's edge hides any crack against a neighbour drawn at another detail
    const skirt = [];
    const ring = [];
    for (const c of tl.cs) ring.push(tl.r0 * t.cols + c);
    for (const r of tl.rs.slice(1)) ring.push(r * t.cols + tl.c1);
    for (const c of [...tl.cs].reverse().slice(1)) ring.push(tl.r1 * t.cols + c);
    for (const r of [...tl.rs].reverse().slice(1)) ring.push(r * t.cols + tl.c0);
    for (let k = 0; k < ring.length - 1; k++) {
      const [a, b] = [ring[k], ring[k + 1]];
      const [a2, b2] = [vert(a, 2), vert(b, 2)];
      skirt.push(vert(a), a2, vert(b), vert(b), a2, b2);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Nm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex([...ground, ...skirt]);
    g.addGroup(0, ground.length, 0);
    g.addGroup(ground.length, skirt.length, 1);
    g.computeBoundingSphere();
    add(new THREE.Mesh(g, [groundMat, skirtMat]), false, true);
    if (ice.length) {
      // the ice: the same vertices as the ground under it (so it lies exactly on it), fading out at its
      // edge by the distance from the trail rather than along the grid's triangles
      const ig = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv']) ig.setAttribute(k, g.getAttribute(k));
      const A = new Float32Array((P.length / 3) * 4).fill(1);
      for (const [gi, li] of local) if (gi >= 0) A[li * 4 + 3] = iceA(gi);
      ig.setAttribute('color', new THREE.BufferAttribute(A, 4));
      ig.setIndex(ice);
      ig.computeBoundingSphere();
      add(new THREE.Mesh(ig, iceGround), false, true).renderOrder = 5;
    }
  }

  const water = add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(t.cols * t.cellSize * 3, t.rows * t.cellSize * 3),
      new THREE.MeshStandardMaterial({ color: 0x9cc2d0, transparent: true, opacity: 0.88, roughness: 0.9 }),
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
  const lower = new THREE.ConeGeometry(2.4, 4.6, 6);
  lower.translate(0, 1.6 + 2.3, 0);
  const upper = new THREE.ConeGeometry(1.7, 3.6, 6);
  upper.translate(0, 1.6 + 4.6, 0);
  const treeGeo = mergeGeometries([lower, upper]);
  const trunkGeo = new THREE.CylinderGeometry(0.3, 0.4, 2, 5);
  trunkGeo.translate(0, 1, 0);
  const leaves = new THREE.InstancedMesh(treeGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), trees.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x8e6e52, roughness: 1, flatShading: true }), trees.length);
  const m = new THREE.Matrix4();
  const greens = [0x6f9a5a, 0x84ab66, 0x5f8a52, 0x9bb873].map((g) => new THREE.Color(g));
  trees.forEach(([x, y, z, s], i) => {
    m.makeRotationY(i * 1.7).scale(new THREE.Vector3(s, s, s)).setPosition(x, y, z);
    leaves.setMatrixAt(i, m);
    trunks.setMatrixAt(i, m);
    leaves.setColorAt(i, greens[i % greens.length]);
  });
  leaves.castShadow = true;
  add(leaves, true, false);
  add(trunks, false, false);

  // ---- rocks and grass (spec §24): scenery only, no colliders; one instanced mesh per shape, so the
  // whole lot costs three draw calls ----
  const clearAt = (x, z) => {
    const c = Math.round((x - t.minX) / t.cellSize);
    const r = Math.round((z - t.minZ) / t.cellSize);
    return c < 0 || r < 0 || c >= t.cols || r >= t.rows ? Infinity : t.clearance[r * t.cols + c];
  };
  const slopeAt = (x, z) => Math.hypot(t.heightAt(x + 1, z) - t.heightAt(x - 1, z), t.heightAt(x, z + 1) - t.heightAt(x, z - 1)) / 2;
  const scatter = (count, tries, ok) => {
    const out = [];
    for (let n = 0; n < tries && out.length < count; n++) {
      const x = t.minX + rng.next() * t.cols * t.cellSize;
      const z = t.minZ + rng.next() * t.rows * t.cellSize;
      const h = t.heightAt(x, z);
      if (h - level.water < 0.6) continue; // not in or at the water
      const p = ok(x, z, h, slopeAt(x, z), clearAt(x, z));
      if (p) out.push({ x, y: h, z, ...p });
    }
    return out;
  };
  // rocks: lumpy low-poly stones, more of them on steep ground, half sunk into it
  const lumpy = (geo, seed) => {
    const g = geo.toNonIndexed();
    const pos = g.attributes.position;
    const r2 = createRng(seed);
    const bump = new Map(); // same corner, same push: the facets stay closed
    for (let i = 0; i < pos.count; i++) {
      const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
      if (!bump.has(key)) bump.set(key, 0.75 + r2.next() * 0.5);
      const k = bump.get(key);
      pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.7, pos.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  };
  const rockShapes = [lumpy(new THREE.IcosahedronGeometry(1, 0), 7), lumpy(new THREE.DodecahedronGeometry(1, 0), 11)];
  const rocks = scatter(900, 14000, (x, z, h, slope, clear) => {
    if (clear < 4) return null; // never on or right beside a trail (they are not solid)
    if (slope < 0.35 && rng.next() < 0.6) return null; // mostly on slopes and rough ground
    const big = rng.next() < 0.12;
    return { s: big ? 1.2 + rng.next() * 1.4 : 0.25 + rng.next() * 0.7, kind: rng.next() < 0.5 ? 0 : 1 };
  });
  // the raised banks of a trail cut down into the ground: a few tufts and very small pebbles on them too
  // (the scatter above keeps off steep ground and away from trails, so they were bare)
  const bank = [];
  for (let r = 0; r < t.rows; r++) {
    for (let k = 0; k < t.cols; k++) {
      const i = r * t.cols + k;
      const edge = t.trailEdge[i];
      if (!(edge > 0.5 && edge < 6) || !Number.isFinite(t.roadY[i])) continue;
      const x = t.minX + (k + rng.next() - 0.5) * t.cellSize;
      const z = t.minZ + (r + rng.next() - 0.5) * t.cellSize;
      const h = t.heightAt(x, z);
      if (h - t.roadY[i] < 0.4 || h - level.water < 0.6 || slopeAt(x, z) > 1.8) continue; // only above the road
      const roll = rng.next();
      if (roll < 0.45) bank.push({ x, y: h, z, tuft: true, s: 0.6 + rng.next() * 0.5 });
      else if (roll < 0.8) bank.push({ x, y: h, z, s: 0.06 + rng.next() * 0.12, kind: rng.next() < 0.5 ? 0 : 1 });
    }
  }
  rocks.push(...bank.filter((b) => !b.tuft));
  const greys = [0xc3bdb1, 0xb2ab9f, 0xa19a8e, 0xd0cbc0].map((g) => new THREE.Color(g));
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  rockShapes.forEach((geo, kind) => {
    const list = rocks.filter((r) => r.kind === kind);
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, rockMat, list.length);
    list.forEach((r, i) => {
      q.setFromEuler(e.set((i * 0.37) % 0.6, i * 2.1, (i * 0.53) % 0.5));
      m.compose(new THREE.Vector3(r.x, r.y - r.s * 0.3, r.z), q, new THREE.Vector3(r.s, r.s, r.s));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, greys[(i * 7) % greys.length]);
    });
    add(mesh, true, true);
  });
  // grass: tufts of a few crossed blades on the gentler ground, up to about a metre from the trail edge
  const blade = (a, lean) => {
    const g = new THREE.BufferGeometry();
    const w = 0.09;
    const v = [-w, 0, 0, w, 0, 0, lean, 0.55, 0, w, 0, 0, -w, 0, 0, lean, 0.55, 0]; // both faces, each lit from above
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.rotateY(a);
    return g;
  };
  const tuft = mergeGeometries([blade(0, 0.05), blade(1.05, -0.08), blade(2.1, 0.1), blade(0.5, -0.12).translate(0.12, 0, 0.05), blade(2.6, 0.06).translate(-0.1, 0, -0.08)]);
  // lit like the ground under it (upright blades lit from above came out nearly black)
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(tuft.attributes.position.count * 3).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  const tufts = scatter(14000, 60000, (x, z, h, slope, clear) => {
    if (clear < 1 || slope > 0.7 || h - level.water > 26) return null;
    return { s: 0.8 + rng.next() * 0.7 };
  });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  tufts.push(...bank.filter((b) => b.tuft));
  const grass = new THREE.InstancedMesh(tuft, grassMat, Math.max(1, tufts.length));
  const blades = [0x8db36a, 0x9cc078, 0x7ea65e, 0xa9c784].map((g) => new THREE.Color(g));
  tufts.forEach((g, i) => {
    q.setFromEuler(e.set(0, i * 2.39, 0));
    m.compose(new THREE.Vector3(g.x, g.y - 0.03, g.z), q, new THREE.Vector3(g.s, g.s * (0.8 + ((i * 13) % 7) * 0.08), g.s));
    grass.setMatrixAt(i, m);
    grass.setColorAt(i, blades[(i * 5) % blades.length]);
  });
  grass.count = tufts.length;
  add(grass, false, true);

  return {
    sync(pose = (b) => ({ p: b.translation(), q: b.rotation() })) {
      for (const f of specials) f(pose);
      for (const { o, mesh } of mirrors) {
        const { p, q } = pose(o.body);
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

/**
 * Dirt strip for a trail: the road width at road height, plus a 1.2 m shoulder each side laid onto
 * the ground (it used to stay flat and hang in the air where the ground falls away).
 */
function drapedRibbon(seg, t, lift = 0.03) {
  const positions = [];
  const uvs = [];
  const indices = [];
  let dist = 0;
  seg.forEach((p, i) => {
    const a = seg[Math.max(0, i - 1)];
    const b = seg[Math.min(seg.length - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [nx, nz] = [(b.z - a.z) / L, -(b.x - a.x) / L]; // left normal
    if (i) dist += Math.hypot(p.x - seg[i - 1].x, p.z - seg[i - 1].z);
    const h = p.w / 2;
    const lean = ((p.gx ?? 0) * nx + (p.gz ?? 0) * nz) * h;
    const road = (side) => [p.x + nx * h * side, p.y + lift + lean * side, p.z + nz * h * side];
    const shoulder = (side) => {
      const x = p.x + nx * (h + 1.2) * side;
      const z = p.z + nz * (h + 1.2) * side;
      const edge = p.y + lift + lean * side;
      return [x, Math.min(edge + 0.1, t.heightAt(x, z) + 0.06), z];
    };
    positions.push(...shoulder(1), ...road(1), ...road(-1), ...shoulder(-1));
    const v = dist / 8;
    uvs.push(0, v, 0.14, v, 0.86, v, 1, v);
    if (i) {
      const o = (i - 1) * 4;
      for (let k = 0; k < 3; k++) indices.push(o + k, o + k + 1, o + k + 4, o + k + 1, o + k + 5, o + k + 4);
    }
  });
  return { positions, uvs, indices };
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

