import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { isRegion } from './openMap';
import { packProbes, PROBE_VALUES, readProbes, spreadProbes } from '../src/engine/lightProbes';

const open = (name: string) => readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url));

describe.each(CITIES.map((c) => c.id))('bounced light: %s', (id) => {
  const raw = gunzipSync(open(`${id}.light.bin`));
  const p = readProbes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  it('has all its probes and covers the map; if not, run npm run light:bake', () => {
    expect(p.count).toBe(45835);
    expect(p.there.reduce((s, b) => s + b.toString(2).replaceAll('0', '').length, 0)).toBe(p.count);
    // In a whole city the probes cover the 2 x 2 km in the middle.
    expect(p.half).toBe(isRegion(id) ? 1000 : JSON.parse(open(`${id}.geojson`).toString()).properties.size / 2);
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
  it('refuses a file that is cut short', () => {
    expect(() => readProbes(new ArrayBuffer(8))).toThrow();
  });
});
