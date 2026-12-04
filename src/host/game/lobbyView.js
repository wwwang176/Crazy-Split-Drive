import * as THREE from 'three';
import { createCargoView, createCarView } from './carView.js';
import { CARGO_SIZE, CARGO_SLOTS } from './cargo.js';

// The lobby (spec §27): a little scene beside the QR panel. The truck stands still, seen from in front;
// every seated player is a blocky figure standing in a row before it, with the name under the feet.
export const PLAYER_COLORS = ['#e8574a', '#4d9de0', '#5cc06b', '#f2b33d', '#a66be0', '#f07fb5', '#3cc8c0', '#f08a3c'];

const ORIGIN = new THREE.Vector3(6000, 0, 6000); // far from any level, so the two never meet
const FOG = { near: 25, far: 170 }; // close, so the ground's edge melts into the sky
const SPACING = 1.08; // m between figures in one row
const SPACING_2 = 1.45; // m between figures when they stand in two rows (the back row in the gaps)
const ROW_Z = 3.9; // m in front of the truck's middle (its bumper is at 2.1): the front row
const ROW_GAP = 1.0; // m back to the second row
const ROW_MAX = 5; // more players than this stand in two rows
const POP = 0.45; // s to pop up out of the ground
const TRUCK_YAW = 2.25; // rad: tail toward the camera, nose off to the right and away: the bed and its load show
// from well back with a narrow lens: the truck still fills the frame, and seven figures fit across it
const CAM = { pos: new THREE.Vector3(1.3, 4.6, 15), look: new THREE.Vector3(0, 1.1, 1.2), fov: 40 };

const easeOutBack = (x) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;

