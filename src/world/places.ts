import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityId } from '../config';
import type { Placement } from '../engine/instancing';
import type { Mirrored } from '../engine/rayField';
import { makeRng } from '../util';
import { CATHEDRAL, placeCathedral } from './cathedral';
import type { CollisionWorld } from './collision';
import { type Building, type CityMap, inBounds, pointInArea } from './osmLoader';
import { box, cyl, GLOW, part } from './propModels';
import { ball, chamfered, fluted, sculpted, squared, tube, turned } from './props/shapes';
import { fixtureGeometry } from './facade/furniture';
import { buildBeach, oceanCycleTrack, prepareBeach, spanishLane } from './miamiBeach';
import { buildDowntown, prepareDowntown } from './miamiDowntown';
import type { Board } from './shops';
import { buildSofia, prepareSofia, sofiaScenery } from './sofia';
import { landAt as groundAt } from './terrain';

/**
 * Well-known squares of Varna, drawn after openly licensed photos: only facts are taken from the
 * photos, such as sizes, counts and colours. Positions are metres east and south of the map's centre.
 */
export type PlaceProp = 'pottedPalm' | 'flowerBox' | 'parasol' | 'straw' | 'lounger' | 'table';
export interface Places {
  /** Fixed geometry in the prop material's format, in world coordinates. */
  parts: THREE.BufferGeometry[];
  /** Large landmarks, in full for close by and plain for further off. */
  swaps: { at: [number, number]; full: THREE.BufferGeometry[]; plain: THREE.BufferGeometry[] }[];
  props: Record<PlaceProp, Placement[]>;
  /** Houses with a model of their own, for the small map and for mirrors. */
  houses: Mirrored[];
  /** Street lamps, which get their posts with the others. */
  lamps: Placement[];
  /** Names on walls and gates; each needs a marker in the map's list of shops. */
  signs: Board[];
}

type Spot = [number, number];

/** The two colonnades of the Sea Garden's entrance, from the gate outwards. */
const COLONNADES: Spot[][] = [
  [[310, 37.7], [303.1, 41.7], [297.3, 43.6], [294.5, 44.1], [291.6, 44], [287.2, 42]],
  [[321.2, 26.6], [323.9, 22.3], [325.2, 17.8], [326.4, 13.3], [326.4, 8], [325.5, 5], [324.3, 2.7]],
];
/** The middle of the paved square in front of them. */
const GATE_SQUARE: Spot = [298, 14];

const ALLEY = [309, 26, 322, 36, 335, 45.5, 352, 57, 372, 71];

/** The paved ground before the department store, which the map leaves blank. */
const STORE_SQUARE = [-437, 96, -454, 89, -402, 74, -387, 90, -371, 89, -354, 87, -343, 86, -329, 107, -340, 113, -366, 111, -371, 121, -390, 129];

/** Open squares, where no trees or lamps are made up. */
const OPEN: Partial<Record<CityId, [x: number, z: number, r: number][]>> = {
  varna: [[298, 14, 27]],
  // The gardens that lead to the rink, the rink itself, and the plaza round the glass cube.
  nyc: [[126, -290, 27], [150, -279, 13], [168, -270, 13], [186, -260, 13], [204, -250, 13], [592, -867, 13], [577, -876, 12],
    // The viaduct over 42nd Street.
    [197, 428, 9], [190, 440, 9], [183, 452, 9], [176, 464, 9], [172, 471, 9], [204, 415, 8]],
};
export const isOpen = (id: CityId, x: number, z: number) => !!OPEN[id]?.some(([a, b, r]) => Math.hypot(x - a, z - b) < r);

/** Dense old woods, with the views that are kept free through them. */
export const GROVES: Partial<Record<CityId, { x: number; z: number; r: number; tries: number; view(x: number, z: number): boolean }[]>> = {
  // Behind the colonnades, on both sides of the central alley.
  varna: [{ x: 385, z: 60, r: 125, tries: 420, view: (x, z) => Math.abs((x - 316) * 0.55 - (z - 32) * 0.835) < 11 || Math.hypot(x - GATE_SQUARE[0], z - GATE_SQUARE[1]) < 33 }],
};

/** Signs that no shop in the map data has. */
export const HOTEL_NAME = 'ХОТЕЛ ЧЕРНО МОРЦЕ';

