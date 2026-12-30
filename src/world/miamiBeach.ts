import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import type { Portrait } from './facade/portraits';
import { middle } from './facade/families';
import type { ModuleName } from './facade/modules';
import { type Building, type CityMap, pointInArea, type Shop } from './osmLoader';
import { fronts, type Front, type Places } from './places';
import { box, cyl, GLOW, part } from './propModels';
import { groundAt } from './terrain';

/**
 * Ocean Drive in Miami Beach: the art deco hotels at their real addresses, the park with its
 * lifeguard towers, and Espanola Way. Heights, storeys and colours follow written descriptions;
 * the names are inventions. Positions are metres east and south of the map's centre.
 */

type Crown = 'pylon' | 'fins' | 'bay' | 'step' | 'tower' | 'twin' | 'blade' | 'band' | 'lantern' | 'plain';
interface Hotel {
  /** A point inside the building. */
  at: [number, number];
  name?: string;
  /** Storeys with the ground floor. */
  n: number;
  wall: string;
  /** Colour of the ledges, stripes and mouldings. */
  trim: string;
  neon: string;
  crown: Crown;
  columns: ModuleName[];
  parasol?: string;
  /** The name runs down the tower, letter by letter. */
  upright?: boolean;
  /** Colours of the board behind an upright name, and of its letters. */
  board?: [string, string];
  /** The name stands over the porch instead of on the roof. */
  low?: boolean;
  /** Colour of a course above the ground floor. */
  foot?: string;
  /** Extra height of the parapet, or of the tower. */
  up?: number;
  style?: Portrait['style'];
}

const [BROW, BAND, BLOCK, PORT, PLAIN] = ['decoBrow', 'decoBand', 'decoBlock', 'decoPort', 'decoPlain'] as const;
const PINK = '#ff4f9a', BLUE = '#2f8cff', AQUA = '#27e0d0', RED = '#ff3b30', GOLD = '#ffb020', VIOLET = '#a65cff', LIME = '#6cf06a', WHITE = '#fff1dc', INKY = '#dfe9ff', EMBER = '#ff7a2a';

/** The neon colours as paint, dark enough to read on a pale wall by day. */
const INK: Record<string, string> = { [GOLD]: '#c2740c', [AQUA]: '#0e928c', [LIME]: '#2c8f3a', [WHITE]: '#7d5f35', [PINK]: '#dc2f7c', [INKY]: '#1c1c1c', [EMBER]: '#b5551c' };

