import R from '@dimforge/rapier3d-compat';
import { createCar, createWorld } from '../src/host/game/vehicle.js';
import { createCargo, CARGO_SLOTS } from '../src/host/game/cargo.js';

beforeAll(async () => {
  await R.init();
});

// Spec §16: a pickup with cardboard boxes in the bed; they fall out from physics alone.
function flatWorld() {
  const world = createWorld(R);
  world.createCollider(R.ColliderDesc.cuboid(500, 1, 500).setTranslation(0, -1, 0).setFriction(0.9));
  const car = createCar(R, world, { pos: { x: 0, y: 1.0, z: 0 }, yaw: 0 });
  const cargo = createCargo(R, world, car);
  return { world, car, cargo };
}
const drive = ({ world, car }, secs, controls) => {
  for (let k = 0; k < secs * 60; k++) {
    car.update(1 / 60, { left: false, right: false, throttle: false, brake: false, clutch: false, ...controls }, { up: 0, down: 0 });
    world.step();
  }
};

test('a parked truck keeps every box in the bed', () => {
  const t = flatWorld();
  drive(t, 3, {});
  expect(t.cargo.total).toBe(CARGO_SLOTS.length);
  expect(t.cargo.count()).toBe(t.cargo.total);
});

test('gentle driving keeps the load', () => {
  const t = flatWorld();
  // feathering the throttle (on/off every 0.3 s), then coasting
  for (let k = 0; k < 14; k++) drive(t, 0.3, { throttle: k % 2 === 0 });
  drive(t, 3, {});
  expect(t.cargo.count()).toBe(t.cargo.total);
});

test('a hard knock throws boxes out', () => {
  const t = flatWorld();
  drive(t, 1, {});
  // a jolt like a crash: the truck suddenly gets a big sideways and upward kick
  t.car.body.setLinvel({ x: 9, y: 6, z: 0 }, true);
  drive(t, 3, {});
  expect(t.cargo.count()).toBeLessThan(t.cargo.total);
});

test('reset restacks only the boxes still on board; the lost ones stay where they fell', () => {
  const t = flatWorld();
  drive(t, 1, {});
  const lost = t.cargo.boxes.slice(0, 3);
  lost.forEach((b, i) => b.body.setTranslation({ x: 20 + i * 2, y: 0.3, z: 20 }, true));
  drive(t, 0.5, {});
  const aboard = t.cargo.onBoard();
  expect(aboard.length).toBe(t.cargo.total - 3);
  t.car.place({ x: 100, y: 1.0, z: 50 }, 1.2);
  t.cargo.stack(aboard);
  drive(t, 2, {});
  expect(t.cargo.count()).toBe(t.cargo.total - 3);
  for (const b of lost) expect(Math.hypot(b.body.translation().x - 100, b.body.translation().z - 50)).toBeGreaterThan(30);
});

test('a closing gate pins a truck underneath to the ground without crushing it', async () => {
  const { generateLevel } = await import('../shared/level/generate.js');
  const { createLevelPhysics } = await import('../src/host/game/levelPhysics.js');
  const lvl = generateLevel(11, { sections: 1, routes: 2, types: ['timedGate'], piecesPerRoute: 1 });
  // gate over the cab: pressed down; over the empty bed: the bar stops above the low bed walls
  for (const [off, pressed] of [[0, true], [-1.2, true], [1.8, false]]) {
    const world = createWorld(R);
    const phys = createLevelPhysics(R, world, lvl);
    const gate = phys.objects.find((o) => o.kind === 'gate');
    const d = gate.def;
    const car = createCar(R, world, { pos: { x: d.x - Math.sin(d.yaw) * 30, y: d.y + 1.1, z: d.z - Math.cos(d.yaw) * 30 }, yaw: d.yaw });
    const step = () => {
      car.update(1 / 60, { left: false, right: false, throttle: false, brake: true, clutch: false }, { up: 0, down: 0 });
      phys.update(1 / 60, car);
      world.step();
    };
    for (let k = 0; k < 60 * 20 && gate.lift < 4.5; k++) step(); // wait for the gate to open
    car.place({ x: d.x + Math.sin(d.yaw) * off, y: d.y + 0.85, z: d.z + Math.cos(d.yaw) * off }, d.yaw); // drive under it
    let rest = 0.8;
    let lowest = Infinity;
    let pinned = false;
    for (let k = 0; k < 60 * d.period * 1.5; k++) {
      step();
      const y = car.position().y - d.y;
      if (k > 10 && gate.lift > 3) rest = y; // settled, gate still clear above
      if (gate.lift < 3) lowest = Math.min(lowest, y);
      if (gate.lift < 2.5) pinned = true;
      expect(car.upY()).toBeGreaterThan(0.95); // stays on its wheels
    }
    expect(pinned).toBe(true); // the gate came down onto the truck
    if (pressed) expect(lowest).toBeLessThan(rest - 0.1); // pressed into its springs
    expect(lowest).toBeGreaterThan(rest - 0.6); // not crushed
  }
});
