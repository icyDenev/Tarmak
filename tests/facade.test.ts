import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { TRADES } from '../src/world/facade/goods';
import { layerOf, MODULES } from '../src/world/facade/modules';
import { planColumns, STYLES, styleOf } from '../src/world/facade/plan';
import { parseCity } from '../src/world/osmLoader';
import { parseTerrain } from '../src/world/terrain';
import { makeRng } from '../src/util';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url), 'utf8'));

describe('facade styles', () => {
  it('use only modules that are drawn', () => {
    for (const s of Object.values(STYLES)) for (const m of [...s.motifs.flat(), ...s.ground, s.blank, ...(s.entry ? [s.entry] : [])]) expect(layerOf(m), m).toBeTypeOf('number');
    MODULES.forEach((m, i) => expect(i + (m.alts ?? 1)).toBeLessThanOrEqual(MODULES.length));
  });
  it('mirrors a wall about its middle', () => {
    for (const n of [1, 2, 5, 8]) {
      const c = planColumns(n, STYLES.flats.motifs[0]);
      expect(c).toHaveLength(n);
      expect([...c].reverse()).toEqual(c);
    }
  });
});

describe.each(CITIES.map((c) => c.id))('buildings of %s', (id) => {
  const terrain = parseTerrain(read(`${id}.terrain.json`));
  const map = parseCity(read(`${id}.geojson`), terrain);
  it('stand clear of the ground, so that no window is cut off by it', () => {
    let buried = 0;
    for (const b of map.buildings) {
      if (b.base > 1) continue;
      const r = b.rings[0];
      for (let i = 0; i < r.length; i += 2) if (terrain.grid.at(r[i], r[i + 1]) > b.y + 0.25) buried++;
    }
    expect(buried).toBe(0);
  });
  it('knows the trade of its shops', () => {
    const known = map.details.shops.filter((s) => TRADES.includes(s.trade));
    expect(known.length).toBe(map.details.shops.length);
    expect(known.filter((s) => s.trade !== 'other').length / known.length).toBeGreaterThan(0.5);
  });
  it('gives every building a style', () => {
    const city = CITIES.find((c) => c.id === id)!;
    for (const b of map.buildings) expect(STYLES[styleOf(b, 0, 0, 200, city, makeRng(1))]).toBeDefined();
  });
});
