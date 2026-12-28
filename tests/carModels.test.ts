import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SURF } from '../src/vehicles/carBuilder';
import { PARTS, ZONES } from '../src/vehicles/carFormat';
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

  it('keeps the cars of other drivers light', async () => {
    const { geo, credit } = await open('traffic');
    expect(credit).toMatch(/CC BY-SA 4\.0/);
    for (const id of ['norda', 'bulwark', 'pip', 'massif', 'classic', 'camper']) {
      expect(geo(id).index!.count / 3 + (geo(`${id}-wheel`).index!.count / 3) * 4).toBeLessThan(5000);
      const surf = used(geo(id), 'getX');
      for (const s of ['paint', 'glass', 'head', 'tail'] as const) expect(surf.has(SURF[s])).toBe(true);
    }
  });
});
