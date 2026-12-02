// One glyph + colour per obstacle type, used on the navigator map (spec §7.4).
export const OBSTACLE_ICONS = {
  narrowBridge: { glyph: '窄', color: '#e0703a', name: '窄橋' },
  sCurve: { glyph: 'S', color: '#3a8de0', name: 'S 形彎' },
  jump: { glyph: '跳', color: '#d23a3a', name: '跳台' },
  steepSlope: { glyph: '坡', color: '#8a5a2a', name: '陡坡' },
  timedGate: { glyph: '閘', color: '#8a3ad2', name: '定時閘門' },
  sweeper: { glyph: '柵', color: '#d2a03a', name: '移動柵欄' },
  elevator: { glyph: '升', color: '#2aa08a', name: '升降平台' },
  seesaw: { glyph: '蹺', color: '#c03a8a', name: '蹺蹺板' },
  pendulum: { glyph: '擺', color: '#5a6ad2', name: '擺錘' },
  gravel: { glyph: '滑', color: '#7a7a7a', name: '碎石路' },
  moguls: { glyph: '波', color: '#b07a3a', name: '波浪路' },
  spinner: { glyph: '轉', color: '#e0a020', name: '旋轉門' },
  slalom: { glyph: '繞', color: '#e05050', name: '繞樁' },
  cannons: { glyph: '砲', color: '#3d3d3d', name: '砲台' },
  ice: { glyph: '冰', color: '#6fb3cf', name: '冰面' },
  crates: { glyph: '箱', color: '#c8873a', name: '箱子牆' },
};
