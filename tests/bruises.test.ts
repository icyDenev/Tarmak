import { describe, expect, it } from 'vitest';
import { bruise, unhurt } from '../src/vehicles/bruises';

const car = { x: 10, z: 5, yaw: Math.PI / 2, hl: 2.3, hw: 0.9, vx: 0, vz: 0, yawRate: 0, mass: 1500 };

describe('dents on traffic and police', () => {
  it('go to the side that was hit, whichever way the car faces', () => {
    // Facing +x: the nose is at x = 12.3 and the left side towards -z.
    for (const [x, z, side] of [[12.3, 5.2, 0], [7.7, 5, 1], [10.2, 4.1, 2], [10, 5.9, 3]]) {
      const b = unhurt();
      bruise(b, car, x, z, 12);
      expect(b.map((v) => v > 0)).toEqual([0, 1, 2, 3].map((i) => i === side));
    }
  });
  it('ignore a nudge, add up, and stop at full', () => {
    const b = unhurt();
    bruise(b, car, 12.3, 5, 2);
    expect(b[0]).toBe(0);
    bruise(b, car, 12.3, 5, 8);
    const once = b[0];
    bruise(b, car, 12.3, 5, 8);
    expect(b[0]).toBeGreaterThan(once);
    for (let i = 0; i < 9; i++) bruise(b, car, 12.3, 5, 20);
    expect(b[0]).toBe(1);
  });
});
