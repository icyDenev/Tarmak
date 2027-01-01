import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { ContactPatches } from '../src/engine/contactPatches';
import { SURF } from '../src/vehicles/carBuilder';
import { PARTS, ZONES } from '../src/vehicles/carFormat';
import { Fleet, KINDS } from '../src/vehicles/fleet';
import { streetModels } from '../src/vehicles/streetFormat';
import { parseModel } from './parseModel';

async function open(name: string) {
  const gltf = await parseModel(name);
  const geo = (id: string) => (gltf.scene.getObjectByName(id) as THREE.Mesh).geometry;
  return { gltf, geo, credit: gltf.asset.copyright ?? '' };
}
const used = (g: THREE.BufferGeometry, channel: 'getX' | 'getY' | 'getZ') => {
  const info = g.getAttribute('_info') as THREE.BufferAttribute;
  return new Set(Array.from({ length: info.count }, (_, i) => info[channel](i)));
};

describe('modelled cars', () => {
  it.each(['vento', 'norda', 'bulwark', 'pip', 'massif'])('%s has every panel, pane and lamp the damage model breaks', async (id) => {
    const { geo, gltf, credit } = await open(id);
    const parts = used(geo('car'), 'getX');
    // Lamps are cut out of the bodywork when a model is loaded.
    expect(PARTS.filter((p, i) => !p.startsWith('lamp') && !parts.has(i))).toEqual([]);
    const zones = new Set([...used(geo('car'), 'getZ'), ...used(geo('glass'), 'getZ')]);
    expect(ZONES.filter((z, i) => z !== 'screen' && !zones.has(i))).toEqual([]);
    expect(gltf.scene.userData.hubs).toHaveLength(4);
    expect(credit).toMatch(/CC BY/);
    expect(geo('car').index!.count / 3).toBeLessThan(80000);
  });

  it.each(['vento', 'norda', 'bulwark', 'pip', 'massif'])('%s has lighter versions over the same corners', async (id) => {
    const { geo } = await open(id);
    const most = { medium: 70000, low: 35000 };
    for (const level of ['medium', 'low'] as const) {
      const size = (name: string) => geo(`${name}-${level}`).index!.count / 3;
      expect(size('car') + size('glass') + 4 * (size('wheel') + size('caliper'))).toBeLessThan(most[level]);
      for (const name of ['car', 'glass', 'wheel', 'caliper']) {
        const g = geo(`${name}-${level}`), full = geo(name);
        expect(g.getAttribute('position').count).toBe(full.getAttribute('position').count);
        // No panel, lamp or pane got lost on the way.
        const left = (q: THREE.BufferGeometry, channel: 'getX' | 'getZ') => new Set(Array.from(q.index!.array, (i) => (q.getAttribute('_info') as THREE.BufferAttribute)[channel](i)));
        for (const channel of ['getX', 'getZ'] as const) expect(left(g, channel)).toEqual(left(full, channel));
      }
    }
  });
});

describe('cars of other drivers', () => {
  const load = async () => streetModels((await open('traffic')).gltf.scene);

  it('have lamps, windows and paint in every shape, and credit their makers', async () => {
    const { geo, credit } = await open('traffic');
    expect(credit).toMatch(/CC BY-SA 4\.0/);
    for (const id of ['norda', 'bulwark', 'pip', 'massif', 'classic', 'camper']) for (const shape of [0, 1, 2]) {
      const surf = used(geo(`${id}-${shape}`), 'getX');
      for (const s of ['paint', 'glass', 'head', 'tail'] as const) expect(surf.has(SURF[s])).toBe(true);
    }
  });

  it('stay within the triangles of each setting, however many there are', async () => {
    const models = await load();
    const patches = { mesh: new THREE.Object3D(), begin() {}, add() {}, end() {}, dispose() {} } as unknown as ContactPatches;
    for (const [triangles, from] of [[24e3, [7, 30]], [85e3, [15, 52]], [205e3, [26, 85]]] as [number, [number, number]][]) {
      const fleet = new Fleet(models, patches, { triangles, from }, false);
      expect(fleet.triangles[0]).toBeLessThan(11000);
      expect(fleet.triangles[1]).toBeLessThan(2900);
      expect(fleet.triangles[2]).toBeLessThan(900);
      const shown = (cars: number, gap: number, frames = 3) => {
        for (let frame = 0; frame < frames; frame++) {
          fleet.begin(null, 0, 0);
          for (let i = 0; i < cars; i++) fleet.add({ model: KINDS[i % KINDS.length], x: 0, z: 3 + i * gap, h: 0, yaw: 0, pitch: 0, roll: 0, paint: new THREE.Color(), brake: 0, lamps: 0, spin: 0, phase: 0, dents: [0, 0, 0, 0], size: 1 });
          fleet.end();
        }
        const views = fleet.group.children.slice(0, 3) as THREE.InstancedMesh[];
        return { copies: views.map((m) => m.count), sum: views.reduce((n, m, i) => n + m.count * fleet.triangles[i], 0) };
      };
      // A jam around the camera, and a street with parked cars.
      for (const [cars, gap] of [[24, 0.5], [24, 3]]) {
        const { copies, sum } = shown(cars, gap);
        expect(sum).toBeLessThanOrEqual(triangles);
        // Nobody is left out.
        expect(copies.reduce((a, b) => a + b)).toBeGreaterThanOrEqual(cars);
      }
      // The closest car has the finest shape where there is room for it. After a jam it comes back slowly.
      expect(shown(1, 1, 200).copies).toEqual([1, 0, 0]);
      fleet.dispose();
    }
  });
});
