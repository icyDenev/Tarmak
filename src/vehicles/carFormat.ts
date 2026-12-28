import * as THREE from 'three';
import type { CarConfig } from '../config';
import bulwarkUrl from './models/bulwark.glb?url';
import massifUrl from './models/massif.glb?url';
import nordaUrl from './models/norda.glb?url';
import pipUrl from './models/pip.glb?url';
import trafficUrl from './models/traffic.glb?url';
import ventoUrl from './models/vento.glb?url';
import { PARTS, ZONES, type PartId, type ZoneId } from './surfaces';

export { PARTS, ZONES, type PartId, type ZoneId };

export interface PartBox {
  center: THREE.Vector3;
  half: THREE.Vector3;
}

/**
 * A car as the game draws it. Every vertex carries `aInfo`: panel, surface, zone and ambient occlusion,
 * so one draw call can show the whole car with any of its panels loose or gone.
 * Space: x to the car's left, y up, z forward, ground at y = 0.
 */
export interface CarModel {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  /** One wheel at the origin, outer face at +x. */
  wheel: THREE.BufferGeometry;
  caliper: THREE.BufferGeometry;
  /** Wheel centres: front left, front right, rear left, rear right. */
  hubs: THREE.Vector3[];
  headlights: THREE.Vector3[];
  parts: PartBox[];
  zones: PartBox[];
  /** Pictures on a player's own car, one per layer. */
  skin?: THREE.DataArrayTexture;
  /** Size of each wheel compared with `wheel`, where they differ. */
  wheelScale?: THREE.Vector3[];
}

function boxes(geos: THREE.BufferGeometry[], channel: 'x' | 'z', count: number): PartBox[] {
  const lo = Array.from({ length: count }, () => new THREE.Vector3(1e9, 1e9, 1e9));
  const hi = Array.from({ length: count }, () => new THREE.Vector3(-1e9, -1e9, -1e9));
  const v = new THREE.Vector3();
  for (const g of geos) {
    const pos = g.getAttribute('position'), info = g.getAttribute('aInfo');
    for (let i = 0; i < pos.count; i++) {
      const k = channel === 'x' ? info.getX(i) : info.getZ(i);
      v.fromBufferAttribute(pos, i);
      lo[k].min(v);
      hi[k].max(v);
    }
  }
  return lo.map((a, i) => (a.x > hi[i].x ? { center: new THREE.Vector3(), half: new THREE.Vector3() } : { center: a.clone().add(hi[i]).multiplyScalar(0.5), half: hi[i].clone().sub(a).multiplyScalar(0.5) }));
}

/** `lamps` says where the light comes from on a car without lamps of its own. */
export function finish(m: Omit<CarModel, 'parts' | 'zones' | 'headlights'>, lamps?: THREE.Vector3[]): CarModel {
  const zones = boxes([m.body, m.glass], 'z', ZONES.length);
  const lamp = (id: ZoneId) => {
    const b = zones[ZONES.indexOf(id)];
    return new THREE.Vector3(b.center.x, b.center.y, b.center.z + b.half.z);
  };
  return { ...m, zones, parts: boxes([m.body, m.glass], 'x', PARTS.length), headlights: lamps ?? [lamp('headL'), lamp('headR')] };
}

// ---- modelled cars ------------------------------------------------------------------------------

async function openGlb(url: string): Promise<THREE.Object3D> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return (await loader.loadAsync(url)).scene;
}

function reader(scene: THREE.Object3D) {
  /** A mesh of the file as plain floats, because dents move the vertices later. */
  const geo = (name: string) => {
    const mesh = scene.getObjectByName(name) as THREE.Mesh;
    mesh.updateMatrixWorld();
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal']) {
      const a = src.getAttribute(k);
      const f = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) f.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
      g.setAttribute(k, new THREE.BufferAttribute(f, 3));
    }
    const t = src.getAttribute('_info');
    const info = new Uint8Array(t.count * 4);
    for (let i = 0; i < t.count; i++) info.set([t.getX(i), t.getY(i), t.getZ(i), t.getW(i)], i * 4);
    g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
    g.setIndex(src.index);
    g.applyMatrix4(mesh.matrixWorld);
    return g;
  };
  return { geo, hubs: scene.userData.hubs };
}

export function modelFromScene(scene: THREE.Object3D): CarModel {
  const { geo, hubs: at } = reader(scene);
  const hubs = (at as number[][]).map((h) => new THREE.Vector3(...h));
  return finish({ body: geo('car'), glass: geo('glass'), wheel: geo('wheel'), caliper: geo('caliper'), hubs });
}

const FILES: Record<string, string> = { norda: nordaUrl, bulwark: bulwarkUrl, vento: ventoUrl, pip: pipUrl, massif: massifUrl };
const cache = new Map<string, Promise<CarModel>>();

/** Forget a model, because its car was changed or thrown away. */
export function dropCarModel(id: string) {
  cache.delete(id);
}

/** Models are kept for the whole visit; players and the garage copy what they change. */
export function getCarModel(cfg: CarConfig): Promise<CarModel> {
  let m = cache.get(cfg.id);
  if (!m) {
    m = cfg.load ? cfg.load() : openGlb(FILES[cfg.id]).then(modelFromScene);
    m.catch(() => cache.delete(cfg.id));
    cache.set(cfg.id, m);
  }
  return m;
}

/** Light versions of the modelled cars, for other drivers and the police: solid body with glass, and one wheel. */
export interface StreetModel {
  body: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  hubs: THREE.Vector3[];
}
export type StreetModels = Record<'norda' | 'bulwark' | 'pip' | 'massif' | 'classic' | 'camper', StreetModel>;
let street: Promise<StreetModels> | null = null;

export function getStreetModels(): Promise<StreetModels> {
  street ??= openGlb(trafficUrl).then((scene) => {
    const { geo, hubs } = reader(scene);
    const one = (id: keyof StreetModels): StreetModel => ({ body: geo(id), wheel: geo(`${id}-wheel`), hubs: (hubs[id] as number[][]).map((h) => new THREE.Vector3(...h)) });
    return { norda: one('norda'), bulwark: one('bulwark'), pip: one('pip'), massif: one('massif'), classic: one('classic'), camper: one('camper') };
  });
  street.catch(() => (street = null));
  return street;
}
