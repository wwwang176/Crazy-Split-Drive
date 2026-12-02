import * as THREE from 'three';

// Milestone-1 test track: flat ground, a slalom and two plazas. Same interface as the generated level.
export function buildFlatLevel(R, world, scene) {
  const objs = [];
  const add = (m) => (scene.add(m), objs.push(m), m);
  world.createCollider(R.ColliderDesc.cuboid(80, 0.5, 260).setTranslation(0, -0.5, 200));

  const tex = checker();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 52);
  const ground = add(new THREE.Mesh(new THREE.PlaneGeometry(160, 520), new THREE.MeshStandardMaterial({ map: tex })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, 200);
  ground.receiveShadow = true;

  const coneGeo = new THREE.ConeGeometry(0.45, 1.1, 12);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff7a1a });
  for (let i = 0; i < 8; i++) {
    const x = i % 2 ? 4 : -4;
    const z = 40 + i * 12;
    const cone = add(new THREE.Mesh(coneGeo, coneMat));
    cone.position.set(x, 0.55, z);
    cone.castShadow = true;
    world.createCollider(R.ColliderDesc.cylinder(0.55, 0.4).setTranslation(x, 0.55, z));
  }

  const plazas = [
    { x: 0, z: 0, w: 30, l: 16, kind: 'start', index: 0 },
    { x: 0, z: 180, w: 30, l: 16, kind: 'cp', index: 1 },
    { x: 0, z: 340, w: 30, l: 16, kind: 'finish', index: 2 },
  ];
  for (const p of plazas) {
    const color = p.kind === 'finish' ? 0xffcc33 : p.kind === 'start' ? 0x4da3ff : 0x4cd480;
    const line = add(new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.05, 1.5), new THREE.MeshBasicMaterial({ color })));
    line.position.set(p.x, 0.03, p.z);
    for (const s of [-1, 1]) {
      const pole = add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 6, 0.6), new THREE.MeshStandardMaterial({ color })));
      pole.position.set(p.x + s * (p.w / 2), 3, p.z);
    }
    const bar = add(new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.8, 0.6), new THREE.MeshStandardMaterial({ color })));
    bar.position.set(p.x, 6, p.z);
  }

  return {
    plazas,
    finishIndex: plazas.length - 1,
    spawn: (i) => ({ pos: { x: plazas[i].x, y: 1.2, z: plazas[i].z - 4 }, yaw: 0 }),
    plazaAt: (pos) => plazaAt(plazas, pos),
    isFallen: (pos) => pos.y < -6,
    update() {},
    syncView() {},
    mapData: {
      bounds: { minX: -40, maxX: 40, minZ: -10, maxZ: 350 },
      plazas,
      routes: [{ width: 8, segments: [[[0, 0], [0, 340]]], icons: [{ x: 0, z: 80, type: 'sCurve' }] }],
    },
    dispose() {
      for (const o of objs) {
        scene.remove(o);
        o.geometry?.dispose();
      }
    },
  };
}

export function plazaAt(plazas, pos) {
  for (const p of plazas) {
    if (Math.abs(pos.x - p.x) <= p.w / 2 && Math.abs(pos.z - p.z) <= p.l / 2 && Math.abs(pos.y - (p.y ?? 0) - 1) < 4) return p.index;
  }
  return -1;
}

function checker() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#5c9e4a';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#4f8c3f';
  g.fillRect(0, 0, 32, 32);
  g.fillRect(32, 32, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
