import R from '@dimforge/rapier3d-compat';
import { createCar, createWorld } from '../src/host/game/vehicle.js';

beforeAll(async () => {
  await R.init();
});

const none = { left: false, right: false, throttle: false, brake: false, clutch: false };
function setup() {
  const world = createWorld(R);
  world.createCollider(R.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const car = createCar(R, world, { pos: { x: 0, y: 1, z: 0 } });
  const drive = (secs, controls = {}, shifts) => {
    for (let t = 0; t < secs; t += 1 / 60) {
      car.update(1 / 60, { ...none, ...controls }, shifts);
      shifts = undefined;
      world.step();
    }
  };
  drive(1); // settle
  return { world, car, drive };
}

test('throttle in 1st moves forward along +z', () => {
  const { car, drive } = setup();
  drive(2, { throttle: true });
  const p = car.position();
  expect(p.z).toBeGreaterThan(4);
  expect(Math.abs(p.x)).toBeLessThan(0.5);
  expect(car.speed()).toBeGreaterThan(3);
});

test('"right" turns toward screen-right (−x)', () => {
  const { car, drive } = setup();
  drive(1.5, { throttle: true });
  drive(1.5, { throttle: true, right: true });
  expect(car.position().x).toBeLessThan(-1);
  expect(car.yaw()).toBeLessThan(-0.2);
});

test('reverse drives backward', () => {
  const { car, drive } = setup();
  drive(0.1, {}, { up: 0, down: 1 });
  expect(car.dt.gear).toBe('R');
  drive(2, { throttle: true });
  expect(car.position().z).toBeLessThan(-2);
});

test('still responds after sitting idle 10 s', () => {
  const { car, drive } = setup();
  drive(10);
  drive(1.5, { throttle: true });
  expect(car.speed()).toBeGreaterThan(2);
});

test('brake stops from speed within 25 m', () => {
  const { car, drive } = setup();
  for (let g = 1; g < 4; g++) {
    drive(1.2, { throttle: true });
    drive(0.05, { throttle: true }, { up: 1, down: 0 });
  }
  drive(2, { throttle: true });
  const z0 = car.position().z;
  const v0 = car.speed();
  drive(4, { brake: true });
  expect(v0).toBeGreaterThan(7);
  expect(Math.abs(car.speed())).toBeLessThan(0.5);
  expect(car.position().z - z0).toBeLessThan(25);
});

test('shifting up through the gears reaches 14–17 m/s (about 60 km/h) in 6th', () => {
  const { car, drive } = setup();
  for (let g = 1; g < 6; g++) {
    drive(3, { throttle: true });
    drive(0.05, { throttle: true }, { up: 1, down: 0 });
  }
  drive(10, { throttle: true });
  expect(car.dt.gear).toBe(6);
  expect(car.speed()).toBeGreaterThan(14);
  expect(car.speed()).toBeLessThan(17);
  expect(car.upY()).toBeGreaterThan(0.9);
});

// Spec §16: the truck leans into a steady turn smoothly — no bouncing between angles
test('body lean in a steady turn is steady (no jitter) and does not tip the truck', () => {
  const world = createWorld(R);
  world.createCollider(R.ColliderDesc.cuboid(800, 1, 800).setTranslation(0, -1, 0).setFriction(0.9));
  const car = createCar(R, world, { pos: { x: 0, y: 1, z: 0 } });
  const rolls = [];
  for (let k = 0; k < 60 * 12; k++) {
    car.update(1 / 60, { throttle: car.speed() < 11, brake: false, left: k > 360, right: false, clutch: false }, { up: car.dt.rpm > 6000 && car.dt.gear < 6 ? 1 : 0, down: 0 });
    world.step();
    if (k > 60 * 9) {
      const q = car.body.rotation();
      rolls.push((Math.asin(2 * (q.x * q.y + q.w * q.z)) * 180) / Math.PI);
    }
  }
  expect(Math.min(...rolls)).toBeGreaterThan(6); // it really leans
  expect(Math.max(...rolls) - Math.min(...rolls)).toBeLessThan(1); // and holds it
  expect(car.upY()).toBeGreaterThan(0.9);
});

// Spec §16: the lean follows the ground; on a side slope all four wheels stay down
test('parked across a side slope, all four wheels stay on the ground', () => {
  const world = createWorld(R);
  const a = (15 * Math.PI) / 180;
  world.createCollider(R.ColliderDesc.cuboid(60, 1, 60).setRotation({ x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) }).setTranslation(0, -1, 0).setFriction(0.9));
  const car = createCar(R, world, { pos: { x: 0, y: 2.5, z: 0 } });
  for (let k = 0; k < 60 * 4; k++) {
    car.update(1 / 60, { left: false, right: false, throttle: false, brake: true, clutch: false }, { up: 0, down: 0 });
    world.step();
  }
  expect([0, 1, 2, 3].filter((i) => car.vehicle.wheelIsInContact(i)).length).toBe(4);
});

// Spec §22, §32: mud drags at the wheels. It slows the truck to a crawl; the low gears (1st–3rd) pull
// through it, a higher gear bogs down; stopped in it, only 1st gets going again.
test('mud: 1st–3rd crawl through, 4th bogs down; from a standstill only 1st', () => {
  const run = (gear, v = 8) => {
    const world = createWorld(R);
    const ground = world.createCollider(R.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
    const car = createCar(R, world, { pos: { x: 0, y: 1, z: 0 } });
    car.dragFn = (c) => (c && c.handle === ground.handle ? 1 : 0);
    for (let i = 0; i < 60; i++) car.update(1 / 60, none), world.step();
    car.dt.gear = gear;
    car.body.setLinvel({ x: 0, y: 0, z: v }, true); // drives in at 29 km/h
    for (let i = 0; i < 60 * 6; i++) car.update(1 / 60, { ...none, throttle: true }), world.step();
    return car.speed();
  };
  for (const g of [1, 2, 3]) {
    const v = run(g);
    expect(v).toBeGreaterThan(2.5); // still going ...
    expect(v).toBeLessThan(6); // ... but slowly
  }
  expect(run(4)).toBeLessThan(0.5); // stuck
  expect(run(1, 0)).toBeGreaterThan(2.5);
  expect(run(2, 0)).toBeLessThan(0.5);
});
