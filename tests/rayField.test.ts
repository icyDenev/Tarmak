import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAP, CROWNS, LAYERS, RAY_REACH, RayField, type RayScene, SPAN, TEXEL, TILE } from '../src/engine/rayField';
import { type Building, parseCity, pointInArea } from '../src/world/osmLoader';

const box = (x0: number, z0: number, x1: number, z1: number, height: number, base = 0): Building => ({ rings: [[x0, z0, x1, z0, x1, z1, x0, z1]], y: 0, height, base });
const scene = (buildings: Building[], rest: Partial<RayScene> = {}): RayScene => ({ houses: buildings, greens: [], trees: [], lamps: [], lampHead: () => ({ y: 6, reach: 1 }), ...rest });

/** A copy of the texture, put together from the finished tiles as the graphics card does it. */
function reader(f: RayField) {
  const all = new Float32Array(SPAN * SPAN * 4 * LAYERS);
  const at = new THREE.Vector3();
  return {
    fill(x: number, z: number) {
      let tiles = 0;
      for (let done = f.step(x, z, at); done !== null; done = f.step(x, z, at)) {
        if (!done) continue;
        tiles++;
        for (let l = 0; l < LAYERS; l++) for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE * 4; i++)
          all[((l * SPAN + at.y + j) * SPAN + at.x) * 4 + i] = THREE.DataUtils.fromHalfFloat(f.data[(l * TILE + j) * TILE * 4 + i]);
      }
      return tiles;
    },
    /** What a ray reads at this place, and the middle of the texel. */
    get(x: number, z: number, layer: number) {
      const i = Math.floor(x / TEXEL), j = Math.floor(z / TEXEL);
      const o = ((layer * SPAN + (j & (SPAN - 1))) * SPAN + (i & (SPAN - 1))) * 4;
      return { v: [...all.subarray(o, o + 4)], x: (i + 0.5) * TEXEL, z: (j + 0.5) * TEXEL };
    },
  };
}
const toRing = (b: Building, x: number, z: number) => Math.min(...b.rings.flatMap((r) => r.flatMap((_, i) => {
  if (i % 2) return [];
  const j = (i + 2) % r.length, dx = r[j] - r[i], dz = r[j + 1] - r[i + 1];
  const t = Math.max(0, Math.min(1, ((x - r[i]) * dx + (z - r[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
  return [Math.hypot(x - r[i] - dx * t, z - r[i + 1] - dz * t)];
})));

describe('the map that rays run through', () => {
  it('knows the distance to every wall of a real district', () => {
    const map = parseCity(JSON.parse(readFileSync(new URL('../src/world/cities/sofia.geojson', import.meta.url), 'utf8')));
    const r = reader(new RayField(scene(map.buildings)));
    const [cx, cz] = [-6, 144];
    expect(r.fill(cx, cz)).toBe(64);
    const close = map.buildings.filter((b) => Math.hypot(b.rings[0][0] - cx, b.rings[0][1] - cz) < RAY_REACH + 250);
    const ground = close.filter((b) => b.base < 1);
    for (let n = 0; n < 250; n++) {
      const a = n * 2.39996, d = Math.sqrt(n / 250) * RAY_REACH;
      const { v, x, z } = r.get(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0);
      const home = ground.some((b) => pointInArea(x, z, b));
      expect(v[0] < 0, `${x} ${z}`).toBe(home);
      const near = Math.min(CAP, ...(home ? close : ground).map((b) => toRing(b, x, z)));
      expect(Math.abs(Math.abs(v[0]) - near), `${x} ${z}`).toBeLessThan(0.08);
    }
  }, 20000);
  it('lets the tower count where it stands on a base, and leaves out what can be driven under', () => {
    const r = reader(new RayField(scene([box(0, 0, 40, 40, 10), box(10, 10, 30, 30, 60, 10), box(60, 0, 80, 40, 20, 5)])));
    r.fill(0, 0);
    expect(r.get(20, 20, 1).v[0]).toBe(60);
    expect(r.get(4, 4, 1).v[0]).toBe(10);
    expect(r.get(4, 4, 0).v[0]).toBeLessThan(0);
    expect(r.get(70, 20, 0).v[0]).toBeGreaterThan(20);
  });
  it('points to the nearest tree and lamp, and forgets those that have fallen', () => {
    const tree = { x: 5, y: 2, z: -7, yaw: 0, sx: 1.2, sy: 1.1, down: false }, lamp = { x: -10, y: 1, z: 3, yaw: 0, sx: 1, sy: 1, down: false };
    const f = new RayField(scene([], { trees: [{ item: tree, kind: 'conifer' }], lamps: [lamp] }));
    const r = reader(f);
    r.fill(0, 0);
    const t = r.get(8, -2, 3);
    expect(t.x + t.v[0]).toBeCloseTo(5, 1);
    expect(t.z + t.v[1]).toBeCloseTo(-7, 1);
    expect(t.v[2]).toBeCloseTo(24 + 1.2, 1);
    expect(r.get(8, -2, 0).v[1]).toBeCloseTo(Math.hypot(t.v[0], t.v[1]) - CROWNS.conifer[1] * 1.2, 1);
    const l = r.get(-2, 2, 4);
    expect([l.x + l.v[0], l.v[2], l.v[3]].map((n) => Math.round(n * 10) / 10)).toEqual([-9, 7, 2]);
    tree.down = lamp.down = true;
    f.spoil(tree.x, tree.z);
    f.spoil(lamp.x, lamp.z);
    expect(r.fill(0, 0)).toBeGreaterThan(0);
    expect(r.get(8, -2, 0).v[1]).toBe(CAP);
    expect(r.get(-2, 2, 0).v[2]).toBe(CAP);
  });
  it('follows parts of the city that come and go', () => {
    const f = new RayField(), r = reader(f);
    const [here, there] = [scene([box(-20, -20, 0, 0, 12)]), scene([box(-90, -70, -60, -40, 30)])];
    f.put(here);
    f.put(there);
    r.fill(0, 0);
    expect(r.get(-10, -10, 0).v[0]).toBeLessThan(0);
    expect(r.get(-75, -55, 1).v[0]).toBe(30);
    f.out(there);
    expect(r.fill(0, 0)).toBeGreaterThan(0);
    expect(r.get(-75, -55, 0).v[0]).toBe(CAP);
    expect(r.get(-10, -10, 0).v[0]).toBeLessThan(0);
  });
  it('makes only the tiles that come into reach as the car drives on, and keeps the height of the tallest', () => {
    const f = new RayField(scene([box(300, 0, 320, 20, 90), box(-20, 0, 0, 20, 12)]));
    const r = reader(f);
    r.fill(0, 0);
    expect(f.top).toBe(12);
    expect(r.fill(10, 0)).toBe(0);
    expect(r.fill(48, 0)).toBe(8);
    r.fill(250, 0);
    expect(f.top).toBe(90);
    expect(r.get(310, 10, 0).v[0]).toBeLessThan(0);
  });
});
