import * as THREE from 'three';

// Tyre marks (spec §26): dark ruts through mud, white scuffs on ice. One ring buffer of quads for the
// whole level (one draw call, after HighwayThunder2's skid marks); each quad keeps the time it was laid
// and the shader fades it out, so nothing is re-uploaded to fade them.
const CAPACITY = 6000; // quads
const WIDTH = 0.34; // m, about a tyre
const LIFT = 0.03; // m above the ground under the wheel
const MIN_SEG = 0.3; // m between points
const MAX_JUMP = 2.5; // m: farther than this, the wheel left the ground or the truck was reset
const HOLD = 25; // s at full strength
const FADE = 12; // s to fade out
export const MARK = {
  mud: { color: new THREE.Color(0x5e432b), alpha: 0.6 },
  ice: { color: new THREE.Color(0xffffff), alpha: 0.75 },
};

export function createTyreMarks(scene) {
  const pos = new Float32Array(CAPACITY * 6 * 3);
  const col = new Float32Array(CAPACITY * 6 * 4);
  const born = new Float32Array(CAPACITY * 6).fill(-1e9);
  const geo = new THREE.BufferGeometry();
  const attr = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr(pos, 3));
  geo.setAttribute('tint', attr(col, 4));
  geo.setAttribute('born', attr(born, 1));
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { now: { value: 0 } }]);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    fog: true,
    uniforms,
    vertexShader: `
      attribute vec4 tint;
      attribute float born;
      uniform float now;
      varying vec4 vTint;
      #include <fog_pars_vertex>
      void main() {
        float age = now - born;
        vTint = vec4(tint.rgb, tint.a * clamp(1.0 - (age - ${HOLD.toFixed(1)}) / ${FADE.toFixed(1)}, 0.0, 1.0));
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec4 vTint;
      #include <fog_pars_fragment>
      void main() {
        if (vTint.a < 0.01) discard;
        gl_FragColor = vTint;
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6; // over the ice sheet (5)
  scene.add(mesh);

  let next = 0;
  let clock = 0;
  let dirty = false;
  const last = new Map(); // wheel → {x, y, z, lx, lz, rx, rz}

  const quad = (a, b, kind) => {
    const i = next;
    next = (next + 1) % CAPACITY;
    const v = [a.lx, a.lz, a.rx, a.rz, b.rx, b.rz, a.lx, a.lz, b.rx, b.rz, b.lx, b.lz];
    const ys = [a.y, a.y, b.y, a.y, b.y, b.y];
    const { color, alpha } = MARK[kind];
    for (let k = 0; k < 6; k++) {
      const o = i * 6 + k;
      pos[o * 3] = v[k * 2];
      pos[o * 3 + 1] = ys[k] + LIFT;
      pos[o * 3 + 2] = v[k * 2 + 1];
      col.set([color.r, color.g, color.b, alpha], o * 4);
      born[o] = clock;
    }
    dirty = true;
  };

  return {
    mesh,
    /**
     * After a physics step: each wheel on mud or ice extends its mark. surfaceOf(collider) → 'mud' | 'ice' | null.
     */
    record(car, surfaceOf) {
      const v = car.vehicle;
      const yaw = car.yaw();
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      const moving = Math.abs(car.speed()) > 0.3;
      for (let w = 0; w < 4; w++) {
        const kind = v.wheelIsInContact(w) ? surfaceOf(v.wheelGroundObject(w)) : null;
        const at = kind && moving ? v.wheelContactPoint(w) : null;
        if (!at) {
          last.delete(w);
          continue;
        }
        const [px, pz] = [-dz * (WIDTH / 2), dx * (WIDTH / 2)];
        const cur = { x: at.x, y: at.y, z: at.z, lx: at.x - px, lz: at.z - pz, rx: at.x + px, rz: at.z + pz, kind };
        const prev = last.get(w);
        if (!prev || prev.kind !== kind) {
          last.set(w, cur);
          continue;
        }
        const d = Math.hypot(at.x - prev.x, at.z - prev.z);
        if (d > MAX_JUMP) last.set(w, cur);
        else if (d >= MIN_SEG) {
          quad(prev, cur, kind);
          last.set(w, cur);
        }
      }
    },
    /** Every frame: age the marks; upload what was laid since the last frame. */
    update(dt) {
      clock += dt;
      uniforms.now.value = clock;
      if (!dirty) return;
      dirty = false;
      for (const n of ['position', 'tint', 'born']) geo.getAttribute(n).needsUpdate = true;
    },
    /** Break every trail (after a reset). */
    cut: () => last.clear(),
    /** A new level: no marks. */
    clear() {
      born.fill(-1e9);
      pos.fill(0);
      next = 0;
      last.clear();
      dirty = true;
    },
  };
}
