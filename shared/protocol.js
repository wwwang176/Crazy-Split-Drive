export const MSG = {
  HOST_CREATE: 'host:create', HOST_RESUME: 'host:resume', HOST_CREATED: 'host:created',
  HOST_START: 'host:start', HOST_NEXT: 'host:next', HOST_SKIP: 'host:skip', HOST_PAUSE: 'host:pause',
  HOST_END: 'host:end', HOST_RESTART: 'host:restart', HOST_REASSIGN: 'host:reassign',
  HOST_PROGRESS: 'host:progress', HOST_FINISH: 'host:finish', HOST_AUTORESET: 'host:autoreset',
  HOST_MAP: 'host:map', HOST_CAR: 'host:car', HOST_GO: 'host:go',
  PLAYER_JOIN: 'player:join', JOINED: 'joined', STATE: 'state', ERROR: 'error',
  IN: 'in', HELD: 'held', SHIFT: 'shift', RESET: 'reset', RELEASE: 'release',
  MAP: 'map', CAR: 'car', PING: 'ping', PONG: 'pong',
};

export const ERR = {
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND', NAME_TAKEN: 'NAME_TAKEN', NAME_INVALID: 'NAME_INVALID',
  BAD_TOKEN: 'BAD_TOKEN', NOT_ALLOWED: 'NOT_ALLOWED', NOT_ENOUGH_PLAYERS: 'NOT_ENOUGH_PLAYERS',
};

export const LIMITS = {
  minPlayers: 3, maxPlayers: 8, nameMax: 10,
  idleRoomMs: 2 * 60 * 60 * 1000,
  disconnectPauseMs: 5000,
  unseatAfterMs: 30000,
  resetDedupeMs: 2000,
  heartbeatMs: 250,
  inputTimeoutMs: 600,
  resetHoldMs: 1000,
  fallAutoResetMs: 3000,
  carPosHz: 5,
};

export const CONTROLS = ['left', 'right', 'throttle', 'brake', 'clutch'];
