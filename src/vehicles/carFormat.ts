import * as THREE from 'three';
import type { CarBody, CarConfig } from '../config';
import { buildCar, SURF } from './carBuilder';
import bulwarkUrl from './models/bulwark.glb?url';
import nordaUrl from './models/norda.glb?url';
import trafficUrl from './models/traffic.glb?url';
import ventoUrl from './models/vento.glb?url';

/** Panels that can come off. Keep these lists in step with scripts/cars/carlib.py. */
export const PARTS = ['body', 'hood', 'bumperF', 'fenderFL', 'fenderFR', 'doorL', 'doorR', 'quarterL', 'quarterR', 'hatch', 'bumperR', 'mirrorL', 'mirrorR', 'roof'] as const;
export type PartId = (typeof PARTS)[number];
/** Panes and lamps that can break. */
export const ZONES = ['none', 'windshield', 'winL', 'winR', 'sideL', 'sideR', 'rear', 'headL', 'headR', 'tailL', 'tailR', 'screen'] as const;
export type ZoneId = (typeof ZONES)[number];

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
  /** The model has a cabin behind its windows, so the glass can be clear. */
  interior: boolean;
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

function finish(m: Omit<CarModel, 'parts' | 'zones' | 'headlights'>): CarModel {
  const zones = boxes([m.body, m.glass], 'z', ZONES.length);
  const lamp = (id: ZoneId) => {
    const b = zones[ZONES.indexOf(id)];
    return new THREE.Vector3(b.center.x, b.center.y, b.center.z + b.half.z);
  };
  return { ...m, zones, parts: boxes([m.body, m.glass], 'x', PARTS.length), headlights: [lamp('headL'), lamp('headR')] };
}

// ---- modelled cars ------------------------------------------------------------------------------

async function openGlb(url: string) {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  /** A mesh of the file as plain floats, because dents move the vertices later. */
  const geo = (name: string) => {
    const mesh = gltf.scene.getObjectByName(name) as THREE.Mesh;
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
  return { geo, hubs: gltf.scene.userData.hubs };
}

async function loadModel(url: string): Promise<CarModel> {
  const { geo, hubs: at } = await openGlb(url);
  const hubs = (at as number[][]).map((h) => new THREE.Vector3(...h));
  return finish({ body: geo('car'), glass: geo('glass'), wheel: geo('wheel'), caliper: geo('caliper'), hubs, interior: true });
}

// ---- cars built from a description --------------------------------------------------------------

/** Which panel and pane a triangle of a generated car belongs to, from its centre and facing. */
function sortTriangle(b: CarBody, surf: number, c: THREE.Vector3, n: THREE.Vector3): [PartId, ZoneId] {
  const L = b.length / 2, hw = b.width / 2;
  const S = c.x > 0 ? 'L' : 'R';
  const side = Math.abs(c.x);
  if (surf === SURF.glass) {
    if (n.z > 0.4 && c.z > b.roof.z1 - 0.1) return ['body', 'windshield'];
    if (n.z < -0.4) return ['body', 'rear'];
    return ['body', S === 'L' ? 'winL' : 'winR'];
  }
  const z: ZoneId = surf === SURF.head ? `head${S}` : surf === SURF.tail ? `tail${S}` : 'none';
  if (side > hw - 0.06 && c.y > b.belt.y - 0.06 && Math.abs(c.z - b.belt.z1 + 0.36) < 0.14) return [`mirror${S}`, z];
  if (c.z > L - 0.34 || (z !== 'none' && c.z > 0)) return ['bumperF', z];
  if (c.z < -L + 0.3) return ['bumperR', z];
  if (surf === SURF.trim && side < hw * 0.9) return ['body', z];
  if (c.z > b.belt.z1 - 0.1) return [side > hw * 0.66 ? `fenderF${S}` : 'hood', z];
  if (c.z < b.belt.z0) return [side > hw * 0.7 ? `quarter${S}` : 'hatch', z];
  if (c.y > b.belt.y + 0.03 || side < hw * 0.75) return ['body', z];
  const front = Math.min(b.wheelbase / 2 + 0.04 - b.wheelRadius - 0.115, b.belt.z1 - 0.15);
  if (c.z > front) return [`fenderF${S}`, z];
  const back = Math.max(-b.wheelbase / 2 + 0.04 + (b.wheelRadius + 0.055) * 0.72, front - 1.35);
  return [c.z > back ? `door${S}` : `quarter${S}`, z];
}

/** Give a plain triangle soup its `aInfo`. */
function tag(g: THREE.BufferGeometry, surf: number, sort?: (c: THREE.Vector3, n: THREE.Vector3) => [PartId, ZoneId]) {
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const info = new Uint8Array(pos.count * 4);
  const c = new THREE.Vector3(), n = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    c.set(0, 0, 0);
    n.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      c.add(v.fromBufferAttribute(pos, i + k));
      n.add(v.fromBufferAttribute(nor, i + k));
    }
    const [p, z] = sort ? sort(c.divideScalar(3), n.normalize()) : (['body', 'none'] as const);
    for (let k = 0; k < 3; k++) info.set([PARTS.indexOf(p), surf, ZONES.indexOf(z), 235], (i + k) * 4);
  }
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  return g;
}

