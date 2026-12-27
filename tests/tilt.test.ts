import { describe, expect, it } from 'vitest';
import { TiltFilter, lowPass, normalizeAngle, steeringAxis, tiltToSteer } from '../src/input/tiltMath';

describe('tilt steering', () => {
  it('ignores up to 4 degrees either way', () => {
    for (const d of [0, 1, -2.5, 3.99, 4, -4]) expect(tiltToSteer(d)).toBe(0);
    expect(tiltToSteer(4.5)).toBeGreaterThan(0);
    expect(tiltToSteer(-4.5)).toBeLessThan(0);
  });
  it('reaches full lock at 35 degrees and clamps beyond', () => {
    expect(tiltToSteer(35)).toBeCloseTo(1, 9);
    expect(tiltToSteer(-35)).toBeCloseTo(-1, 9);
    expect(tiltToSteer(80)).toBe(1);
    expect(tiltToSteer(-80)).toBe(-1);
    expect(tiltToSteer(19.5)).toBeCloseTo(0.5, 9);
  });
  it('scales with sensitivity but never past full lock', () => {
    expect(tiltToSteer(19.5, 0.5)).toBeCloseTo(0.25, 9);
    expect(tiltToSteer(19.5, 2)).toBeCloseTo(1, 9);
    expect(tiltToSteer(30, 2)).toBe(1);
    expect(tiltToSteer(3, 2)).toBe(0);
  });
  it('picks the axis from the screen rotation', () => {
    expect(steeringAxis(50, 12, 0)).toBe(12);
    expect(steeringAxis(12, -60, 90)).toBe(12);
    expect(steeringAxis(12, 60, 270)).toBe(-12);
    expect(steeringAxis(12, 60, -90)).toBe(-12);
    expect(steeringAxis(50, 12, 180)).toBe(-12);
    expect(normalizeAngle(-90)).toBe(270);
  });
  it('does not jump when a phone held in landscape passes the vertical', () => {
    // The same small tilt just before and just after gamma flips sign.
    expect(steeringAxis(8, -89, 90)).toBeCloseTo(steeringAxis(172, 89, 90), 9);
    expect(steeringAxis(-8, -89, 90)).toBeCloseTo(steeringAxis(-172, 89, 90), 9);
  });
  it('recentres on the current holding angle', () => {
    const f = new TiltFilter();
    for (let i = 0; i < 100; i++) f.sample(0, 18, 0, 1 / 60);
    expect(f.steer).toBeGreaterThan(0.4);
    f.recenter();
    expect(f.zero).toBeCloseTo(18, 6);
    expect(f.steer).toBe(0);
    for (let i = 0; i < 200; i++) f.sample(0, 18 + 35, 0, 1 / 60);
    expect(f.steer).toBeCloseTo(1, 3);
    for (let i = 0; i < 200; i++) f.sample(0, 18 - 35, 0, 1 / 60);
    expect(f.steer).toBeCloseTo(-1, 3);
  });
  it('smooths jitter, independent of the sample rate', () => {
    let a = 0, b = 0;
    for (let i = 0; i < 6; i++) a = lowPass(a, 20, 1 / 60);
    for (let i = 0; i < 12; i++) b = lowPass(b, 20, 1 / 120);
    expect(a).toBeCloseTo(b, 6);
    const f = new TiltFilter();
    f.sample(0, 10, 0, 1 / 60);
    f.sample(0, 30, 0, 1 / 60);
    expect(f.degrees).toBeGreaterThan(10);
    expect(f.degrees).toBeLessThan(15);
  });
});
