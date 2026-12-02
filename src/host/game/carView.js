import * as THREE from 'three';
import { CAR } from './vehicle.js';
import { TUNING } from '../../../shared/tuning.js';

export function createCarView(scene) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xff3b6b, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x222831, roughness: 0.8 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.1, metalness: 0.2 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(CAR.halfW * 2, CAR.halfH * 2, CAR.halfL * 2), paint);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(CAR.halfW * 1.7, 0.6, CAR.halfL * 0.9), glass);
  cabin.position.set(0, CAR.halfH + 0.3, -0.25);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(CAR.halfW * 1.8, 0.12, CAR.halfL * 0.85), paint);
  roof.position.set(0, CAR.halfH + 0.66, -0.25);
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(CAR.halfW * 2.05, 0.25, 0.3), dark);
  bumper.position.set(0, -0.15, CAR.halfL);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff6c0 });
  for (const x of [-0.6, 0.6]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.18, 0.05), lightMat);
    l.position.set(x, 0.1, CAR.halfL + 0.01);
    group.add(l);
  }
  group.add(body, cabin, roof, bumper);
  for (const m of [body, cabin, roof, bumper]) m.castShadow = true;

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
    sync(car) {
      const p = car.body.translation();
      const q = car.body.rotation();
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
