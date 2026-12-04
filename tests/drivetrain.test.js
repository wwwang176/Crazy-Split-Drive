import { createDrivetrain, stepDrivetrain, stepSteer, torqueAt } from '../shared/drivetrain.js';
import { TUNING as T } from '../shared/tuning.js';

const dt = 1 / 60;
const run = (st, inp, secs) => {
  let out;
  for (let t = 0; t < secs; t += dt) out = stepDrivetrain(st, { speed: 0, ...inp }, dt);
  return out;
};

test('torque curve interpolates and clamps', () => {
  expect(torqueAt(4500)).toBe(1);
  expect(torqueAt(100)).toBe(0.55);
  expect(torqueAt(9000)).toBe(0.75);
});

test('1st gear from standstill pulls hard; 6th gear barely moves', () => {
  const a = createDrivetrain();
  const f1 = run(a, { throttle: true }, 0.5).driveForce;
  const b = createDrivetrain();
  b.gear = 6;
  const f6 = run(b, { throttle: true }, 0.5).driveForce;
  expect(f1).toBeGreaterThan(3000);
  expect(f6).toBeLessThan(f1 * 0.08);
});

test('throttle ramps over 0.2 s and cuts instantly', () => {
  const st = createDrivetrain();
  stepDrivetrain(st, { throttle: true, speed: 0 }, 0.1);
  expect(st.throttle).toBeCloseTo(0.5);
  stepDrivetrain(st, { throttle: false, speed: 0 }, dt);
  expect(st.throttle).toBe(0);
});

test('redline cuts drive force', () => {
  const st = createDrivetrain();
  // 1st gear redline is ~3.6 m/s (13 km/h)
  const out = run(st, { throttle: true, speed: 8 }, 0.3);
  expect(out.driveForce).toBe(0);
  expect(st.rpm).toBe(T.redlineRpm);
  expect(st.limiter).toBe(true);
});

test('shift up takes 0.15 s with no drive, then engages (spec §32)', () => {
  const st = createDrivetrain();
  const out = stepDrivetrain(st, { throttle: true, shiftUp: 1, speed: 3 }, dt);
  expect(out.events).toEqual(['shift']);
  expect(st.gear).toBe(2);
  expect(out.driveForce).toBe(0);
  expect(run(st, { throttle: true, speed: 3 }, 0.1).driveForce).toBe(0);
  const later = run(st, { throttle: true, speed: 3 }, 0.1);
  expect(later.driveForce).toBeGreaterThan(0);
});

test('six gears topping out at 13/18/24/33/44/60 km/h; the pull at a speed as with the old four (spec §32)', () => {
  expect(T.gears).toEqual(['R', 1, 2, 3, 4, 5, 6]);
  const top = (g) => ((T.redlineRpm / T.ratios[g]) * 2 * Math.PI * T.wheelRadius * 3.6) / 60;
  [13, 18, 24, 33, 44, 60].forEach((kmh, i) => expect(top(i + 1)).toBeCloseTo(kmh, 0));
  // full pull up to 3rd, then falling with the ratio
  const pull = (g, kmh) => {
    const st = createDrivetrain();
    st.gear = g;
    return run(st, { throttle: true, speed: kmh / 3.6 }, 0.4).driveForce;
  };
  expect(pull(3, 15)).toBeGreaterThan(pull(4, 15) * 1.1);
  expect(pull(6, 50)).toBeGreaterThan(2500); // still pulls near the top speed
});

test('1 → R only when nearly stopped; R drives backward', () => {
  const st = createDrivetrain();
  expect(stepDrivetrain(st, { shiftDown: 1, speed: 3 }, dt).events).toEqual(['grind']);
  expect(st.gear).toBe(1);
  stepDrivetrain(st, { shiftDown: 1, speed: 0.2 }, dt);
  expect(st.gear).toBe('R');
  expect(run(st, { throttle: true }, 0.6).driveForce).toBeLessThan(-1000);
  expect(stepDrivetrain(st, { shiftDown: 1, speed: 0 }, dt).events).toEqual([]); // nothing below R
});

test('clutch mode: shifting without clutch grinds; clutch disengages drive', () => {
  const st = createDrivetrain();
  expect(stepDrivetrain(st, { shiftUp: 1, speed: 5, clutchRequired: true }, dt).events).toEqual(['grind']);
  expect(st.gear).toBe(1);
  const out = stepDrivetrain(st, { shiftUp: 1, clutch: true, throttle: true, speed: 5, clutchRequired: true }, dt);
  expect(out.events).toEqual(['shift']);
  const held = run(st, { clutch: true, throttle: true, speed: 5, clutchRequired: true }, 1);
  expect(held.driveForce).toBe(0);
  expect(st.rpm).toBeGreaterThan(5000); // free-revs
});

test('brake wins over throttle', () => {
  const st = createDrivetrain();
  const out = run(st, { throttle: true, brake: true }, 0.3);
  expect(out.driveForce).toBe(0);
  expect(out.brakeForce).toBe(T.brakeForce);
});

test('steering ramps to full lock in ~0.35 s, cancels with both, returns to centre', () => {
  let s = 0;
  for (let t = 0; t < 0.2; t += dt) s = stepSteer(s, false, true, 0, dt);
  expect(s).toBeGreaterThan(0.2);
  expect(s).toBeLessThan(T.steerMaxLow);
  for (let t = 0; t < 0.3; t += dt) s = stepSteer(s, false, true, 0, dt);
  expect(s).toBeCloseTo(T.steerMaxLow);
  for (let t = 0; t < 0.5; t += dt) s = stepSteer(s, true, true, 0, dt);
  expect(s).toBeCloseTo(0);
  for (let t = 0; t < 0.5; t += dt) s = stepSteer(s, true, false, 30, dt);
  expect(s).toBeCloseTo(-T.steerMaxHigh);
});

// Spec §31: all four wheels off the ground, the engine lets go of them (the reference game's free revs).
test('airborne off the throttle: the revs wind down to the idle at airFallRpm a second', () => {
  const st = createDrivetrain();
  st.gear = 2;
  run(st, { speed: 12 }, 0.1); // on the ground: revs from the speed
  const ground = st.rpm;
  expect(ground).toBeGreaterThan(5000);
  run(st, { speed: 12, airborne: true }, 1);
  expect(st.rpm).toBeCloseTo(ground - T.airFallRpm, -2);
  expect(run(st, { speed: 12, airborne: true }, 0.1).driveForce).toBe(0);
  run(st, { speed: 12, airborne: true }, 5);
  expect(st.rpm).toBe(T.idleRpm);
  run(st, { speed: 12 }, dt); // landed: back on the wheels at once
  expect(st.rpm).toBeCloseTo(ground, 0);
});

test('airborne on the throttle: the revs run up toward the redline', () => {
  const st = createDrivetrain();
  st.gear = 5;
  run(st, { speed: 8 }, 0.1);
  const ground = st.rpm;
  run(st, { speed: 8, airborne: true, throttle: true }, 1);
  expect(st.rpm).toBeGreaterThan(ground + 1500);
  expect(st.rpm).toBeLessThanOrEqual(T.redlineRpm);
});