export const cycleTrack = (id: CityId) => (id === 'miami-beach' ? oceanCycleTrack() : undefined);

/** Ground outside the district that a landmark needs for itself. */
export const isScenery = (id: CityId, x: number, z: number) => id === 'sofia' && sofiaScenery(x, z);

/** Take out buildings that are something else in reality, and name the hotel. Runs before anything is built. */
export function clearPlaces(map: Pick<CityMap, 'box' | 'buildings' | 'details' | 'plazas' | 'roads'>, id: CityId) {
  if (id === 'sofia') prepareSofia(map);
  if (id === 'miami-beach') prepareBeach(map);
  if (id === 'miami') prepareDowntown(map);
  if (id !== 'varna') return;
  const hotel = map.details.shops.find((s) => s.trade === 'hotel' && Math.hypot(s.x - 116, s.z + 94) < 40);
  if (hotel) Object.assign(hotel, { x: HOTEL_DOOR[0], z: HOTEL_DOOR[1], name: HOTEL_NAME, back: '#23303f', letters: '#f0d58a' });
  // The broad way behind the gate, which the map draws as a footpath.
  if (inBounds(map.box, ALLEY[0], ALLEY[1]) && !map.details.paths.some((p) => p.pts === ALLEY)) map.details.paths.push({ pts: ALLEY, width: 17, steps: false });
  if (inBounds(map.box, STORE_SQUARE[0], STORE_SQUARE[1]) && !map.plazas.some((p) => p.rings[0] === STORE_SQUARE)) map.plazas.push({ rings: [STORE_SQUARE] });
  const walls = COLONNADES.map((c) => c[2]);
  // The cathedral has a model of its own; its many parts in the map data do not fit together.
  const church = (b: Building) => Math.hypot(b.rings[0][0] - CATHEDRAL.x, b.rings[0][1] - CATHEDRAL.z) < CATHEDRAL.r;
  map.buildings = map.buildings.filter((b) => !walls.some(([x, z]) => pointInArea(x, z, b)) && !church(b));
}

/** Along the beach stand low bars and restaurants, whatever height the map data guesses. Runs once the portraits are given out. */
export function lowerBeachBars(map: Pick<CityMap, 'buildings' | 'beaches'>, id: CityId): number {
  if (id === 'miami-beach') return spanishLane(map);
  if (id !== 'varna') return 0;
  let n = 0;
  for (const b of map.buildings) {
    const r = b.rings[0];
    if (b.base > 1 || b.portrait || b.height > 22) continue;
    const near = (x: number, z: number) => map.beaches.some((a) => pointInArea(x, z, a));
    let sand = 0;
    for (let i = 0; i < r.length; i += 2) if ([[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9], [22, 0], [15, 15]].some(([x, z]) => near(r[i] + x, r[i + 1] + z))) sand++;
    if (sand * 7 < r.length) continue;
    n++;
    b.height = 4.4;
    b.roof = undefined;
    b.portrait = { at: [r[0], r[1]], style: n % 4 ? 'old' : 'timber', wall: ['#f3f0e8', '#eef0ee', '#efe4cd'][n % 3], ground: ['oldArchWhite', 'oldArchWhite', 'glass'], shops: true, balcony: null, roof: '#d8d2c4', beach: true };
  }
  return n;
}

export function buildPlaces(id: CityId, map: Pick<CityMap, 'box' | 'buildings' | 'beaches' | 'water' | 'roads' | 'graph' | 'terrain' | 'details'>, world: CollisionWorld): Places {
  const out: Places = { parts: [], swaps: [], props: { pottedPalm: [], flowerBox: [], parasol: [], straw: [], lounger: [], table: [] }, houses: [], lamps: [], signs: [] };
  if (id === 'miami-beach') buildBeach(map, out, world);
  if (id === 'miami') buildDowntown(map, out, world);
  if (id === 'sofia') buildSofia(out, map, world);
  if (id === 'varna') {
    const here = (x: number, z: number) => inBounds(map.box, x, z);
    for (const line of COLONNADES) if (here(...line[0])) colonnade(line, out, world);
    const at = (x: number, z: number) => map.buildings.find((b) => b.base < 1 && !b.guest && pointInArea(x, z, b));
    const base = at(130, -90), tower = at(95, -110), hall = at(297, -60), store = at(-405, 122);
    if (base) hotelBase(base, out, world);
    if (tower) hotelCrown(tower, out);
    if (hall) festivalHall(hall, at(320, -45), out);
    if (store) storeFront(store, out);
    if (here(CATHEDRAL.x, CATHEDRAL.z)) {
      const full: THREE.BufferGeometry[] = [], plain: THREE.BufferGeometry[] = [];
      out.houses.push(placeCathedral(groundAt, full, world));
      placeCathedral(groundAt, plain, null, true);
      out.swaps.push({ at: [CATHEDRAL.x, CATHEDRAL.z], full, plain });
    }
    if (here(337, 47)) flowerBed(out, world);
    if (here(-124.5, 67.5)) fisherman(out, world);
    beach(map, out);
  }
  return out;
}

