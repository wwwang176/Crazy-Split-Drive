// Role table from spec §5.2. Each slot is one phone; a slot may hold several roles.
export const ROLE_TABLE = {
  3: [['steer'], ['throttle', 'shift'], ['brake', 'nav']],
  4: [['steer'], ['throttle'], ['brake', 'nav'], ['shift']],
  5: [['steer'], ['throttle'], ['brake'], ['shift'], ['nav']],
  6: [['left'], ['right'], ['throttle'], ['brake'], ['shift'], ['nav']],
  7: [['left'], ['right'], ['throttle'], ['brake'], ['shift'], ['clutch'], ['nav']],
  8: [['left'], ['right'], ['throttle'], ['brake'], ['up'], ['down'], ['clutch'], ['nav']], // spec §29
};

export const ROLE_LABEL = {
  steer: '方向', left: '左轉', right: '右轉', throttle: '油門', brake: '煞車',
  shift: '換檔', up: '升檔', down: '降檔', clutch: '離合器', nav: '導航',
};

export const ROLE_CONTROLS = {
  steer: ['left', 'right'], left: ['left'], right: ['right'], throttle: ['throttle'],
  brake: ['brake'], shift: ['shiftUp', 'shiftDown'], up: ['shiftUp'], down: ['shiftDown'], clutch: ['clutch'], nav: [],
};

export const rolesLabel = (roles) => (roles ?? []).map((r) => ROLE_LABEL[r]).join('＋');

export function allowedControls(roles) {
  return new Set((roles ?? []).flatMap((r) => ROLE_CONTROLS[r] ?? []));
}

export const clutchRequired = (n) => n >= 7;

const key = (roles) => (roles ?? []).join('+');

/**
 * seatIds: player ids in seat order. prev: Map<pid, string[]> from the last level (or null).
 * Same group of players → everyone moves one slot down (cyclic).
 * Otherwise pick the cyclic offset where the fewest players keep a role they just had.
 */
export function assignRoles(seatIds, prev = null) {
  const n = seatIds.length;
  const slots = ROLE_TABLE[n];
  const out = new Map();
  if (!slots) return out;
  const prevKeys = slots.map(key);
  const sameGroup = prev && prev.size === n && seatIds.every((id) => prevKeys.includes(key(prev.get(id))));
  if (sameGroup) {
    for (const id of seatIds) out.set(id, slots[(prevKeys.indexOf(key(prev.get(id))) + 1) % n]);
    return out;
  }
  let best = 0;
  let bestScore = Infinity;
  for (let o = 0; o < n; o++) {
    let score = 0;
    seatIds.forEach((id, i) => {
      const had = prev?.get(id) ?? [];
      if (slots[(i + o) % n].some((r) => had.includes(r))) score++;
    });
    if (score < bestScore) [best, bestScore] = [o, score];
  }
  seatIds.forEach((id, i) => out.set(id, slots[(i + best) % n]));
  return out;
}
