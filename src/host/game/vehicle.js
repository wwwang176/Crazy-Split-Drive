import { createDrivetrain, stepDrivetrain, stepSteer } from '../../../shared/drivetrain.js';
import { TUNING as T } from '../../../shared/tuning.js';

// Rapier facts (checked in Node): forward axis z (+engine force → +z),
// +steering turns toward +x. Behind the car looking +z, screen-right is −x,
// so the "right" button means negative Rapier steering.
export const CAR = { halfW: 0.95, halfH: 0.35, halfL: 2.1, wheelX: 0.85, wheelZ: 1.4, wheelY: -0.15 };
/** The truck bed in chassis coordinates (inside the walls). */
export const BED = { minX: -0.83, maxX: 0.83, minZ: -1.98, maxZ: -0.32, floorY: CAR.halfH + 0.04, wallTop: CAR.halfH + 0.49 };

export function createWorld(R) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  world.numSolverIterations = 10; // chains of joints (the rope bridge) hold their shape under the truck
  return world;
}

export function yawQuat(yaw) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

export function createCar(R, world, { pos = { x: 0, y: 1, z: 0 }, yaw = 0 } = {}) {
  const m = T.mass;
  const [w, h, l] = [CAR.halfW * 2, CAR.halfH * 2, CAR.halfL * 2];
  const body = world.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      .setRotation(yawQuat(yaw))
      .setCanSleep(false)
      .setLinearDamping(T.linearDamping)
      .setAngularDamping(T.angularDamping),
  );
  world.createCollider(
    R.ColliderDesc.cuboid(CAR.halfW, CAR.halfH, CAR.halfL)
      .setMassProperties(
        m,
        { x: 0, y: -T.comDrop, z: 0 },
        { x: (m * (h * h + l * l)) / 12, y: (m * (w * w + l * l)) / 12, z: (m * (w * w + h * h)) / 12 },
        { x: 0, y: 0, z: 0, w: 1 },
      )
      .setFriction(0.3),
    body,
  );
  // pickup truck (spec §16): cab in front, open bed behind with low walls; massless shapes on the
  // chassis so the driving feel stays as tuned
  const part = (hx, hy, hz, x, y, z, friction = 0.3) =>
    world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setDensity(0).setFriction(friction), body);
  const B = BED;
  part(CAR.halfW - 0.05, 0.45, 0.75, 0, CAR.halfH + 0.45, 0.45); // cab
  part((B.maxX - B.minX) / 2, 0.02, (B.maxZ - B.minZ) / 2, 0, B.floorY - 0.02, (B.minZ + B.maxZ) / 2, 0.9); // bed floor (grippy)
  const wallH = (B.wallTop - B.floorY) / 2;
  for (const sx of [-1, 1]) part(0.06, wallH, (B.maxZ - B.minZ) / 2, sx * (B.maxX + 0.06), B.floorY + wallH, (B.minZ + B.maxZ) / 2);
  part(B.maxX + 0.12, wallH, 0.06, 0, B.floorY + wallH, B.minZ - 0.06); // tailgate
  const vehicle = world.createVehicleController(body);
  vehicle.indexUpAxis = 1;
  vehicle.setIndexForwardAxis = 2;
  const wheelPos = [
    [CAR.wheelX, CAR.wheelZ], [-CAR.wheelX, CAR.wheelZ], [CAR.wheelX, -CAR.wheelZ], [-CAR.wheelX, -CAR.wheelZ],
  ];
  for (const [x, z] of wheelPos) {
    vehicle.addWheel({ x, y: CAR.wheelY, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, T.suspensionRest, T.wheelRadius);
  }
  for (let i = 0; i < 4; i++) {
    vehicle.setWheelSuspensionStiffness(i, T.suspensionStiffness);
    vehicle.setWheelFrictionSlip(i, T.frictionSlip);
    vehicle.setWheelSideFrictionStiffness(i, T.sideFrictionStiffness);
    vehicle.setWheelMaxSuspensionForce(i, 1e5);
  }

  const dt0 = createDrivetrain();
  const car = {
    body,
    vehicle,
    dt: dt0,
    steer: 0,
    gripFn: null, // (groundCollider) → friction multiplier (ice < 1)
    dragFn: null, // (groundCollider) → 1 where the ground is mud, else 0
    lastOut: { driveForce: 0, brakeForce: 0, events: [] },

    speed() {
      return vehicle.currentVehicleSpeed();
    },

    /** controls: {left,right,throttle,brake,clutch}; shifts: {up,down}. Call before world.step(). */
    update(dt, controls, shifts = { up: 0, down: 0 }, clutchRequired = false) {
      const speed = car.speed();
      car.steer = stepSteer(car.steer, controls.left, controls.right, speed, dt);
      const airborne = [0, 1, 2, 3].every((i) => !vehicle.wheelIsInContact(i)); // as of the last step
      const out = stepDrivetrain(
        car.dt,
        { ...controls, shiftUp: shifts.up, shiftDown: shifts.down, speed, clutchRequired, airborne },
        dt,
      );
      for (let i = 0; i < 4; i++) {
        vehicle.setWheelEngineForce(i, out.driveForce / 4);
        vehicle.setWheelBrake(i, out.brakeForce);
        if (i < 2) vehicle.setWheelSteering(i, -car.steer);
        if (car.gripFn) vehicle.setWheelFrictionSlip(i, T.frictionSlip * car.gripFn(vehicle.wheelGroundObject(i)));
      }
      vehicle.updateVehicle(dt);
      // mud: each wheel in it drags against the way the truck is going (a chassis push: the wheel brake
      // is off whenever the throttle is on)
      if (car.dragFn) {
        let mud = 0;
        for (let i = 0; i < 4; i++) if (vehicle.wheelIsInContact(i)) mud += car.dragFn(vehicle.wheelGroundObject(i)) / 4;
        if (mud > 0) {
          const v = body.linvel();
          const sp = Math.hypot(v.x, v.z);
          if (sp > 0.05) {
            const roll = Math.min(1, sp / 1.5); // eases in from a standstill, so a stopped truck is not pushed back
            const f = mud * (T.mudBase * roll + T.mudPerMs * sp) * dt;
            body.applyImpulse({ x: (-v.x / sp) * f, y: 0, z: (-v.z / sp) * f }, true);
          }
        }
      }
      // Rapier's ray-cast wheels stand on moving bodies but never push on them: give each one the
      // wheel's load back (equal and opposite), so a seesaw tips under the truck and crates get squashed
      for (let i = 0; i < 4; i++) {
        if (!vehicle.wheelIsInContact(i)) continue;
        const ground = vehicle.wheelGroundObject(i);
        const other = ground?.parent();
        if (!other || !other.isDynamic()) continue;
        const f = vehicle.wheelSuspensionForce(i) ?? 0;
        const n = vehicle.wheelContactNormal(i);
        const at = vehicle.wheelContactPoint(i);
        if (!(f > 0) || !n || !at) continue;
        other.applyImpulseAtPoint({ x: -n.x * f * dt, y: -n.y * f * dt, z: -n.z * f * dt }, at, true);
      }
      car.lastOut = out;
      return out.events;
    },

    place(p, yaw = 0) {
      body.setTranslation(p, true);
      body.setRotation(yawQuat(yaw), true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      Object.assign(car.dt, createDrivetrain());
      car.steer = 0;
    },

    position() {
      return body.translation();
    },

    /** Heading angle around y (0 = facing +z). */
    yaw() {
      const q = body.rotation();
      const fx = 2 * (q.x * q.z + q.w * q.y);
      const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
      return Math.atan2(fx, fz);
    },

    /** Is the car upside down / on its side? */
    upY() {
      const q = body.rotation();
      return 1 - 2 * (q.x * q.x + q.z * q.z);
    },

    wheels() {
      return wheelPos.map(([x, z], i) => ({
        x,
        z,
        y: CAR.wheelY - (vehicle.wheelSuspensionLength(i) ?? T.suspensionRest),
        steering: vehicle.wheelSteering(i) ?? 0,
        rotation: vehicle.wheelRotation(i) ?? 0,
        contact: vehicle.wheelIsInContact(i),
      }));
    },
  };
  return car;
}

/** Fixed-step driver: call with real elapsed seconds; runs fn(dt) zero or more times. */
export function fixedStepper(step = 1 / 60, maxSteps = 5) {
  let acc = 0;
  const run = (elapsed, fn) => {
    acc = Math.min(acc + elapsed, step * maxSteps);
    let n = 0;
    while (acc >= step) {
      fn(step);
      acc -= step;
      n++;
    }
    return n;
  };
  /** How far the clock has run into the next (not yet simulated) step, 0..1: for render interpolation. */
  run.alpha = () => acc / step;
  return run;
}