const MANSION: [number, number] = [388, -224];
const HOTELS: Hotel[] = [
  // ---- 5th to 7th Street
  { at: [245, 556], name: 'THE BENTLING', n: 5, wall: '#f3ead6', trim: '#e8b98f', neon: GOLD, crown: 'step', columns: [BAND, BROW] },
  { at: [240, 531], name: 'THE FRITZEL', n: 3, wall: '#f4e6b9', trim: '#ffffff', neon: AQUA, crown: 'band', columns: [BROW, BLOCK] },
  { at: [245, 508], name: 'BARBIZOOM', n: 3, wall: '#f0d3cc', trim: '#ffffff', neon: PINK, crown: 'step', columns: [BROW, BROW, BLOCK] },
  { at: [253, 470], name: 'BEACH LARK', n: 4, wall: '#eef0ea', trim: '#8fc6c4', neon: AQUA, crown: 'twin', columns: [BAND, BROW, BROW] },
  { at: [254, 443], n: 3, wall: '#f3e3cf', trim: '#ffffff', neon: GOLD, crown: 'band', columns: [BROW] },
  { at: [268, 431], n: 3, wall: '#dcebe4', trim: '#ffffff', neon: LIME, crown: 'step', columns: [BROW, BLOCK] },
  { at: [267, 401], name: 'PARK ECCENTRIC', n: 7, wall: '#eef3f6', trim: '#6fa8d6', neon: BLUE, crown: 'twin', columns: [BAND, BLOCK], parasol: '#4f8fc4' },
  { at: [270, 385], name: 'THE IMPERIOUS', n: 3, wall: '#f5e9d8', trim: '#d98f86', neon: PINK, crown: 'step', columns: [BROW, BLOCK] },
  { at: [274, 369], name: 'THE MAJESTICK', n: 3, trim: '#ffffff', neon: AQUA, crown: 'band', columns: [BAND, BROW], wall: '#f5d596' },
  // ---- 7th to 8th
  { at: [280, 337], name: 'AVALONG HOTEL', n: 3, wall: '#f8f8f5', trim: '#2f8a74', neon: AQUA, crown: 'band', low: true, columns: [BAND], parasol: '#f4f2ea' },
  { at: [285, 314], name: 'THE BACON', neon: BLUE, n: 5, wall: '#fafaf8', trim: '#4f7fc4', crown: 'bay', columns: [BROW, BLOCK], parasol: '#2f8fb4', low: true },
  { at: [288, 296], n: 3, wall: '#e9e6f0', trim: '#ffffff', neon: VIOLET, crown: 'band', columns: [BROW] },
  { at: [291, 283], name: 'THE BALCONY', n: 3, wall: '#f4f4f1', trim: '#3f7fc0', neon: BLUE, crown: 'blade', columns: [BROW], parasol: '#2f6fb0' },
  { at: [295, 265], name: 'THE BULLYVARD', n: 3, wall: '#f4e2a9', trim: '#7d5fa8', neon: VIOLET, crown: 'step', columns: [BROW, BLOCK], parasol: '#7d5fa8' },
  { at: [297, 251], name: 'STARLESS', n: 4, crown: 'tower', columns: [BROW, BLOCK], parasol: '#d9604f', wall: '#fbe3e6', trim: '#e98aa0', neon: RED },
  { at: [301, 237], name: "DRY WILLIE'S", n: 2, wall: '#e2edf0', trim: '#ffffff', neon: VIOLET, crown: 'band', columns: [BAND], parasol: '#8a5cc0' },
  // ---- 8th to 9th
  { at: [306, 207], name: 'OLDS CAFE', n: 3, wall: '#f3eee2', trim: '#4f8a66', neon: LIME, crown: 'plain', columns: ['medWindow'], parasol: '#2f7d5a', style: 'medit' },
  { at: [305, 192], n: 3, wall: '#f0dfd9', trim: '#ffffff', neon: PINK, crown: 'step', columns: [BROW] },
  { at: [312, 176], name: 'SURE PARK', n: 3, wall: '#fbfaf6', trim: '#2f66b0', neon: BLUE, style: 'medit', crown: 'plain', columns: ['medWindow', 'medArch', 'medWindow'] },
  { at: [315, 161], name: 'THE PELICANT', n: 4, wall: '#d6efb0', trim: '#eef6d8', neon: LIME, crown: 'band', low: true, columns: [BAND], parasol: '#4f7f5c' },
  { at: [320, 139], name: 'CASA GRANOLA', n: 5, wall: '#f7ecd2', trim: '#d9a24f', neon: GOLD, crown: 'step', columns: [BAND, BROW, BROW], parasol: '#d9a24f' },
  { at: [322, 116], n: 2, wall: '#ececf2', trim: '#ffffff', neon: BLUE, crown: 'band', columns: [BROW] },
  { at: [327, 100], name: 'WALLDWARF TOWERS', n: 3, crown: 'lantern', columns: [BROW, BAND], wall: '#fbf8f2', trim: '#f0894a', neon: RED, parasol: '#f4ead8' },
  // ---- 9th to 10th
  { at: [334, 64], name: "PAPAYA'S", n: 2, wall: '#f8edb4', trim: '#e0592f', neon: RED, crown: 'step', columns: [BAND, BROW], parasol: '#e0592f', up: 1.6 },
  { at: [338, 41], name: 'THE LOCUS', n: 3, wall: '#dfeee9', trim: '#ffffff', neon: AQUA, crown: 'step', columns: [BROW, BLOCK] },
  { at: [341, 27], n: 2, wall: '#f2dfe4', trim: '#ffffff', neon: PINK, crown: 'band', columns: [BAND], parasol: '#c04f86', up: 1.4 },
  { at: [346, 3], name: 'BREADWATER', n: 4, neon: BLUE, crown: 'tower', columns: [BAND, BROW, BROW, BLOCK], upright: true, up: 3.4, parasol: '#a5cc4a', wall: '#fbfaf6', trim: '#2c4c9c', board: ['#1f3a86', '#f4f1e2'] },
  { at: [353, -33], name: 'HOTEL EDISOFF', n: 5, crown: 'plain', columns: ['medArch', 'medWindow'], style: 'medit', wall: '#fafaf7', trim: '#8fa6d8', foot: '#f6e08c', neon: RED, parasol: '#ea6a3c' },
  // ---- 10th to 11th
  { at: [380, -88], name: 'THE CLEVERLANDER', neon: AQUA, columns: [BAND, BLOCK], n: 5, wall: '#fafaf6', trim: '#f1efe6', crown: 'step', parasol: '#2fa3a0' },
  { at: [369, -108], n: 3, wall: '#f3e7d9', trim: '#e08f6a', neon: GOLD, crown: 'step', columns: [BROW, BLOCK] },
  { at: [371, -123], name: 'CONGRUOUS HOTEL', n: 3, crown: 'tower', columns: [BROW, BLOCK], wall: '#fbfbf9', trim: '#ffffff', neon: INKY, upright: true },
  { at: [373, -138], n: 3, wall: '#e2eaf2', trim: '#ffffff', neon: BLUE, crown: 'step', columns: [BROW] },
  { at: [377, -153], n: 3, wall: '#f5e3dc', trim: '#ffffff', neon: PINK, crown: 'band', columns: [BROW, BLOCK] },
  { at: [380, -168], n: 4, wall: '#e5efe2', trim: '#ffffff', neon: LIME, crown: 'step', columns: [BAND, BROW] },
  // ---- the mansion, and 11th to 13th
  { at: MANSION, n: 3, wall: '#f7f2e6', trim: '#e0d2b4', neon: WHITE, crown: 'plain', columns: ['medArch', 'medWindow', 'medWindow'], style: 'medit' },
  { at: [373, -204], n: 3, wall: '#f7f2e6', trim: '#e0d2b4', neon: WHITE, crown: 'plain', columns: ['medWindow'], style: 'medit' },
  { at: [410, -270], name: 'HOTEL VECTOR', n: 8, wall: '#f6f6f2', trim: '#ffffff', neon: EMBER, crown: 'tower', columns: [BAND], parasol: '#c93a68', upright: true, board: ['#f6f6f2', '#8a8f94'] },
  { at: [409, -317], n: 4, wall: '#f3dcd8', trim: '#ffffff', neon: PINK, crown: 'step', columns: [BROW, BLOCK] },
  { at: [407, -341], name: 'THE TIDINGS', n: 11, neon: WHITE, wall: '#f8eedd', trim: '#f3e6d0', crown: 'step', low: true, columns: [BLOCK, BROW], parasol: '#f5b52f' },
  { at: [415, -365], name: 'HOTEL COMMOTION', n: 4, wall: '#f4e6cb', trim: '#c98a5f', neon: GOLD, crown: 'plain', columns: ['medArch'], parasol: '#c98a5f', style: 'medit' },
  { at: [420, -380], n: 4, wall: '#f0efe8', trim: '#c9d7d0', neon: AQUA, crown: 'band', columns: [BROW] },
  { at: [420, -393], name: 'THE LESSLIE', n: 4, neon: GOLD, columns: [BROW, BLOCK], wall: '#fdf8e6', trim: '#f5cf3a', crown: 'bay', parasol: '#f7c62f' },
  { at: [423, -412], name: 'THE CURLYLE', n: 4, columns: [BAND, BROW, BLOCK], wall: '#fbfbfa', trim: '#eef0f2', neon: RED, crown: 'fins', parasol: '#a7a3d6' },
  { at: [440, -455], name: 'THE CARDOUGHZO', n: 4, wall: '#f5e1c8', trim: '#e3a06f', neon: BLUE, crown: 'band', columns: [BAND, BROW, BROW], parasol: '#e07b3f' },
  { at: [432, -483], name: 'THE CAVIARLIER', n: 4, wall: '#f3d9c2', trim: '#d98a4a', neon: GOLD, crown: 'twin', columns: [BROW, BLOCK] },
  // ---- 14th to 15th
  { at: [446, -589], name: 'WINTERSHAVEN', n: 5, wall: '#f4eeda', trim: '#e0a45f', neon: GOLD, crown: 'step', columns: [BAND, BROW], parasol: '#e0a45f' },
  { at: [455, -612], name: 'HOTEL IMPULSE', n: 4, wall: '#eef1f1', trim: '#7fb8c4', neon: AQUA, crown: 'tower', columns: [BAND, BROW, BLOCK] },
  { at: [453, -634], n: 3, wall: '#f0e4ee', trim: '#ffffff', neon: VIOLET, crown: 'step', columns: [BROW, BLOCK] },
  { at: [455, -650], name: 'THE PENGUINE', n: 3, wall: '#f4e3b8', trim: '#3f6f9a', neon: BLUE, crown: 'tower', columns: [BROW, BLOCK], parasol: '#3f6f9a' },
  { at: [457, -665], name: 'THE CROISSANT', n: 3, neon: GOLD, crown: 'band', columns: [BAND, BROW], wall: '#fbfaf5', trim: '#f6e6a2', low: true },
  { at: [459, -679], name: 'THE MACALPINE', n: 3, wall: '#fce6df', trim: '#f0907f', neon: AQUA, crown: 'pylon', low: true, columns: [BROW], parasol: '#f3e6d8' },
  { at: [461, -694], name: 'OCEAN PLAZZ', n: 4, crown: 'step', wall: '#eceadb', trim: '#b5c7a6', neon: LIME, low: true, columns: [BAND] },
  { at: [475, -755], n: 3, wall: '#f3e6d6', trim: '#ffffff', neon: GOLD, crown: 'step', columns: [BROW, BROW, BLOCK] },
  // ---- Collins Avenue
  { at: [316, -81], name: 'ESSENCE HOUSE', n: 4, wall: '#f4ecd6', trim: '#d9a05f', neon: AQUA, crown: 'lantern', columns: [BROW, PORT] },
  { at: [301, -333], name: 'THE MARLOON', n: 4, wall: '#eef0ef', trim: '#8fb4c9', neon: BLUE, crown: 'twin', columns: [BAND, PLAIN] },
  { at: [306, -363], name: 'THE WEBSTAR', n: 3, wall: '#f5e4e2', trim: '#ffffff', neon: PINK, crown: 'tower', columns: [BROW, BLOCK] },
  { at: [263, 187], name: 'TIFFANIQUE', n: 4, wall: '#f3f3f0', trim: '#7fa8c9', neon: BLUE, crown: 'lantern', columns: [BROW, PORT] },
];
/** What an upright sign says: the name without the word that every hotel has. */
const spelled = (h: Hotel) => h.name!.replace(/ ?(HOTEL|THE) ?/, '');
/** Heights as the wall painter divides them: a tall ground floor and even storeys. */
const high = (h: Hotel) => 3.8 + (h.n - 1) * 3.3 + 0.7 + (h.crown === 'tower' ? 0 : h.up ?? 0);

