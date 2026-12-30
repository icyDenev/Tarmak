import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CityId } from '../src/config';
import { CollisionWorld } from '../src/world/collision';
import { layerOf, modulesOf } from '../src/world/facade/modules';
import { applyPortraits, PORTRAITS } from '../src/world/facade/portraits';
import { drive } from '../src/world/miamiBeach';
import { parseCity, pointInArea } from '../src/world/osmLoader';
import { buildPlaces, clearPlaces, lowerBeachBars } from '../src/world/places';
import { parseTerrain, useTerrain } from '../src/world/terrain';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url), 'utf8'));
function district(id: CityId) {
  const terrain = parseTerrain(read(`${id}.terrain.json`));
  const map = parseCity(read(`${id}.geojson`), terrain);
  useTerrain(terrain);
  clearPlaces(map, id);
  const shops = map.details.shops.length;
  clearPlaces(map, id);
  const found = applyPortraits(map, PORTRAITS[id]);
  const lane = lowerBeachBars(map, id);
  const world = new CollisionWorld(map.half);
  return { map, shops, found, lane, world, places: buildPlaces(id, map, world) };
}

describe.each(['miami', 'miami-beach'] as const)('well-known places of %s', (id) => {
  const { map, shops, found, world, places } = district(id);
  it('finds every building it describes', () => {
    const missing = PORTRAITS[id].filter((p) => !map.buildings.some((b) => b.base < 1 && pointInArea(p.at[0], p.at[1], b))).map((p) => p.at);
    expect(missing).toEqual([]);
    expect(found).toBeGreaterThan(PORTRAITS[id].length * 0.8);
  });
  it('prepares a map only once', () => expect(map.details.shops).toHaveLength(shops));
  it('has letters for every sign', () => {
    const names = new Set(map.details.shops.map((s) => s.name));
    for (const s of places.signs) {
      expect(names.has(s.shop.name), s.shop.name).toBe(true);
      for (const v of [s.x, s.y, s.z, s.width, s.height]) expect(Number.isFinite(v), s.shop.name).toBe(true);
    }
    expect(places.signs.length).toBeGreaterThan(8);
  });
  it('has pictures of all walls it uses', () => {
    const own = new Set(modulesOf(id));
    for (const p of PORTRAITS[id]) for (const n of [...(p.columns ?? []), ...(p.ground ?? [])]) expect(own.has(layerOf(n)), n).toBe(true);
  });
  it('builds sound geometry', () => {
    let triangles = 0;
    for (const g of places.parts) {
      const p = g.getAttribute('position');
      triangles += p.count / 3;
      for (let i = 0; i < p.count * 3; i++) if (!Number.isFinite(p.array[i])) throw new Error('not a number');
      expect(Object.keys(g.attributes).sort()).toEqual(['aGlow', 'color', 'normal', 'position']);
    }
    console.log(id, places.parts.length, 'parts', triangles, 'triangles');
    expect(triangles).toBeLessThan(120000);
  });
  it('stands the props outside the walls', () => {
    for (const items of Object.values(places.props)) for (const p of items) expect(map.buildings.some((b) => b.base < 1 && pointInArea(p.x, p.z, b)), `${p.x},${p.z}`).toBe(false);
  });
  it('leaves the roads free', () => {
    for (const e of map.graph.edges) {
      const at = { x: 0, z: 0, dx: 0, dz: 0 };
      for (let d = 2; d < e.len - 2; d += 5) {
        map.graph.at(e, d, at);
        if (Math.abs(at.x) < 990 && Math.abs(at.z) < 990 && e.road.kind !== 'w') expect(world.distance(at.x, at.z, 3), `${e.road.name} ${at.x.toFixed()},${at.z.toFixed()}`).toBeGreaterThan(1.6);
      }
    }
  });
});

describe('Ocean Drive', () => {
  const { map, lane, places } = district('miami-beach');
  it('follows the street in the map', () => {
    for (const z of [-700, -500, -200, 0, 200, 400]) expect(map.graph.clearance(drive(z), z, 20), `${z}`).toBeLessThan(0);
  });
  it('has its hotels on the side away from the sea', () => {
    for (const s of places.signs) if (Math.abs(s.z) < 700 && s.x > drive(s.z) - 40 && s.shop.trade === 'hotel') expect(s.x, s.shop.name).toBeLessThan(drive(s.z));
  });
  it('has a Spanish lane and a beach with parasols', () => {
    expect(lane).toBeGreaterThan(8);
    expect(places.props.parasol.length).toBeGreaterThan(200);
  });
});
