import * as THREE from 'three';
import trafficUrl from './models/traffic.glb?url';

/** The cars of other drivers and the police: solid bodies with their glass, from close by to far away, and one wheel for close by. */
export interface StreetModel {
  bodies: [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  wheel: THREE.BufferGeometry;
  hubs: THREE.Vector3[];
}
const IDS = ['norda', 'bulwark', 'pip', 'massif', 'classic', 'camper'] as const;
export type StreetModels = Record<(typeof IDS)[number], StreetModel>;

/** Every vertex as plain floats: `position`, `normal`, and `aInfo` with the surface code and the ambient occlusion. */
export function streetModels(scene: THREE.Object3D): StreetModels {
  scene.updateMatrixWorld(true);
  const geo = (name: string) => {
    const mesh = scene.getObjectByName(name) as THREE.Mesh;
    const src = mesh.geometry, out = new THREE.BufferGeometry();
    const plain = (from: string, size: number) => {
      const a = src.getAttribute(from), f = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) f[i * size + k] = a.getComponent(i, k);
      return new THREE.BufferAttribute(f, size);
    };
    out.setAttribute('position', plain('position', 3));
    out.setAttribute('normal', plain('normal', 3));
    out.setAttribute('aInfo', plain('_info', 2));
    out.setIndex(src.index);
    return out.applyMatrix4(mesh.matrixWorld);
  };
  const hubs = scene.userData.hubs as Record<string, number[][]>;
  return Object.fromEntries(IDS.map((id) => [id, { bodies: [0, 1, 2].map((i) => geo(`${id}-${i}`)), wheel: geo(`${id}-wheel`), hubs: hubs[id].map((h) => new THREE.Vector3(...h)) }])) as unknown as StreetModels;
}

let street: Promise<StreetModels> | null = null;
export function getStreetModels(): Promise<StreetModels> {
  street ??= (async () => {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
    return streetModels((await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(trafficUrl)).scene);
  })();
  street.catch(() => (street = null));
  return street;
}
