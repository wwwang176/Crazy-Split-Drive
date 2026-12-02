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
    gripFn: null, // (groundCollider) → friction multiplier (gravel < 1)
    leanWant: 0, // smoothed target body roll (rad)
    airTime: 0, // s with no wheel on the ground
    lastOut: { driveForce: 0, brakeForce: 0, events: [] },

    speed() {
      return vehicle.currentVehicleSpeed();
    },

    /** controls: {left,right,throttle,brake,clutch}; shifts: {up,down}. Call before world.step(). */
    update(dt, controls, shifts = { up: 0, down: 0 }, clutchRequired = false) {
      const speed = car.speed();
      car.steer = stepSteer(car.steer, controls.left, controls.right, speed, dt);
      const out = stepDrivetrain(
        car.dt,
        { ...controls, shiftUp: shifts.up, shiftDown: shifts.down, speed, clutchRequired },
        dt,
      );
      for (let i = 0; i < 4; i++) {
        vehicle.setWheelEngineForce(i, out.driveForce / 4);
        vehicle.setWheelBrake(i, out.brakeForce);
        if (i < 2) vehicle.setWheelSteering(i, -car.steer);
        if (car.gripFn) vehicle.setWheelFrictionSlip(i, T.frictionSlip * car.gripFn(vehicle.wheelGroundObject(i)));
      }
      vehicle.updateVehicle(dt);
      // body roll (spec §16): the body leans toward the outside of a turn by an angle that grows with
      // the sideways acceleration (capped); a damped spring torque holds it there, so it never tips over.
      // The target is smoothed, and the torque only lets go when the truck is properly airborne: switching
      // it off whenever an inside wheel lifted made the body bounce between 2° and 10° several times a second.
      if (T.leanPerAccel) {
        const q = body.rotation();
        const fwd = { x: 2 * (q.x * q.z + q.w * q.y), y: 2 * (q.y * q.z - q.w * q.x), z: 1 - 2 * (q.x * q.x + q.y * q.y) };
        const roll = Math.asin(Math.max(-1, Math.min(1, 2 * (q.x * q.y + q.w * q.z)))); // + : the car's +x side up
        const av = body.angvel();
        const rollRate = av.x * fwd.x + av.y * fwd.y + av.z * fwd.z;
        const aLat = speed * av.y; // v · yaw rate
        const raw = Math.max(-T.leanMax, Math.min(T.leanMax, T.leanPerAccel * aLat));
        car.leanWant += (raw - car.leanWant) * Math.min(1, dt / T.leanSmooth);
        // lean is measured against the ground under the wheels, not against level: on a side slope the
        // truck lies on the slope (holding it level lifted the wheels on the low side off the ground)
        const touching = [0, 1, 2, 3].filter((i) => vehicle.wheelIsInContact(i));
        car.airTime = touching.length === 0 ? car.airTime + dt : 0;
        if (touching.length >= 2 && car.airTime < 0.15) {
          const n = { x: 0, y: 0, z: 0 };
          for (const i of touching) {
            const w = vehicle.wheelContactNormal(i);
            if (w) [n.x, n.y, n.z] = [n.x + w.x, n.y + w.y, n.z + w.z];
          }
          // the ground's own sideways tilt along the truck: the slope of (n × forward), the ground's "right"
          const rg = { x: n.y * fwd.z - n.z * fwd.y, y: n.z * fwd.x - n.x * fwd.z, z: n.x * fwd.y - n.y * fwd.x };
          const len = Math.hypot(rg.x, rg.y, rg.z) || 1;
          const groundRoll = Math.asin(Math.max(-1, Math.min(1, rg.y / len)));
          const k = (T.leanStiffness * (groundRoll + car.leanWant - roll) - T.leanDamping * rollRate) * dt;
          body.applyTorqueImpulse({ x: fwd.x * k, y: fwd.y * k, z: fwd.z * k }, true);
        } else if (car.airTime >= 0.15) car.leanWant = 0;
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
  return (elapsed, fn) => {
    acc = Math.min(acc + elapsed, step * maxSteps);
    let n = 0;
    while (acc >= step) {
      fn(step);
      acc -= step;
      n++;
    }
    return n;
  };
}
