import { describe, expect, it } from 'vitest';
import { CARS, carById } from '../src/config';
import { BUILD_VERSION } from '../src/contracts/build';
import { measure } from '../src/mechanics/bench';
import { buildWith, fitParts, fitting, fittedOf, knobsOf, partsOf, presetBuild, presetParts, problems, refuses } from '../src/mechanics/fitting';
import { layoutOf } from '../src/mechanics/layout';
import { PARTS_OF, partOf, PRESETS, type Slot, SLOTS } from '../src/mechanics/parts';
import { LESSONS } from '../src/ui/mods/lessons';

const at = (id: string) => layoutOf(carById(id));
const stock = partsOf({});
const text = (id: string, parts: Record<string, string>) => problems(at(id), partsOf(parts)).map((p) => p.text).join(' ');

describe('what fits what', () => {
  it('takes every factory part on every car', () => {
    for (const c of CARS) expect(problems(layoutOf(c), stock)).toEqual([]);
  });
  it('keeps drift parts for driven rear wheels', () => {
    expect(refuses(at('pip'), 'diff', partOf('diff', 'welded'))).toMatch(/front-wheel drive/);
    expect(refuses(at('norda'), 'diff', partOf('diff', 'welded'))).toBeNull();
  });
  it('bolts a gearbox only to engines with the same pattern', () => {
    expect(refuses(at('bulwark'), 'gearbox', partOf('gearbox', 'quick'))).toMatch(/V8/);
    expect(refuses(at('norda'), 'gearbox', partOf('gearbox', 'quick'))).toBeNull();
    expect(refuses(at('pip'), 'gearbox', partOf('gearbox', 'dog'))).toMatch(/lies across/);
  });
  it('wants a gearbox, a clutch and shafts that hold the engine', () => {
    expect(text('bulwark', { engine: 'blower' })).toMatch(/Factory gearbox: good for \d+ Nm, but the engine makes \d+ Nm/);
    expect(text('bulwark', { engine: 'blower', gearbox: 'dog', clutch: 'twin', shafts: 'strong' })).toBe('');
  });
  it('wants wheels that clear the brakes, and tyres with a side wall', () => {
    expect(text('norda', { brakes: 'big', wheels: 'down' })).toMatch(/wheels of 18 inches or more. These have 17/);
    expect(text('massif', { tyres: 'gravel' })).toMatch(/18 inches or less. These have 20/);
  });
  it('keeps the wheels out of the arches', () => {
    for (const c of CARS) for (const p of PARTS_OF.springs) {
      const l = layoutOf(c);
      if (!refuses(l, 'springs', p)) expect(l.travel + (p.set.travel ?? 0)).toBeLessThan(l.clearance + (p.set.ride ?? 0));
    }
  });
});

describe('changing a part', () => {
  it('brings along what it needs, for every part on every car', () => {
    for (const c of CARS) for (const slot of SLOTS) for (const part of PARTS_OF[slot]) {
      const l = layoutOf(c), r = fitting(l, stock, slot, part);
      if (refuses(l, slot, part)) expect(r).toBeNull();
      else {
        expect(r, `${c.id} ${slot} ${part.id}`).not.toBeNull();
        expect(r!.parts[slot].id).toBe(part.id);
        expect(problems(l, r!.parts)).toEqual([]);
        for (const s of SLOTS) if (s !== slot && !r!.changed.includes(s)) expect(r!.parts[s].id).toBe('stock');
      }
    }
  });
});

describe('presets', () => {
  it('fit every car and survive being saved', () => {
    for (const c of CARS) for (const p of PRESETS) {
      const parts = presetParts(layoutOf(c), p), build = presetBuild(c, p.id);
      expect(problems(layoutOf(c), parts), `${c.id} ${p.id}`).toEqual([]);
      expect(fitParts(c, JSON.parse(JSON.stringify(build)))).toEqual(parts);
      expect(buildWith(c, parts).preset).toBe(p.id);
    }
  });
  it('do what they say', () => {
    for (const c of CARS) {
      const of = (id: string) => measure(fittedOf(c, fitParts(c, presetBuild(c, id))));
      const [was, daily, drift, track, rally] = ['stock', 'daily', 'drift', 'track', 'rally'].map(of);
      expect(track.dry, c.id).toBeGreaterThan(was.dry * 1.1);
      expect(track.stop).toBeLessThan(was.stop * 0.93);
      expect(track.sprint).toBeLessThan(was.sprint);
      expect(track.wet).toBeLessThan(was.wet);
      expect(track.tired).toBeLessThan(track.stop * 1.15);
      expect(drift.pull).toBeLessThan(was.pull);
      expect(daily.wet).toBeGreaterThan(was.wet);
      expect(daily.snow).toBeGreaterThan(was.snow * 1.1);
      expect(rally.rough).toBeGreaterThan(was.rough * 1.25);
      expect(rally.tough).toBeGreaterThan(1.5);
      expect(drift.dry).toBeLessThan(was.dry);
    }
  });
});

describe('a saved build', () => {
  it('loses only what no longer fits', () => {
    const car = carById('pip');
    const parts = fitParts(car, { version: BUILD_VERSION, preset: 'custom', parts: { diff: 'welded', tyres: 'slick', engine: 'nonsense' } });
    expect(parts.diff.id).toBe('stock');
    expect(parts.engine.id).toBe('stock');
    expect(parts.tyres.id).toBe('slick');
  });
});

describe('the explainers', () => {
  it('have a knob for every kind of part that moves the figure it is about', () => {
    for (const c of CARS) {
      const now = knobsOf(stock), was = measure(fittedOf(c, stock));
      const at = (slot: Slot, x: number) => measure(fittedOf(c, stock, LESSONS[slot].turn(x, now)));
      for (const slot of SLOTS) expect(LESSONS[slot].turn(0, now), slot).toEqual(Object.fromEntries(Object.keys(LESSONS[slot].turn(0, now)).map((k) => [k, now[k as keyof typeof now]])));
      expect(at('engine', 1).pull).toBeLessThan(was.pull);
      expect(at('cooling', -1).heat).toBeGreaterThan(was.heat);
      expect(at('shafts', 1).shafts).toBeGreaterThan(was.shafts * 1.5);
      expect(at('springs', -1).rough).toBeGreaterThan(at('springs', 1).rough);
      expect(at('brakes', 1).tired).toBeLessThan(was.tired);
      expect(at('wheels', 1).tough).toBeLessThan(was.tough);
      expect(at('tyres', 1).wet).toBeGreaterThan(at('tyres', -1).wet);
      expect(at('tyres', 1).dry).toBeLessThan(at('tyres', -1).dry);
      expect(at('guard', 1).tough).toBeGreaterThan(was.tough);
    }
  });
});
