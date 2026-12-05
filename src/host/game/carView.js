import * as THREE from 'three';
import { BED, CAR } from './vehicle.js';
import { TUNING } from '../../../shared/tuning.js';

// The truck (spec §30): a small pickup, the look picked from the truck lab's "A", with the square
// wheel flares of its "C". Only the look: the collider is still the chassis box. The bed is unchanged.
const PAINT = 0xe2735f;
const SHAPE = (pts, width) => {
  // a side profile [z, y] pushed out to a width, centred on x = 0
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), { depth: width, bevelEnabled: false });
  return geo.rotateY(-Math.PI / 2).translate(width / 2, 0, 0);
};

export function createCarView(scene) {
  const group = new THREE.Group();
  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...extra });
  const paint = mat(PAINT);
  const dark = mat(0x4a4744, { roughness: 1 });
  const black = mat(0x34322f, { roughness: 1 });
  const glass = mat(0xb8d4dc, { roughness: 0.6 });
  const trim = mat(0xece6dc, { roughness: 1 });
  const add = (geo, m, x = 0, y = 0, z = 0, shadow = true) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    group.add(mesh);
    return mesh;
  };
  const box = (w, h, l, m, x, y, z) => add(new THREE.BoxGeometry(w, h, l), m, x, y, z);

  // body, hood and cab with a raked windscreen
  box(CAR.halfW * 2, CAR.halfH * 2, CAR.halfL * 2, paint, 0, 0, 0); // chassis (the collider's box)
  box(1.93, 0.08, 4.0, dark, 0, -0.315, 0); // sill: its bottom 5 mm below the chassis's, or the two flicker
  add(SHAPE([[1.2, 0.35], [2.1, 0.35], [2.1, 0.5], [1.98, 0.58], [1.2, 0.63]], 1.86), paint); // hood
  add(SHAPE([[-0.3, 0.35], [1.22, 0.35], [1.22, 0.66], [0.8, 1.27], [-0.3, 1.27]], 1.8), paint); // cab
  add(SHAPE([[-0.14, 0.76], [1.03, 0.76], [0.75, 1.17], [-0.14, 1.17]], 1.82), glass); // side windows
  box(1.84, 0.42, 0.07, paint, 0, 0.965, 0.42); // B pillar
  {
    // windscreen: a pane along the rake from (z 1.22, y 0.66) to (0.8, 1.27)
    const [dz, dy] = [-0.42, 0.61];
    const len = Math.hypot(dz, dy);
    const pane = box(1.58, len, 0.02, glass, 0, 0.965 + (-dz / len) * 0.012, 1.01 + (dy / len) * 0.012);
    pane.rotation.x = Math.atan2(dz, dy);
  }
  box(1.4, 0.36, 0.02, glass, 0, 1.0, -0.31); // rear window
  box(1.84, 0.06, 1.14, trim, 0, 1.3, 0.25); // roof cap
  box(1.912, 0.86, 0.02, dark, 0, 0.2, -0.22); // door seam
  for (const sx of [-1, 1]) {
    box(0.03, 0.05, 0.16, trim, sx * 0.957, 0.5, -0.06); // door handle
    box(0.14, 0.04, 0.04, dark, sx * 0.97, 0.82, 1.0); // mirror arm
    box(0.06, 0.16, 0.22, paint, sx * 1.06, 0.86, 1.0); // mirror
  }
  // face: grille with slats, bumper and plate; rear bumper
  box(0.8, 0.3, 0.04, dark, 0, 0.13, 2.11);
  for (const y of [0.06, 0.13, 0.2]) box(0.74, 0.025, 0.02, trim, 0, y, 2.135);
  box(2.0, 0.22, 0.3, dark, 0, -0.18, 2.1);
  box(0.36, 0.12, 0.02, trim, 0, -0.18, 2.26);
  box(2.0, 0.22, 0.25, dark, 0, -0.15, -2.1);
  // square black flares over the wheels
  for (const [wx, wz] of [[1, CAR.wheelZ], [-1, CAR.wheelZ], [1, -CAR.wheelZ], [-1, -CAR.wheelZ]]) {
    add(SHAPE([[wz - 0.62, -0.42], [wz + 0.62, -0.42], [wz + 0.5, -0.02], [wz - 0.5, -0.02]], 0.12), black, wx * 0.99);
  }

  // lamps: one material per kind, lit by the controls (head always; brake, reverse, the turn signals blink)
  const lamp = (color) => mat(color, { emissive: 0x000000 });
  const lamps = { head: lamp(0xfff6d8), tail: lamp(0xc8584a), rev: lamp(0xf4f1ea), left: lamp(0xf2a33d), right: lamp(0xf2a33d) };
  const light = (m, w, h, x, y, z) => add(new THREE.BoxGeometry(w, h, 0.05), m, x, y, z, false);
  for (const sx of [-1, 1]) {
    const turn = sx > 0 ? lamps.left : lamps.right; // +x is the truck's left
    light(lamps.head, 0.3, 0.16, sx * 0.64, 0.17, 2.115);
    light(turn, 0.12, 0.1, sx * 0.87, 0.17, 2.115);
    light(lamps.tail, 0.22, 0.16, sx * 0.72, 0.15, -2.115);
    light(turn, 0.22, 0.06, sx * 0.72, 0.01, -2.115);
    light(lamps.rev, 0.14, 0.08, sx * 0.45, 0.15, -2.115);
  }
  const glow = (m, on, color) => {
    m.emissive.set(on ? color : 0x000000);
    m.emissiveIntensity = on ? 1.6 : 0;
  };
  glow(lamps.head, true, 0xfff1c8);

  // the bed: low walls, tailgate, floor (unchanged, spec §16)
  const wallH = BED.wallTop - BED.floorY;
  for (const sx of [-1, 1]) box(0.12, wallH, BED.maxZ - BED.minZ, paint, sx * (BED.maxX + 0.06), BED.floorY + wallH / 2, (BED.minZ + BED.maxZ) / 2);
  box((BED.maxX + 0.12) * 2, wallH, 0.12, paint, 0, BED.floorY + wallH / 2, BED.minZ - 0.06); // tailgate
  box(BED.maxX * 2, 0.04, BED.maxZ - BED.minZ, trim, 0, BED.floorY - 0.02, (BED.minZ + BED.maxZ) / 2); // bed floor

  // wheels: tyre, pale rim, hub and five wheel nuts (so a turning wheel shows it turns)
  const r = TUNING.wheelRadius;
  const axle = (geo) => geo.rotateZ(Math.PI / 2);
  const tyreGeo = axle(new THREE.CylinderGeometry(r, r, 0.32, 20));
  const rimGeo = axle(new THREE.CylinderGeometry(0.24, 0.24, 0.335, 12));
  const hubGeo = axle(new THREE.CylinderGeometry(0.08, 0.08, 0.35, 8));
  const nutGeo = axle(new THREE.CylinderGeometry(0.025, 0.025, 0.36, 6));
  const rim = mat(0xcfcac2, { roughness: 0.8 });
  const hub = mat(0x8d8a84, { roughness: 0.8 });
  const wheels = [];
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    const w = new THREE.Group();
    for (const [geo, m] of [[tyreGeo, dark], [rimGeo, rim], [hubGeo, hub]]) {
      const part = new THREE.Mesh(geo, m);
      part.castShadow = true;
      w.add(part);
    }
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const nut = new THREE.Mesh(nutGeo, dark);
      nut.position.set(0, Math.cos(a) * 0.15, Math.sin(a) * 0.15);
      w.add(nut);
    }
    pivot.add(w);
    group.add(pivot);
    wheels.push({ pivot, w });
  }
  scene.add(group);

  return {
    group,
    /** Standing still on the ground at (x, y, z) facing yaw, wheels at rest (the lobby's truck). */
    park(x, y, z, yaw) {
      const wy = CAR.wheelY - TUNING.suspensionRest + 0.12; // springs settled a little under the load
      group.position.set(x, y - (wy - r), z);
      group.rotation.set(0, yaw, 0);
      [[CAR.wheelX, CAR.wheelZ], [-CAR.wheelX, CAR.wheelZ], [CAR.wheelX, -CAR.wheelZ], [-CAR.wheelX, -CAR.wheelZ]].forEach(([wx, wz], i) => {
        wheels[i].pivot.position.set(wx, wy, wz);
      });
    },
    /** The lamps follow the controls: { brake, reverse, left, right } and the time in ms (for the blink). */
    lights({ brake = false, reverse = false, left = false, right = false }, now = 0) {
      const blink = now % 700 < 400;
      glow(lamps.tail, brake, 0xff3020);
      glow(lamps.rev, reverse, 0xffffff);
      glow(lamps.left, left && blink, 0xffa020);
      glow(lamps.right, right && blink, 0xffa020);
    },
    sync(car, pose = (b) => ({ p: b.translation(), q: b.rotation() })) {
      const { p, q } = pose(car.body);
      group.position.set(p.x, p.y, p.z);
      group.quaternion.set(q.x, q.y, q.z, q.w);
      car.wheels().forEach((info, i) => {
        const { pivot, w } = wheels[i];
        pivot.position.set(info.x, info.y, info.z);
        pivot.rotation.y = info.steering;
        w.rotation.x = info.rotation;
      });
    },
  };
}

/** Cardboard boxes in the bed (and wherever they fall). */
export function createCargoView(scene, cargo) {
  const group = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#c9a678';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#e8dcc4'; // packing tape
  g.fillRect(27, 0, 10, 64);
  g.strokeStyle = '#a8865c';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 62, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1 });
  const geo = new THREE.BoxGeometry(cargo.size, cargo.size, cargo.size);
  const meshes = cargo.boxes.map(() => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  });
  scene.add(group);
  return {
    group,
    sync(pose = (b) => ({ p: b.translation(), q: b.rotation() })) {
      cargo.boxes.forEach((b, i) => {
        const { p, q } = pose(b.body);
        meshes[i].position.set(p.x, p.y, p.z);
        meshes[i].quaternion.set(q.x, q.y, q.z, q.w);
      });
    },
  };
}
