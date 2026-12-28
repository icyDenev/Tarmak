import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CARS } from '../src/config';
import { modelFromScene, PARTS, ZONES } from '../src/vehicles/carFormat';
import { CarDamage, MAX_CRUSH, pressDent, RigidPanel } from '../src/vehicles/damage';
import { parseModel } from './parseModel';

const body = CARS[0].body;
const model = modelFromScene((await parseModel(CARS[0].id)).scene);
const make = () => new CarDamage(model, body.length / 2, body.width / 2, () => 0.5);
const state = (d: CarDamage, id: (typeof PARTS)[number]) => d.panels[PARTS.indexOf(id)].state;
const settle = (d: CarDamage) => d.update(1, 0, 0, 0);

describe('crash damage', () => {
  it('ignores a gentle touch', () => {
    const d = make();
    d.hit(0, 2.3, 0, -1, 2, 'wall');
    expect(d.dents).toHaveLength(0);
    expect(d.panels.every((p) => p.state === 'fixed')).toBe(true);
  });
  it('hurts the end that was hit and leaves the other alone', () => {
    const d = make();
    for (let i = 0; i < 3; i++) {
      d.hit(0, 2.3, 0, -1, 18, 'wall');
      settle(d);
    }
    expect(state(d, 'bumperF')).toBe('gone');
    expect(state(d, 'bumperR')).toBe('fixed');
    expect(d.zones[ZONES.indexOf('headL')]).toBeGreaterThan(0);
    expect(d.zones[ZONES.indexOf('tailL')]).toBe(0);
  });
  it('counts one crash once, however many steps it touches for', () => {
    const d = make();
    for (let i = 0; i < 10; i++) d.hit(0, 2.3, 0, -1, 12, 'wall');
    expect(d.dents).toHaveLength(1);
  });
  it('takes the mirror along with a torn-off door', () => {
    const d = make();
    for (let i = 0; i < 5; i++) {
      d.hit(1, 0, -1, 0, 20, 'car');
      settle(d);
    }
    expect(state(d, 'doorL')).toBe('gone');
    expect(state(d, 'mirrorL')).toBe('gone');
    expect(state(d, 'doorR')).toBe('fixed');
  });
  it('never makes the car undrivable, and a repair clears everything', () => {
    const d = make();
    for (let i = 0; i < 40; i++) {
      d.hit(i % 2 ? 0.8 : -0.8, 2.3, 0, -1, 40, 'post');
      settle(d);
    }
    expect(d.wheels.filter((w) => w.gone).length).toBeLessThanOrEqual(1);
    expect(d.handling().power).toBeGreaterThanOrEqual(0.6);
    expect(Math.abs(d.handling().pull)).toBeLessThanOrEqual(0.25);
    d.repair();
    expect(d.handling()).toEqual({ pull: 0, power: 1 });
    expect(d.panels.every((p) => p.state === 'fixed')).toBe(true);
    expect([...d.zones].every((z) => z === 0)).toBe(true);
  });
  it('presses metal inwards within limits and keeps normals unit length', () => {
    const d = make();
    const rest = model.body.getAttribute('position').array as Float32Array;
    const restNor = model.body.getAttribute('normal').array as Float32Array;
    const pos = rest.slice(), nor = restNor.slice();
    const info = model.body.getAttribute('aInfo').array as Uint8Array;
    const n = pos.length / 3;
    const wear = new Uint8Array(n);
    for (let i = 0; i < 4; i++) {
      d.hit(0, 2.3, 0, -1, 25, 'post');
      settle(d);
    }
    for (const dent of d.dents) expect(pressDent(dent, pos, nor, rest, info, wear, 0, n)).toBe(true);
    let deepest = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      deepest = Math.min(deepest, pos[k + 2] - rest[k + 2]);
      expect(Math.hypot(pos[k] - rest[k], pos[k + 1] - rest[k + 1], pos[k + 2] - rest[k + 2])).toBeLessThan(MAX_CRUSH + 0.06);
      // Slivers in the generated bodies have no normal to begin with.
      if (Math.hypot(restNor[k], restNor[k + 1], restNor[k + 2]) > 0.5) expect(Math.abs(Math.hypot(nor[k], nor[k + 1], nor[k + 2]) - 1)).toBeLessThan(1e-3);
    }
    expect(deepest).toBeLessThan(-0.3);
  });
});

describe('torn-off panels', () => {
  it('tumble, stay above the road and come to rest', () => {
    const p = new RigidPanel(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.9, 0.25, 0.3), new THREE.Vector3(14, 3, 6));
    p.w.set(6, -4, 7);
    for (let i = 0; i < 90 * 12; i++) {
      p.step(1 / 90);
      expect(p.pos.y).toBeGreaterThan(0);
      expect(p.pos.y).toBeLessThan(4);
    }
    expect(p.asleep).toBe(true);
    expect(p.pos.x).toBeLessThan(60);
  });
});
