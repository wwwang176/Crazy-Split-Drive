// Round tyres (spec §33). Each wheel is a cylinder swept down from above its mount (a Rapier shape cast)
// instead of a single ray, so a tyre bridges a gap between planks, its front edge meets a kerb and rides
// up onto it, and a face taller than the axle stops it. Suspension and tyre friction follow Rapier's own
// ray-cast vehicle controller (a port of Bullet's) line by line, so on open ground it drives as before.
//
// Rapier facts this keeps: the truck's forward axis is +z; a positive steer angle turns toward +x.
import { TUNING as T } from '../../../shared/tuning.js';

const LIFT = 0.3; // the sweep starts this far above the mount: an edge up to ~0.6 m is seen from above
const SLIM = 0.06; // the second sweep (from the hub, below a face) uses a tyre this much smaller
const HALF_WIDTH = 0.14;
const BORDER = 0.04; // rounded tread edges
const DAMP_COMP = 0.83; // Rapier's defaults
const DAMP_RELAX = 0.88;
const ROLL_INFLUENCE = 0.1;
const FWD_FACTOR = 0.5;
const CONTACT_DAMPING = 0.2;
const MAX_FORCE = 1e5;

const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a, s) => v3(a.x * s, a.y * s, a.z * s);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const norm = (a) => mul(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));
const qmul = (a, b) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
const conj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const rot = (q, v) => {
  const u = v3(q.x, q.y, q.z);
  const t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q.w)), cross(u, t));
};
const yawQ = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
const ALONG_X = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }; // a cylinder's y axis turned onto x

/**
 * mounts: [{x, y, z}] in chassis coordinates (the top of each spring). inertia: the chassis' principal
 * inertia (its mass frame is the body frame). Returns the wheel set; call update() before world.step().
 */
