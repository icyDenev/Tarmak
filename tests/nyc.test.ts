import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Placement } from '../src/engine/instancing';
import { CollisionWorld } from '../src/world/collision';
import { MODULES, modulesOf } from '../src/world/facade/modules';
import { STYLES } from '../src/world/facade/plan';
import { NYC_LOOKS } from '../src/world/nyc/looks';
import { buildNyc, clearNyc } from '../src/world/nyc/places';
import { NYC_PROPS, placeStreet, shortName } from '../src/world/nyc/street';
import { parseCity, pointInArea } from '../src/world/osmLoader';
import { groundAt, parseTerrain, useTerrain } from '../src/world/terrain';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url), 'utf8'));

describe('well-known places of New York', () => {
  const terrain = parseTerrain(read('nyc.terrain.json'));
  const map = parseCity(read('nyc.geojson'), terrain);
  useTerrain(terrain);
  clearNyc(map);
  const count = map.buildings.length;
  clearNyc(map);
  const winter = buildNyc(map, new Date(2026, 11, 20)), summer = buildNyc(map, new Date(2026, 6, 1));
  const world = new CollisionWorld(map.half);
  for (const solid of winter.solids) solid(world);
  const poles: Placement[] = [], nodes: number[] = [];
  for (const n of map.graph.nodes) if (n.signal) {
    poles.push({ x: n.x + n.radius + 1, y: groundAt(n.x, n.z), z: n.z, yaw: 0, sx: 1, sy: 1 });
    nodes.push(n.id);
  }
  const street = placeStreet(map, world, poles, nodes);

  it('draws its styles only with modules that are painted for this city', () => {
    const here = new Set(modulesOf('nyc').map((i) => MODULES[i].name));
    for (const [id, s] of Object.entries(STYLES)) if (id.startsWith('ny')) for (const m of [...s.motifs.flat(), s.blank, ...s.ground, ...(s.entry ? [s.entry] : [])]) expect(here.has(m), `${id} ${m}`).toBe(true);
    for (const l of NYC_LOOKS) for (const m of [...(l.columns ?? []), ...(l.ground ?? [])]) expect(here.has(m), m).toBe(true);
  });
  it('finds a building for every look', () => {
    for (const l of NYC_LOOKS) expect(map.buildings.some((b) => pointInArea(l.at[0], l.at[1], b) && b.portrait), l.at.join()).toBe(true);
  });
  it('changes the map once', () => expect(map.buildings.length).toBe(count));
  it('keeps every road free of what it adds', () => {
    const at = { x: 0, z: 0, dx: 0, dz: 0 };
    for (const e of map.graph.edges) if (e.road.kind !== 'w' && e.road.kind !== 'm') for (let s = 1; s < e.len; s += 3) {
      map.graph.at(e, s, at);
      if (Math.max(Math.abs(at.x), Math.abs(at.z)) > map.half - 5) continue;
      expect(world.distance(at.x, at.z, 2), `${e.road.name} ${at.x | 0},${at.z | 0}`).toBeGreaterThan(1.9);
      expect(pointInArea(at.x, at.z, map.buildings[map.buildings.length - 1]), `terminal ${at.x | 0},${at.z | 0}`).toBe(false);
    }
  });
  it('lights up Times Square', () => {
    expect(winter.screens.length).toBeGreaterThan(50);
    for (const s of winter.screens) expect(s.y - s.height / 2 - groundAt(s.x, s.z), `${s.x | 0},${s.z | 0}`).toBeGreaterThan(3.5);
  });
  it('puts up the tree for the holidays only', () => expect(winter.parts.length).toBeGreaterThan(summer.parts.length + 300));
  it('furnishes the pavements, not the roads or the rooms', () => {
    for (const [kind, items] of Object.entries(street.props)) {
      if (kind !== 'flag') expect(items.length, kind).toBeGreaterThan(5);
      for (const p of items) {
        if (kind !== 'steam') expect(map.graph.clearance(p.x, p.z, 6), kind).toBeGreaterThan(0.3);
        expect(map.buildings.some((b) => b.base < 1 && pointInArea(p.x, p.z, b)), `${kind} ${p.x | 0},${p.z | 0}`).toBe(false);
      }
    }
  });
  it('names the streets as the green signs do', () => {
    expect(shortName('West 42nd Street')).toBe('W 42 ST');
    expect(shortName('5th Avenue')).toBe('5 AVE');
    expect(shortName('Broadway')).toBe('BROADWAY');
    expect(street.names.length).toBeGreaterThan(150);
  });
  it('draws everything in the shared format', () => {
    for (const [kind, p] of Object.entries(NYC_PROPS)) expect(Object.keys(p.model().attributes).sort(), kind).toEqual(['aGlow', 'color', 'normal', 'position']);
    for (const g of winter.parts) expect(Object.keys(g.attributes).sort()).toEqual(['aGlow', 'color', 'normal', 'position']);
  });
});
