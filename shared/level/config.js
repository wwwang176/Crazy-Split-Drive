// Geometry rules for generated levels (spec §7). The validator checks every one of these.
export const LEVEL = {
  sample: 2, // m between centreline samples
  roadW: 8,
  plazaL: 36, // room to swing from the plaza centre to an outer route
  plazaMargin: 9, // plaza extends this far beyond the outer routes
  routeSpread: { 2: [18, 26], 3: [34, 42] }, // ± lateral offset of the outer routes
  wanderX: [4, 7], // total lateral meander amplitude between obstacles
  wanderLambda: [70, 150], // meander wavelength range
  hillGrade: 0.1, // slope budget for the up/down rolling between obstacles
  wanderRamp: 14, // m to blend meander in/out around obstacles and plazas
  sections: [3, 4],
  // §13 tangled routes between small discs
  discR: 3.5,
  apron: 8, // flat dirt around a disc so a team can swing round to any trail
  discDistance: [160, 230],
  discTurn: 55, // ± degrees the next disc's bearing drifts
  leaveDisc: 14,
  turnDeg: [40, 200],
  turnRadius: [16, 45],
  corridorHalf: 70,
  homeRadius: 18,
  straightLen: [25, 115], // straights between turns (obstacles are dropped onto these)
  approach: 60,
  hubRadius: 32, // around a disc routes may overlap freely
  crossClear: 1,
  crossMinDeg: 30,
  sectionClear: 4,
  sharedDiscFree: 60, // near the disc two sections share, their trails may meet
  leadIn: 30, // meandering trail after a plaza
  between: 40, // meandering trail between two obstacles
  leadOut: 30,
  gradeMax: 0.15,
  steepMax: 0.32,
  minRadius: 12,
  minWidth: 3.5,
  maxGap: 10,
  routeClearance: 8, // m between the edges of neighbouring routes (room for both ridges)
  startY: 30,
  heightStep: 0, // discs share one height so trails can cross anywhere (variety comes from hills and obstacles)
  rampPeak: 0.12, // peak grade of height-change ramps
  terrainBelow: 7, // valley floor depth beside the ridge
  terrainCell: 2,
  terrainMargin: 110,
  ridgeSlope: 0.9, // embankment side slope (≈42°)
  plazaSlope: 0.35,
  carveDepth: 12,
};
