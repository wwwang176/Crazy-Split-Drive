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
  apron: 14, // flat dirt around a disc so a team can swing round to any trail (banks start beyond it)
  discDistance: [75, 110], // ⅔ of the previous spacing: shorter drives, same number of obstacles (spec §16)
  discTurn: 55, // ± degrees the next disc's bearing drifts
  leaveDisc: 14,
  turns: [2, 3], // big turns per route
  turnDeg: [40, 150],
  turnRadius: [12.5, 22],
  corridorHalf: 36,
  homeRadius: 15,
  straightLen: [30, 84], // straights between turns (obstacles are dropped onto these)
  piecesPerRoute: [3, 5], // obstacles wanted on each route (about three times the first version)
  runSizes: [1, 2, 2, 3, 3], // each obstacle comes as a run of this many of the same kind (picked at random)
  clusterGap: [2, 4], // m between the pieces of a run
  approach: 30,
  hubRadius: 25, // around a disc routes may overlap freely
  crossClear: 1,
  crossMinDeg: 30,
  sectionClear: 4,
  sharedDiscFree: 45, // near the disc two sections share, their trails may meet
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
  // banks: some stretches run between hillsides instead of on a ridge (spec §12)
  bankShare: 0, // noise threshold: 0 ≈ half the map in bank mode
  bankModeScale: 200, // m, size of ridge / bank regions
  bankEdge: 2.0, // m past the trail half-width (dirt edge 1.2 m) before a bank starts
  bankSlope: 2.0, // ≈63°: not climbable even at 45° to it (≈55° along the path); 0.9 head-on is climbable
  bankHeight: 5.5,
  bankCrest: 4,
  bankCapSlope: 2.2, // steepest rise allowed next to any trail or disc apron
  carveDepth: 12,
  terrainSmoothPasses: 3, // blur passes over ground away from trails (no razor peaks / V valleys)
  smoothFrom: 6, // m past a trail edge before smoothing starts
  smoothRamp: 14, // m over which it fades in
  // relief: hills and dips between obstacles (spec §14)
  reliefClear: 2.5, // m between a bump's rim and an obstacle / disc apron
  reliefRadius: [16, 80], // m
  reliefGrade: [0.09, 0.14], // peak grade of one bump
  reliefTries: 1400,
  reliefMax: 160,
};