const GEORGIAN: [number, number] = [470, -730], PATROL: [number, number] = [416, -31], WOLF: [number, number] = [204, -101], CITY_HALL: [number, number] = [186, -290], HALL_TOP = 37;

export const BEACH_PORTRAITS: Portrait[] = [
  ...HOTELS.map((h): Portrait => ({
    at: h.at, style: h.style ?? 'deco', wall: h.wall, columns: h.columns, height: high(h), storeys: h.n - 1, balcony: null, roof: h.style ? '#b5613f' : '#dcd8ce',
    ground: h.style ? ['medGround'] : ['decoPorch', 'decoPorch', 'decoGround'],
    ...(h.at === MANSION && { shops: 'none' }),
  })),
  // The one Georgian house on the Drive: white, with columns through all floors.
  { at: GEORGIAN, style: 'old', wall: '#f7f6f1', columns: ['medWindow', 'oldWindowWhite'], height: 14.4, storeys: 3, balcony: null, ground: ['oldArchWhite'], roof: '#8f8c86' },
  // Beach patrol headquarters: a small white ship with portholes.
  { at: PATROL, style: 'deco', wall: '#f7f6f0', columns: [PORT, BAND, PORT], height: 7.2, storeys: 1, balcony: null, ground: ['decoGround'], roof: '#d8d4ca' },
  // Museum in a storage house of the 1920s: closed walls of pale stucco, Spanish ornament round the door.
  { at: WOLF, style: 'medit', wall: '#efe3c8', columns: [PLAIN, 'medWindow', PLAIN], height: 25, storeys: 6, balcony: null, ground: ['medGround', 'decoPlain'], roof: '#b5613f' },
  { at: CITY_HALL, style: 'stone', wall: '#ecdcb8', columns: ['oldWindowWhite'], balcony: null, height: 10.5, storeys: 1, ground: ['oldArchWhite'], roof: '#b5613f',
    add: [{ at: CITY_HALL, size: [15.6, 19], turn: 11, from: 9, to: HALL_TOP, style: 'stone', wall: '#ecdcb8', columns: ['stoneWindow'], balcony: null, roof: '#d8d4ca' }] },
];

/** Names on the beach that are no shop: letters only need a place in the sign texture. */
const FAR = 5000;
const lettering = (name: string, back: string, letters: string): Shop => ({ x: FAR, z: FAR, name, back, letters, trade: 'other' });
const WELCOME = lettering('MIAMI BEACH', '#f7f3e8', '#e8457c');
const WATCH = lettering('BEACH PATROL', '#f7f6f0', '#1f5fa8');
const WALK = lettering('ESPAÑOLA WAY', '#efe0c0', '#8a3f2a');

/** Hotel names go on the markers that the survey has, and the park gets its palms. Runs before anything is built. */
export function prepareBeach(map: Pick<CityMap, 'buildings' | 'details' | 'plazas'>) {
  const { shops, trees } = map.details;
  if (shops.includes(WELCOME)) return;
  shops.push(WELCOME, WATCH, WALK);
  for (const c of new Set(HOTELS.filter((h) => h.upright).flatMap((h) => [...spelled(h)]))) shops.push(lettering(c, '#ffffff', '#1c1c1c'));
  // The map has the lifeguards' huts as plain blocks.
  map.buildings = map.buildings.filter((b) => !TOWERS.some(([x, z]) => Math.hypot(middle(b.rings[0])[0] - x, middle(b.rings[0])[1] - z) < 9));
  for (const h of HOTELS) {
    const b = map.buildings.find((q) => q.base < 1 && pointInArea(h.at[0], h.at[1], q));
    if (!b) continue;
    const inside = shops.filter((s) => s.trade === 'hotel' && pointInArea(s.x, s.z, b));
    if (!h.name) continue;
    const door = facing(b);
    const sign = { x: door.mid[0] - 0.5, z: door.mid[1], name: h.name, back: h.wall, letters: INK[h.neon] ?? h.neon };
    if (inside[0]) Object.assign(inside[0], sign);
    else shops.push({ ...sign, trade: 'hotel' });
  }
  // Pavements reach from the kerb to the porches, and to the lawn on the other side.
  for (const [near, far] of [[-6, -25], [6, 12]]) {
    const edge = LINE.slice(0, -2);
    map.plazas.push({ rings: [[...edge.flatMap(([x, z]) => [x + near, z]), ...edge.slice().reverse().flatMap(([x, z]) => [x + far, z])]] });
  }
  // Coconut palms in rows along the park side of Ocean Drive, and loosely over the lawn.
  for (let z = -700, i = 0; z < 540; z += 9.5, i++) {
    trees.push(drive(z) + 12.5, z);
    if (i % 2) trees.push(drive(z) + 21 + (i % 5), z + 4);
    if (i % 3 === 0) trees.push(drive(z) + 37 + (i % 7) * 1.7, z + 2);
  }
}

/** Espanola Way was built as a Spanish village: every house on the lane is one. Runs once the portraits are given out. */
export function spanishLane(map: Pick<CityMap, 'buildings'>): number {
  let n = 0;
  for (const b of map.buildings) {
    const r = b.rings[0];
    let close = false;
    for (let i = 0; i < r.length; i += 2) close ||= r[i] > 28 && r[i] < 272 && Math.abs(r[i + 1] + 763) < 17;
    if (!close || b.portrait || b.base > 1 || b.height > 20) continue;
    // The hostel on the corner of Washington Avenue is pink all round.
    const wall = Math.max(...r.filter((_, i) => i % 2 === 0)) > 235 ? '#f9d2c8' : ['#f3dcb8', '#f0cdb0', '#f4e8cf', '#eec8a4', '#f2d7c4'][n % 5];
    b.portrait = { at: [r[0], r[1]], style: 'medit', wall, columns: [['medWindow', 'medDoor'], ['medArch', 'medWindow'], ['medDoor', 'medArch']][n % 3] as ModuleName[], balcony: 'iron', shops: true, roof: '#b5613f' };
    n++;
  }
  return n;
}