export function createWheels(R, world, body, { mounts, mass, inertia }) {
  const shape = new R.RoundCylinder(HALF_WIDTH - BORDER, T.wheelRadius - BORDER, BORDER);
  const slim = new R.RoundCylinder(HALF_WIDTH - BORDER, T.wheelRadius - BORDER - SLIM, BORDER);
  const rest = T.suspensionRest;
  const W = mounts.map((m) => ({
    mount: m,
    steer: 0,
    engine: 0,
    brake: 0,
    slip: T.frictionSlip,
    length: rest,
    contact: false,
    blocked: false, // touching something at or above its axle: a wall to it
    point: null,
    normal: null,
    ground: null,
    force: 0,
    relVel: 0,
    clipped: 1,
    rotation: 0,
    // a solid tyre on the chassis, kept at the hub and a little smaller than the swept one: the swept tyre
    // carries the truck; this one only meets faces the tyre cannot climb (and is a bump stop)
    col: world.createCollider(
      R.ColliderDesc.cylinder(HALF_WIDTH - 0.02, T.wheelRadius - 0.04).setDensity(0).setFriction(0.3).setRotation(ALONG_X).setTranslation(m.x, m.y - rest, m.z),
      body,
    ),
  }));

  const invI = (q, v) => {
    const l = rot(conj(q), v);
    return rot(q, v3(l.x / inertia.x, l.y / inertia.y, l.z / inertia.z));
  };
  const velAt = (b, p) => {
    if (!b) return v3();
    const lv = b.linvel();
    return add(lv, cross(b.angvel(), sub(p, b.worldCom())));
  };
  // Rapier's impulse_denominator for the chassis; the ground body counts by its mass only
  const denom = (q, com, p, n) => {
    const rn = cross(sub(p, com), n);
    return 1 / mass + dot(rn, invI(q, rn));
  };
  const groundInvMass = (g) => (g && g.isDynamic() ? g.invMass() : 0);

  function sweep(wh, t, q, down) {
    const mountW = add(t, rot(q, wh.mount));
    const shapeRot = qmul(qmul(q, yawQ(wh.steer)), ALONG_X);
    // an edge at or above the hub (a step taller than the tyre) is a wall to the tyre, left to the solid
    // one: sweeping from above would otherwise hop the tyre onto it
    const above = (h) => h.time_of_impact === 0 || rot(conj(q), sub(h.witness1, t)).y > wh.mount.y - wh.length - 0.03;
    let lift = LIFT;
    let shrink = 0;
    let hit = world.castShape(sub(mountW, mul(down, lift)), shapeRot, down, shape, 0, lift + rest, true, undefined, undefined, undefined, body);
    wh.blocked = !!hit && above(hit);
    if (wh.blocked) {
      // then what does it stand on? Sweep again from just above the hub, a little slimmer, so a face it is
      // pressed against does not count
      lift = 0.05 - wh.length;
      shrink = SLIM;
      hit = world.castShape(sub(mountW, mul(down, lift)), shapeRot, down, slim, 0, lift + rest + SLIM, true, undefined, undefined, undefined, body);
      if (hit && above(hit)) return wh.contact; // pressed into the face: keep the last step's contact
    }
    if (!hit) {
      wh.contact = false;
      wh.length = rest;
      wh.ground = null;
      return false;
    }
    wh.contact = true;
    wh.ground = hit.collider;
    wh.length = hit.time_of_impact - lift - shrink;
    wh.normal = norm(mul(rot(shapeRot, hit.normal2), -1)); // the tyre's own normal: from the contact to the hub
    // A shape cast is only good to a couple of cm against very large shapes (GJK in float32). Where the
    // tyre stands on a surface right under its hub, a ray down the middle gives the exact height: the hub
    // sits r along the surface normal from the plane the ray hits.
    const ray = world.castRayAndGetNormal(new R.Ray(mountW, down), rest + T.wheelRadius * 1.5, true, undefined, undefined, undefined, body);
    const c = ray ? -dot(ray.normal, down) : 0;
    if (ray && ray.collider.handle === hit.collider.handle && c > 0.8) {
      const len = ray.timeOfImpact - T.wheelRadius / c;
      if (Math.abs(len - wh.length) < 0.03) {
        wh.length = len;
        wh.normal = v3(ray.normal.x, ray.normal.y, ray.normal.z);
        wh.point = add(mountW, mul(down, ray.timeOfImpact)); // where Rapier's ray put it (the lean is tuned on it)
        return true;
      }
    }
    // forces act in the wheel's mid-plane (as the ray's did), not wherever across the tread the cast touched
    const hub = add(mountW, mul(down, wh.length));
    const ax = rot(shapeRot, v3(0, 1, 0));
    wh.point = sub(hit.witness1, mul(ax, dot(sub(hit.witness1, hub), ax)));
    return true;
  }

  const placeTyres = () => {
    for (const wh of W) {
      wh.col.setTranslationWrtParent(v3(wh.mount.x, wh.mount.y - wh.length, wh.mount.z));
      wh.col.setRotationWrtParent(qmul(yawQ(wh.steer), ALONG_X));
    }
  };

  /** After the body was put somewhere: find the ground again, so the solid tyres do not start inside it. */
  function settle() {
    const t = body.translation();
    const q = body.rotation();
    for (const wh of W) {
      wh.length = rest;
      wh.contact = false;
      wh.blocked = false;
      sweep(wh, t, q, rot(q, v3(0, -1, 0)));
      wh.length = Math.min(rest, Math.max(-LIFT, wh.length));
    }
    placeTyres();
  }

  function update(dt) {
    const t = body.translation();
    const q = body.rotation();
    const com = body.worldCom();
    const up = rot(q, v3(0, 1, 0));
    const down = mul(up, -1);
    // rays/sweeps, and the spring's speed (Rapier: the chassis' own velocity along the contact normal)
    for (const wh of W) {
      if (!sweep(wh, t, q, down)) continue;
      const d = dot(wh.normal, down);
      if (d >= -0.1) {
        wh.relVel = 0;
        wh.clipped = 10;
      } else {
        wh.clipped = -1 / d;
        wh.relVel = dot(wh.normal, velAt(body, wh.point)) * wh.clipped;
      }
      // a tyre pressed against a face (normal far from up) does not get the 10× of a grazing ray: it
      // pushes as hard as it is squashed, no harder
      wh.clipped = Math.min(wh.clipped, 1 / Math.max(0.35, -d));
    }
    placeTyres();
    // suspension
    for (const wh of W) {
      wh.force = 0;
      if (!wh.contact) continue;
      let f = T.suspensionStiffness * (rest - wh.length) * wh.clipped;
      f -= (wh.relVel < 0 ? DAMP_COMP : DAMP_RELAX) * wh.relVel;
      wh.force = Math.max(0, f * mass);
      body.applyImpulseAtPoint(mul(wh.normal, Math.min(MAX_FORCE, wh.force) * dt), wh.point, true);
    }
    // friction (Rapier's update_friction)
    const onGround = W.filter((wh) => wh.contact).length;
    let sliding = false;
    for (const wh of W) {
      wh.side = 0;
      wh.fwd = 0;
      wh.skid = 1;
      if (!wh.contact) continue;
      let ax = rot(qmul(q, yawQ(wh.steer)), v3(-1, 0, 0));
      ax = norm(sub(ax, mul(wh.normal, dot(ax, wh.normal))));
      wh.axle = ax;
      wh.fwdDir = norm(cross(wh.normal, ax));
      const g = wh.ground.parent();
      // side: Rapier's resolve_single_(uni|bi)lateral, including its 1/m + |I⁻¹(r×n)|² denominator; the
      // ground's motion counts only when it is a dynamic body
      const dyn = g && g.isDynamic() ? g : null;
      const rn = cross(sub(wh.point, com), ax);
      const iaj = invI(q, rn);
      const rel = dot(ax, sub(velAt(body, wh.point), velAt(dyn, wh.point)));
      wh.side = (-CONTACT_DAMPING * rel * T.sideFrictionStiffness) / (1 / mass + groundInvMass(dyn) + dot(iaj, iaj));
      // grip comes from how hard the tyre presses down: pressed against a face it barely grips
      const upness = Math.max(0, dot(wh.normal, up));
      wh.side *= upness;
      if (wh.engine !== 0) wh.fwd = wh.engine * dt * upness;
      else {
        const vrel = dot(wh.fwdDir, sub(velAt(body, wh.point), velAt(g, wh.point)));
        const j = -vrel / (denom(q, com, wh.point, wh.fwdDir) + groundInvMass(g)) / onGround;
        wh.fwd = Math.max(-wh.brake, Math.min(wh.brake, j));
      }
      const maxImp = wh.force * dt * wh.slip * upness;
      const x = wh.fwd * FWD_FACTOR;
      const sq = x * x + wh.side * wh.side;
      if (sq > maxImp * maxImp) {
        sliding = true;
        wh.skid *= maxImp / Math.sqrt(sq);
      }
    }
    if (sliding)
      for (const wh of W)
        if (wh.skid < 1) {
          wh.fwd *= wh.skid;
          wh.side *= wh.skid;
        }
    for (const wh of W) {
      if (!wh.contact) continue;
      if (wh.fwd !== 0) body.applyImpulseAtPoint(mul(wh.fwdDir, wh.fwd), wh.point, true);
      if (wh.side !== 0) {
        // Rapier lifts the side push most of the way up to the centre of mass (roll influence 0.1)
        const r = sub(wh.point, com);
        const at = sub(wh.point, mul(up, dot(up, r) * (1 - ROLL_INFLUENCE)));
        body.applyImpulseAtPoint(mul(wh.axle, wh.side), at, true);
      }
    }
    // wheel spin (looks only)
    const v = dot(body.linvel(), rot(q, v3(0, 0, 1)));
    for (const wh of W) if (wh.contact) wh.rotation += (v / T.wheelRadius) * dt;
  }

  return {
    W,
    update,
    settle,
    // the slice of Rapier's vehicle-controller API the game reads
    wheelIsInContact: (i) => W[i].contact,
    wheelGroundObject: (i) => (W[i].contact ? W[i].ground : null),
    wheelContactPoint: (i) => W[i].point,
    wheelContactNormal: (i) => W[i].normal,
    wheelSuspensionForce: (i) => W[i].force,
    wheelSuspensionLength: (i) => W[i].length,
    wheelSteering: (i) => W[i].steer,
    wheelRotation: (i) => W[i].rotation,
    wheelIsBlocked: (i) => W[i].blocked,
  };
}