export function createLobbyView(scene, labels) {
  const root = new THREE.Group();
  root.position.copy(ORIGIN);
  root.visible = false;
  scene.add(root);
  const mesh = (geo, mat, x, y, z, parent = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // ground: grass, a dirt clearing under the truck, trees and stones round about
  const grass = mesh(new THREE.CircleGeometry(220, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x93b177, roughness: 1 }), 0, 0, 0);
  grass.castShadow = false;
  const dirt = mesh(
    new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xc8bb9f, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    0,
    0.001,
    1.5,
  );
  dirt.scale.set(6.5, 1, 7.5);
  dirt.castShadow = false;
  const leaf = new THREE.MeshStandardMaterial({ color: 0x7fa35d, roughness: 1, flatShading: true });
  const bark = new THREE.MeshStandardMaterial({ color: 0x8e6e52, roughness: 1, flatShading: true });
  const lower = new THREE.ConeGeometry(2.4, 4.6, 6);
  const upper = new THREE.ConeGeometry(1.7, 3.6, 6);
  const trunk = new THREE.CylinderGeometry(0.3, 0.4, 2, 5);
  // behind and beside the truck, never between it and the camera
  const trees = [[-7, -6], [-11, 3], [6.5, -8], [11, -2], [-4, -14], [2, -18], [-15, -9], [15, -12], [-20, 2], [19, 4], [9, -24], [-9, -26], [24, -6], [-26, -14]];
  trees.forEach(([x, z], i) => {
    const s = 0.8 + ((i * 37) % 10) / 20;
    const t = new THREE.Group();
    t.position.set(x, 0, z);
    t.scale.setScalar(s);
    t.rotation.y = i * 1.3;
    mesh(trunk, bark, 0, 1, 0, t);
    mesh(lower, leaf, 0, 3.6, 0, t);
    mesh(upper, leaf, 0, 5.6, 0, t);
    root.add(t);
  });
  const stone = new THREE.IcosahedronGeometry(1, 0);
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xb2ab9f, roughness: 1, flatShading: true });
  [[-4.2, 3.8, 0.25], [4.6, 2.2, 0.35], [-6, -1, 0.5], [5.5, -3.5, 0.3], [-2.5, 7.5, 0.15], [3.6, 6.4, 0.12]].forEach(([x, z, s], i) => {
    const m = mesh(stone, stoneMat, x, s * 0.3, z);
    m.scale.set(s, s * 0.7, s);
    m.rotation.set(i, i * 2, 0);
  });

  // the truck, parked at a slant so the load in its bed shows (stacked as in the game)
  const truck = createCarView(root);
  truck.park(0.3, 0, -0.8, TRUCK_YAW);
  const still = { x: 0, y: 0, z: 0, w: 1 };
  const load = { size: CARGO_SIZE, boxes: CARGO_SLOTS.map((s) => ({ body: { translation: () => s, rotation: () => still } })) };
  createCargoView(truck.group, load).sync();

  // ---- the players ----
  const skin = new THREE.MeshStandardMaterial({ color: 0xf1d2b3, roughness: 1, flatShading: true });
  const legGeo = new THREE.BoxGeometry(0.17, 0.42, 0.2).translate(0, -0.21, 0); // hung from the hip
  const armGeo = new THREE.BoxGeometry(0.14, 0.44, 0.15).translate(0, -0.2, 0); // hung from the shoulder
  const bodyGeo = new THREE.BoxGeometry(0.46, 0.5, 0.26);
  const headGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
  const eyeGeo = new THREE.BoxGeometry(0.06, 0.08, 0.02);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x2a2a30 });
  const grey = new THREE.Color(0x9a9ca4);
  const figures = new Map(); // player id → figure

  function figure(p) {
    const g = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
    const pants = new THREE.MeshStandardMaterial({ color: 0x3d4250, roughness: 1, flatShading: true });
    const face = skin.clone();
    const legs = [-0.11, 0.11].map((x) => mesh(legGeo, pants, x, 0.42, 0, g));
    mesh(bodyGeo, shirt, 0, 0.67, 0, g);
    const arms = [-0.31, 0.31].map((x) => mesh(armGeo, shirt, x, 0.9, 0, g));
    const head = mesh(headGeo, face, 0, 1.13, 0, g);
    for (const x of [-0.09, 0.09]) mesh(eyeGeo, eyeMat, x, 0.03, 0.2, head).castShadow = false;
    root.add(g);
    const label = document.createElement('div');
    label.className = 'lobby-name';
    labels.append(label);
    return { g, shirt, face, legs, arms, head, label, born: clock, phase: Math.random() * 6, key: '' };
  }

  let clock = 0;
  let playFov = null; // the camera's own field of view, put back on leaving the lobby
  let row = []; // figures in place order

  return {
    /** players: [{ id, name, color, connected, queued }] in seat order, then the queue. */
    setPlayers(players) {
      const seen = new Set();
      row = [];
      for (const p of players) {
        seen.add(p.id);
        let f = figures.get(p.id);
        if (!f) figures.set(p.id, (f = figure(p)));
        const key = `${p.name}|${p.color}|${p.connected}|${p.queued}`;
        if (f.key !== key) {
          f.key = key;
          const c = new THREE.Color(p.color);
          f.shirt.color.copy(p.connected ? c : c.lerp(grey, 0.75));
          f.face.color.set(0xf1d2b3);
          if (!p.connected) f.face.color.lerp(grey, 0.6);
          f.label.innerHTML = '';
          const name = document.createElement('span');
          name.textContent = p.name;
          f.label.append(name);
          if (p.queued || !p.connected) {
            const s = document.createElement('small');
            s.textContent = p.queued ? '候補' : '離線';
            f.label.append(s);
          }
          f.label.classList.toggle('off', !p.connected);
        }
        f.queued = p.queued;
        row.push(f);
      }
      for (const [id, f] of figures) {
        if (seen.has(id)) continue;
        root.remove(f.g);
        f.label.remove();
        figures.delete(id);
      }
    },
    /** In the lobby or not: the scene, its fog, the names and the framing. */
    show(on, gfx) {
      if (root.visible === on) return;
      playFov ??= gfx.camera.fov;
      root.visible = on;
      labels.classList.toggle('hidden', !on);
      if (on) {
        gfx.scene.fog.near = FOG.near;
        gfx.scene.fog.far = FOG.far;
        gfx.camera.fov = CAM.fov;
      } else {
        gfx.camera.fov = playFov;
        gfx.scene.fog.near = 140;
        gfx.scene.fog.far = 560;
        gfx.camera.clearViewOffset();
      }
    },
    /** Every frame in the lobby: animate the figures, aim the camera, put the names under the feet. */
    update(dt, gfx) {
      clock += dt;
      const { camera, sun } = gfx;
      // the truck sits in the middle of the right half of the screen
      const W = window.innerWidth;
      const H = window.innerHeight;
      camera.setViewOffset(W, H, -W / 4, 0, W, H);
      const seated = row.filter((f) => !f.queued);
      const queued = row.filter((f) => f.queued);
      camera.position.copy(CAM.pos).add(ORIGIN);
      camera.lookAt(CAM.look.clone().add(ORIGIN));
      camera.updateMatrixWorld();
      sun.position.set(ORIGIN.x + 30, 60, ORIGIN.z + 25);
      sun.target.position.copy(ORIGIN);
      const v = new THREE.Vector3();
      const place = (f, tx, tz) => {
        const t = clock - f.born;
        const pop = easeOutBack(Math.min(1, t / POP));
        // walk to the spot (a new arrival pops up on it; a change of rows glides)
        if (f.x == null) [f.x, f.z] = [tx, tz];
        const k = Math.min(1, dt * 5);
        f.x += (tx - f.x) * k;
        f.z += (tz - f.z) * k;
        const { x, z } = f;
        f.g.position.set(x, Math.sin(clock * 3 + f.phase) * 0.025, z);
        f.g.scale.setScalar(Math.max(0.01, pop));
        // face the camera
        f.g.rotation.y = Math.atan2(CAM.pos.x - x, CAM.pos.z - z);
        const wave = t < 1.6; // a wave hello on joining
        f.arms[0].rotation.x = Math.sin(clock * 2.5 + f.phase) * 0.15;
        f.arms[1].rotation.x = wave ? 0 : -Math.sin(clock * 2.5 + f.phase) * 0.15;
        f.arms[1].rotation.z = wave ? 2.6 + Math.sin(t * 14) * 0.35 : 0;
        f.head.rotation.z = Math.sin(clock * 1.7 + f.phase) * 0.06;
        // the name over the head; the back row's a tier higher, clear of the front row's names
        v.set(x, f.back ? 1.85 : 1.45, z).add(ORIGIN).project(camera);
        const visible = v.z < 1 && pop > 0.6;
        f.label.style.display = visible ? '' : 'none';
        if (visible) f.label.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, calc(-100% - 4px))`;
      };
      // up to five in one row; more stand in two, the back row in the gaps of the front one
      const front = seated.length > ROW_MAX ? Math.ceil(seated.length / 2) : seated.length;
      const backN = seated.length - front;
      const gap = backN ? SPACING_2 : SPACING;
      const shift = backN && (front - backN) % 2 === 0 ? gap / 2 : 0;
      seated.forEach((f, i) => {
        const inFront = i < front;
        f.back = !inFront;
        const [j, n] = inFront ? [i, front] : [i - front, backN];
        const x = (j - (n - 1) / 2) * gap + (inFront ? 0 : shift);
        place(f, x, (inFront ? ROW_Z : ROW_Z - ROW_GAP) + 0.04 * x * x); // a shallow arc round the camera
      });
      queued.forEach((f, i) => {
        f.back = false;
        place(f, 2.6 + i * 0.9, -0.6 - i * 0.5); // waiting beside the truck
      });
    },
  };
}
