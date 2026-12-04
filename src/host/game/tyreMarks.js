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
const EASE = 3; // m: a trail fades in where it starts and out where it ends, like the mud and ice edges
const GRACE = 8; // physics steps a wheel may leave the surface (over a bump) before its trail ends
const ease = (d) => {
  const x = Math.min(1, Math.max(0, d / EASE));
  return x * x * (3 - 2 * x);
};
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
  // wheel → its trail: the last point {x, y, z, lx, lz, rx, rz, kind}, the length laid so far, and the
  // quads of its last EASE metres (to fade out once the trail ends)
  const trails = new Map();

  // quad corners: a = the earlier point, b = the later; vertices 0, 1, 3 lie at a and 2, 4, 5 at b
  const AT_B = [false, false, true, false, true, true];
  const quad = (a, b, kind, runA, runB) => {
    const i = next;
    next = (next + 1) % CAPACITY;
    const v = [a.lx, a.lz, a.rx, a.rz, b.rx, b.rz, a.lx, a.lz, b.rx, b.rz, b.lx, b.lz];
    const { color, alpha } = MARK[kind];
    for (let k = 0; k < 6; k++) {
      const o = i * 6 + k;
      pos[o * 3] = v[k * 2];
      pos[o * 3 + 1] = (AT_B[k] ? b.y : a.y) + LIFT;
      pos[o * 3 + 2] = v[k * 2 + 1];
      col.set([color.r, color.g, color.b, alpha * ease(AT_B[k] ? runB : runA)], o * 4);
      born[o] = clock;
    }
    dirty = true;
    return i;
  };

  // a trail ends: its last EASE metres fade out toward the end
  const end = (w) => {
    const tr = trails.get(w);
    trails.delete(w);
    if (!tr) return;
    for (const q of tr.tail) {
      for (let k = 0; k < 6; k++) {
        const o = (q.i * 6 + k) * 4 + 3;
        col[o] *= ease(tr.run - (AT_B[k] ? q.runB : q.runA));
      }
      dirty = true;
    }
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
        let tr = trails.get(w);
        // off the mud or ice: the trail ends (fading out), unless the wheel only skipped a bump
        if (tr && !kind && ++tr.miss > GRACE) end(w);
        else if (tr && kind && tr.at.kind !== kind) {
          end(w);
          tr = null;
        } else if (tr && kind) tr.miss = 0;
        if (!kind || !moving) continue; // stopped on the mud or ice: the trail goes on once the truck moves
        const at = v.wheelContactPoint(w);
        const [px, pz] = [-dz * (WIDTH / 2), dx * (WIDTH / 2)];
        const cur = { x: at.x, y: at.y, z: at.z, lx: at.x - px, lz: at.z - pz, rx: at.x + px, rz: at.z + pz, kind };
        if (!tr) {
          trails.set(w, { at: cur, run: 0, tail: [], miss: 0 });
          continue;
        }
        const d = Math.hypot(at.x - tr.at.x, at.z - tr.at.z);
        if (d > MAX_JUMP) {
          end(w);
          trails.set(w, { at: cur, run: 0, tail: [], miss: 0 });
        } else if (d >= MIN_SEG) {
          const runA = tr.run;
          tr.run += d;
          tr.tail.push({ i: quad(tr.at, cur, kind, runA, tr.run), runA, runB: tr.run });
          while (tr.run - tr.tail[0].runB > EASE) tr.tail.shift();
          tr.at = cur;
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
    /** End every trail (after a reset). */
    cut() {
      for (const w of [...trails.keys()]) end(w);
    },
    /** A new level: no marks. */
    clear() {
      born.fill(-1e9);
      pos.fill(0);
      next = 0;
      trails.clear();
      dirty = true;
    },
  };
}