/** Landmarks that are seen from far across the city. */
export function farPlaces(id: CityId, map: Pick<CityMap, 'box'>): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  if (id === 'varna' && inBounds(map.box, CATHEDRAL.x, CATHEDRAL.z)) placeCathedral(groundAt, parts, null, true);
  return parts;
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

/** Tall fluted columns with tops of white rings on a common pedestal: one beside the gate, two at the far end of each colonnade. */
function ringedColumns(count: 1 | 2): THREE.BufferGeometry[] {
  const w = count === 2 ? 4.2 : 2.1;
  const g = [part(chamfered(w + 0.35, 0.5, 2.45, 0.08), SHADOW), part(box(w, 2.5, 2.1, 0, 1.75, 0), STONE), part(chamfered(w + 0.1, 0.12, 2.2, 0.06, 0.5), STONE), ...[[w + 0.14, 2.24, 2.9], [w + 0.35, 2.45, 3.02]].map(([a, b, y]) => part(chamfered(a, y > 3 ? 0.28 : 0.13, b, 0.05, y), PALE)), part(chamfered(w - 0.5, 0.05, 1.7, 0.03).rotateX(Math.PI / 2).translate(0, 1.75, 1.05), PALE)];
  for (const x of count === 2 ? [-1.05, 1.05] : [0]) {
    g.push(part(turned([[0.98, 3.3], [0.98, 3.4], [0.93, 3.46], [0.84, 3.48], [0.88, 3.56], [0.8, 3.62]], 20).translate(x, 0, 0), PALE), part(fluted(0.78, 0.68, 7.1, 3.6).translate(x, 0, 0), STONE));
    for (let i = 0; i < 3; i++) g.push(part(turned([[0.68, 0], [0.84, 0.03], [0.87, 0.07], [0.84, 0.12], [0.6, 0.15]], 20).translate(x, 10.7 + i * 0.48, 0), PALE), part(cyl(0.6, 0.6, 0.34, x, 10.84 + i * 0.48, 0, 14), STONE));
    g.push(part(cyl(0.6, 0.25, 0.4, x, 12.14, 0, 14), PALE));
  }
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
    put([part(box(len, 0.42, 1.5, 0, 2.95, 0), STONE), part(box(len, 0.06, 1.58, 0, 3.02, 0), PALE), part(box(len, 0.08, 1.66, 0, 3.18, 0), STONE), part(box(len, 0.1, 1.8, 0, 3.26, 0), PALE)], x, base, z, yaw);
  }
  const posts = Math.round(total / 3.6);
  for (let i = 0; i <= posts; i++) {
    const p = along(line, (total * i) / posts), yaw = Math.atan2(-p.dz, p.dx), y = groundAt(p.x, p.z);
    const h = base + 2.74 - y;
    put([part(box(0.72, h + 0.3, 0.72, 0, h / 2 - 0.15, 0), STONE), part(squared([[0.49, -0.3], [0.49, 0.2], [0.44, 0.26], [0.44, 0.32], [0.38, 0.4]]), SHADOW), part(squared([[0.37, h - 0.34], [0.41, h - 0.3], [0.41, h - 0.24], [0.37, h - 0.22], [0.37, h - 0.12], [0.49, h - 0.02], [0.49, h + 0.01]]), PALE)], p.x, y, p.z, yaw);
    world.addBox({ x: p.x, z: p.z, yaw, hl: 0.4, hw: 0.4 });
  }
  // Towards the square, whichever way the line runs.
  const front = (p: { x: number; z: number; dx: number; dz: number }): Spot => {
    const s = Math.sign(-p.dz * (GATE_SQUARE[0] - p.x) + p.dx * (GATE_SQUARE[1] - p.z)) || 1;
    return [-p.dz * s, p.dx * s];
  };
  const [ux, uz] = [line[0][0] - line[1][0], line[0][1] - line[1][1]], l = Math.hypot(ux, uz);
  const gate = { x: line[0][0] + (ux / l) * 1.5, z: line[0][1] + (uz / l) * 1.5 };
  const pylon = (count: 1 | 2, x: number, z: number, yaw: number) => {
    put(ringedColumns(count), x, groundAt(x, z), z, yaw);
    world.addBox({ x, z, yaw, hl: 1.2, hw: count === 2 ? 2.2 : 1.2 });
  };
  pylon(1, gate.x, gate.z, Math.atan2(-uz, ux));
  const last = along(line, total);
  pylon(2, last.x + last.dx * 2.3, last.z + last.dz * 2.3, Math.atan2(-last.dz, last.dx));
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

