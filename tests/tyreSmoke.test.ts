import { describe, expect, it } from 'vitest';
import { QUALITY, type QualityId } from '../src/config';
import { boxes, CELL, corner, LIFE, Trail } from '../src/engine/smokeGrid';
import { slides, SmokingTyres, TyreHeat } from '../src/vehicles/tyreHeat';

const rolling = { x: 0, z: 0, yaw: 0, vx: 0, vz: 20, hl: 2.2, hw: 0.95, skid: 0, slip: 0, speed: 20, forwardSpeed: 20, handbrake: false, braking: false, throttle: 0.5 };

describe('boxes of air', () => {
  for (const id of Object.keys(QUALITY) as QualityId[])
    it(`have 3.5 cm cells near the car and fit into a phone's pictures at ${id} quality`, () => {
      const b = boxes(QUALITY[id].smoke);
      expect(b[0].smoke.cell).toBe(CELL);
      expect(CELL).toBe(0.035);
      b.forEach(({ smoke, flow, light }, i) => {
        for (const g of [smoke, flow, light]) {
          expect([g.nx, g.ny, g.nz].every(Number.isInteger)).toBe(true);
          expect(g.cols * g.rows).toBeGreaterThanOrEqual(g.ny);
          expect(Math.max(g.width, g.height)).toBeLessThanOrEqual(2048);
        }
        const next = b[i + 1]?.smoke;
        // Every box must lie in the next one, wherever the car is, and leave it some room.
        if (next) expect(next.nx * next.cell - smoke.nx * smoke.cell).toBeGreaterThan(2 * 0.9 + 1);
      });
    });
  it('move in whole cells of the box around them', () => {
    const [{ smoke }] = boxes(QUALITY.high.smoke);
    for (const x of [0, 0.31, -712.47, 1503.2]) {
      const c = corner(smoke, x, CELL * 4);
      expect(Math.abs(c / (CELL * 4) - Math.round(c / (CELL * 4)))).toBeLessThan(1e-6);
      expect(Math.abs(c + (smoke.nx * CELL) / 2 - x)).toBeLessThanOrEqual(CELL * 2 + 1e-6);
    }
  });
});

describe('tyre heat', () => {
  it('gives no smoke while the tyres roll', () => {
    expect(slides(rolling)).toEqual([0, 0, 0, 0]);
  });
  it('needs a moment of sliding before there is smoke, and stops soon after', () => {
    const h = new TyreHeat(), slide = [0, 0, 8, 8];
    h.update(1 / 60, slide, 1);
    expect(h.smoke[2]).toBe(0);
    for (let i = 0; i < 60; i++) h.update(1 / 60, slide, 1);
    expect(h.smoke[2]).toBeGreaterThan(5);
    expect(h.smoke[0]).toBe(0);
    h.update(1 / 60, [0, 0, 0, 0], 1);
    expect(h.smoke[2]).toBe(0);
    for (let i = 0; i < 300; i++) h.update(1 / 60, [0, 0, 0, 0], 1);
    expect(h.skin[2]).toBeLessThan(40);
  });
  it('gives the same smoke at any frame rate', () => {
    const [a, b] = [new TyreHeat(), new TyreHeat()];
    for (let i = 0; i < 120; i++) a.update(1 / 120, [0, 0, 4, 4], 1);
    for (let i = 0; i < 30; i++) b.update(1 / 30, [0, 0, 4, 4], 1);
    expect(Math.abs(a.skin[2] - b.skin[2]) / a.skin[2]).toBeLessThan(0.04);
  });
  it('makes no smoke on wet, soft or missing ground', () => {
    const t = new SmokingTyres(), v = { ...rolling, skid: 1, slip: 8, handbrake: true };
    for (let i = 0; i < 60; i++) t.update(1 / 60, v, 1.3, 0, () => true);
    expect(t.plumes.every((p) => p.rate === 0)).toBe(true);
    for (let i = 0; i < 60; i++) t.update(1 / 60, v, 1.3, 1, (w) => w !== 2);
    expect(t.plumes[2].rate).toBe(0);
    expect(t.plumes[3].rate).toBeGreaterThan(5);
  });
  it('draws no smoke between two places when the car is put back on the road', () => {
    const t = new SmokingTyres(), v = { ...rolling, skid: 1, slip: 8, handbrake: true };
    t.update(1 / 60, v, 1.3, 1, () => true);
    t.update(1 / 60, { ...v, x: 300 }, 1.3, 1, () => true);
    for (const p of t.plumes) expect(Math.hypot(p.x - p.fromX, p.z - p.fromZ)).toBe(0);
  });
});

describe('trail', () => {
  it('covers the smoke and is forgotten when the last wisp has gone', () => {
    const t = new Trail(), e = { x0: 0, x1: 0, z0: 0, z1: 0, high: 0 };
    expect(t.empty).toBe(true);
    for (let i = 0; i < 60; i++) {
      t.add([{ x: 0, z: i * 0.3 }]);
      t.update(1 / 60);
    }
    t.extent(e);
    expect(e.z0).toBeLessThan(-1);
    expect(e.z1).toBeGreaterThan(17);
    expect(t.quiet).toBeLessThan(0.1);
    for (let i = 0; i < (LIFE + 0.1) * 60; i++) t.update(1 / 60);
    expect(t.empty).toBe(true);
  });
});
