import { randomInt } from 'node:crypto';
import { Room } from './room.js';
import { LIMITS } from '../shared/protocol.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  constructor({ onCreate = () => {} } = {}) {
    this.rooms = new Map();
    this.onCreate = onCreate;
  }

  newCode() {
    for (;;) {
      const code = Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  create() {
    const room = new Room({ code: this.newCode() });
    room.connCount = 0;
    room.lastActive = Date.now();
    this.rooms.set(room.code, room);
    this.onCreate(room);
    return room;
  }

  get(code) {
    return this.rooms.get(String(code ?? '').toUpperCase());
  }

  sweep(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      if (room.connCount === 0 && now - room.lastActive > LIMITS.idleRoomMs) {
        room.clearTimers();
        this.rooms.delete(code);
      }
    }
  }
}
