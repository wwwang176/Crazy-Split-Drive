// Geometry rules for generated levels (spec §7). The validator checks every one of these.
export const LEVEL = {
  sample: 2, // m between centreline samples
  roadW: 8,
  plazaL: 36, // room to swing from the plaza centre to an outer route
  plazaMargin: 9, // plaza extends this far beyond the outer routes
  routeOffsets: { 2: [-17, 17], 3: [-30, 0, 30] },
  sections: [3, 4],
  leadIn: 12, // straight road after a plaza
  between: 16, // straight road between two obstacles
  leadOut: 12,
  gradeMax: 0.15,
  steepMax: 0.32,
  minRadius: 12,
  minWidth: 3.5,
  maxGap: 10,
  routeClearance: 3, // m between the edges of neighbouring routes
  startY: 30,
  heightStep: 6, // ± per section
  rampPeak: 0.12, // peak grade of height-change ramps
  terrainBelow: 7, // terrain must be at least this far below any road
};
