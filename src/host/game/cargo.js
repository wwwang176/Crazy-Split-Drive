import { BED } from './vehicle.js';

// Cardboard boxes stacked in the truck bed (spec §16). Plain dynamic bodies: bumps, jumps and
// crashes throw them out. A reset restacks only the boxes still in the bed.
const SIZE = 0.5;
const H = SIZE / 2;
const ROWS = [-0.62, -1.15, -1.68]; // z of the three bottom rows
/** Slots in chassis coordinates: six on the floor, four on them, two on top (the upper layers stand
 *  above the walls: easy to lose). */
const L1 = BED.floorY + H + 0.01;
export const CARGO_SLOTS = [
  ...ROWS.flatMap((z) => [-0.3, 0.3].map((x) => ({ x, y: L1, z }))),
  ...[-0.88, -1.42].flatMap((z) => [-0.3, 0.3].map((x) => ({ x, y: L1 + SIZE + 0.01, z }))),
  ...[-0.3, 0.3].map((x) => ({ x, y: L1 + 2 * (SIZE + 0.01), z: -1.15 })), // each across two below (a pyramid)
];

const rotate = (q, v) => {
  // v' = q v q*
  const { x, y, z, w } = q;
  const ix = w * v.x + y * v.z - z * v.y;
  const iy = w * v.y + z * v.x - x * v.z;
  const iz = w * v.z + x * v.y - y * v.x;
  const iw = -x * v.x - y * v.y - z * v.z;
  return {
    x: ix * w + iw * -x + iy * -z - iz * -y,
    y: iy * w + iw * -y + iz * -x - ix * -z,
    z: iz * w + iw * -z + ix * -y - iy * -x,
  };
};
const conj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function createCargo(R, world, car, count = CARGO_SLOTS.length) {
  const boxes = [];
  for (let i = 0; i < count; i++) {
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setLinearDamping(0.05).setAngularDamping(0.2));
    world.createCollider(R.ColliderDesc.cuboid(H - 0.01, H - 0.01, H - 0.01).setDensity(80).setFriction(0.9).setRestitution(0.05), body);
    boxes.push({ body, i });
  }
  const toWorld = (local) => {
    const p = car.body.translation();
    const v = rotate(car.body.rotation(), local);
    return { x: p.x + v.x, y: p.y + v.y, z: p.z + v.z };
  };
  const cargo = {
    boxes,
    size: SIZE,
    total: count,
    /** Is this box in the bed (between the walls, on or above the floor)? */
    inBed(box) {
      const p = box.body.translation();
      const c = car.body.translation();
      const l = rotate(conj(car.body.rotation()), { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z });
      return l.x > BED.minX - 0.15 && l.x < BED.maxX + 0.15 && l.z > BED.minZ - 0.15 && l.z < BED.maxZ + 0.15 && l.y > BED.floorY - 0.2 && l.y < BED.floorY + 2.2;
    },
    onBoard: () => boxes.filter((b) => cargo.inBed(b)),
    count: () => boxes.filter((b) => cargo.inBed(b)).length,
    /** Put these boxes into the slots (lowest first), moving with the truck's current pose. */
    stack(list = boxes) {
      const q = car.body.rotation();
      const v = car.body.linvel();
      list.forEach((b, k) => {
        b.body.setTranslation(toWorld(CARGO_SLOTS[k]), true);
        b.body.setRotation(q, true);
        b.body.setLinvel(v, true);
        b.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      });
    },
  };
  cargo.stack();
  return cargo;
}
