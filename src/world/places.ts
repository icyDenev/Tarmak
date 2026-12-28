import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityId } from '../config';
import type { Placement } from '../engine/instancing';
import { makeRng } from '../util';
import type { CollisionWorld } from './collision';
import { type Building, type CityMap, pointInArea } from './osmLoader';
import { box, cyl, part } from './propModels';
import { groundAt } from './terrain';

/**
 * Well-known squares of Varna, drawn after openly licensed photos: only facts are taken from the
 * photos, such as sizes, counts and colours. Positions are metres east and south of the map's centre.
 */
export type PlaceProp = 'pottedPalm' | 'flowerBox' | 'parasol';
export interface Places {
  /** Fixed geometry in the prop material's format, in world coordinates. */
  parts: THREE.BufferGeometry[];
  props: Record<PlaceProp, Placement[]>;
  /** Street lamps, which get their posts with the others. */
  lamps: Placement[];
}

type Spot = [number, number];

/** The two colonnades of the Sea Garden's entrance, from the gate outwards. */
const COLONNADES: Spot[][] = [
  [[310, 37.7], [303.1, 41.7], [297.3, 43.6], [294.5, 44.1], [291.6, 44], [287.2, 42]],
  [[321.2, 26.6], [323.9, 22.3], [325.2, 17.8], [326.4, 13.3], [326.4, 8], [325.5, 5], [324.3, 2.7]],
];
/** The middle of the paved square in front of them. */
const GATE_SQUARE: Spot = [298, 14];

/** Open squares, where no trees or lamps are made up. */
const OPEN: [x: number, z: number, r: number][] = [[298, 14, 27]];
export const isOpen = (id: CityId, x: number, z: number) => id === 'varna' && OPEN.some(([a, b, r]) => Math.hypot(x - a, z - b) < r);

/** Dense old woods, with the views that are kept free through them. */
export const GROVES: Partial<Record<CityId, { x: number; z: number; r: number; tries: number; view(x: number, z: number): boolean }[]>> = {
  // Behind the colonnades, on both sides of the central alley.
  varna: [{ x: 385, z: 60, r: 125, tries: 420, view: (x, z) => Math.abs((x - 316) * 0.55 - (z - 32) * 0.835) < 8 || Math.hypot(x - GATE_SQUARE[0], z - GATE_SQUARE[1]) < 33 }],
};

/** Take out buildings that are something else in reality, and name the hotel. Runs before anything is built. */
export function clearPlaces(map: Pick<CityMap, 'buildings' | 'details'>, id: CityId) {
  if (id !== 'varna') return;
  const hotel = map.details.shops.find((s) => s.trade === 'hotel' && Math.hypot(s.x - 116, s.z + 94) < 40);
  if (hotel) Object.assign(hotel, { x: HOTEL_DOOR[0], z: HOTEL_DOOR[1], name: 'ХОТЕЛ ЧЕРНО МОРЦЕ', back: '#23303f', letters: '#f0d58a' });
  const walls = COLONNADES.map((c) => c[2]);
  map.buildings = map.buildings.filter((b) => !walls.some(([x, z]) => pointInArea(x, z, b)));
}

/** Along the beach stand low bars and restaurants, whatever height the map data guesses. Runs once the portraits are given out. */
export function lowerBeachBars(map: Pick<CityMap, 'buildings' | 'beaches'>, id: CityId): number {
  if (id !== 'varna') return 0;
  let n = 0;
  for (const b of map.buildings) {
    const r = b.rings[0];
    if (b.base > 1 || b.portrait || b.height > 22) continue;
    const near = (x: number, z: number) => map.beaches.some((a) => pointInArea(x, z, a));
    let sand = 0;
    for (let i = 0; i < r.length; i += 2) if ([[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9], [22, 0], [15, 15]].some(([x, z]) => near(r[i] + x, r[i + 1] + z))) sand++;
    if (sand * 4 < r.length) continue;
    n++;
    b.height = 4.4;
    b.roof = undefined;
    b.portrait = { at: [r[0], r[1]], style: n % 3 ? 'new' : 'timber', wall: ['#ece8dd', '#e3d9c4', '#d5c3a5'][n % 3], ground: ['groundWindow', 'glass', 'glass'], shops: true, balcony: null, roof: '#d8d2c4' };
  }
  return n;
}

