import * as THREE from 'three';
import { BED, CAR } from './vehicle.js';
import { TUNING } from '../../../shared/tuning.js';

export function createCarView(scene) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xe2735f, roughness: 0.9, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x4a4744, roughness: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xb8d4dc, roughness: 0.6 });
  // pickup truck: chassis, cab with windows, hood, open bed with low walls and a tailgate
  const box = (w, h, l, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };
  const trim = new THREE.MeshStandardMaterial({ color: 0xece6dc, roughness: 1, flatShading: true });
  box(CAR.halfW * 2, CAR.halfH * 2, CAR.halfL * 2, paint, 0, 0, 0); // chassis
  box(CAR.halfW * 2 - 0.1, 0.9, 1.5, paint, 0, CAR.halfH + 0.45, 0.45); // cab
  box(CAR.halfW * 2 - 0.16, 0.42, 1.2, glass, 0, CAR.halfH + 0.62, 0.48); // side windows
  box(CAR.halfW * 2 - 0.3, 0.42, 0.06, glass, 0, CAR.halfH + 0.62, 1.21); // windscreen
  box(CAR.halfW * 2 - 0.08, 0.08, 1.56, trim, 0, CAR.halfH + 0.93, 0.45); // roof cap
  box(CAR.halfW * 2.05, 0.25, 0.3, dark, 0, -0.15, CAR.halfL); // front bumper
  box(CAR.halfW * 2.05, 0.22, 0.25, dark, 0, -0.15, -CAR.halfL); // rear bumper
  const wallH = BED.wallTop - BED.floorY;
  for (const sx of [-1, 1]) box(0.12, wallH, BED.maxZ - BED.minZ, paint, sx * (BED.maxX + 0.06), BED.floorY + wallH / 2, (BED.minZ + BED.maxZ) / 2);
  box((BED.maxX + 0.12) * 2, wallH, 0.12, paint, 0, BED.floorY + wallH / 2, BED.minZ - 0.06); // tailgate
  box(BED.maxX * 2, 0.04, BED.maxZ - BED.minZ, trim, 0, BED.floorY - 0.02, (BED.minZ + BED.maxZ) / 2); // bed floor
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff6d8 });
  for (const x of [-0.6, 0.6]) box(0.35, 0.18, 0.05, lightMat, x, 0.1, CAR.halfL + 0.01).castShadow = false;
  const tail = new THREE.MeshBasicMaterial({ color: 0xd06a5a });
  for (const x of [-0.7, 0.7]) box(0.25, 0.15, 0.05, tail, x, 0.12, -CAR.halfL - 0.01).castShadow = false;

  const r = TUNING.wheelRadius;
  const wheelGeo = new THREE.CylinderGeometry(r, r, 0.32, 18);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    const w = new THREE.Mesh(wheelGeo, dark);
    w.castShadow = true;
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.5), new THREE.MeshStandardMaterial({ color: 0xcccccc }));
    w.add(hub);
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
    sync(car,pose = (b) => ({ p: b.translation(), q: b.rotation() })) {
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
