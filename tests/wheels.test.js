import R from '@dimforge/rapier3d-compat';
import { createCar, createWorld } from '../src/host/game/vehicle.js';

beforeAll(async () => {
  await R.init();
});

// Spec §33: round tyres. A course of plain boxes along +z, driven at a cruise speed.
function course(build) {
  const world = createWorld(R);
  const box = (x0, x1, y0, y1, z0, z1) =>
    world.createCollider(
      R.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).setFriction(0.9),
    );
  build(box);
  const car = createCar(R, world, { pos: { x: 0, y: 1, z: -8 } });
  const drive = (secs, speed, each = () => {}) => {
    for (let k = 0; k < secs * 60; k++) {
      const g = car.dt;
      car.update(
        1 / 60,
        { throttle: car.speed() < speed, brake: false, left: false, right: false, clutch: false },
        { up: g.rpm > 6000 && g.gear < 6 ? 1 : 0, down: g.rpm < 2200 && g.gear > 1 ? 1 : 0 },
      );
      world.step();
      each(car);
    }
  };
  return { car, drive };
}

test('a tyre bridges a gap between planks: the truck rides level over a deck with 30 cm gaps', () => {
  const { car, drive } = course((box) => {
    box(-6, 6, -1, 0, -20, 0);
    box(-6, 6, -1, 0, 18.3, 60);
    box(-6, 6, -3, -2, 0, 18.3); // a pit under the deck
    for (let z = 0.3; z < 18; z += 0.6) box(-6, 6, -0.12, 0, z, z + 0.3);
  });
  let lo = 9;
  let hi = -9;
  drive(9, 4.2, (c) => {
    const p = c.position();
    if (p.z > 2 && p.z < 16) (lo = Math.min(lo, p.y)), (hi = Math.max(hi, p.y));
  });
  expect(car.position().z).toBeGreaterThan(20);
  expect(lo).toBeGreaterThan(0.8); // rides at ~0.85 m (ray wheels dropped through to ~0.47)
  expect(hi - lo).toBeLessThan(0.08);
});

test('a tyre meets a kerb with its front edge: it rides up a 20 cm kerb and loses some speed doing it', () => {
  const { car, drive } = course((box) => {
    box(-6, 6, -1, 0, -20, 60);
    box(-6, 6, 0, 0.2, 10, 60);
  });
  let before = 0;
  let min = 99;
  drive(8, 6.9, (c) => {
    const z = c.position().z;
    if (z < 7) before = c.speed();
    else if (z < 12) min = Math.min(min, c.speed());
  });
  expect(car.position().z).toBeGreaterThan(14);
  expect(car.position().y).toBeGreaterThan(1); // up on it
  expect(min).toBeLessThan(before - 0.2); // a jolt, not a ramp
  expect(car.upY()).toBeGreaterThan(0.95);
});

test('a face taller than the axle stops the tyre: the truck does not get up a 45 cm step', () => {
  const { car, drive } = course((box) => {
    box(-6, 6, -1, 0, -20, 60);
    box(-6, 6, 0, 0.45, 10, 30);
  });
  drive(8, 6.9);
  expect(car.position().z).toBeLessThan(10 - 1.4); // the front tyres stay against the face
  expect(car.position().y).toBeLessThan(1.1);
  expect(car.upY()).toBeGreaterThan(0.95);
});
