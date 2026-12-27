import { describe, expect, it } from 'vitest';
import { BUSTED_DISTANCE_M, BUSTED_SPEED_KMH, BustedMeter } from '../src/gameplay/busted';
import { obbDistance } from '../src/world/collision';

/** Run the meter for a time in fixed steps and return its progress. */
const run = (m: BustedMeter, seconds: number, distance: number, speed: number, hz = 120) => {
  for (let i = 0; i < Math.round(seconds * hz); i++) m.update(1 / hz, distance, speed);
  return m.progress;
};
const filled = (p: number) => {
  const m = new BustedMeter();
  run(m, p * 5, 1, 0);
  return m;
};

describe('busted meter', () => {
  it('uses five feet and 10 km/h', () => {
    expect(BUSTED_DISTANCE_M).toBeCloseTo(5 * 0.3048, 10);
    expect(BUSTED_SPEED_KMH).toBe(10);
  });
  it.each([30, 60, 90, 120, 144])('fills in exactly 5.0 s at %i steps per second, limits included', (hz) => {
    const m = new BustedMeter();
    for (let i = 0; i < 5 * hz - 1; i++) m.update(1 / hz, 1.524, 10);
    expect(m.busted).toBe(false);
    expect(m.progress).toBeLessThan(1);
    m.update(1 / hz, 1.524, 10);
    expect(m.progress).toBe(1);
    expect(m.busted).toBe(true);
  });
  it('fills linearly at 0.20 per second', () => {
    const m = new BustedMeter();
    for (let s = 1; s <= 4; s++) expect(run(m, 1, 0, 0)).toBeCloseTo(0.2 * s, 6);
  });
  it.each([['police beyond 1.524 m', 1.5241, 5], ['speed above 10 km/h', 1, 10.001], ['both', 50, 90]])('empties at 0.40 per second: %s', (_n, d, v) => {
    const m = filled(0.8);
    expect(run(m, 1, d, v)).toBeCloseTo(0.4, 6);
    expect(run(m, 1, d, v)).toBeCloseTo(0, 6);
  });
  it('clears a nearly full bar within 2.5 s and stays at zero', () => {
    const m = filled(0.999);
    expect(m.busted).toBe(false);
    expect(run(m, 2.5, 10, 0)).toBe(0);
    expect(run(m, 5, 10, 0)).toBe(0);
  });
  it('drops on the very first step after a condition breaks', () => {
    const m = filled(0.5);
    expect(m.update(1 / 60, 2, 0)).toBeLessThan(0.5);
  });
  it('stays within 0..1 through repeated pinning and escaping', () => {
    const m = new BustedMeter();
    let expected = 0;
    for (let k = 0; k < 40; k++) {
      const pin = 0.5 + (k % 4) * 0.25;
      const p = run(m, pin, 1, 3);
      expected = Math.min(1, expected + pin * 0.2);
      expect(p).toBeCloseTo(expected, 5);
      const q = run(m, 0.5, 4, 40);
      expected = Math.max(0, expected - 0.2);
      expect(q).toBeCloseTo(expected, 5);
      expect(q).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
    expect(m.busted).toBe(false);
  });
  it('stays busted until reset', () => {
    const m = filled(1);
    expect(m.busted).toBe(true);
    expect(run(m, 3, 99, 99)).toBe(1);
    m.reset();
    expect(m.progress).toBe(0);
  });
});

describe('surface-to-surface distance', () => {
  const car = (x: number, z: number, yaw = 0) => ({ x, z, yaw, hl: 2.3, hw: 0.9 });
  it('measures gaps between bodywork, not centres', () => {
    expect(obbDistance(car(0, 0), car(0, 6))).toBeCloseTo(1.4, 6);
    expect(obbDistance(car(0, 0), car(3, 0))).toBeCloseTo(1.2, 6);
    expect(obbDistance(car(0, 0), car(4.4, 0, Math.PI / 2))).toBeCloseTo(1.2, 6);
  });
  it('is zero on overlap and symmetric at odd angles', () => {
    expect(obbDistance(car(0, 0), car(1, 1, 0.7))).toBe(0);
    const [a, b] = [car(0, 0, 0.4), car(4, 5, 2.1)];
    expect(obbDistance(a, b)).toBeCloseTo(obbDistance(b, a), 9);
  });
});
