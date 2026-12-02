// Every number that shapes driving feel lives here (spec §6). Tune after playtests.
export const TUNING = {
  // engine & gearbox
  gears: ['R', 1, 2, 3, 4],
  ratios: { R: 40, 1: 40, 2: 26, 3: 18, 4: 12.5 }, // overall ratio (gear × final drive)
  idleRpm: 900,
  redlineRpm: 7000,
  greenLoRpm: 5000,
  greenHiRpm: 6500,
  lugRpm: 1500, // below this in gears 2–4 the engine bogs down
  lugFactor: 0.15,
  torqueCurve: [[900, 0.55], [2500, 0.85], [4500, 1], [6000, 0.95], [7000, 0.75]],
  driveForce: 7000, // N at full torque in 1st gear (scaled by ratio / ratios[1])
  shiftTime: 0.3,
  reverseShiftMaxSpeed: 0.8, // m/s; 1 ↔ R only when nearly stopped
  freeRevRate: 4, // per second, rpm chase when disengaged
  throttleRise: 0.2, // s to full throttle
  brakeForce: 30, // Rapier wheel brake
  rollingBrake: 1.5,
  // steering
  steerMaxLow: 0.55, // rad at standstill
  steerMaxHigh: 0.16, // rad at steerHighSpeed
  steerHighSpeed: 22,
  steerTime: 0.35, // s from centre to full lock
  // chassis
  mass: 1000,
  wheelRadius: 0.4,
  linearDamping: 0.05,
  angularDamping: 0.6,
  suspensionRest: 0.35,
  suspensionStiffness: 30,
  frictionSlip: 2.2,
  sideFrictionStiffness: 1,
  comDrop: 0.45,
  // body lean in turns (spec §16): target angle per m/s² of sideways acceleration, capped
  leanPerAccel: 0.06, // rad per m/s² of sideways acceleration
  leanMax: 0.115, // rad: the truck shows 7° in a turn (springs add ≈0.4°)
  leanStiffness: 200000, // N·m per rad (Rapier's suspension resists roll hard; lower gains barely lean)
  leanDamping: 25000, // N·m per rad/s
  leanSmooth: 0.15, // s: the target lean follows the turn this smoothly
};
