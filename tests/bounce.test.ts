import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { FIELD_BLOCKS, unpackLight } from '../src/engine/bounceTiles';
import { packField, packProbes, PROBE_VALUES, readField, readProbes, spreadProbes } from '../src/engine/lightProbes';
import { isRegion, openWhole } from './openMap';

const open = (name: string) => readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url));

const all = CITIES.map((c) => c.id);
describe.each(all.filter((id) => !isRegion(id)))('bounced light: %s', (id) => {
  const raw = gunzipSync(open(`${id}.light.bin`));
  const p = readProbes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  it('has all its probes and covers the map; if not, run npm run light:bake', () => {
    expect(p.count).toBe(45835);
    expect(p.there.reduce((s, b) => s + b.toString(2).replaceAll('0', '').length, 0)).toBe(p.count);
    expect(p.half).toBe(JSON.parse(open(`${id}.geojson`).toString()).properties.size / 2);
  });
  it('leaves no place on the grid without light', () => {
    const { sky, day, evening } = spreadProbes(p);
    // A direction is never stored as 0, so a 0 there means that a place was missed.
    for (const t of [sky, day.way, evening.way]) {
      let gaps = 0;
      for (let i = 0; i < t.length; i += 4) if (!t[i + 1]) gaps++;
      expect(gaps).toBe(0);
    }
  });
});

describe.each(all.filter(isRegion))('bounced light of a whole city: %s', (id) => {
  const bytes = new Uint8Array(open(`${id}.light.bin`));
  const { head, start } = readField(bytes)!;
  const body = bytes.slice(start);
  it('lies on the same tiles as the map; if not, run npm run light:bake', async () => {
    const region = await openWhole(id);
    expect(head.box).toEqual(region.map.bounds);
    expect(head.tile).toBe(region.tile);
    // The square around the player counts tiles from the middle of the world.
    for (const v of head.box) expect(Math.abs(v % head.tile)).toBe(0);
    // Wherever there are streets to drive on, there are probes.
    const bare = new Set<string>();
    for (const e of region.map.edges) if (e.drivable) for (let i = 0; i < e.pts.length; i += 2) {
      const key = `${region.col(e.pts[i])},${region.row(e.pts[i + 1])}`;
      if (!head.index[key]) bare.add(key);
    }
    expect([...bare]).toEqual([]);
  });
  it('has all its probes', () => {
    let count = 0;
    for (const [at, size] of Object.values(head.index)) {
      const raw = gunzipSync(body.subarray(at, at + size));
      const p = readProbes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
      count += p.count;
      expect(p.scale.map(Math.fround)).toEqual(head.scale.map(Math.fround));
    }
    expect(count).toBe(4 * 45835);
  });
  it('gives light to every tile, also where there are no probes', async () => {
    const size = head.n * head.n * head.levels * 4;
    for (const key of [Object.keys(head.index)[0], '-3,-3']) for (const evening of [false, true]) {
      const tile = await unpackLight({ head, body }, { key, evening });
      expect(tile.length).toBe(size * FIELD_BLOCKS);
      const [sky, way] = [tile.subarray(0, size), tile.subarray(size * 2)];
      for (let i = 0; i < size; i += 4) if (!sky[i + 1] || !way[i + 1]) throw new Error(`No light at ${i} in ${key}`);
      // Open country sees nearly all of the sky.
      if (key === '-3,-3') expect((sky[0] / 255) ** 2 * head.scale[0]).toBeGreaterThan(0.35);
    }
  });
});

describe('light probe file', () => {
  it('gives back what was put in', () => {
    const light = new Float32Array(PROBE_VALUES * 2);
    light.set([0.5, 0, 0.5, 0, 0.2, 0.1, 0.05, 0.1, 0, 0]);
    light.set([0.25, 0, 0.25, 0], PROBE_VALUES);
    const p = readProbes(packProbes({ half: 10, n: 2, levels: 1, there: new Uint8Array([0b1001]) }, light).buffer as ArrayBuffer);
    expect(p.count).toBe(2);
    const { sky, day } = spreadProbes(p);
    // The root of the brightness is stored.
    expect((sky[0] / 255) ** 2 / (sky[12] / 255) ** 2).toBeCloseTo(2, 1);
    expect((sky[2] - 128) / 63.5).toBeCloseTo(1, 1);
    expect(day.sun[0]).toBeGreaterThan(day.sun[1]);
    // The gap beside both lies between them.
    expect(sky[4]).toBeGreaterThanOrEqual(sky[12]);
    expect(sky[4]).toBeLessThanOrEqual(sky[0]);
  });
  it('gives back the tiles of a city', () => {
    const light = new Float32Array(PROBE_VALUES).fill(0.3);
    const b = packField({ box: [0, 0, 512, 512], tile: 512, n: 1, levels: 1 }, [{ key: '2,3', there: new Uint8Array([1]), light, built: 0 }], (x) => x);
    const { head, start } = readField(b)!;
    const [at, size] = head.index['2,3'];
    const p = readProbes(b.slice(start + at, start + at + size).buffer as ArrayBuffer);
    expect(p.count).toBe(1);
    expect(head.open).toEqual([...p.values]);
    expect(readField(new Uint8Array(20))).toBeNull();
  });
  it('refuses a file that is cut short', () => {
    expect(() => readProbes(new ArrayBuffer(8))).toThrow();
  });
});