/** Middle of Ocean Drive at a distance south. */
const LINE: [number, number][] = [[495, -845], [497, -727], [475, -570], [456, -434], [437, -296], [413, -177], [386, -42], [360, 92], [333, 226], [307, 361], [281, 490], [271, 531], [250, 626], [227, 745], [176, 1000]];
/** The green cycle track between the road and the park. */
export const oceanCycleTrack = () => LINE.slice(1, 12).flatMap(([x, z]) => [x + 7.3, z]);
export function drive(z: number): number {
  let i = 1;
  while (i < LINE.length - 1 && LINE[i][1] < z) i++;
  const [[x0, z0], [x1, z1]] = [LINE[i - 1], LINE[i]];
  return x0 + ((x1 - x0) * (z - z0)) / (z1 - z0);
}

/** The front that looks at the ocean. */
function facing(b: Building, out: Places | null = null): Front {
  const list = fronts(b, out ?? { parts: [] } as unknown as Places, 3);
  const east = list.filter((f) => f.nx > 0.7);
  return (east.length ? east : list).reduce((p, q) => (q.len + q.mid[0] > p.len + p.mid[0] ? q : p));
}

export function buildBeach(map: Pick<CityMap, 'buildings' | 'beaches' | 'water' | 'graph' | 'details'>, out: Places, world: CollisionWorld) {
  const at = (p: [number, number]) => map.buildings.find((b) => b.base < 1 && pointInArea(p[0], p[1], b));
  for (const h of HOTELS) {
    const b = at(h.at);
    if (b?.portrait) hotel(b, h, map, out);
  }
  const [betsy, patrol, hall] = [at(GEORGIAN), at(PATROL), at(CITY_HALL)];
  if (betsy) portico(betsy, out, world);
  if (patrol) patrolHouse(patrol, out);
  if (hall) hallTower(hall, out);
  const mansion = at(MANSION);
  if (mansion) gate(mansion, out, world);
  TOWERS.forEach((t, i) => lifeguard(t, i, out, world));
  benches(map, out, world);
  seaWall(map, out, world);
  shore(map, out);
  welcomeSign(out, world);
  espanola(map, out, world);
}

