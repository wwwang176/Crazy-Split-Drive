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
  heightStep: 6, // ± per section
  rampPeak: 0.12, // peak grade of height-change ramps
  terrainBelow: 7, // valley floor depth beside the ridge
  terrainCell: 2,
  terrainMargin: 110,
  ridgeSlope: 0.9, // embankment side slope (≈42°)
  plazaSlope: 0.35,
  carveDepth: 12,
};
