import { createDrivetrain, stepDrivetrain, stepSteer } from '../../../shared/drivetrain.js';
import { TUNING as T } from '../../../shared/tuning.js';

// Rapier facts (checked in Node): forward axis z (+engine force → +z),
// +steering turns toward +x. Behind the car looking +z, screen-right is −x,
// so the "right" button means negative Rapier steering.
export const CAR = { halfW: 0.95, halfH: 0.35, halfL: 2.1, wheelX: 0.85, wheelZ: 1.4, wheelY: -0.15 };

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
