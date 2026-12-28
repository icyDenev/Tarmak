import { describe, expect, it } from 'vitest';
import type { Building } from '../src/world/osmLoader';
import { separateOverlaps } from '../src/world/overlaps';

const block = (x0: number, z0: number, x1: number, z1: number, height: number, base = 0): Building => ({ rings: [[x0, z0, x1, z0, x1, z1, x0, z1]], y: 0, height, base });

describe('buildings drawn on top of each other', () => {
  it('pulls the lower of two shared walls back behind the taller one', () => {
    const tower = block(0, 0, 20, 20, 60);
    const whole = block(0, 0, 40, 20, 15);
    separateOverlaps({ buildings: [whole, tower] });
    expect(tower).toEqual(block(0, 0, 20, 20, 60));
    const r = whole.rings[0];
    // The three shared walls retreat; the far end stays.
    expect(r[0]).toBeCloseTo(0.06);
    expect(r[1]).toBeCloseTo(0.06);
    expect(r[5]).toBeCloseTo(19.94);
    expect(r[2]).toBe(40);
  });
  it('does so whichever way a ring is wound', () => {
    const tower = block(0, 0, 20, 20, 60);
    const low = block(0, 0, 40, 20, 15);
    const r = low.rings[0];
    low.rings[0] = [r[6], r[7], r[4], r[5], r[2], r[3], r[0], r[1]];
    separateOverlaps({ buildings: [tower, low] });
    expect(low.rings[0][6]).toBeCloseTo(0.06);
    expect(low.rings[0][7]).toBeCloseTo(0.06);
  });
  it('leaves neighbours and stacked parts alone', () => {
    const list = [block(0, 0, 10, 10, 12), block(10, 0, 20, 10, 12), block(40, 0, 50, 10, 12), block(40, 0, 50, 10, 30, 12)];
    const before = structuredClone(list);
    expect(separateOverlaps({ buildings: list })).toBe(0);
    expect(list).toEqual(before);
  });
  it('separates roofs at the same height', () => {
    const a = block(0, 0, 30, 30, 12), b = block(5, 5, 20, 20, 12);
    separateOverlaps({ buildings: [a, b] });
    expect(a.height).toBe(12);
    expect(b.height).toBeCloseTo(11.94);
  });
});