export interface Front { len: number; mid: Spot; ux: number; uz: number; nx: number; nz: number; put(g: THREE.BufferGeometry, color: string, k?: number, metal?: number): void }
/** The straight fronts of a building. Things are put before a wall with local +z pointing away from it, `k` metres along it. */
export function fronts(b: Building, out: Places, shortest: number): Front[] {
  const r = b.rings[0], list: Front[] = [];
  let area = 0;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    area += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  const s = Math.sign(area);
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    const len = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]);
    if (len < shortest) continue;
    const ux = (r[j] - r[i]) / len, uz = (r[j + 1] - r[i + 1]) / len, nx = uz * s, nz = -ux * s;
    const yaw = Math.atan2(nx, nz), mid: Spot = [(r[i] + r[j]) / 2, (r[i + 1] + r[j + 1]) / 2];
    const flip = Math.cos(yaw) * ux - Math.sin(yaw) * uz;
    list.push({ len, mid, ux, uz, nx, nz, put: (g, color, k = 0, metal = 0) => out.parts.push(part(g, color, 0, metal).rotateY(yaw).translate(mid[0] + ux * k * flip, 0, mid[1] + uz * k * flip)) });
  }
  return list;
}

const CONCRETE = '#c3c1b8', GOLD = '#b3a263';
/** The hotel's entrance, on the front along Slivnitsa. */
const HOTEL_DOOR: Spot = [102, -128.7];

