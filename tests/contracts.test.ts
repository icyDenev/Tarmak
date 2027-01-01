import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { BUILD_VERSION, buildOf, STOCK } from '../src/contracts/build';
import { beginFrame, claim, FrameWork, type Job, sendProps } from '../src/engine/frameWork';
import { emptyMech, readMech } from '../src/mechanics/state';
import type { CarDamage } from '../src/vehicles/damage';
import type { Vehicle } from '../src/vehicles/physics';
import { POST_RULES } from '../src/world/breakables';
import { PROP_KINDS, propSpec } from '../src/world/props/registry';

describe('work over several frames', () => {
  const job = (log: string[], name: string, sizes: number[]) => function* (): Job {
    for (const s of sizes) {
      log.push(name + s);
      yield s;
    }
  }();
  it('sends no more than its share per frame, and keeps the order', () => {
    const log: string[] = [], w = new FrameWork(), big = 128 * 1024;
    w.add(job(log, 'a', [0, big, 7]), () => log.push('done'));
    w.add(job(log, 'b', [big, 3]));
    beginFrame();
    w.run();
    expect(log).toEqual(['a0', `a${big}`]);
    beginFrame();
    w.run();
    expect(log).toEqual(['a0', `a${big}`, 'a7', 'done', `b${big}`]);
    beginFrame();
    w.run();
    expect(log.at(-1)).toBe('b3');
  });
  it('lets others go first, and leaves what they and the props need', () => {
    const log: string[] = [], w = new FrameWork(), big = 128 * 1024;
    w.add(job(log, 'a', [big, big]));
    beginFrame();
    expect(claim(big)).toBe(true);
    w.run();
    expect(log).toEqual([]);
    beginFrame();
    sendProps(big);
    w.run();
    expect(log).toEqual([]);
    beginFrame();
    w.run();
    expect(log).toEqual([`a${big}`]);
    expect(claim(big)).toBe(false);
  });
  it('does everything at once behind a loading screen', () => {
    const log: string[] = [], w = new FrameWork();
    w.add(job(log, 'a', [5, 7]));
    w.finish();
    w.run();
    expect(log).toEqual(['a5', 'a7']);
  });
});

it('knows every kind of prop in every city, each with shapes from near to far', () => {
  const m = new THREE.MeshBasicMaterial();
  for (const config of CITIES) for (const kind of PROP_KINDS) {
    const { shapes, radius, post } = propSpec(kind, { config, propScale: 1, treeReach: 400, wooded: true, materials: { prop: m, fixture: m, leaf: m } });
    expect(shapes[0].from, kind).toBe(0);
    for (let i = 1; i < shapes.length; i++) expect(shapes[i].from, kind).toBeGreaterThan(shapes[i - 1].from);
    expect(shapes[shapes.length - 1].from, kind).toBeLessThan(radius);
    if (post && post !== 'tree') expect(POST_RULES[post], kind).toBeDefined();
  }
});

it('falls back to the car as it came when a saved build is of another version', () => {
  const mine = { version: BUILD_VERSION, preset: 'drift', parts: { diff: 'welded' } } as const;
  expect(buildOf({ pip: mine }, 'pip')).toBe(mine);
  expect(buildOf({ pip: { ...mine, version: 0 as never } }, 'pip')).toBe(STOCK);
  expect(buildOf({}, 'pip')).toBe(STOCK);
});

it('reports the insides of the car where they are', () => {
  const wheel = { hurt: 0, broken: false, gone: false };
  const d = { radiator: 0.4, engine: 1, gearbox: 1, battery: 0, heat: 104, coolant: 0.7, wheels: [wheel, { ...wheel, broken: true }, wheel, wheel], model: { hubs: [0, 1, 2, 3].map((i) => new THREE.Vector3(i, 0, 0)) } } as unknown as CarDamage;
  const m = readMech(emptyMech(), d, { hl: 2.2, bonnet: 0.9, rpm: 3000 } as Vehicle);
  expect(m.parts.radiator).toMatchObject({ health: 0.4, heat: 104, at: { x: 0, y: 0.9 } });
  expect(m.parts.radiator.at.z).toBeCloseTo(1.65);
  expect(m.parts.engine.speed).toBeCloseTo(314.16, 1);
  expect([m.parts.wheelFL.health, m.parts.wheelFR.health, m.parts.battery.health, m.coolant]).toEqual([1, 0, 0, 0.7]);
  expect(m.parts.wheelRR.at.x).toBe(3);
});
