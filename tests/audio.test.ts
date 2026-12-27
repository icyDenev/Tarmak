import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENGINE_SOUNDS, layerGains } from '../src/audio/engines';
import credits from '../src/audio/sounds/credits.json';
import index from '../src/audio/sounds/index.json';
import { CARS } from '../src/config';

const file = (id: string) => new URL(`../src/audio/sounds/${id}.mp3`, import.meta.url);

describe('recorded sounds', () => {
  it('has a file for every entry, small enough for a phone to download', () => {
    let bytes = 0;
    for (const id of Object.keys(index)) {
      expect(existsSync(file(id)), id).toBe(true);
      bytes += readFileSync(file(id)).length;
    }
    expect(bytes).toBeLessThan(1.2e6);
  });
  it('gives every car engine loops in rising order of rpm', () => {
    for (const car of CARS) {
      const rpms = ENGINE_SOUNDS[car.id].layers.map((id) => (index[id] as { rpm: number }).rpm);
      expect(rpms.length).toBeGreaterThan(2);
      expect([...rpms].sort((a, b) => a - b)).toEqual(rpms);
    }
  });
  it('credits only licences that allow use in a public app', () => {
    expect(credits.length).toBeGreaterThan(0);
    for (const c of credits) {
      expect(c.licence).toMatch(/^https:\/\/creativecommons\.org\/(publicdomain\/zero\/1\.0|licenses\/by\/[34]\.0)\/$/);
      expect(c.author && c.title && c.url).toBeTruthy();
    }
  });
});

describe('layerGains', () => {
  const rpms = [900, 2000, 4000];
  it('keeps the loudness constant at every rpm', () => {
    for (let rpm = 500; rpm < 8000; rpm += 50) expect(layerGains(rpms, rpm).reduce((s, g) => s + g * g, 0)).toBeCloseTo(1);
  });
  it('uses the lowest loop below its rpm and the highest above', () => {
    expect(layerGains(rpms, 600)).toEqual([1, 0, 0]);
    expect(layerGains(rpms, 7000)).toEqual([0, 0, 1]);
    expect(layerGains(rpms, 2000)[1]).toBeCloseTo(1);
  });
});
