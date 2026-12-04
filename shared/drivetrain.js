import { TUNING } from './tuning.js';

export function createDrivetrain() {
  return { gear: 1, rpm: TUNING.idleRpm, shiftTimer: 0, throttle: 0, limiter: false, engaged: true };
}

export function torqueAt(rpm, curve = TUNING.torqueCurve) {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    const [r0, t0] = curve[i - 1];
    if (rpm <= r1) return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
  }
  return curve[curve.length - 1][1];
}

const wheelRpm = (speed, T) => (Math.abs(speed) / T.wheelRadius) * (60 / (2 * Math.PI));

function tryShift(st, dir, inp, T, events) {
  const i = T.gears.indexOf(st.gear) + dir;
  if (i < 0 || i >= T.gears.length) return;
  const target = T.gears[i];
  if (inp.clutchRequired && !inp.clutch) return events.push('grind');
  const crossesReverse = st.gear === 'R' || target === 'R';
  if (crossesReverse && Math.abs(inp.speed) > T.reverseShiftMaxSpeed) return events.push('grind');
  st.gear = target;
  st.shiftTimer = T.shiftTime;
  events.push('shift');
}

/**
 * Advance the gearbox by dt seconds. Mutates st.
 * inp: {throttle, brake, clutch: bool, shiftUp, shiftDown: count, speed: signed forward m/s, clutchRequired,
 *       airborne: all four wheels off the ground}
 * Returns {driveForce (N, signed along car forward), brakeForce, events: ('shift'|'grind')[]}
 */
export function stepDrivetrain(st, inp, dt, T = TUNING) {
  const events = [];
  for (let k = 0; k < (inp.shiftUp ?? 0); k++) tryShift(st, +1, inp, T, events);
  for (let k = 0; k < (inp.shiftDown ?? 0); k++) tryShift(st, -1, inp, T, events);

  st.throttle = inp.throttle ? Math.min(1, st.throttle + dt / T.throttleRise) : 0;
  st.engaged = !(st.shiftTimer > 0 || (inp.clutchRequired && inp.clutch));
  st.limiter = false;
  let driveForce = 0;
  const ratio = T.ratios[st.gear];

  if (!st.engaged) {
    const target = st.throttle > 0 ? T.redlineRpm : T.idleRpm;
    st.rpm += (target - st.rpm) * Math.min(1, dt * T.freeRevRate);
  } else if (inp.airborne) {
    // all four wheels off the ground (spec §31): the engine lets go of them, as in the reference game. Off the
    // throttle its revs wind down to the idle; on it they run up as if the clutch were in. No drive: nothing to push.
    if (st.throttle > 0) {
      st.rpm += (T.redlineRpm - st.rpm) * Math.min(1, dt * T.freeRevRate);
      st.limiter = st.rpm > T.redlineRpm - T.limiterFade;
    } else st.rpm = Math.max(T.idleRpm, st.rpm - T.airFallRpm * dt);
  } else {
    const coupled = wheelRpm(inp.speed, T) * ratio;
    st.rpm = Math.max(T.idleRpm, coupled);
    if (st.rpm >= T.redlineRpm) {
      st.rpm = T.redlineRpm;
      st.limiter = st.throttle > 0;
    } else {
      // the limiter fades the drive out over the last few hundred rpm: switching it fully off at
      // redline and fully on just below made the truck shudder (and shook the load off)
      const fade = Math.min(1, (T.redlineRpm - st.rpm) / T.limiterFade);
      if (fade < 1 && st.throttle > 0) st.limiter = true;
      let torque = torqueAt(st.rpm, T.torqueCurve) * fade;
      const lowGear = st.gear === 1 || st.gear === 'R';
      if (!lowGear && coupled < T.lugRpm) torque *= T.lugFactor;
      driveForce = T.driveForce * torque * st.throttle * Math.min(1, ratio / T.forceRatio) * (st.gear === 'R' ? -1 : 1);
    }
  }
  st.shiftTimer = Math.max(0, st.shiftTimer - dt);

  let brakeForce = inp.throttle ? 0 : T.rollingBrake;
  if (inp.brake) {
    driveForce = 0;
    brakeForce = T.brakeForce;
  }
  return { driveForce, brakeForce, events };
}

/** Steering in "screen-right positive" units (rad). Ramps toward target; left+right cancel. */
export function stepSteer(cur, left, right, speed, dt, T = TUNING) {
  const dir = (right ? 1 : 0) - (left ? 1 : 0);
  const k = Math.min(1, Math.abs(speed) / T.steerHighSpeed);
  const max = T.steerMaxLow + (T.steerMaxHigh - T.steerMaxLow) * k;
  const target = dir * max;
  const rate = (T.steerMaxLow / T.steerTime) * dt;
  let next = cur + Math.max(-rate, Math.min(rate, target - cur));
  if (Math.abs(next) > max) next = Math.sign(next) * max;
  return next;
}
