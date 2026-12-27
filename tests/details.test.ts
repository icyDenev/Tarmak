import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { completeMap } from '../src/world/landmarks';
import { parseCity } from '../src/world/osmLoader';
import { findTenants, freeSpot } from '../src/world/shops';
// @ts-expect-error plain JS build tool
import { convertDetail } from '../scripts/osm/detail.mjs';
// @ts-expect-error plain JS build tool
import { signFor } from '../scripts/osm/parody.mjs';
// @ts-expect-error plain JS fixture
import { TOWN, fakeOverpass } from './fakeOverpass.mjs';

const REAL = /starbucks|mcdonald|dunkin'? ?donuts|сиела|ciela|хеликон|unicredit|уникредит|пощенска банка|банка дск|chipotle|walgreens$|sephora|lidl|лидл|kaufland|кауфланд|vivacom|виваком|yettel/i;

describe('invented signs', () => {
  it('gives well-known brands a sound-alike and other shops a trade name', () => {
    expect(signFor({ name: 'Сиела', shop: 'books' }, 'bg').n).toBe('КНИГЕЛА');
    const own = signFor({ name: 'Ivanov & Daughters', shop: 'bakery' }, 'en');
    expect(own.n).not.toMatch(/ivanov/i);
    expect(signFor({ name: 'Ivanov & Daughters', shop: 'bakery' }, 'en')).toEqual(own);
  });
  it('finds room on a wall without overlaps', () => {
    expect(freeSpot(5, 3, 20, [])).toBeCloseTo(5);
    const next = freeSpot(5, 3, 20, [[3.5, 6.5]])!;
    expect(Math.abs(next - 5)).toBeGreaterThan(3);
    expect(freeSpot(2, 3, 4, [[0.5, 3.5]])).toBeNull();
  });
  it('keeps trees and shops from the survey, but no real name', () => {
    const { district, water } = fakeOverpass();
    const [lat, lon] = TOWN.center;
    const detail = { elements: [
      { type: 'node', id: 9e6, lat, lon, tags: { natural: 'tree' } },
      { type: 'node', id: 9e6 + 1, lat: lat + 0.001, lon, tags: { shop: 'books', name: 'Сиела' } },
      { type: 'node', id: 9e6 + 2, lat: lat + 0.002, lon, tags: { shop: 'books', name: 'Upstairs', level: '2' } },
    ] };
    const out = convertDetail(TOWN, detail, district, water);
    expect(out.find((f: any) => f.properties.t === 'trees').geometry.coordinates).toHaveLength(1);
    expect(out.filter((f: any) => f.properties.t === 'shop').map((f: any) => f.properties.n)).toEqual([signFor({ name: 'Ciela' }, 'en').n]);
  });
});

describe.each(CITIES.map((c) => c.id))('details of %s', (id) => {
  const map = parseCity(JSON.parse(readFileSync(new URL(`../src/world/cities/${id}.geojson`, import.meta.url), 'utf8')));
  completeMap(map);
  it('has surveyed trees and shops, and no real brand names', () => {
    expect(map.details.trees.length / 2).toBeGreaterThan(300);
    expect(map.details.shops.length).toBeGreaterThan(200);
    for (const s of map.details.shops) expect(s.name).not.toMatch(REAL);
  });
  it('houses most shops in a building', () => {
    const housed = [...findTenants(map).values()].reduce((n, l) => n + l.length, 0);
    expect(housed / map.details.shops.length).toBeGreaterThan(0.8);
  });
  it('has no park wall across a street', () => {
    for (const w of map.details.walls) for (let i = 0; i < w.pts.length; i += 2) expect(map.graph.clearance(w.pts[i], w.pts[i + 1], 6)).toBeGreaterThan(0.3);
  });
});
