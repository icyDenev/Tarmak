import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { SURF } from '../src/vehicles/carBuilder';
import { PARTS, ZONES } from '../src/vehicles/carFormat';

async function open(name: string) {
  const file = readFileSync(new URL(`../src/vehicles/models/${name}.glb`, import.meta.url));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  const geo = (id: string) => (gltf.scene.getObjectByName(id) as THREE.Mesh).geometry;
  return { gltf, geo, credit: gltf.asset.copyright ?? '' };
}
const used = (g: THREE.BufferGeometry, channel: 'getX' | 'getY' | 'getZ') => {
  const info = g.getAttribute('_info') as THREE.BufferAttribute;
  return new Set(Array.from({ length: info.count }, (_, i) => info[channel](i)));
};

describe('modelled cars', () => {
  it.each(['vento', 'norda', 'bulwark'])('%s has every panel, pane and lamp the damage model breaks', async (id) => {
    const { geo, gltf, credit } = await open(id);
    const parts = used(geo('car'), 'getX');
    expect(PARTS.filter((_, i) => !parts.has(i))).toEqual([]);
    const zones = new Set([...used(geo('car'), 'getZ'), ...used(geo('glass'), 'getZ')]);
    expect(ZONES.filter((z, i) => z !== 'screen' && !zones.has(i))).toEqual([]);
    expect(gltf.scene.userData.hubs).toHaveLength(4);
    expect(credit).toMatch(/CC BY/);
    expect(geo('car').index!.count / 3).toBeLessThan(80000);
  });

  it('keeps the cars of other drivers light', async () => {
    const { geo, credit } = await open('traffic');
    expect(credit).toMatch(/CC BY-SA 4\.0/);
    for (const id of ['norda', 'bulwark']) {
      expect(geo(id).index!.count / 3 + (geo(`${id}-wheel`).index!.count / 3) * 4).toBeLessThan(5000);
      const surf = used(geo(id), 'getX');
      for (const s of ['paint', 'glass', 'head', 'tail'] as const) expect(surf.has(SURF[s])).toBe(true);
    }
  });
});
