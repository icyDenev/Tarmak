import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { modelFromScene, PARTS } from '../src/vehicles/carFormat';
import { BODY_ZONES, healthColor, readCondition } from '../src/vehicles/condition';
import { CarDamage, FULL } from '../src/vehicles/damage';
import { HEALTHY } from '../src/vehicles/physics';
import { planOf } from '../src/ui/conditionView';
import { parseModel } from './parseModel';

const cars = ['norda', 'bulwark', 'vento', 'pip', 'massif'];
const model = modelFromScene((await parseModel('norda')).scene);
const fresh = () => new CarDamage(model, 2.265, 0.925, () => 0.5);
const wait = (d: CarDamage, seconds: number, speed = 0) => {
  for (let t = 0; t < seconds; t += 0.05) d.run(0.05, 0, speed);
};

describe('tyre pressure', () => {
  it('stays put in a sound tyre', () => {
    const d = fresh();
    wait(d, 300, 30);
    expect(d.wheels.every((w) => w.pressure === FULL)).toBe(true);
    expect(d.handling()).toEqual(HEALTHY);
  });
  it('drops at once from a burst tyre and slowly past a bent rim', () => {
    const d = fresh();
    d.wheels[0].hurt = 0.12;
    d.wheels[1].hurt = 0.07;
    wait(d, 2);
    expect(d.wheels[0].flat).toBe(true);
    expect(d.wheels[1].pressure).toBeGreaterThan(2.2);
    wait(d, 200);
    expect(d.wheels[1].flat).toBe(true);
    expect(d.wheels[2].pressure).toBe(FULL);
  });
  it('makes the car worse bit by bit', () => {
    const grip = [2.4, 1.6, 1, 0.3].map((bar) => {
      const d = fresh();
      d.wheels[0].pressure = bar;
      return d.handling().grip;
    });
    expect(grip[0]).toBe(1);
    for (let i = 1; i < grip.length; i++) expect(grip[i]).toBeLessThan(grip[i - 1]);
  });
});

describe('condition', () => {
  it('is all good on a new car and again after a repair', () => {
    const d = fresh();
    const good = readCondition(d);
    expect([good.cool, good.coolant, ...good.tyres.map((t) => t.health), ...BODY_ZONES.map((z) => good.body[z].health), ...Object.values(good.systems)].every((v) => v === 1)).toBe(true);
    d.crumple.press(0, 0.52, 2.2, 0, 0, -1, 0.5, 0.5);
    d.assess(20, 10);
    wait(d, 20);
    const hurt = readCondition(d);
    expect(hurt.body.bumperF.health).toBeLessThan(0.3);
    expect(hurt.body.bumperR.health).toBeGreaterThan(0.9);
    expect(hurt.systems.radiator).toBeLessThan(1);
    expect(hurt.coolant).toBeLessThan(1);
    d.repair();
    expect(readCondition(d)).toEqual(good);
  });
  it('never calls a lost or loose panel sound', () => {
    const d = fresh();
    d.panels[PARTS.indexOf('doorL')].state = 'loose';
    d.panels[PARTS.indexOf('hood')].state = 'gone';
    const { body } = readCondition(d);
    expect(body.doorL.health).toBeLessThanOrEqual(0.5);
    expect(body.hood).toEqual({ health: 0, gone: true });
  });
});

describe('colours', () => {
  const rgb = (v: number) => healthColor(v).match(/\d+/g)!.map(Number);
  it('run from green through yellow to red', () => {
    const [bad, half, good] = [0, 0.55, 1].map(rgb);
    expect(good[1]).toBeGreaterThan(good[0]);
    expect(Math.min(half[0], half[1])).toBeGreaterThan(half[2] + 60);
    expect(bad[0]).toBeGreaterThan(bad[1] + 80);
  });
  it('have no jumps', () => {
    for (let v = 0; v < 1; v += 0.01) rgb(v).forEach((c, i) => expect(Math.abs(c - rgb(v + 0.01)[i])).toBeLessThan(8));
  });
});

describe('plan view', () => {
  it.each(cars)('fits the shape of the %s', async (id) => {
    const m = modelFromScene((await parseModel(id)).scene);
    const size = new THREE.Box3();
    for (const p of m.parts) if (p.half.x) size.expandByPoint(p.center.clone().add(p.half));
    const d = new CarDamage(m, size.max.z, 0.95, () => 0.5);
    const { body } = planOf(m, d.crumple);
    for (const zone of BODY_ZONES) {
      const zs = body[zone].map((p) => p[1]), xs = body[zone].map((p) => p[0]);
      expect(Math.max(...zs) - Math.min(...zs), zone).toBeGreaterThan(0.15);
      expect(Math.max(...xs) - Math.min(...xs), zone).toBeGreaterThan(0.1);
      expect([...xs, ...zs].every(Number.isFinite), zone).toBe(true);
      expect(Math.max(...zs.map(Math.abs)), zone).toBeLessThanOrEqual(d.hl + 0.01);
    }
  });
});
