import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { parseCity } from '../src/world/osmLoader';
import { HeightGrid, groundAt, groundPose, parseTerrain, useTerrain, type Terrain } from '../src/world/terrain';
import { isRegion, openWhole } from './openMap';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/world/cities/${name}`, import.meta.url), 'utf8'));

/** A plane that climbs one metre in ten towards +x, on a 10 m grid. */
const ramp = (): Terrain => {
  const grid = new HeightGrid(100, 10, null);
  for (let j = 0; j < grid.n; j++) for (let i = 0; i < grid.n; i++) grid.v[j * grid.n + i] = i;
  return { grid, far: grid, flat: false };
};

describe('terrain', () => {
  it('reads heights and slopes between grid points', () => {
    const { grid } = ramp();
    expect(grid.at(-100, 0)).toBeCloseTo(0);
    expect(grid.at(3, 47)).toBeCloseTo(10.3);
    expect(grid.at(999, 0)).toBeCloseTo(20);
    const s = grid.slope(12, -8, { x: 0, z: 0 });
    expect(s.x).toBeCloseTo(0.1);
    expect(s.z).toBeCloseTo(0);
  });
  it('tips a car up a hill', () => {
    useTerrain(ramp());
    const q = new THREE.Quaternion();
    expect(groundPose(20, 0, Math.PI / 2, 2, 1, q)).toBeCloseTo(12);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    expect(forward.y / forward.x).toBeCloseTo(0.1);
    const across = groundPose(20, 0, 0, 2, 1, q);
    expect(across).toBeCloseTo(12);
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(q).y).toBeCloseTo(0);
  });
});

describe.each(CITIES.map((c) => c.id).filter((id) => !isRegion(id)))('ground of %s', (id) => {
  const file = read(`${id}.terrain.json`);
  const map = parseCity(read(`${id}.geojson`), parseTerrain(file));
  it('covers the district and names its source', () => {
    expect(file.attribution).toMatch(/Geological Survey|GEDTM30/);
    expect(file.heights).toHaveLength(map.terrain.grid.n ** 2);
    expect((map.terrain.grid.n - 1) * file.step).toBeCloseTo(map.half * 2);
  });
  it('has streets a car can climb', () => {
    useTerrain(map.terrain);
    for (const r of map.roads) {
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        const [ax, az, bx, bz] = r.pts.slice(i, i + 4);
        const len = Math.hypot(bx - ax, bz - az);
        if (len > 25) expect(Math.abs(groundAt(bx, bz) - groundAt(ax, az)) / len).toBeLessThan(0.18);
      }
    }
  });
});

it('keeps the climb from the Varna shore to the centre', async () => {
  useTerrain((await openWhole('varna')).map.terrain);
  expect(groundAt(0, 0) - groundAt(500, 600)).toBeGreaterThan(20);
});
