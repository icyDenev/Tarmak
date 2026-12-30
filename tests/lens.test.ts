import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { blurAt, drivingFocus, grainPixels, grainRepeat, grainShift, poseAgo, Track, turnRate } from '../src/engine/lens';

const turned = (a: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);

describe('focus', () => {
  it('keeps the street sharp under way', () => {
    const f = drivingFocus(0, 6.5, 4.5);
    for (const d of [3, 7, 30, 100]) expect(blurAt(f, d)).toBe(0);
    // Less than two pixels on a 1080-line screen, however far away.
    expect(blurAt(f, 5000) * 1080).toBeLessThan(2);
  });
  it('closes in on the car at rest, all of which stays sharp', () => {
    const f = drivingFocus(1, 6.5, 4.5);
    expect(blurAt(f, 6.5 - 2.25)).toBe(0);
    expect(blurAt(f, 6.5 + 2.25)).toBe(0);
    expect(blurAt(f, 60)).toBeGreaterThan(blurAt(f, 20));
    expect(blurAt(f, 60) * 1080).toBeGreaterThan(4);
  });
  it('limits the blur right in front of the lens', () => {
    const f = drivingFocus(1, 6.5, 4.5);
    expect(blurAt(f, 0.01)).toBeCloseTo(f.blur * 1.5);
  });
});

describe('motion', () => {
  it('measures the same speed at any frame rate', () => {
    for (const fps of [25, 60, 120]) {
      const t = new Track();
      for (let i = 0; i < 5; i++) t.to(new THREE.Vector3(0, 0, (20 * i) / fps), turned((0.8 * i) / fps), 1 / fps);
      expect(t.vel.z).toBeCloseTo(20, 6);
      expect(t.turn.y).toBeCloseTo(0.8, 6);
    }
  });
  it('takes a jump for a cut, not a movement', () => {
    const t = new Track();
    t.to(new THREE.Vector3(), turned(0), 1 / 60);
    t.to(new THREE.Vector3(40, 0, 0), turned(1), 1 / 60);
    expect(t.vel.length() + t.turn.length()).toBe(0);
    t.to(new THREE.Vector3(40.1, 0, 0), turned(1), 1 / 60, true);
    expect(t.vel.length()).toBe(0);
  });
  it('keeps its speed while time stands still', () => {
    const t = new Track();
    t.to(new THREE.Vector3(), turned(0), 0.1);
    t.to(new THREE.Vector3(1, 0, 0), turned(0), 0.1);
    t.to(new THREE.Vector3(1, 0, 0), turned(0), 0);
    expect(t.vel.x).toBeCloseTo(10);
  });
  it('turns the short way round, and finds the way back', () => {
    const w = turnRate(turned(3.1), turned(-3.1), 0.1, new THREE.Vector3());
    expect(w.y).toBeCloseTo((2 * Math.PI - 6.2) / 0.1, 4);
    const m = poseAgo(new THREE.Vector3(5, 0, 0), turned(-3.1), new THREE.Vector3(10, 0, 0), w, 0.1, new THREE.Matrix4());
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    m.decompose(p, q, new THREE.Vector3());
    expect(p.x).toBeCloseTo(4);
    expect(q.angleTo(turned(3.1))).toBeLessThan(1e-6);
  });
});

describe('film grain', () => {
  it('neither brightens nor darkens the picture', () => {
    const g = grainPixels(128);
    let sum = 0;
    for (let i = 0; i < g.length; i += 4) sum += g[i] + g[i + 1] + g[i + 2];
    expect(sum / (g.length * 0.75) / 255).toBeCloseTo(0.5, 2);
  });
  it('changes 24 times a second, whatever the frame rate', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 120; i++) seen.add(grainShift(i / 120 + 0.001, new THREE.Vector2()).toArray().join());
    expect(seen.size).toBe(24);
  });
  it('is square, and no coarser on a small phone', () => {
    const r = grainRepeat(915, 412, new THREE.Vector2());
    expect(r.x / r.y).toBeCloseTo(915 / 412);
    expect(r.y * 256).toBeGreaterThanOrEqual(720);
  });
});