/** Ledges, parapet, neon and name of one hotel, and its tables under parasols. */
function hotel(b: Building, h: Hotel, map: Pick<CityMap, 'buildings' | 'graph' | 'details'>, out: Places) {
  const f = facing(b, out), top = b.y + b.height, w = f.len;
  const yaw = Math.atan2(f.nx, f.nz);
  const rise = (b.height - 3.8) / (h.n - 1);
  const floor = (i: number) => b.y + 3.8 + i * rise;
  const neon = (g: THREE.BufferGeometry, k = 0) => out.parts.push(part(g, h.neon, GLOW.neon).rotateY(yaw).translate(f.mid[0] + f.ux * k, 0, f.mid[1] + f.uz * k));
  const spanish = h.style === 'medit';
  if (!spanish) {
    for (let i = 0; i < h.n - 1; i++) {
      const y = floor(i) + rise * 0.82;
      // Ledges stop at the middle where a tower stands there.
      const gap = h.crown === 'tower' || h.crown === 'blade' ? 1.5 : 0;
      if (gap) for (const s of [-1, 1]) f.put(box(w / 2 - gap - 0.2, 0.15, 0.62, (s * (w / 2 + gap - 0.2)) / 2, y, 0.33), h.trim);
      else f.put(box(w - 0.4, 0.15, 0.62, 0, y, 0.33), h.trim);
    }
    // Canopy over the porch, with a line of light in its edge.
    f.put(box(w - 0.3, 0.28, 1.7, 0, b.y + 3.98, 0.9), '#f8f6ef');
    neon(box(w - 0.2, 0.07, 0.07, 0, b.y + 3.98, 1.8));
    f.put(box(w + 0.1, 0.35, 0.3, 0, top + 0.12, 0.05), h.trim);
  }
  const face = (width: number, tall: number, deep: number, k: number, y: number, z: number, color = h.wall) => f.put(box(width, tall, deep, k, y, z), color);
  let sign = { y: top - 0.55, z: 0.12, wide: Math.min(w * 0.8, 9) };
  switch (h.crown) {
    case 'step': {
      const u = h.up ? 0.4 : 0;
      for (let i = 0; i < 3; i++) {
        const y = top + 0.3 + i * (0.72 + u), ww = w * (0.7 - i * 0.2);
        face(ww, 0.72 + u, 0.5, 0, y + (0.72 + u) / 2 - 0.02, -0.06 + i * 0.04);
        face(ww + 0.16, 0.13, 0.62, 0, y + 0.72 + u, -0.05 + i * 0.04, h.trim);
        if (i === 2) neon(box(ww, 0.07, 0.07, 0, y + 0.82 + u, 0.3));
      }
      sign = { y: top + 0.72, z: 0.32, wide: w * 0.62 };
      break;
    }
    case 'tower': {
      const foot = b.y + 4.2, tip = top + 3.6 + (h.up ?? 0);
      face(2.5, tip - foot, 1.1, 0, (tip + foot) / 2, 0.1);
      for (const x of h.upright ? [-0.95, 0.95] : [-0.75, 0, 0.75]) face(0.24, tip - foot + 0.9 - Math.abs(x), 0.24, x, (tip + foot) / 2 + 0.45 - Math.abs(x) / 2, 0.72, h.trim);
      for (const x of [-1.32, 1.32]) neon(box(0.07, tip - foot, 0.07, x, (tip + foot) / 2, 0.6));
      neon(box(2.7, 0.07, 0.07, 0, tip + 0.05, 0.66));
      face(2.8, 0.16, 1.3, 0, tip + 0.02, 0.1, h.trim);
      if (h.upright) {
        // One letter below the other, as on a cinema.
        const letters = [...spelled(h)], room = Math.min(1.25, (tip - foot - 1) / letters.length);
        letters.forEach((c, i) => {
          const shop = map.details.shops.find((s) => s.name === c);
          if (shop) out.signs.push({ x: f.mid[0] + f.nx * 0.72, y: tip - 0.6 - (i + 0.5) * room, z: f.mid[1] + f.nz * 0.72, yaw, width: 1.15, height: room * 0.98, shop: { ...shop, back: h.board?.[0] ?? h.wall, letters: h.board?.[1] ?? INK[h.neon] ?? h.neon } });
        });
        sign = { y: b.y + 4.65, z: 1.82, wide: 4.2 };
        break;
      }
      sign = { y: top + 1.75, z: 0.86, wide: 5.4 };
      // The name stands on a board across the tower.
      face(5.6, 1.5, 0.3, 0, top + 1.75, 0.68, h.trim);
      break;
    }
    case 'fins':
      // Three broad fins that end in round lobes above the roof.
      for (const x of [-2.6, 0, 2.6]) {
        const tip = top + 1.9;
        face(1.3, tip - b.y - 4.2, 0.6, x, (tip + b.y + 4.2) / 2, 0.2);
        for (const q of [-0.35, 0.35]) face(0.12, tip - b.y - 5, 0.12, x + q, (tip + b.y + 4.6) / 2, 0.54, h.trim);
        f.put(cyl(0.65, 0.65, 0.6, 0, -0.3, 0, 18).rotateX(Math.PI / 2).translate(x, tip, 0.2), h.wall);
        f.put(cyl(0.05, 0.02, 5, x, tip + 0.6, 0, 6), '#c9ced0', 0, 0.8);
      }
      face(w * 0.98, 0.9, 0.4, 0, top + 0.4, 0);
      break;
    case 'pylon': {
      // A mint fin in the middle, seven thin ledges beside it, round plaques, and a flat roof on top.
      const tip = top + 4.4, mint = '#a5e2cd';
      face(0.75, tip - floor(1), 0.75, 0, (tip + floor(1)) / 2, 0.45, mint);
      face(5, 2.5, 0.5, 0, top + 1.1, -0.1);
      f.put(box(5.6, 0.3, 3.4, 0, top + 3, -1), h.trim);
      for (const x of [-2.2, 2.2]) f.put(box(0.3, 1, 0.3, x, top + 2.4, -0.2), h.trim);
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) face(1.5, 0.12, 0.2, s * 1.35, top + 1.9 - i * 0.42, 0.12, h.trim);
        f.put(cyl(0.62, 0.62, 0.14, 0, 0, 0, 20).rotateX(Math.PI / 2).translate(s * w * 0.36, top - 0.75, 0.06), h.trim);
        neon(box(0.07, tip - floor(1), 0.07, s * 0.42, (tip + floor(1)) / 2, 0.86));
      }
      for (const x of [-0.42, 0, 0.42]) face(0.5, 3, 0.24, x * w, b.y + 1.9, 0.16, mint);
      break;
    }
    case 'bay': {
      // A flat bay with stripes from the porch to a stepped top.
      const tip = top + 1.5, wide = Math.min(5.2, w * 0.36);
      for (const s of [-1, 1]) {
        face(0.9, tip - b.y - 4.2, 0.45, s * (wide / 2), (tip + b.y + 4.2) / 2, 0.12);
        for (const q of [-0.26, 0, 0.26]) face(0.14, tip - b.y - 4.4, 0.14, s * (wide / 2) + q, (tip + b.y + 4.3) / 2, 0.4, h.trim);
        face(w * 0.24, 0.6, 0.4, s * (wide / 2 + w * 0.12), top + 0.4, 0);
      }
      face(wide + 0.9, 1.6, 0.5, 0, top + 0.75, 0.05);
      for (const q of [-0.3, -0.1, 0.1, 0.3]) face(0.16, 1.5, 0.12, q * wide, top + 0.75, 0.35, h.trim);
      neon(box(wide + 0.9, 0.07, 0.07, 0, tip + 0.1, 0.3));
      break;
    }
    case 'twin':
      for (const s of [-1, 1]) {
        face(1.2, b.height - 2.6, 0.7, s * w * 0.27, b.y + 4.2 + (b.height - 2.6) / 2, 0.16);
        face(1.4, 0.16, 0.9, s * w * 0.27, top + 1.66, 0.16, h.trim);
        for (const q of [-0.3, 0.3]) neon(box(0.07, b.height - 3.2, 0.07, s * w * 0.27 + q, b.y + 4.3 + (b.height - 3.2) / 2, 0.55));
      }
      face(w * 0.5, 1.2, 0.4, 0, top + 0.6, 0);
      face(w * 0.5, 0.14, 0.55, 0, top + 1.26, 0, h.trim);
      sign = { y: top + 0.62, z: 0.22, wide: w * 0.46 };
      break;
    case 'blade': {
      // An upright fin that crosses the canopy like a T turned over.
      const tip = top + 3.2, foot = b.y + 4.1;
      face(1.0, tip - foot, 1.5, 0, (tip + foot) / 2, 0.7, h.trim);
      for (const x of [-0.53, 0.53]) for (const z of [0.25, 0.8, 1.35]) neon(box(0.06, tip - foot - 0.4, 0.06, x, (tip + foot) / 2, z));
      face(w * 0.8, 1.1, 0.5, 0, b.y + 4.7, 1.55, h.trim);
      neon(box(w * 0.8, 0.07, 0.07, 0, b.y + 5.3, 1.8));
      sign = { y: b.y + 4.7, z: 1.82, wide: w * 0.7 };
      break;
    }
    case 'lantern': {
      // Round glazed turret on the corner of the roof.
      const x = w / 2 - 1.9;
      f.put(cyl(1.7, 1.7, 1.2, x, top, -1.7, 18), h.wall);
      f.put(cyl(1.35, 1.35, 2.3, x, top + 1.2, -1.7, 18), '#33454b', 0, 2);
      for (let i = 0; i < 9; i++) f.put(box(0.12, 2.3, 0.12, x + Math.cos(i * 0.698) * 1.38, top + 2.35, -1.7 + Math.sin(i * 0.698) * 1.38), h.wall);
      f.put(cyl(1.85, 1.75, 0.35, x, top + 3.5, -1.7, 18), h.trim);
      f.put(new THREE.SphereGeometry(1.5, 16, 5, 0, 6.3, 0, 1.57).scale(1, 0.7, 1).translate(x, top + 3.85, -1.7), h.wall);
      f.put(cyl(0.09, 0.03, 2.4, x, top + 4.8, -1.7, 6), h.trim);
      neon(new THREE.TorusGeometry(1.8, 0.05, 4, 24).rotateX(Math.PI / 2).translate(x, top + 3.9, -1.7));
      face(w * 0.6, 1.1, 0.35, -w * 0.1, top + 0.55, 0);
      sign = { y: top + 0.6, z: 0.2, wide: w * 0.55 };
      break;
    }
    case 'band':
      face(w * 0.96, 1.15, 0.4, 0, top + 0.5, 0);
      face(w, 0.14, 0.55, 0, top + 1.14, 0, h.trim);
      neon(box(w, 0.07, 0.07, 0, top + 1.28, 0.25));
      sign = { y: top + 0.62, z: 0.22, wide: w * 0.62 };
      break;
    default:
      sign = { y: floor(0) + 0.35, z: 0.16, wide: Math.min(w * 0.7, 7) };
  }
  if (h.foot) face(w + 0.04, 1.3, 0.24, 0, b.y + (spanish ? 4.1 : 4.8), 0.02, h.foot);
  if (h.low || h.crown === 'fins' || h.crown === 'bay') sign = { y: b.y + 4.65, z: 1.82, wide: Math.min(w * 0.42, 5.4) };
  if (spanish) sign.z = 0.2;
  const shop = h.name && map.details.shops.find((s) => s.name === h.name);
  if (shop) out.signs.push({ x: f.mid[0] + f.nx * sign.z, y: sign.y, z: f.mid[1] + f.nz * sign.z, yaw, width: sign.wide, height: Math.min(1.05, sign.wide / 5), shop: (h.crown === 'tower' && !h.upright && !h.low) || h.crown === 'blade' ? { ...shop, back: h.trim, letters: '#ffffff' } : shop });
  if (!h.parasol) return;
  const color = new THREE.Color(h.parasol);
  const built = (x: number, z: number) => map.buildings.some((q) => q.base < 1 && [[0, 0], [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4]].some(([a, c]) => pointInArea(x + a, z + c, q)));
  const n = Math.floor((w - 1) / 3.1);
  for (let i = 0; i < n; i++)
    for (const d of [3.4, 6.5]) {
      // The way to the door stays open.
      if (Math.abs(i - (n - 1) / 2) < 0.6) continue;
      const k = (i - (n - 1) / 2) * 3.1, x = f.mid[0] + f.ux * k + f.nx * d, z = f.mid[1] + f.uz * k + f.nz * d;
      if (map.graph.clearance(x, z, 8) < 2.6 || built(x, z)) continue;
      out.props.parasol.push({ x, y: 0, z, yaw, sx: 0.95, sy: 1, color });
      out.props.table.push({ x: x + f.nx * 0.55, y: 0, z: z + f.nz * 0.55, yaw: yaw + (i % 2 ? 0.15 : -0.1), sx: 1, sy: 1 });
    }
}

