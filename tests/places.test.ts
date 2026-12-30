import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../src/world/collision';
import { applyPortraits, PORTRAITS } from '../src/world/facade/portraits';
import { parseCity, pointInArea } from '../src/world/osmLoader';
import { buildPlaces, clearPlaces, isOpen, lowerBeachBars, placeProps, type PlaceProp } from '../src/world/places';
import { prepareSofia } from '../src/world/sofia';
import { SOFIA_PIECES } from '../src/world/sofiaPortraits';
import { SOFIA_PAVING } from '../src/world/sofiaStreets';
import { parseTerrain, useTerrain } from '../src/world/terrain';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url), 'utf8'));

describe('well-known places of Varna', () => {
  const terrain = parseTerrain(read('varna.terrain.json'));
  const map = parseCity(read('varna.geojson'), terrain);
  useTerrain(terrain);
  clearPlaces(map, 'varna');
  clearPlaces(map, 'varna');
  applyPortraits(map, PORTRAITS.varna);
  const bars = lowerBeachBars(map, 'varna');
  const world = new CollisionWorld(map.half);
  const places = buildPlaces('varna', map, world);

  it('has colonnades at the Sea Garden, not two blocks of flats', () => {
    for (const [x, z] of [[297.3, 43.6], [325.2, 17.8]]) expect(map.buildings.some((b) => pointInArea(x, z, b))).toBe(false);
    expect(places.parts.length).toBeGreaterThan(50);
  });
  it('leaves the way into the garden open for a car', () => {
    for (let t = 0; t <= 1; t += 0.05) expect(world.distance(292 + 32 * t, 15 + 21 * t, 3)).toBeGreaterThan(2.4);
  });
  it('stands the props outside the walls', () => {
    for (const items of Object.values(places.props)) for (const p of items) expect(map.buildings.some((b) => b.base < 1 && pointInArea(p.x, p.z, b)), `${p.x},${p.z}`).toBe(false);
  });
  it('keeps the bars on the beach low', () => {
    expect(bars).toBeGreaterThan(5);
    expect(lowerBeachBars(map, 'varna')).toBe(0);
  });
  it('draws every prop in the shared format', () => {
    for (const kind of Object.keys(placeProps) as PlaceProp[]) expect(Object.keys(placeProps[kind]().attributes).sort(), kind).toEqual(['aGlow', 'color', 'normal', 'position']);
  });
  it('does nothing elsewhere', () => {
    expect(isOpen('miami', 298, 14)).toBe(false);
    expect(buildPlaces('miami', map, world).parts).toHaveLength(0);
  });
});

describe('well-known places of Sofia', () => {
  const terrain = parseTerrain(read('sofia.terrain.json'));
  const map = parseCity(read('sofia.geojson'), terrain);
  useTerrain(terrain);
  const found = prepareSofia(map);
  applyPortraits(map, PORTRAITS.sofia);
  const world = new CollisionWorld(map.half);
  const places = buildPlaces('sofia', map, world);

  it('finds every part and building it describes in the map', () => {
    expect(found).toBe(SOFIA_PIECES.length);
    expect(PORTRAITS.sofia.filter((p) => !map.buildings.some((b) => b.portrait === p)).map((p) => String(p.at))).toEqual([]);
  });
  it('gilds the domes of Alexander Nevsky and puts no other dome of flats on top', () => {
    const at = (x: number, z: number, h: number) => map.buildings.find((b) => b.portrait?.at[0] === x && b.portrait.at[1] === z && b.height === h);
    expect(at(526, -144, 43.5)?.portrait?.style).toBe('church');
    expect(at(526, -144, 43.5)?.roofHeight).toBe(9.4);
  });
  it('builds the porticoes, monuments and bridge', () => {
    expect(places.parts.length).toBeGreaterThan(100);
  });
  it('leaves the lanes open for cars', () => {
    const blocked: string[] = [];
    for (const [x, z] of [[899, 442], [120, -90]]) if (world.distance(x, z, 1) < 0) blocked.push(`${x},${z}`);
    expect(blocked).toEqual([]);
  });
  it('puts yellow bricks on the Largo and Tsar Osvoboditel, not on side streets', () => {
    expect(SOFIA_PAVING.yellow?.('бул. Цар Освободител', 300, -60)).toBe(true);
    expect(SOFIA_PAVING.yellow?.('Шишман', 300, 300)).toBe(false);
  });
});
