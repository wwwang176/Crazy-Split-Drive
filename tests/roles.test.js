import { ROLE_TABLE, assignRoles, allowedControls, clutchRequired } from '../shared/roles.js';

const ids = (n) => Array.from({ length: n }, (_, i) => `p${i}`);
const k = (r) => r.join('+');

test('every player count 3–8 gets exactly the table slots', () => {
  for (let n = 3; n <= 8; n++) {
    const a = assignRoles(ids(n));
    expect([...a.values()].map(k).sort()).toEqual(ROLE_TABLE[n].map(k).sort());
  }
});

test('below 3 or above 8 → no roles', () => {
  expect(assignRoles(ids(2)).size).toBe(0);
  expect(assignRoles(ids(9)).size).toBe(0);
});

test('same group rotates: everyone gets a different slot, cycling through all', () => {
  for (let n = 3; n <= 8; n++) {
    let a = assignRoles(ids(n));
    const seen = new Map(ids(n).map((id) => [id, new Set([k(a.get(id))])]));
    for (let lvl = 1; lvl < n; lvl++) {
      const b = assignRoles(ids(n), a);
      for (const id of ids(n)) expect(k(b.get(id))).not.toBe(k(a.get(id)));
      for (const id of ids(n)) seen.get(id).add(k(b.get(id)));
      a = b;
    }
    for (const id of ids(n)) expect(seen.get(id).size).toBe(n);
  }
});

test('group size change avoids repeating roles where possible', () => {
  const a = assignRoles(ids(5));
  const b = assignRoles(ids(6), a);
  let repeats = 0;
  for (const id of ids(5)) if (b.get(id).some((r) => a.get(id).includes(r))) repeats++;
  expect(repeats).toBeLessThanOrEqual(1);
});

test('allowed controls and clutch', () => {
  expect([...allowedControls(['throttle', 'shift'])].sort()).toEqual(['shiftDown', 'shiftUp', 'throttle']);
  expect(allowedControls(['nav']).size).toBe(0);
  expect(clutchRequired(7)).toBe(true);
  expect(clutchRequired(8)).toBe(true);
  expect([...allowedControls(['up'])]).toEqual(['shiftUp']);
  expect([...allowedControls(['down'])]).toEqual(['shiftDown']);
  expect(clutchRequired(6)).toBe(false);
});