export function buildPlaces(id: CityId, map: Pick<CityMap, 'buildings'>, world: CollisionWorld): Places {
  const out: Places = { parts: [], props: { pottedPalm: [], flowerBox: [], parasol: [] }, lamps: [] };
  if (id === 'varna') {
    for (const line of COLONNADES) colonnade(line, out, world);
    const base = map.buildings.find((b) => b.base < 1 && pointInArea(130, -90, b));
    if (base) hotelBase(base, out, world);
  }
  return out;
}

const STONE = '#ddd8ca', PALE = '#ebe7dc', SHADOW = '#b9b3a4';

/** A point at a distance along a line, and the direction there. */
function along(line: Spot[], d: number): { x: number; z: number; dx: number; dz: number } {
  for (let i = 0; ; i++) {
    const [[ax, az], [bx, bz]] = [line[i], line[i + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (d <= len || i === line.length - 2) return { x: ax + ((bx - ax) * d) / len, z: az + ((bz - az) * d) / len, dx: (bx - ax) / len, dz: (bz - az) / len };
    d -= len;
  }
}
const lengthOf = (line: Spot[]) => line.slice(1).reduce((s, [x, z], i) => s + Math.hypot(x - line[i][0], z - line[i][1]), 0);

/** Shaft with flutes that catch the light. */
function fluted(foot: number, top: number, h: number, y: number, flutes = 14): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(top, foot, h, flutes * 2, 1, true);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (i % (flutes * 2 + 1) % 2) p.setXYZ(i, p.getX(i) * 0.86, p.getY(i), p.getZ(i) * 0.86);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat.translate(0, y + h / 2, 0);
}

/** Tall column beside the gate: a pedestal, a fluted shaft and a top of white rings. */
function gateColumn(): THREE.BufferGeometry[] {
  const g = [part(box(1.9, 0.5, 1.9, 0, 0.25, 0), SHADOW), part(box(1.6, 2.5, 1.6, 0, 1.75, 0), STONE), part(box(1.9, 0.3, 1.9, 0, 3.15, 0), PALE), part(fluted(0.66, 0.58, 7.2, 3.3), STONE)];
  for (let i = 0; i < 4; i++) g.push(part(cyl(0.72, 0.72, 0.14, 0, 10.5 + i * 0.42, 0, 18), PALE), part(cyl(0.5, 0.5, 0.28, 0, 10.64 + i * 0.42, 0, 14), STONE));
  g.push(part(cyl(0.5, 0.3, 0.35, 0, 12.2, 0, 14), PALE));
  return g;
}

/** Slender column with a flared head that carries a flat slab. */
function flaredColumn(): THREE.BufferGeometry[] {
  const head = new THREE.CylinderGeometry(1.35, 0.52, 0.9, 4, 1).rotateY(Math.PI / 4).toNonIndexed();
  head.computeVertexNormals();
  return [part(box(1.25, 0.5, 1.25, 0, 0.25, 0), SHADOW), part(fluted(0.56, 0.46, 8, 0.5, 10), STONE), part(head.translate(0, 8.95, 0), PALE), part(box(2.1, 0.3, 2.1, 0, 9.55, 0), PALE)];
}

function colonnade(line: Spot[], out: Places, world: CollisionWorld) {
  const total = lengthOf(line);
  let base = -Infinity;
  for (let d = 0; d <= total; d += 2) {
    const p = along(line, d);
    base = Math.max(base, groundAt(p.x, p.z));
  }
  const put = (g: THREE.BufferGeometry[], x: number, y: number, z: number, yaw: number) => {
    for (const q of g) out.parts.push(q.rotateY(yaw).translate(x, y, z));
  };
  // The beam follows the curve in short straight pieces.
  const pieces = Math.ceil(total / 2.6);
  for (let i = 0; i < pieces; i++) {
    const a = along(line, (total * i) / pieces), b = along(line, (total * (i + 1)) / pieces);
    const yaw = Math.atan2(-(b.z - a.z), b.x - a.x), len = Math.hypot(b.x - a.x, b.z - a.z) + 0.12;
    const [x, z] = [(a.x + b.x) / 2, (a.z + b.z) / 2];
    put([part(box(len, 0.42, 1.5, 0, 2.95, 0), STONE), part(box(len, 0.12, 1.75, 0, 3.22, 0), PALE)], x, base, z, yaw);
  }
  const posts = Math.round(total / 3.6);
  for (let i = 0; i <= posts; i++) {
    const p = along(line, (total * i) / posts), yaw = Math.atan2(-p.dz, p.dx), y = groundAt(p.x, p.z);
    const h = base + 2.74 - y;
    put([part(box(0.72, h + 0.3, 0.72, 0, h / 2 - 0.15, 0), STONE), part(box(0.95, 0.24, 0.95, 0, 0.12, 0), SHADOW)], p.x, y, p.z, yaw);
    world.addBox({ x: p.x, z: p.z, yaw, hl: 0.4, hw: 0.4 });
  }
  // Towards the square, whichever way the line runs.
  const front = (p: { x: number; z: number; dx: number; dz: number }): Spot => {
    const s = Math.sign(-p.dz * (GATE_SQUARE[0] - p.x) + p.dx * (GATE_SQUARE[1] - p.z)) || 1;
    return [-p.dz * s, p.dx * s];
  };
  const [ux, uz] = [line[0][0] - line[1][0], line[0][1] - line[1][1]], l = Math.hypot(ux, uz);
  const gate = { x: line[0][0] + (ux / l) * 1.5, z: line[0][1] + (uz / l) * 1.5 };
  put(gateColumn(), gate.x, groundAt(gate.x, gate.z), gate.z, Math.atan2(-uz, ux));
  world.addBox({ ...gate, yaw: Math.atan2(-uz, ux), hl: 0.95, hw: 0.95 });
  for (const share of [0.36, 0.76]) {
    const p = along(line, total * share), [fx, fz] = front(p), at = { x: p.x - fx * 1.7, z: p.z - fz * 1.7 };
    put(flaredColumn(), at.x, groundAt(at.x, at.z), at.z, Math.atan2(-p.dz, p.dx));
    world.addPost(at.x, at.z, 0.65);
  }
  for (const share of [0.18, 0.52, 0.86]) {
    const p = along(line, total * share), [fx, fz] = front(p);
    out.lamps.push({ x: p.x + fx * 3, y: 0, z: p.z + fz * 3, yaw: Math.atan2(-fz, fx), sx: 1, sy: 1 });
  }
  for (const share of [0.03, 0.34, 0.66, 0.96]) {
    const p = along(line, total * share), [fx, fz] = front(p);
    out.props.pottedPalm.push({ x: p.x + fx * 2.3, y: 0, z: p.z + fz * 2.3, yaw: share * 40, sx: 1, sy: 1 });
  }
}

const CONCRETE = '#c3c1b8', GOLD = '#b3a263';
/** The hotel's entrance, on the front along Slivnitsa. */
const HOTEL_DOOR: Spot = [102, -128.7];

/** Low wide base of the hotel: a deep concrete roof edge on curved brackets, a parapet halfway up and a flat golden canopy over the door. */
function hotelBase(b: Building, out: Places, world: CollisionWorld) {
  const r = b.rings[0], top = b.y + b.height;
  let area = 0;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    area += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    const len = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]);
    if (len < 2.5) continue;
    const s = Math.sign(area), ux = (r[j] - r[i]) / len, uz = (r[j + 1] - r[i + 1]) / len, nx = uz * s, nz = -ux * s;
    const yaw = Math.atan2(nx, nz), mid: Spot = [(r[i] + r[j]) / 2, (r[i + 1] + r[j + 1]) / 2];
    // Local +z points away from the wall.
    const put = (g: THREE.BufferGeometry, color: string, k = 0, metal = 0) => {
      // Local +x runs along the wall, one way or the other.
      const d = k * (Math.cos(yaw) * ux - Math.sin(yaw) * uz);
      out.parts.push(part(g, color, 0, metal).rotateY(yaw).translate(mid[0] + ux * d, 0, mid[1] + uz * d));
    };
    put(box(len + 3.4, 1.9, 0.35, 0, top - 0.55, 2.05), CONCRETE);
    put(box(len + 3.2, 0.3, 2.2, 0, top - 1.35, 0.95), '#a9a79e');
    put(box(len + 0.4, 0.95, 0.9, 0, b.y + 4.35, 0.5), CONCRETE);
    const n = Math.max(1, Math.round(len / 5.4));
    for (let k = 0; k <= n; k++) {
      const at = len * (k / n - 0.5);
      put(box(0.42, b.height - 6.3, 0.5, at, b.y + 4.8 + (b.height - 6.3) / 2, 0.3), CONCRETE);
      // The bracket bends outwards under the roof edge.
      put(new THREE.BoxGeometry(0.42, 1.1, 0.5).rotateX(0.75).translate(at, top - 1.95, 0.62), CONCRETE);
      put(new THREE.BoxGeometry(0.42, 0.42, 1.3).translate(at, top - 1.66, 1.25), CONCRETE);
      put(box(0.5, 4, 0.35, at, b.y + 1.9, 0.22), k % 2 ? CONCRETE : '#8d2f2a');
    }
    const door = (HOTEL_DOOR[0] - mid[0]) * ux + (HOTEL_DOOR[1] - mid[1]) * uz;
    if (Math.abs((HOTEL_DOOR[0] - mid[0]) * nx + (HOTEL_DOOR[1] - mid[1]) * nz) > 1.5 || Math.abs(door) > len / 2) continue;
    put(box(15, 0.75, 7.5, 0, b.y + 5.75, 4.2), GOLD, door, 0.25);
    put(box(14.6, 0.1, 7.1, 0, b.y + 5.33, 4.2), '#e9e2c6', door);
    for (const x of [-5.6, 5.6]) put(box(0.45, 7.4, 0.45, x, b.y + 1.7, 6.6), CONCRETE, door);
    const spot = (k: number, off: number): Spot => [mid[0] + ux * k + nx * off, mid[1] + uz * k + nz * off];
    for (const x of [-5.6, 5.6]) {
      const [px, pz] = spot(door + x, 6.6);
      world.addPost(px, pz, 0.3);
    }
    // Planters with hedges and flowers along the front, open before the door.
    for (let k = -len / 2 + 2; k < len / 2 - 1; k += 4.2) {
      if (Math.abs(k - door) < 5) continue;
      const [x, z] = spot(k, 5.2);
      out.props.flowerBox.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
      world.addBox({ x, z, yaw, hl: 0.5, hw: 1.1 });
    }
  }
}