/** Four white columns through three storeys under a flat pediment. */
function portico(b: Building, out: Places, world: CollisionWorld) {
  const f = facing(b, out), top = b.y + b.height;
  for (let i = 0; i < 6; i++) {
    const k = (i - 2.5) * 3.4;
    f.put(cyl(0.42, 0.36, b.height - 2.2, k, b.y + 0.5, 3.1, 16), '#f6f4ec');
    f.put(box(1.1, 0.5, 1.1, k, b.y + 0.25, 3.1), '#e4e0d4');
    f.put(box(1.05, 0.35, 1.05, k, top - 1.6, 3.1), '#fbf9f3');
    // `put` may count along the wall the other way round, which the row does not mind.
    world.addPost(f.mid[0] + f.ux * k + f.nx * 3.1, f.mid[1] + f.uz * k + f.nz * 3.1, 0.5);
  }
  f.put(box(18.6, 1.1, 3.9, 0, top - 0.9, 1.95), '#fbf9f3');
  f.put(box(19.2, 0.22, 4.3, 0, top - 0.25, 2.05), '#ffffff');
}

/** The patrol's house as a ship: bridge, railings, mast with a flag, and the clock pole in front. */
function patrolHouse(b: Building, out: Places) {
  const f = facing(b, out), top = b.y + b.height, all = fronts(b, out, 3);
  for (const q of all) {
    for (const y of [0.45, 0.8, 1.15]) q.put(box(q.len, 0.05, 0.05, 0, top + y, -0.1), '#dfe5e8', 0, 0.8);
    for (const y of [3.75, 4.05]) q.put(box(q.len + 0.1, 0.14, 0.16, 0, b.y + y, 0.1), '#2f6fb0');
    q.put(box(q.len + 0.5, 0.18, 0.7, 0, top + 0.02, 0.2), '#f3f1ea');
  }
  f.put(box(6.4, 2.7, 5, 0, top + 1.35, -5), '#f7f6f0');
  f.put(box(6.44, 0.8, 5.04, 0, top + 1.8, -5), '#26343b', 0, 2);
  f.put(box(7.2, 0.2, 5.8, 0, top + 2.8, -5), '#2f6fb0');
  f.put(cyl(0.1, 0.05, 6.5, 0, top + 2.9, -5, 7), '#e8ecee', 0, 0.8);
  f.put(box(2.4, 0.07, 0.07, 0, top + 6.6, -5), '#e8ecee', 0, 0.8);
  f.put(box(1.7, 0.95, 0.03, 0.9, top + 8.6, -5), '#e0b93a');
  out.signs.push({ x: f.mid[0] + f.nx * 0.12, y: b.y + 5.5, z: f.mid[1] + f.nz * 0.12, yaw: Math.atan2(f.nx, f.nz), width: 7.6, height: 1.1, shop: WATCH });
  // On the side of the street stands the pole with the clock.
  const [x, z] = [drive(-30) + 13, -30], y = groundAt(x, z);
  const put = (g: THREE.BufferGeometry, c: string, glow = 0) => out.parts.push(part(g.translate(x, y, z), c, glow));
  put(cyl(0.16, 0.13, 5.4, 0, 0, 0, 10), '#2f8f9a');
  put(cyl(1.05, 1.05, 0.36, 0, 0, 0, 28).translate(0, -0.18, 0).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 6.2, 0), '#ef8f6f');
  for (const s of [-1, 1]) {
    put(new THREE.CircleGeometry(0.85, 26).rotateY((s * Math.PI) / 2).translate(s * 0.2, 6.2, 0), '#fdf6e4', GLOW.lamp);
    put(box(0.02, 0.6, 0.07, s * 0.23, 6.45, 0), '#1c1c1c');
    put(box(0.02, 0.07, 0.45, s * 0.23, 6.2, 0.2), '#1c1c1c');
    put(new THREE.TorusGeometry(1, 0.05, 5, 30).rotateY(Math.PI / 2).translate(s * 0.22, 6.2, 0), PINK, GLOW.neon);
  }
}

/** The old city hall's stepped top with a lantern. */
function hallTower(b: Building, out: Places) {
  const top = b.y + HALL_TOP;
  for (const f of fronts(b, out, 5)) f.put(box(f.len + 0.6, 0.4, 0.7, 0, b.y + b.height - 0.1, 0.25), '#fbf7ec');
  const [x, z] = CITY_HALL;
  const put = (g: THREE.BufferGeometry, c: string) => out.parts.push(part(g.rotateY(-0.19).translate(x, top, z), c));
  put(box(16.6, 0.6, 20, 0, 0, 0), '#fbf7ec');
  put(box(16, 0.3, 19.4, 0, -4.2, 0), '#fbf7ec');
  put(box(9, 4.5, 9, 0, 2.2, 0), '#ecdcb8');
  put(box(9.7, 0.5, 9.7, 0, 4.6, 0), '#fbf7ec');
  for (const a of [-1, 1]) for (const c of [-1, 1]) put(cyl(0.5, 0.2, 1.7, a * 7.2, 0.3, c * 8.9, 8), '#fbf7ec');
  put(box(5.6, 1.8, 5.6, 0, 5.7, 0), '#ecdcb8');
  put(box(6.1, 0.35, 6.1, 0, 6.7, 0), '#fbf7ec');
  put(cyl(0.12, 0.04, 3.4, 0, 6.8, 0, 6), '#dfe3e4');
}

/** Iron gate and coral stone piers before the mansion. */
function gate(b: Building, out: Places, world: CollisionWorld) {
  const f = facing(b, out);
  const n = Math.floor(f.len / 3.2);
  for (let i = 0; i <= n; i++) {
    const k = (i - n / 2) * 3.2;
    if (Math.abs(k) < 1.7) continue;
    f.put(box(0.6, 2.1, 0.6, k, b.y + 1, 3.6), '#d9c6a2');
    f.put(new THREE.SphereGeometry(0.3, 10, 7).translate(k, b.y + 2.35, 3.6), '#e4d4b4');
    world.addPost(f.mid[0] + f.ux * k + f.nx * 3.6, f.mid[1] + f.uz * k + f.nz * 3.6, 0.42);
    if (i === n || Math.abs(k + 3.2) < 1.7) continue;
    for (let j = 1; j < 11; j++) f.put(box(0.035, 1.5, 0.035, k + 0.3 + j * 0.24, b.y + 1.05, 3.6), '#1f1f1f', 0, 0.8);
    for (const y of [0.45, 1.7]) f.put(box(2.6, 0.05, 0.05, k + 1.6, b.y + y, 3.6), '#c9a24a', 0, 0.8);
  }
  // Clipped hedges behind the railing and four cypresses, as on every photo of the house.
  for (const s of [-1, 1]) {
    const w = f.len / 2 - 2.6;
    f.put(box(w, 1.7, 0.9, s * (2.6 + w / 2), b.y + 0.85, 2.7), '#2c4a26');
    for (const x of [4.6, f.len / 2 - 1.4]) {
      f.put(cyl(0.7, 0.95, 2.6, s * x, b.y + 0.4, 2.3, 9), '#27431f');
      f.put(cyl(0.95, 0.05, 4.6, s * x, b.y + 3, 2.3, 9), '#2b4822');
    }
    f.put(cyl(0.38, 0.55, 0.75, s * 2.1, b.y, 4.6, 12), '#c9793f');
    f.put(new THREE.SphereGeometry(0.6, 9, 6).translate(s * 2.1, b.y + 1.15, 4.6), '#3b6b2c');
  }
}

