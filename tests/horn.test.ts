import { describe, expect, it } from 'vitest';
import { Horn, threatens } from '../src/gameplay/horn';
import type { Body } from '../src/world/collision';

const car = (o: Partial<Body>): Body => ({ x: 0, z: 0, yaw: 0, vx: 0, vz: 0, yawRate: 0, hl: 2.3, hw: 0.9, mass: 1500, ...o });

describe('threatens', () => {
  const player = car({ vz: 20 });
  it('is true head-on and from behind at speed', () => {
    expect(threatens(player, car({ z: 60, yaw: Math.PI, vz: -12 }))).toBe(true);
    expect(threatens(player, car({ z: 22 }))).toBe(true);
  });
  it('is true for a car crossing the path', () => {
    expect(threatens(player, car({ x: 12, z: 24, yaw: -Math.PI / 2, vx: -10 }))).toBe(true);
  });
  it('ignores oncoming traffic in its own lane', () => {
    for (let z = 80; z > 0; z -= 2) expect(threatens(player, car({ x: 3.4, z, yaw: Math.PI, vz: -12 }))).toBe(false);
  });
  it('ignores a normal approach that ordinary braking would stop', () => {
    expect(threatens(car({ vz: 12 }), car({ z: 32 }))).toBe(false);
    expect(threatens(car({ vz: 3 }), car({ z: 7 }))).toBe(false);
  });
  it('ignores cars behind, and cars that drive up to a stationary player', () => {
    expect(threatens(player, car({ z: -10 }))).toBe(false);
    expect(threatens(car({}), car({ z: 15, yaw: Math.PI, vz: -14 }))).toBe(false);
  });
});

describe('Horn', () => {
  const run = (h: Horn, seconds: number, each?: () => void) => {
    const out: string[] = [];
    for (let i = 0; i < seconds * 120; i++) {
      each?.();
      const k = h.update(1 / 120);
      if (k) out.push(k);
    }
    return out;
  };
  it('honks after the reaction time and does not machine-gun', () => {
    const h = new Horn();
    h.alarm(0.2);
    expect(run(h, 0.15)).toEqual([]);
    expect(run(h, 3, () => h.alarm(0.2))).toEqual(['short']);
  });
  it('leans on the horn after a crash, even straight after a warning', () => {
    const h = new Horn();
    h.alarm(0);
    expect(run(h, 0.1)).toEqual(['short']);
    expect(run(h, 3, () => h.crash(0.3))).toEqual(['long']);
  });
});