/** Low wide base of the hotel: a deep concrete roof edge on curved brackets, a parapet halfway up and a flat golden canopy over the door. */
function hotelBase(b: Building, out: Places, world: CollisionWorld) {
  const top = b.y + b.height;
  for (const { len, mid, ux, uz, nx, nz, put } of fronts(b, out, 2.5)) {
    const yaw = Math.atan2(nx, nz);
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

/** Dark top floor of the hotel tower behind a row of concrete teeth. */
function hotelCrown(b: Building, out: Places) {
  const top = b.y + b.height;
  for (const { len, put } of fronts(b, out, 4)) {
    put(box(len, 2.6, 0.3, 0, top - 0.6, 0.2), '#3b3936');
    const n = Math.max(2, Math.round(len / 3.4));
    for (let k = 0; k < n; k++) put(box((len / n) * 0.72, 1.9, 1.5, len * ((k + 0.5) / n - 0.5), top + 0.35, 0.85), CONCRETE);
    put(box(len + 1, 0.3, 1.7, 0, top + 1.42, 0.7), '#d2d0c8');
  }
}

const BROWN = '#8d7b6d';
/** The big hall of the festival complex: brown panels that lean outwards in facets under a wide, flat, green roof. */
function festivalHall(b: Building, low: Building | undefined, out: Places) {
  const r = b.rings[0];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
    z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rx = (x1 - x0) / 2 + 0.6, rz = (z1 - z0) / 2 + 0.6;
  // The low part in front has a deep brown roof edge.
  if (low) for (const { len, put } of fronts(low, out, 6)) {
    put(box(len + 3, 1.5, 0.4, 0, low.y + low.height + 0.1, 2.3), BROWN);
    put(box(len + 2.8, 0.3, 2.4, 0, low.y + low.height - 0.55, 1.1), '#5d5048');
  }
  const FACETS = 12, foot = 7.4, high = b.height + 0.6, lean = 2.6;
  for (let i = 0; i < FACETS; i++) {
    const a = ((i + 0.5) / FACETS) * 2 * Math.PI, step = Math.PI / FACETS;
    const nx = Math.cos(a) / rx, nz = Math.sin(a) / rz, l = Math.hypot(nx, nz);
    const yaw = Math.atan2(nx / l, nz / l);
    const w = 2 * Math.hypot(rx * Math.sin(a), rz * Math.cos(a)) * Math.sin(step);
    const h = high - foot, tilt = Math.atan2(lean, h), face = Math.hypot(lean, h);
    const [mx, mz] = [cx + rx * Math.cos(a) * Math.cos(step), cz + rz * Math.sin(a) * Math.cos(step)];
    const put = (g: THREE.BufferGeometry, color: string) => out.parts.push(part(g.rotateX(tilt).rotateY(yaw).translate(mx + (nx / l) * lean * 0.5, b.y + (foot + high) / 2, mz + (nz / l) * lean * 0.5), color));
    // Dark joints behind, panels in front of them.
    put(box(w + 0.9, face, 0.5, 0, 0, 0.1), '#4a413a');
    const cols = 4, rows = 7;
    for (let c = 0; c < cols; c++) for (let q = 0; q < rows; q++) put(box((w * 0.94) / cols - 0.07, face / rows - 0.07, 0.12, w * 0.94 * ((c + 0.5) / cols - 0.5), face * ((q + 0.5) / rows - 0.5), 0.42), (c * 5 + q * 3 + i) % 4 ? BROWN : '#827062');
  }
  const roof = new THREE.SphereGeometry(1, 28, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  out.parts.push(part(roof.scale(rx + lean - 0.4, 2.6, rz + lean - 0.4).translate(cx, b.y + high - 0.2, cz), '#8a9a86'));
}

/** Department store of the 1970s: round concrete tiles above a dark band, with a strip of small red-framed windows. */
function storeFront(b: Building, out: Places) {
  const top = b.y + b.height, from = b.y + 6.4;
  for (const { len, put } of fronts(b, out, 5)) {
    put(box(len + 0.4, 0.4, 0.7, 0, b.y + 4.35, 0.35), '#c22f28');
    put(box(len + 0.2, 1.7, 0.3, 0, b.y + 5.45, 0.16), '#2b2a29');
    put(box(len + 0.3, 0.3, 0.6, 0, top + 0.1, 0.2), '#55585a');
    const nx = Math.round(len / 1.05), ny = 6;
    const w = len / nx, h = (top - from) / ny;
    // Swirls of raised concrete on the dark band.
    for (let i = 1; i < nx; i += 3) put(new THREE.TorusGeometry(0.5, 0.09, 4, 12, 4.7).rotateZ(i * 1.3).translate((i + 0.5) * w - len / 2, b.y + 5.45, 0.33), '#383634');
    const strip = (i: number) => i >= nx * 0.18 && i < nx * 0.94 && len > 9;
    for (let i = 0; i < nx; i++)
      for (let k = 0; k < ny; k++) {
        const x = (i + 0.5) * w - len / 2, y = from + (k + 0.5) * h;
        if (k === ny - 2 && strip(i)) {
          put(box(w * 0.92, h * 1.25, 0.34, x, y, 0.2), '#c22f28');
          put(box(w * 0.62, h * 0.95, 0.06, x, y, 0.4), '#1f2325', 0, 2);
          continue;
        }
        const tile = new THREE.CylinderGeometry(0.62, 0.95, 0.24, 8).rotateX(Math.PI / 2).toNonIndexed();
        tile.computeVertexNormals();
        put(tile.scale(w * 0.52, h * 0.52, 1).translate(x, y, 0.18), (i + k) % 2 ? '#c3c6c7' : '#cfd1d1');
      }
  }
}

/** Beds of flowers in a low stone rim inside the garden, with a palm and a pillar of flowers. */
function flowerBed(out: Places, world: CollisionWorld) {
  const rng = makeRng(8);
  const [x, z] = [337, 47], y = groundAt(x, z);
  const put = (g: THREE.BufferGeometry, color: string) => out.parts.push(part(g.translate(x, y, z), color));
  put(cyl(4.4, 4.4, 1.0, 0, -0.55, 0, 28), '#c9c2b2');
  put(cyl(4.05, 3.9, 0.12, 0, 0.45, 0, 24), '#4d6b34');
  for (let i = 0; i < 260; i++) {
    const a = rng() * 6.283, d = Math.sqrt(rng()) * 3.8;
    put(new THREE.OctahedronGeometry(0.11).translate(Math.cos(a) * d, 0.62, Math.sin(a) * d), d > 2.7 ? '#e6bf2f' : d > 1.6 ? '#cf3d38' : '#f1ece2');
  }
  put(cyl(0.75, 0.6, 2.9, 2.2, 0.4, 1, 10), '#3f5c2c');
  for (let i = 0; i < 150; i++) {
    const a = rng() * 6.283, h = rng();
    put(new THREE.OctahedronGeometry(0.1).translate(2.2 + Math.cos(a) * (0.79 - h * 0.15), 0.6 + h * 2.6, 1 + Math.sin(a) * (0.79 - h * 0.15)), i % 4 ? '#c2283a' : '#e8899a');
  }
  out.props.pottedPalm.push({ x: x - 0.8, y: 0.45, z: z - 0.6, yaw: 1, sx: 1.3, sy: 1.3 });
  world.addPost(x, z, 4.4);
}

/** A bronze man in a cap and a long coat who holds something up. A simple figure, not the real statue's likeness. */
function fisherman(out: Places, world: CollisionWorld) {
  const [x, z] = [-124.5, 67.5], y = groundAt(x, z), BRONZE = '#5b4a37';
  for (const g of [
    sculpted([[0.34, 0.33, 0.27, 0, 0, 0.07], [0.6, 0.29, 0.24, 0, 0, 0.06], [0.95, 0.24, 0.19, 0, 0, 0.03], [1.2, 0.25, 0.18], [1.42, 0.25, 0.16], [1.53, 0.19, 0.13], [1.6, 0.08, 0.08]], 16, 6),
    sculpted([[1.58, 0.06, 0.07, 0, 0.01], [1.65, 0.085, 0.1, 0, 0.03], [1.74, 0.098, 0.115, 0, 0.02], [1.82, 0.1, 0.115, 0, 0.01], [1.9, 0.06, 0.07], [1.92, 0.001, 0.001]], 12), turned([[0.125, 1.82], [0.15, 1.87], [0.13, 1.92], [0, 1.95]], 12),
    new THREE.CylinderGeometry(0.13, 0.13, 0.02, 10, 1, false, -Math.PI / 2, Math.PI).translate(0, 1.83, 0.07), ball(0.022, 0, 1.73, 0.15, 5, 4), ball(0.085, 0, 1.64, 0.1, 8, 5),
    ...[-1, 1].flatMap((s) => [tube([[s * 0.13, 0.45, 0], [s * 0.14, 0.22, 0.01], [s * 0.14, 0.06, 0]], [0.1, 0.085, 0.09], 8), ball(0.095, s * 0.14, 0.055, 0.1, 8, 5), ball(0.09, s * 0.22, 1.44, 0, 8, 6), tube([[s * 0.22, 1.44, 0], [s * 0.3, 1.25, 0.2], [s * 0.14, 1.62, 0.44]], [0.085, 0.07, 0.045], 8, 4), ball(0.055, s * 0.13, 1.65, 0.45, 7, 5)]),
    // His catch: body and tail.
    sculpted([[-0.26, 0.012, 0.01], [-0.16, 0.06, 0.03], [0, 0.085, 0.045], [0.14, 0.06, 0.035], [0.24, 0.02, 0.014], [0.34, 0.09, 0.008]], 10).rotateZ(Math.PI / 2).translate(0, 1.7, 0.47),
  ]) out.parts.push(part(g, BRONZE, GLOW.bronze).rotateY(2.4).translate(x, y, z));
  out.parts.push(part(chamfered(0.95, 0.12, 0.8, 0.03), SHADOW).rotateY(2.4).translate(x, y - 0.06, z));
  world.addPost(x, z, 0.33);
}

/** Rows of parasols by the water, of straw or of canvas with loungers, and coloured ones before the bars. */
function beach(map: Pick<CityMap, 'buildings' | 'beaches' | 'water'>, out: Places) {
  const sea = (x: number, z: number, d: number) => [0, 1, 2, 3, 4, 5, 6, 7].some((k) => map.water.some((w) => pointInArea(x + Math.cos(k * 0.785) * d, z + Math.sin(k * 0.785) * d, w)));
  const built = (x: number, z: number) => map.buildings.some((b) => b.base < 1 && [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([a, c]) => pointInArea(x + a, z + c, b)));
  const white = new THREE.Color('#ece6d8');
  for (const a of map.beaches) {
    const r = a.rings[0];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
      z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
    }
    // The shore runs from south-west to north-east here, and the rows with it.
    for (let u = -900; u < 900; u += 5)
      for (let v = -900; v < 900; v += 5) {
        const x = (x0 + x1) / 2 + u * 0.55 + v * 0.835, z = (z0 + z1) / 2 - u * 0.835 + v * 0.55;
        if (x < x0 || x > x1 || z < z0 || z > z1 || !pointInArea(x, z, a) || sea(x, z, 7) || !sea(x, z, 24) || built(x, z)) continue;
        // Some stretches have straw ones, others canvas with loungers.
        if (Math.floor((u + 900) / 60) % 2) {
          out.props.straw.push({ x, y: 0, z, yaw: u + v, sx: 1, sy: 1 });
          continue;
        }
        out.props.parasol.push({ x, y: 0, z, yaw: 0.58, sx: 0.8, sy: 0.85, color: white });
        for (const s of [-1, 1]) out.props.lounger.push({ x: x + 0.55 * s * 1.1, y: 0, z: z - 0.835 * s * 1.1, yaw: 0.99, sx: 1, sy: 1 });
      }
  }
  const colors = ['#3f9fc4', '#2f7d4c', '#e2b93b', '#ece6d8'].map((c) => new THREE.Color(c));
  let n = 0;
  for (const b of map.buildings) {
    if (!b.portrait?.beach || b.guest) continue;
    n++;
    for (const { len, mid, ux, uz, nx, nz } of fronts(b, out, 6))
      for (let k = 2 - len / 2; k < len / 2 - 1.5; k += 3.9)
        for (const d of [3.6, 7.6]) {
          const x = mid[0] + ux * k + nx * d, z = mid[1] + uz * k + nz * d;
          if (!map.beaches.some((q) => pointInArea(x, z, q)) || built(x, z) || sea(x, z, 9)) continue;
          out.props.parasol.push({ x, y: 0, z, yaw: Math.atan2(nx, nz), sx: 1.15, sy: 1, color: colors[n % colors.length] });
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

/** Round parasol of straw on a wooden pole. */
function straw(): THREE.BufferGeometry {
  const rng = makeRng(12);
  const top = new THREE.CylinderGeometry(0.06, 1.45, 0.6, 22, 1, true).toNonIndexed();
  const p = top.getAttribute('position');
  // A ragged rim.
  const drop = Array.from({ length: 22 }, () => rng() * 0.1);
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) p.setY(i, p.getY(i) - drop[Math.round(((Math.atan2(p.getX(i), p.getZ(i)) / 6.2832 + 1) % 1) * 22) % 22]);
  top.computeVertexNormals();
  return mergeGeometries([part(cyl(0.055, 0.045, 2.5, 0, 0, 0, 7), '#7a6245'), part(top.translate(0, 2.42, 0), '#a08a62'), part(new THREE.CircleGeometry(1.4, 18).rotateX(Math.PI / 2).translate(0, 2.13, 0), '#6b5a3e'), part(cyl(0.12, 0.03, 0.25, 0, 2.66, 0, 8), '#8d7750')]);
}

/** Sunbed with its back raised. */
function lounger(): THREE.BufferGeometry {
  return mergeGeometries([part(box(0.62, 0.07, 1.3, 0, 0.34, 0.2), '#e9e6de'), part(new THREE.BoxGeometry(0.62, 0.07, 0.75).rotateX(0.55).translate(0, 0.52, -0.72), '#e9e6de'), ...[[-0.26, 0.75], [0.26, 0.75], [-0.26, -0.4], [0.26, -0.4]].map(([x, z]) => part(box(0.05, 0.34, 0.05, x, 0.17, z), '#cfcbc0'))]);
}

export const placeProps: Record<PlaceProp, () => THREE.BufferGeometry> = { pottedPalm, flowerBox, parasol, straw, lounger, table: fixtureGeometry.terrace };
