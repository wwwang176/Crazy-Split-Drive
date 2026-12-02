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
  drive(2, { throttle: true });
  drive(0.1, { throttle: true }, { up: 1, down: 0 });
  drive(2, { throttle: true });
  const z0 = car.position().z;
  const v0 = car.speed();
  drive(4, { brake: true });
  expect(v0).toBeGreaterThan(7);
  expect(Math.abs(car.speed())).toBeLessThan(0.5);
  expect(car.position().z - z0).toBeLessThan(25);
});

test('shifting up through the gears reaches 18–26 m/s in 4th', () => {
  const { car, drive } = setup();
  for (let g = 1; g < 4; g++) {
    drive(3, { throttle: true });
    drive(0.05, { throttle: true }, { up: 1, down: 0 });
  }
  drive(10, { throttle: true });
  expect(car.dt.gear).toBe(4);
  expect(car.speed()).toBeGreaterThan(18);
  expect(car.speed()).toBeLessThan(26);
  expect(car.upY()).toBeGreaterThan(0.9);
});