/** Date palm in a terracotta pot: arched fronds, each a row of narrow leaflets seen from both sides. */
function pottedPalm(): THREE.BufferGeometry {
  const rng = makeRng(3);
  const tris: number[] = [];
  const FRONDS = 22, LEAFLETS = 9;
  const v = (a: THREE.Vector3) => tris.push(a.x, a.y, a.z);
  for (let f = 0; f < FRONDS; f++) {
    const turn = f * 2.4, lift = 1.35 - (f / FRONDS) * 1.25, len = 2.5 + rng() * 0.4;
    const spine = (t: number) => new THREE.Vector3(Math.cos(turn) * Math.cos(lift * (1 - 0.35 * t)) * len * t, 1.95 + Math.sin(lift) * len * t - 0.85 * t * t, Math.sin(turn) * Math.cos(lift * (1 - 0.35 * t)) * len * t);
    const side = new THREE.Vector3(-Math.sin(turn), 0, Math.cos(turn));
    for (let i = 1; i <= LEAFLETS; i++) {
      const t = i / (LEAFLETS + 0.5), a = spine(t - 0.06), b = spine(t + 0.02), ahead = spine(Math.min(1, t + 0.16));
      const reach = 0.46 * Math.sin(Math.min(1, t * 0.8 + 0.25) * Math.PI) + 0.08;
      for (const s of [-1, 1]) {
        const tip = ahead.clone().addScaledVector(side, reach * s).add(new THREE.Vector3(0, 0.1 - 0.12 * t, 0));
        v(a); v(b); v(tip);
        v(b); v(a); v(tip);
      }
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
  // Lit from above whichever way a leaflet faces.
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(tris.map((_, i) => (i % 3 === 1 ? 0.8 : tris[i] * 0.25)), 3));
  return mergeGeometries([
    part(cyl(0.42, 0.6, 0.72, 0, 0, 0, 16), '#b5613c'), part(cyl(0.66, 0.66, 0.12, 0, 0.7, 0, 16), '#bd6a44'),
    part(cyl(0.3, 0.2, 1.2, 0, 0.8, 0, 9), '#6b5138'), part(leaves, '#32491f'),
  ]);
}

/** Low white box with a clipped hedge and flowers. */
function flowerBox(): THREE.BufferGeometry {
  const rng = makeRng(5);
  const g = [part(box(2.2, 0.5, 0.95, 0, 0.27, 0), '#dcd9d0'), part(box(2.3, 0.08, 1.05, 0, 0.52, 0), '#e8e5dc')];
  for (let i = 0; i < 7; i++) g.push(part(new THREE.IcosahedronGeometry(0.26 + rng() * 0.12, 0).scale(1, 0.85, 1).translate(-0.85 + i * 0.28, 0.72, (rng() - 0.5) * 0.3), i % 2 ? '#4c6b33' : '#577a3a'));
  for (let i = 0; i < 22; i++) g.push(part(new THREE.OctahedronGeometry(0.055).translate((rng() - 0.5) * 2, 0.62 + rng() * 0.12, (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 0.12)), ['#d8433b', '#e9c23c', '#f0ece4'][i % 3]));
  return mergeGeometries(g);
}

/** Square café parasol; the canvas is white and takes the colour of its copy. */
function parasol(): THREE.BufferGeometry {
  const top = new THREE.CylinderGeometry(0.08, 2.05, 0.75, 4, 1, true).rotateY(Math.PI / 4).toNonIndexed();
  top.computeVertexNormals();
  const under = new THREE.PlaneGeometry(2.88, 2.88).rotateX(Math.PI / 2).translate(0, 2.36, 0);
  return mergeGeometries([part(cyl(0.035, 0.035, 2.9, 0, 0, 0, 6), '#d9d5ca', 0, 0.5), part(box(0.6, 0.12, 0.6, 0, 0.06, 0), '#55585a'), part(top.translate(0, 2.74, 0), '#ffffff'), part(under, '#b8b2a4'), ...[0, 1, 2, 3].map((k) => part(new THREE.BoxGeometry(2.92, 0.22, 0.03).translate(0, 2.27, 1.45).rotateY((k * Math.PI) / 2), '#f2efe8'))]);
}

export const placeProps: Record<PlaceProp, () => THREE.BufferGeometry> = { pottedPalm, flowerBox, parasol };
