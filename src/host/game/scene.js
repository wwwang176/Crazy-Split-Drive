import * as THREE from 'three';

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // matte, low-saturation look: soft neutral tone mapping, pale sky, gentle light
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdcdcde);
  scene.fog = new THREE.Fog(0xdcdcde, 140, 560);

  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.5, 1500);
  camera.position.set(0, 6, -12);

  scene.add(new THREE.HemisphereLight(0xf4f2ee, 0x8c8a7c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff3e4, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 220;
  sun.shadow.bias = -0.0005;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  // Chase camera: behind and above the car, smoothed so bumps don't shake the projector.
  const camPos = new THREE.Vector3();
  const look = new THREE.Vector3();
  let camYaw = 0;
  let first = true;
  function follow(pos, yaw, dt, snap = false) {
    if (first || snap) {
      camYaw = yaw;
    } else {
      let d = yaw - camYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      camYaw += d * Math.min(1, dt * 3.5);
    }
    const c = chasePose(pos, camYaw);
    const target = new THREE.Vector3(c.pos.x, c.pos.y, c.pos.z);
    const lookT = new THREE.Vector3(c.look.x, c.look.y, c.look.z);
    if (first || snap) {
      camPos.copy(target);
      look.copy(lookT);
      first = false;
    } else {
      camPos.lerp(target, Math.min(1, dt * 5));
      look.lerp(lookT, Math.min(1, dt * 8));
    }
    camera.position.copy(camPos);
    camera.lookAt(look);
    sunAt(pos);
  }
  function sunAt(p) {
    sun.position.set(p.x + 40, p.y + 80, p.z - 30);
    sun.target.position.set(p.x, p.y, p.z);
  }
  /** Put the camera anywhere (the opening flyover); the shadows follow what it looks at. */
  const aimed = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
  function aim(pos, lookAt) {
    aimed.pos.set(pos.x, pos.y, pos.z);
    aimed.look.set(lookAt.x, lookAt.y, lookAt.z);
    camera.position.copy(aimed.pos);
    camera.lookAt(aimed.look);
    sunAt(lookAt);
  }
  /** Back to the chase camera from where aim left it: it glides there instead of jumping. */
  function release() {
    camPos.copy(aimed.pos);
    look.copy(aimed.look);
  }

  return { renderer, scene, camera, sun, follow, aim, release, render: () => renderer.render(scene, camera) };
}

/** Where the chase camera sits for a car at pos facing yaw, and the point it looks at. */
export function chasePose(pos, yaw) {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return {
    pos: { x: pos.x - fx * 10, y: pos.y + 5, z: pos.z - fz * 10 },
    look: { x: pos.x + fx * 6, y: pos.y + 1, z: pos.z + fz * 6 },
  };
}
