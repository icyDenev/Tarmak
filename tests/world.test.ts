import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { HEAT_RULES, HeatMeter } from '../src/gameplay/heat';
import { Vehicle } from '../src/vehicles/physics';
import { CollisionWorld } from '../src/world/collision';
import { parseCity } from '../src/world/osmLoader';

describe.each(CITIES.map((c) => c.id))('bundled map: %s', (id) => {
  const map = parseCity(JSON.parse(readFileSync(new URL(`../src/world/cities/${id}.geojson`, import.meta.url), 'utf8')));
  it('has streets, buildings and the OpenStreetMap credit', () => {
    expect(map.attribution).toContain('OpenStreetMap');
    expect(map.half).toBe(1000);
    expect(map.roads.length).toBeGreaterThan(200);
    expect(map.buildings.length).toBeGreaterThan(400);
    for (const r of map.roads) for (const v of r.pts) expect(Math.abs(v)).toBeLessThanOrEqual(1000.5);
  });
  it('has a connected network that traffic can always leave', () => {
    const g = map.graph;
    const used = g.edges.filter((e) => e.drivable);
    expect(used.reduce((s, e) => s + e.len, 0)).toBeGreaterThan(8000);
    for (const e of used) expect(g.exits(e.b).length).toBeGreaterThan(0);
    const [a, b] = [used[0].a, used[used.length - 1].b];
    const route = g.route(a, b)!;
    expect(route[0]).toBe(a);
    expect(route[route.length - 1]).toBe(b);
    for (let i = 1; i < route.length; i++) expect(g.edgeBetween(route[i - 1], route[i])).not.toBeNull();
  });
});

const spec = { topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 };
const go = { steer: 0, throttle: 1, brake: 0, handbrake: false };

describe('driving', () => {
  it('accelerates, respects top speed and stops', () => {
    const v = new Vehicle(spec);
    for (let i = 0; i < 120 * 4; i++) v.step(go, 1 / 120);
    expect(v.speedKmh).toBeGreaterThan(80);
    for (let i = 0; i < 120 * 60; i++) v.step(go, 1 / 120);
    expect(v.speedKmh).toBeGreaterThan(200);
    expect(v.speedKmh).toBeLessThan(255);
    for (let i = 0; i < 120 * 5; i++) v.step({ ...go, throttle: 0, brake: 1 }, 1 / 120);
    for (let i = 0; i < 120; i++) v.step({ ...go, throttle: 0 }, 1 / 120);
    expect(v.speedKmh).toBeLessThan(45);
  });
  it('turns right for positive steering', () => {
    const v = new Vehicle(spec);
    for (let i = 0; i < 240; i++) v.step({ ...go, steer: 0.5 }, 1 / 120);
    expect(v.yaw).toBeLessThan(0);
    expect(v.x).toBeLessThan(0); // facing +z, right is -x
  });
  it('never passes through a wall or out of the district', () => {
    const w = new CollisionWorld(200);
    w.addSegment(-60, 80, 60, 80);
    const v = new Vehicle(spec);
    v.vz = 90;
    for (let i = 0; i < 1200; i++) {
      v.step(go, 1 / 120);
      w.resolve(v);
      if (Math.abs(v.x) < 60) expect(v.z).toBeLessThan(80);
    }
    v.place(150, 0, Math.PI / 2);
    v.vx = 90;
    for (let i = 0; i < 1200; i++) {
      v.step(go, 1 / 120);
      w.resolve(v);
      expect(Math.abs(v.x)).toBeLessThanOrEqual(200);
    }
  });
});

describe('heat', () => {
  it('climbs from 1 to 5, faster when speeding', () => {
    const slow = new HeatMeter(), fast = new HeatMeter();
    const seen = new Set<number>([1]);
    for (let i = 0; i < 300; i++) {
      slow.update(1, 40, false);
      if (fast.update(1, 140, true)) seen.add(fast.level);
      expect(fast.level).toBeGreaterThanOrEqual(slow.level);
    }
    expect([...seen]).toEqual([1, 2, 3, 4, 5]);
    expect(slow.level).toBe(5);
    expect(HEAT_RULES[5].helicopter).toBe(true);
    expect(HEAT_RULES[3].roadblockEvery).toBeGreaterThan(0);
  });
});