function merge(list: THREE.BufferGeometry[]) {
  const out = new THREE.BufferGeometry();
  const n = list.reduce((s, g) => s + g.getAttribute('position').count, 0);
  for (const [k, size, T] of [['position', 3, Float32Array], ['normal', 3, Float32Array], ['aInfo', 4, Uint8Array]] as const) {
    const a = new T(n * size);
    let at = 0;
    for (const g of list) {
      const src = g.getAttribute(k).array as Float32Array;
      a.set(src, at);
      at += src.length;
    }
    out.setAttribute(k, new THREE.BufferAttribute(a, size));
  }
  for (const g of list) g.dispose();
  return out;
}

export function modelFromBody(b: CarBody): CarModel {
  const parts = buildCar(b, 1);
  const body: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [];
  for (const k of Object.keys(parts.soup.parts) as (keyof typeof SURF)[]) {
    const s = SURF[k];
    (k === 'glass' ? glass : body).push(tag(parts.soup.merged(k)!, s, (c, n) => sortTriangle(b, s, c, n)));
  }
  const { tyre, rim, disc } = parts.wheel;
  return finish({
    body: merge(body), glass: merge(glass), wheel: merge([tag(tyre, SURF.tyre), tag(rim, SURF.rim), tag(disc, SURF.disc)]),
    caliper: merge([tag(parts.caliper, SURF.caliper)]), hubs: parts.hubs, interior: false,
  });
}

const FILES: Record<string, string> = { norda: nordaUrl, bulwark: bulwarkUrl, vento: ventoUrl };
const cache = new Map<string, Promise<CarModel>>();

/** Models are kept for the whole visit; players and the garage copy what they change. */
export function getCarModel(cfg: CarConfig): Promise<CarModel> {
  let m = cache.get(cfg.id);
  if (!m) {
    m = FILES[cfg.id] ? loadModel(FILES[cfg.id]) : Promise.resolve(modelFromBody(cfg.body));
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
export type StreetModels = Record<'norda' | 'bulwark', StreetModel>;
let street: Promise<StreetModels> | null = null;

export function getStreetModels(): Promise<StreetModels> {
  street ??= openGlb(trafficUrl).then(({ geo, hubs }) => {
    const one = (id: keyof StreetModels): StreetModel => ({ body: geo(id), wheel: geo(`${id}-wheel`), hubs: (hubs[id] as number[][]).map((h) => new THREE.Vector3(...h)) });
    return { norda: one('norda'), bulwark: one('bulwark') };
  });
  street.catch(() => (street = null));
  return street;
}