/** The lifeguards' huts on the sand: no two are alike. */
const TOWERS: [number, number][] = [[715, -850], [695, -620], [664, -423], [642, -249], [619, -17], [577, 224], [519, 431], [466, 606], [437, 791], [410, 955]];
const PAINT: [string, string, string][] = [
  ['#f27fa5', '#ffe45c', '#2fb7c9'], ['#ffd23f', '#e8452f', '#3f7fd0'], ['#f7a8c4', '#8fe0d0', '#f7f06a'], ['#4fc3d9', '#f58a3c', '#f4f1e6'], ['#f2699a', '#f9d64a', '#4bb7a8'],
  ['#f5f1e4', '#e33f3f', '#2f5fb8'], ['#a4d65e', '#f27f3c', '#7f5fc0'], ['#ff8f5c', '#3fb8c4', '#ffe36a'], ['#7fc6e8', '#f2d13f', '#e85c8a'], ['#c98fe0', '#f6e85c', '#3fae8f'],
];
function lifeguard([x, z]: [number, number], i: number, out: Places, world: CollisionWorld) {
  const [wall, trim, extra] = PAINT[i % PAINT.length], y = groundAt(x, z);
  const put = (g: THREE.BufferGeometry, c: string, metal = 0) => out.parts.push(part(g, c, 0, metal).rotateY(Math.PI / 2 - 0.12).translate(x, y, z));
  const deck = 1.9;
  for (const a of [-1.9, 1.9]) for (const c of [-1.9, 0, 1.9]) put(box(0.22, deck, 0.22, a, deck / 2, c), '#d9c9a8');
  for (const s of [-1, 1]) put(new THREE.BoxGeometry(0.1, 4.2, 0.1).rotateX(s * 1.12).translate(1.95, deck / 2, 0), '#d9c9a8');
  put(box(4.6, 0.18, 4.9, 0, deck, 0), extra);
  const round = i % 3 === 2;
  if (round) {
    put(cyl(1.6, 1.6, 2.3, 0, deck + 0.08, -0.35, 20), wall);
    for (let k = 0; k < 3; k++) put(cyl(1.63, 1.63, 0.16, 0, deck + 0.3 + k * 0.32, -0.35, 20), k % 2 ? extra : trim);
    put(cyl(1.63, 1.63, 0.75, 0, deck + 1.35, -0.35, 20), '#24333a', 2);
    put(cyl(2.35, 0.25, 1.0, 0, deck + 2.38, -0.35, 20), trim);
    put(cyl(0.3, 0.02, 0.8, 0, deck + 3.38, -0.35, 8), extra);
  } else {
    put(box(3.1, 2.3, 2.7, 0, deck + 1.23, -0.35), wall);
    for (let k = 0; k < 7; k++) put(box(3.14, 0.05, 2.74, 0, deck + 0.3 + k * 0.32, -0.35), k % 2 ? extra : trim);
    put(box(2.4, 0.85, 0.06, 0, deck + 1.55, 1.03), '#24333a', 2);
    for (const s of [-1, 1]) put(box(0.06, 0.85, 1.6, s * 1.58, deck + 1.55, -0.35), '#24333a', 2);
    // Shutters held up over the windows.
    put(new THREE.BoxGeometry(2.5, 0.06, 0.9).rotateX(0.35).translate(0, deck + 2.2, 1.42), trim);
    if (i % 3) put(new THREE.BoxGeometry(4.1, 0.16, 4.2).rotateX(-0.16).translate(0, deck + 2.72, 0), trim);
    else for (const s of [-1, 1]) put(new THREE.BoxGeometry(2.35, 0.14, 4).rotateZ(-s * 0.42).translate(s * 1.02, deck + 2.85, 0), s > 0 ? trim : extra);
    if (i % 3 === 0) put(new THREE.CylinderGeometry(0.02, 1.62, 0.95, 4).rotateY(Math.PI / 4).toNonIndexed().scale(0.95, 1, 0.8).translate(0, deck + 2.75, -0.35), wall);
  }
  for (const s of [-1, 1]) {
    for (const h of [0.5, 0.95]) put(box(0.07, 0.07, 4.9, s * 2.25, deck + h, 0), '#f7f4ea');
    for (const c of [-2.4, -0.8, 0.8, 2.4]) put(box(0.08, 1, 0.08, s * 2.25, deck + 0.5, c), '#f7f4ea');
  }
  for (const h of [0.5, 0.95]) put(box(4.5, 0.07, 0.07, 0, deck + h, 2.42), '#f7f4ea');
  // Ramp down to the sand at the back.
  put(new THREE.BoxGeometry(1.3, 0.12, 5.2).rotateX(-0.375).translate(0, deck / 2 - 0.02, -4.8), '#cdbb96');
  put(cyl(0.05, 0.04, 3.4, 1.9, deck, 2.1, 6), '#f7f4ea');
  put(box(0.02, 0.6, 0.95, 1.9, deck + 3.05, 1.6), i % 4 === 1 ? '#f2c230' : '#3fa35a');
  world.addBox({ x, z, yaw: -(Math.PI / 2 - 0.12), hl: 2.4, hw: 2.4 });
}

const CORAL = '#d8c6a4';
/** Knee-high wall of coral stone between the park and the sand, open at the paths to the beach. */
function seaWall(map: Pick<CityMap, 'beaches' | 'details' | 'graph'>, out: Places, world: CollisionWorld) {
  const sand = (x: number, z: number) => map.beaches.some((b) => pointInArea(x, z, b));
  let last: [number, number] | null = null;
  for (let z = -690; z < 520; z += 7) {
    let x = drive(z) + 14;
    const stop = x + 130;
    while (x < stop && !sand(x, z)) x += 1.5;
    // Gaps for people, and for a car that wants to see the sea.
    const open = x >= stop || Math.abs((z + 700) % 63) < 13 || map.graph.clearance(x, z, 6) < 1.5;
    const here: [number, number] | null = open ? null : [x - 1, z];
    if (last && here && Math.abs(here[0] - last[0]) < 9) {
      const [dx, dz] = [here[0] - last[0], here[1] - last[1]], len = Math.hypot(dx, dz), yaw = Math.atan2(-dz, dx);
      const [mx, mz] = [(here[0] + last[0]) / 2, (here[1] + last[1]) / 2], y = Math.min(groundAt(...last), groundAt(...here));
      out.parts.push(part(box(len + 0.3, 1.05, 0.5, 0, 0.25, 0).rotateY(yaw).translate(mx, y, mz), CORAL), part(box(len + 0.4, 0.13, 0.68, 0, 0.83, 0).rotateY(yaw).translate(mx, y, mz), '#e6d8bc'));
      world.addSegment(last[0], last[1], here[0], here[1]);
    }
    last = here;
  }
}

