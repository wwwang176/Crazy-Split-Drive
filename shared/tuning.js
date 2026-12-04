// Every number that shapes driving feel lives here (spec §6). Tune after playtests.
export const TUNING = {
  // engine & gearbox
  // six close gears (spec §32): at the redline 13 / 18 / 24 / 33 / 44 / 60 km/h; reverse as 1st
  gears: ['R', 1, 2, 3, 4, 5, 6],
  ratios: { R: 81, 1: 81, 2: 58.6, 3: 44, 4: 32, 5: 24, 6: 17.6 }, // overall ratio (gear × final drive)
  idleRpm: 900,
  redlineRpm: 7000,
  limiterFade: 300, // rpm below redline over which the drive fades out (no on/off shudder)
  greenLoRpm: 5000,
  greenHiRpm: 6500,
  lugRpm: 1500, // below this in gears 2–6 the engine bogs down
  lugFactor: 0.15,
  torqueCurve: [[900, 0.55], [2500, 0.85], [4500, 1], [6000, 0.95], [7000, 0.75]],
  driveForce: 7000, // N at full torque in a low gear
  forceRatio: 40, // the pull scales by ratio / forceRatio (at most 1): at a speed, about as with the old four gears
  shiftTime: 0.15, // s of no drive while the gear changes (spec §32)
  reverseShiftMaxSpeed: 0.8, // m/s; 1 ↔ R only when nearly stopped
  freeRevRate: 4, // per second, rpm chase when disengaged
  airFallRpm: 2500, // rpm/s the revs wind down with all four wheels off the ground, off the throttle (spec §31)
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
  suspensionRest: 0.6, // soft springs need a longer rest length to keep the ride height (0.85 m)
  suspensionStiffness: 8, // soft enough that the body leans ≈7° in a turn (pure physics, spec §16)
  frictionSlip: 2.2,
  sideFrictionStiffness: 1,
  comDrop: 0, // centre of mass at the body centre: lower kills the lean, higher rolls the truck over
  // mud (spec §22): a drag against the way the truck moves, per wheel in the mud (N for all four):
  // mudBase once it is rolling, plus mudPerMs per m/s. 1st gear pulls through; higher gears bog down
  mudBase: 2500,
  mudPerMs: 900,
};
