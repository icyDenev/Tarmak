import { describe, expect, it } from 'vitest';
import { BODY_ZONES, type Condition, PANES, SYSTEMS } from '../src/vehicles/condition';
import { alerts } from '../src/ui/telemetry';

const all = <K extends string, V>(keys: readonly K[], v: V) => Object.fromEntries(keys.map((k) => [k, v])) as Record<K, V>;
const sound = (): Condition => ({
  heat: 92, cool: 1, coolant: 1, tyres: [0, 1, 2, 3].map(() => ({ bar: 2.4, health: 1, toe: 0, gone: false })),
  body: all(BODY_ZONES, { health: 1, gone: false }), panes: all(PANES, { health: 1, gone: false }), systems: all(SYSTEMS, 1),
});

describe('what the driving screen says about the car', () => {
  it('is nothing while the car is sound, also with dents', () => {
    const c = sound();
    expect(alerts(c, false)).toEqual([]);
    c.body.hood = { health: 0, gone: true };
    expect(alerts(c, false)).toEqual([]);
  });
  it('names only what is wrong, the worst first', () => {
    const c = sound();
    c.heat = 118;
    c.cool = 0.36;
    c.tyres[2] = { bar: 0, health: 0, toe: 0, gone: true };
    expect(alerts(c, false).map((a) => `${a.name} ${a.value}`)).toEqual(['Rear left lost', 'Engine 118 °C']);
    expect(alerts(c, true)[1].value).toBe('244 °F');
  });
  it('speaks of the coolant and not also of the radiator that loses it', () => {
    const c = sound();
    c.systems.radiator = 0.4;
    expect(alerts(c, false).map((a) => a.id)).toEqual(['radiator']);
    c.coolant = 0.5;
    expect(alerts(c, false).map((a) => a.id)).toEqual(['coolant']);
  });
  it('does not flicker around the limit', () => {
    const c = sound();
    c.coolant = 0.75;
    expect(alerts(c, false)).toEqual([]);
    expect(alerts(c, false, new Set(['coolant']))).toHaveLength(1);
    c.coolant = 0.85;
    expect(alerts(c, false, new Set(['coolant']))).toEqual([]);
  });
});