/** The park's benches, painted green, red and blue in turn. */
function benches(map: Pick<CityMap, 'graph' | 'buildings'>, out: Places, world: CollisionWorld) {
  const paint = ['#35b544', '#e0382f', '#2fbcd3'];
  for (let i = 0; i < 36; i++) {
    const z = -650 + Math.floor(i / 3) * 95 + (i % 3) * 5.5, x = drive(z) + 14.6;
    if (map.graph.clearance(x, z, 6) < 2 || map.buildings.some((b) => pointInArea(x, z, b))) continue;
    const y = groundAt(x, z), c = paint[i % 3];
    // The seats look at the street.
    const put = (g: THREE.BufferGeometry) => out.parts.push(part(g.rotateY(-Math.PI / 2 + 0.17).translate(x, y, z), c, 0, 0.2));
    for (let k = 0; k < 4; k++) put(box(1.9, 0.04, 0.1, 0, 0.45, -0.18 + k * 0.13));
    for (let k = 0; k < 4; k++) put(box(1.9, 0.1, 0.04, 0, 0.56 + k * 0.13, -0.25 - k * 0.03));
    for (const s of [-0.85, 0.85]) {
      put(box(0.07, 0.45, 0.5, s, 0.22, 0));
      put(box(0.07, 0.05, 0.5, s, 0.68, 0));
    }
    world.addBox({ x, z, yaw: Math.PI / 2, hl: 0.95, hw: 0.3 });
  }
}

/** Blocks of parasols and sunbeds before the water, each hirer in one colour. */
function shore(map: Pick<CityMap, 'beaches' | 'water'>, out: Places) {
  const wet = (x: number, z: number) => map.water.some((w) => pointInArea(x, z, w));
  const colors = ['#2f7fc0', '#f2c230', '#ef7f5a', '#38b6a8', '#e85c8a', '#f4f0e4'].map((c) => new THREE.Color(c));
  for (let z = -880, i = 0; z < 960; z += 46, i++) {
    let x = drive(z) + 60;
    while (x < 990 && !wet(x, z)) x += 2;
    if (x > 985) continue;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 7; c++) {
        const [px, pz] = [x - 15 - r * 5.5, z + (c - 3) * 4.4];
        if (!map.beaches.some((b) => pointInArea(px, pz, b)) || TOWERS.some(([a, b]) => Math.hypot(a - px, b - pz) < 9)) continue;
        out.props.parasol.push({ x: px, y: 0, z: pz, yaw: 1.45, sx: 0.8, sy: 0.85, color: colors[i % colors.length] });
        for (const s of [-1, 1]) out.props.lounger.push({ x: px + 0.3, y: 0, z: pz + s * 1.15, yaw: 1.45, sx: 1, sy: 1 });
      }
  }
}

/** Deco pylons with the town's name, where 5th Street comes in. */
function welcomeSign(out: Places, world: CollisionWorld) {
  const [x, z] = [303, 532], y = groundAt(x, z), yaw = -Math.PI / 2 - 0.12;
  const put = (g: THREE.BufferGeometry, c: string, glow = 0) => out.parts.push(part(g, c, glow).rotateY(yaw).translate(x, y, z));
  put(box(9.4, 0.9, 1.3, 0, 0.4, 0), '#e8dcc0');
  put(box(7.2, 2, 0.7, 0, 1.8, 0), '#f7f3e8');
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) put(box(0.62, 3.6 - i * 0.7, 0.9 - i * 0.12, s * (3.75 + i * 0.55), (3.6 - i * 0.7) / 2, 0), ['#38b6c4', '#f7b8c8', '#f6e38f'][i]);
    put(box(0.07, 3.3, 0.07, s * 3.42, 1.9, 0.42), AQUA, GLOW.neon);
  }
  put(box(7, 0.07, 0.07, 0, 2.86, 0.4), PINK, GLOW.neon);
  for (const s of [0, Math.PI]) out.signs.push({ x: x + Math.sin(yaw + s) * 0.37, y: y + 1.9, z: z + Math.cos(yaw + s) * 0.37, yaw: yaw + s, width: 6.4, height: 1.25, shop: WELCOME });
  world.addBox({ x, z, yaw: -yaw, hl: 4.8, hw: 0.8 });
}

/** Espanola Way: strings of light across the lane, tables along it, and a name over its mouth. */
function espanola(map: Pick<CityMap, 'buildings' | 'graph'>, out: Places, world: CollisionWorld) {
  const [ax, az, bx, bz] = [269, -767, 150, -763];
  const wall = (x: number, z: number) => map.buildings.some((b) => b.base < 1 && pointInArea(x, z, b));
  const reach = (x: number, z: number, s: number) => {
    let d = 2;
    while (d < 11 && !wall(x, z + s * d)) d += 0.5;
    return d;
  };
  const n = 15;
  const reds = ['#b8402f', '#2f7d5a', '#e6dcc4'].map((c) => new THREE.Color(c));
  for (let i = 0; i <= n; i++) {
    const [x, z] = [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n], y = groundAt(x, z);
    const [up, down] = [reach(x, z, -1), reach(x, z, 1)];
    for (let k = 0; k < 14; k++) {
      const t = k / 13, sag = 5.4 - Math.sin(t * Math.PI) * 0.7;
      out.parts.push(part(new THREE.OctahedronGeometry(0.075).translate(x + Math.sin(t * 9 + i) * 0.1, y + sag, z - up + (up + down) * t), '#ffe2b0', GLOW.lamp));
    }
    for (const [s, d] of [[-1, up], [1, down]]) {
      if (d < 4.5 || i % 4 === 3) continue;
      const pz = z + s * (d - 1.9);
      out.props.parasol.push({ x, y: 0, z: pz, yaw: 0, sx: 0.85, sy: 0.95, color: reds[(i + (s > 0 ? 1 : 0)) % 3] });
      out.props.table.push({ x: x + 0.7, y: 0, z: pz, yaw: 1.57, sx: 1, sy: 1 });
    }
  }
  // Arch over the end towards Washington Avenue.
  const [x, z] = [ax - 12, az], y = groundAt(x, z), [up, down] = [Math.min(5.5, reach(x, z, -1) - 0.5), Math.min(5.5, reach(x, z, 1) - 0.5)];
  for (const s of [-up, down]) {
    out.parts.push(part(box(0.75, 5.2, 0.75, x, y + 2.6, z + s), '#efe0c0'), part(box(1, 0.3, 1, x, y + 5.3, z + s), '#b5613f'));
    world.addPost(x, z + s, 0.5);
  }
  out.parts.push(part(box(0.4, 1.15, up + down, x, y + 6.1, z + (down - up) / 2), '#efe0c0'), part(box(0.7, 0.2, up + down + 0.8, x, y + 6.75, z + (down - up) / 2), '#b5613f'));
  for (const s of [-1, 1]) out.signs.push({ x: x + s * 0.21, y: y + 6.1, z: z + (down - up) / 2, yaw: (s * Math.PI) / 2, width: 7, height: 0.95, shop: WALK });
}
