import { InputBoard } from '../src/host/inputs.js';

test('down/up and union across phones', () => {
  const b = new InputBoard();
  b.down('a', 'throttle', true, 0);
  b.down('b', 'left', true, 0);
  expect(b.state()).toMatchObject({ throttle: true, left: true, right: false });
  b.down('a', 'throttle', false, 10);
  expect(b.state().throttle).toBe(false);
});

test('lost release is fixed by the next held snapshot', () => {
  const b = new InputBoard();
  b.down('a', 'throttle', true, 0);
  b.held('a', [], 250);
  expect(b.state().throttle).toBe(false);
});

test('phone silent for > 600 ms → everything released', () => {
  const b = new InputBoard();
  b.down('a', 'brake', true, 0);
  b.tick(500);
  expect(b.state().brake).toBe(true);
  b.tick(601);
  expect(b.state().brake).toBe(false);
});

test('unknown controls are ignored; release clears one phone', () => {
  const b = new InputBoard();
  b.down('a', 'nitro', true, 0);
  b.held('a', ['throttle', 'hack'], 0);
  b.down('b', 'left', true, 0);
  expect([...b.heldBy('a')]).toEqual(['throttle']);
  b.release('b');
  expect(b.state()).toMatchObject({ throttle: true, left: false });
});

test('shift requests queue until taken', () => {
  const b = new InputBoard();
  b.shift('a', 1, 0);
  b.shift('a', 1, 0);
  b.shift('a', -1, 0);
  expect(b.takeShifts()).toEqual({ up: 2, down: 1 });
  expect(b.takeShifts()).toEqual({ up: 0, down: 0 });
});
