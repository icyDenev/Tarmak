import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import type { Portrait } from './facade/portraits';
import { type Building, type CityMap, pointInArea, type Shop } from './osmLoader';
import { METROMOVER, METRORAIL } from './miamiRail';
import { fronts, type Places } from './places';
import { box, cyl, GLOW, part } from './propModels';
import { groundAt } from './terrain';

/**
 * Downtown Miami and Brickell: the towers by kind of facade and top, the elevated trains, the
 * open-air shopping centre with its wave of slats, and the bridge over the river. Positions are
 * metres east and south of the map's centre.
 */

const FLATS = { style: 'condo', wall: '#ffffff', balcony: null, whole: true, roof: '#d8d8d4' } as const;
const ALL_ROUND = { ...FLATS, columns: ['condoOpen'] as Portrait['columns'] };
const GLASSY = { style: 'office', columns: ['towerGlass'] as Portrait['columns'], balcony: null, whole: true } as const;
const STONE = { style: 'office', columns: ['officePier'] as Portrait['columns'], balcony: null, whole: true, ground: ['lobby'] as Portrait['ground'] } as const;
const BANDS = { ...STONE, columns: ['officeBand'] as Portrait['columns'] };

export const MIAMI_PORTRAITS: Portrait[] = [
  // ---- offices
  { at: [131, -355], ...STONE, wall: '#efe8de', roof: '#cfc8bc' }, // the stepped granite tower on the bay
  { at: [-254, -361], ...BANDS, wall: '#f6f8f8', roof: '#dfe3e4' }, // three round tiers, lit in colour at night
  { at: [-215, -340], style: 'office', columns: ['deck'], balcony: null, wall: '#f1f3f2', roof: '#c9ccca' }, // its parking deck
  { at: [222, -358], ...BANDS, wall: '#e6d3bf' },
  { at: [102, -544], ...STONE, wall: '#ded9cf' },
  { at: [-50, -254], ...GLASSY }, { at: [-72, -251], ...GLASSY },
  { at: [354, -376], ...STONE, wall: '#efe3cd' }, // the hotel of travertine at the park's end
  { at: [-201, 165], ...GLASSY }, { at: [-70, 213], ...BANDS, wall: '#e9dfd0' }, { at: [-348, 332], ...GLASSY }, { at: [-89, 284], ...STONE, wall: '#e8d9c6' },
  ...([[-360, 200], [-477, 206]] as [number, number][]).map((at): Portrait => ({ at, ...GLASSY })),
  { at: [-234, 362], ...BANDS, wall: '#efeae0' }, { at: [-253, 244], ...BANDS, wall: '#ece4d4' },
  { at: [-766, -741], ...STONE, wall: '#ecdcc2' },
  { at: [-159, -181], ...STONE, wall: '#e5d8c4' },
  // ---- the old town
  { at: [-615, -618], style: 'stone', wall: '#eeece5', columns: ['stoneWindow'], balcony: null, whole: true, ground: ['stoneBlank'], roof: '#c9bfa9' },
  { at: [-160, -600], style: 'stone', wall: '#e9dcc4', columns: ['stoneWindow'], balcony: null, whole: true, height: 62 },
  { at: [-93, -545], style: 'stone', wall: '#eee3cf', columns: ['stoneWindow', 'medArch'], balcony: null, whole: true, height: 48 },
  { at: [-108, -726], style: 'medit', wall: '#f3ead8', columns: ['medWindow', 'medArch'], balcony: null, flat: true, roof: '#b5613f' },
  { at: [-261, -767], style: 'church', wall: '#f3d9c3', columns: ['churchWindow', 'stoneBlank'], balcony: null, roof: '#b5613f' },
  { at: [-55, 146], style: 'church', wall: '#efe0c4', columns: ['churchWindow', 'stoneBlank'], balcony: null, whole: true, roof: '#b5613f' },
  // ---- flats on the bay and the river
  { at: [30, -2], ...ALL_ROUND }, { at: [40, 80], ...ALL_ROUND }, { at: [-60, 29], ...ALL_ROUND },
  { at: [100, -190], ...GLASSY }, { at: [-47, -164], ...ALL_ROUND }, { at: [-37, -158], ...ALL_ROUND },
  { at: [345, -296], ...FLATS, columns: ['condoOpen', 'condoWall'] }, { at: [275, -271], ...FLATS, columns: ['condoOpen', 'condoWall'] },
  { at: [91, -642], ...ALL_ROUND }, { at: [87, -726], ...FLATS, columns: ['condoWall', 'condoOpen'] },
  { at: [-239, 61], ...FLATS, columns: ['condoOpen', 'condoOpen', 'condoWall'] }, { at: [-166, 78], ...FLATS, columns: ['condoOpen', 'condoOpen', 'condoWall'] },
  { at: [-297, -72], ...ALL_ROUND }, { at: [-282, -6], ...ALL_ROUND }, { at: [-351, 120], ...ALL_ROUND }, { at: [-568, 235], ...ALL_ROUND },
  { at: [-388, 338], ...ALL_ROUND }, { at: [-131, 378], ...ALL_ROUND }, { at: [-118, 441], ...ALL_ROUND }, { at: [-174, 484], ...ALL_ROUND },
  { at: [-141, 652], ...ALL_ROUND },
  ...([[38, 414], [-18, 441], [18, 489], [-36, 516]] as [number, number][]).map((at): Portrait => ({ at, ...ALL_ROUND, wall: '#f3ece0' })),
  ...([[318, -17], [327, -18], [218, -31], [192, -25], [235, -21], [308, -26], [338, -30], [329, -38], [315, -35]] as [number, number][]).map((at): Portrait => ({ at, ...FLATS, columns: ['condoOpen', 'condoOpen', 'condoWall'], wall: '#faf6ee' })),
  // The slim oval tower that the map only knows the base of.
  {
    at: [-393, 555], ...FLATS, columns: ['towerGlass'], height: 22,
    add: [{ at: [-393, 552], size: [27, 58], sides: 20, from: 20, to: 224, style: 'condo', wall: '#ffffff', columns: ['condoOpen'], balcony: null, roof: '#d8d8d4' }],
  },
  // ---- shops
  { at: [-521, 234], style: 'office', wall: '#ffffff', columns: ['towerGlass'], balcony: null, shops: true }, { at: [-366, 236], style: 'office', wall: '#ffffff', columns: ['towerGlass'], balcony: null, shops: true },
  { at: [349, -915], style: 'medit', wall: '#f6e8d2', columns: ['medArch'], balcony: null, shops: true, roof: '#4f9d98' }, { at: [353, -930], style: 'medit', wall: '#f6e8d2', columns: ['medArch'], balcony: null, shops: true, roof: '#4f9d98' },
  { at: [-480, 446], style: 'medit', wall: '#f0cfa4', columns: ['medArch', 'medWindow'], balcony: null, shops: true, roof: '#b5613f' },
];

/** Points inside the outlines of stations. */
const STATIONS: [number, number][] = [[-358, -228], [-330, -18], [-312, 228], [-453, -334], [-94, -950], [-358, 552], [-393, 948], [-461, -489], [-87, -747]];
const FAR = 5000;
const MOVER: Shop = { x: FAR, z: FAR, name: 'METROGROOVER', back: '#1f3f8f', letters: '#ffffff', trade: 'other' };
export function prepareDowntown(map: Pick<CityMap, 'details' | 'buildings'>) {
  if (!map.details.shops.includes(MOVER)) map.details.shops.push(MOVER);
  // The map has the stations as closed blocks that stand on the ground.
  map.buildings = map.buildings.filter((b) => !(b.height < 35 && STATIONS.some(([x, z]) => pointInArea(x, z, b))));
}

type MapPart = Pick<CityMap, 'buildings' | 'water' | 'graph' | 'details'>;
export function buildDowntown(map: MapPart, out: Places, world: CollisionWorld) {
  const tall = new Tall(map.buildings);
  for (const line of METROMOVER) track(line, 9.6, 2.7, map, tall, out, world);
  for (const line of METRORAIL) track(line, 11, 3.6, map, tall, out, world);
  STOPS.forEach((s, i) => stop(s, i, tall, out));
  const at = (x: number, z: number) => map.buildings.find((b) => b.base < 1 && pointInArea(x, z, b));
  tiers(map.buildings, out);
  courthouseTop(map.buildings, out);
  const [a, b] = [at(-239, 61), at(-166, 78)];
  if (a && b) {
    roofRing(a, out);
    for (const q of [a, b]) portholes(q, out);
  }
  wave(out);
  for (const p of [[30, -2], [40, 80]] as const) {
    const base = at(p[0], p[1]);
    if (base) giantColumns(base, map, out, world);
  }
  bridge(map, out, world);
  torch(out, world);
}

/** Which buildings stand higher than a track, by squares of 40 m. */
class Tall {
  private cells = new Map<string, Building[]>();
  constructor(list: Building[]) {
    for (const b of list) {
      const r = b.rings[0], xs = r.filter((_, i) => i % 2 === 0), zs = r.filter((_, i) => i % 2);
      for (let x = Math.floor(Math.min(...xs) / 40); x <= Math.floor(Math.max(...xs) / 40); x++)
        for (let z = Math.floor(Math.min(...zs) / 40); z <= Math.floor(Math.max(...zs) / 40); z++) {
          const k = `${x},${z}`, l = this.cells.get(k);
          if (l) l.push(b);
          else this.cells.set(k, [b]);
        }
    }
  }
  /** Top of the highest building here that starts below `y`, or 0. */
  at(x: number, z: number, y = 7) {
    let h = 0;
    for (const b of this.cells.get(`${Math.floor(x / 40)},${Math.floor(z / 40)}`) ?? []) if (b.base < y && pointInArea(x, z, b)) h = Math.max(h, b.y + b.height);
    return h;
  }
}

/** Height of the elevated tracks: they climb to let ships pass on the river. */
const level = (x: number, z: number, base: number) => {
  const river = x < -500 ? -150 : x < -250 ? -120 : 1e4, d = Math.min(1, Math.abs(z - river) / 230);
  return groundAt(x, z) * (Math.abs(z - river) < 230 ? 0.3 : 1) + base + (0.5 + 0.5 * Math.cos(d * Math.PI)) * 9;
};

const DECK = '#cfccc3', RIM = '#dedbd2', LEG = '#bdbab1';
/** One track: a concrete trough on legs, wherever the street leaves room for them. */
const legs: [number, number][] = [];
function track(line: number[], base: number, wide: number, map: MapPart, tall: Tall, out: Places, world: CollisionWorld) {
  const lim = 1000, inside = (x: number, z: number) => Math.abs(x) < lim && Math.abs(z) < lim;
  if (line === METROMOVER[0]) legs.length = 0;
  let since = 20;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax, az, bx, bz] = line.slice(i, i + 4), len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 22));
    for (let k = 0; k < n; k++) {
      const p = (t: number): [number, number, number] => {
        const x = ax + ((bx - ax) * t) / n, z = az + ((bz - az) * t) / n;
        return [x, level(x, z, base), z];
      };
      const [a, b] = [p(k), p(k + 1)], [mx, mz] = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
      if (!inside(a[0], a[2]) || !inside(b[0], b[2])) continue;
      const flat = Math.hypot(b[0] - a[0], b[2] - a[2]), full = Math.hypot(flat, b[1] - a[1]);
      if (tall.at(mx, mz) < (a[1] + b[1]) / 2 + 1) {
        const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]), tilt = Math.atan2(b[1] - a[1], flat);
        const put = (g: THREE.BufferGeometry, c: string) => out.parts.push(part(g.rotateZ(tilt).rotateY(yaw).translate(mx, (a[1] + b[1]) / 2, mz), c));
        put(box(full + 0.35, 0.9, wide * 0.62, 0, -0.75, 0), DECK);
        put(box(full + 0.35, 0.3, wide, 0, -0.16, 0), DECK);
        for (const s of [-1, 1]) put(box(full + 0.35, 0.62, 0.16, 0, 0.28, s * (wide / 2 - 0.08)), RIM);
      }
      // Legs every 25 m or so, not on a road, in water or in a house.
      for (let d = 0; d < flat; d += 2.5) {
        if ((since += 2.5) < 25) continue;
        const t = d / flat, x = a[0] + (b[0] - a[0]) * t, z = a[2] + (b[2] - a[2]) * t;
        if (map.graph.clearance(x, z, 6) < 1.5 || tall.at(x, z) || map.water.some((w) => pointInArea(x, z, w)) || legs.some(([q, r]) => Math.hypot(q - x, r - z) < 11)) continue;
        since = 0;
        legs.push([x, z]);
        const foot = groundAt(x, z), top = level(x, z, base) - 1.2;
        const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
        out.parts.push(part(cyl(0.72, 0.72, top - foot - 0.5, x, foot, z, 12), LEG), part(new THREE.CylinderGeometry(1.35, 0.72, 1.1, 4, 1).rotateY(Math.PI / 4).toNonIndexed().rotateY(yaw).translate(x, top - 0.55, z), LEG));
        world.addPost(x, z, 0.8);
      }
    }
  }
}

/** Stations of the small train. */
const STOPS: [number, number][] = [[-361, -226], [-330, -18], [-315, 234], [-358, 545], [-393, 942], [-453, -334], [-244, -315], [-480, -484], [168, -458], [-87, -747], [-94, -953], [-709, -781]];
/** Middle between the tracks that pass a place, half the distance between them, and their direction. */
function between(px: number, pz: number) {
  const hits: { x: number; z: number; d: number; yaw: number }[] = [];
  for (const line of METROMOVER) {
    let best = { x: 0, z: 0, d: 14, yaw: 0 };
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [ax, az, bx, bz] = line.slice(i, i + 4), l = (bx - ax) ** 2 + (bz - az) ** 2;
      const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / (l || 1)));
      const [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t], d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { x, z, d, yaw: Math.atan2(-(bz - az), bx - ax) };
    }
    if (best.d < 14) hits.push(best);
  }
  hits.sort((a, b) => a.d - b.d);
  const [a, b = a] = hits;
  return a && { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, yaw: a.yaw, half: Math.hypot(a.x - b.x, a.z - b.z) / 2 };
}
/** A platform with a folded roof, and a train of two cars at every other one. */
function stop([px, pz]: [number, number], i: number, tall: Tall, out: Places) {
  const mid = between(px, pz);
  if (!mid) return;
  const { x, z, yaw, half } = mid, y = level(x, z, 9.6);
  if (tall.at(x, z) > y) return;
  const put = (g: THREE.BufferGeometry, c: string, glow = 0, metal = 0) => out.parts.push(part(g, c, glow, metal).rotateY(yaw).translate(x, y, z));
  const w = half + 1.4;
  for (const s of [-1, 1]) {
    put(box(26, 0.4, 2.6, 0, 0.35, s * (w + 1.5)), '#c9c5ba');
    put(box(26, 1.05, 0.08, 0, 1.1, s * (w + 2.76)), '#5f8f9f', 0, 2);
    for (let k = -2; k <= 2; k++) put(box(0.24, 3.4, 0.24, k * 5.6, 2.2, s * (w + 2.3)), '#e9ebea', 0, 0.5);
    put(new THREE.BoxGeometry(27, 0.16, w + 3.4).rotateX(s * 0.2).translate(0, 4.35, (s * (w + 3)) / 2), '#3f7fb0', 0, 0.4);
    put(box(20, 0.07, 0.12, 0, 3.65, s * (w + 1.2)), '#fff4dd', GLOW.lamp);
    out.signs.push({ x: x + Math.sin(yaw) * s * (w + 2.9), y: y + 1.15, z: z + Math.cos(yaw) * s * (w + 2.9), yaw: yaw + (s < 0 ? Math.PI : 0), width: 6, height: 0.8, shop: MOVER });
  }
  if (i % 2) return;
  for (const c of [-6.2, 6.2]) {
    put(box(11.6, 2.5, 2.5, c, 1.75, half), '#f1f3f3', 0, 0.3);
    put(box(11.64, 0.95, 2.54, c, 2.1, half), '#1d272d', 0, 2);
    put(box(11.66, 0.22, 2.56, c, 1.35, half), ['#2f7fc0', '#e8713a', '#3aa37a'][i % 3]);
    put(box(11.2, 0.25, 2.1, c, 3.1, half), '#d5d9da', 0, 0.3);
    put(box(10.8, 0.5, 1.5, c, 0.25, half), '#2b2e30');
  }
}

/** The white tower of round tiers: rings of coloured light at every setback. */
function tiers(buildings: Building[], out: Places) {
  const parts = buildings.filter((b) => pointInArea(-254, -361, b) && b.height > 60).sort((p, q) => p.height - q.height);
  parts.forEach((b, i) => {
    const top = b.y + b.height, color = ['#2f8cff', '#27e0d0', '#ff4f9a'][i % 3];
    for (const f of fronts(b, out, 0.8)) {
      const yaw = Math.atan2(f.nx, f.nz);
      for (const y of [top + 0.35, top - 6.2]) out.parts.push(part(box(f.len + 0.1, 0.5, 0.22, 0, y, 0.14).rotateY(yaw).translate(f.mid[0], 0, f.mid[1]), color, GLOW.neon));
      f.put(box(f.len + 0.3, 1.4, 0.3, 0, top - 0.6, 0.05), '#f8fafa');
    }
  });
}

/** Stepped pyramid on the courthouse. */
function courthouseTop(buildings: Building[], out: Places) {
  const b = buildings.filter((q) => pointInArea(-615, -618, q)).sort((p, q) => q.height - p.height)[0];
  if (!b || b.height < 80) return;
  const [x, z, top] = [-615.4, -619.7, b.y + b.height];
  const put = (g: THREE.BufferGeometry, c: string) => out.parts.push(part(g.rotateY(0.05).translate(x, top, z), c));
  for (const f of fronts(b, out, 5)) {
    f.put(box(f.len + 0.8, 0.7, 0.8, 0, top - 0.3, 0.3), '#ebe9e1');
    for (let k = -3; k <= 3; k++) f.put(cyl(0.6, 0.55, 11, k * 3.2, top - 12, 0.45, 10), '#eeece5');
  }
  for (let i = 0; i < 7; i++) put(box(21 - i * 2.9, 1.9, 21 - i * 2.9, 0, 0.9 + i * 1.85, 0), i % 2 ? '#d9d6cc' : '#e6e4dc');
  put(new THREE.ConeGeometry(1.6, 3.4, 4).rotateY(Math.PI / 4).toNonIndexed().translate(0, 15.2, 0), '#cfccc0');
}

/** Two slabs of flats joined by a roof with a great round hole. */
function roofRing(a: Building, out: Places) {
  const top = a.y + a.height, [x, z] = [-203, 69.5], yaw = -0.24;
  const put = (g: THREE.BufferGeometry, c: string, glow = 0) => out.parts.push(part(g.rotateY(yaw).translate(x, top, z), c, glow));
  const deck = new THREE.Shape([[-15, -17], [15, -17], [15, 17], [-15, 17]].map(([p, q]) => new THREE.Vector2(p, q)));
  deck.holes.push(new THREE.Path().absarc(0, 0, 9.5, 0, Math.PI * 2, true));
  put(new THREE.ExtrudeGeometry(deck, { depth: 1.6, bevelEnabled: false, curveSegments: 20 }).rotateX(-Math.PI / 2).translate(0, 0.5, 0), '#f4f4f1');
  put(new THREE.TorusGeometry(9.4, 0.22, 6, 40).rotateX(Math.PI / 2).translate(0, 0.4, 0), '#ff3b30', GLOW.neon);
}

/** White parking floors with rows of round holes under the two slabs. */
function portholes(b: Building, out: Places) {
  for (const f of fronts(b, out, 6)) {
    const n = Math.floor((f.len - 1) / 2.9);
    f.put(box(f.len + 0.3, 17.4, 0.16, 0, b.y + 13.9, 0.1), '#f8f8f5');
    for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) f.put(new THREE.CircleGeometry(1.02, 14).translate((i - (n - 1) / 2) * 2.9, b.y + 6.7 + k * 2.9, 0.26), '#2c3134');
  }
}

/** The wave of pale slats that shades the lanes of the shopping centre and crosses the avenue. */
function wave(out: Places) {
  const from = -588, to = -326;
  for (let x = from; x <= to; x += 2.6) {
    const t = (x - from) / (to - from), z = 232 + Math.sin(t * 9) * 9, y = 40.5 + Math.sin(t * 13) * 1.9, turn = Math.cos(t * 9) * 0.3;
    out.parts.push(part(new THREE.BoxGeometry(0.16, 1.5, 17).rotateZ(0.5).rotateY(turn).translate(x, y, z), '#eef0ee'));
    if (Math.round((x - from) / 2.6) % 6 === 0) for (const s of [-1, 1]) out.parts.push(part(cyl(0.16, 0.16, 5.4, x, y - 5.6, z + s * 6.5, 7), '#d9dcda', 0, 0.5));
  }
  for (const s of [-7.6, 0, 7.6]) for (let x = from; x < to - 5; x += 7.8) {
    const p = (q: number): [number, number, number] => { const t = (q - from) / (to - from); return [q, 39.6 + Math.sin(t * 13) * 1.9, 232 + Math.sin(t * 9) * 9 + s]; };
    const [a, b] = [p(x), p(x + 7.8)], flat = Math.hypot(b[0] - a[0], b[2] - a[2]);
    out.parts.push(part(box(flat + 0.2, 0.26, 0.26, 0, 0, 0).rotateZ(Math.atan2(b[1] - a[1], flat)).rotateY(Math.atan2(-(b[2] - a[2]), b[0] - a[0])).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), '#dfe2e0', 0, 0.4));
  }
}

/** Colossal round columns round the foot of the towers at the river's mouth. */
function giantColumns(b: Building, map: MapPart, out: Places, world: CollisionWorld) {
  for (const f of fronts(b, out, 8))
    for (let k = 4 - f.len / 2; k < f.len / 2 - 3; k += 6.5) {
      const x = f.mid[0] + f.ux * k + f.nx * 3.4, z = f.mid[1] + f.uz * k + f.nz * 3.4;
      if (map.graph.clearance(x, z, 6) < 2 || map.water.some((w) => pointInArea(x, z, w)) || map.buildings.some((q) => q.base < 2 && pointInArea(x, z, q))) continue;
      const y = groundAt(x, z);
      out.parts.push(part(cyl(1.05, 0.95, 8.6, x, y, z, 14), '#d9d2c2'), part(cyl(1.3, 1.3, 0.5, x, y, z, 14), '#bfb8a8'), part(cyl(1, 1.5, 0.7, x, y + 8.6, z, 14), '#e4decf'));
      world.addPost(x, z, 1.1);
    }
}

/** Keeper's houses and lamps of the drawbridge on the avenue. */
function bridge(map: MapPart, out: Places, world: CollisionWorld) {
  for (const [x, z] of [[-122, -28], [-94, -28], [-119, -126], [-91, -126]] as const) {
    if (map.graph.clearance(x, z, 8) < 2.6) continue;
    const y = Math.max(groundAt(x, z), 2);
    const put = (g: THREE.BufferGeometry, c: string, glow = 0, metal = 0) => out.parts.push(part(g.translate(x, y, z), c, glow, metal));
    put(box(3.6, 5.6, 3.6, 0, 1.2, 0), '#e9e1cf');
    put(box(4, 0.35, 4, 0, 4.1, 0), '#f4eee0');
    put(box(3.3, 2.7, 3.3, 0, 5.6, 0), '#efe7d4');
    for (const s of [-1, 1]) for (const k of [-0.95, 0, 0.95]) {
      put(box(0.7, 1.3, 0.05, k, 5.85, s * 1.67), '#26343b', 0, 2);
      put(box(0.05, 1.3, 0.7, s * 1.67, 5.85, k), '#26343b', 0, 2);
    }
    put(box(4.3, 0.22, 4.3, 0, 7.05, 0), '#e2d8c2');
    put(new THREE.CylinderGeometry(0.1, 2.9, 1.3, 4).rotateY(Math.PI / 4).toNonIndexed().translate(0, 7.8, 0), '#c9beaa');
    world.addBox({ x, z, yaw: 0, hl: 1.8, hw: 1.8 });
  }
  // A dark carved column with a bronze flame halfway over the river.
  const [x, z] = [-93, -84], y = level(x, z, 0) > 0 ? Math.max(groundAt(x, z), 2) : 2;
  if (map.graph.clearance(x, z, 8) > 1.2) {
    const put = (g: THREE.BufferGeometry, c: string, metal = 0) => out.parts.push(part(g.translate(x, y, z), c, 0, metal));
    put(box(2, 1.4, 2, 0, 0.7, 0), '#e4dccb');
    put(cyl(0.72, 0.6, 10.5, 0, 1.4, 0, 14), '#54473a');
    put(cyl(0.85, 1.1, 0.7, 0, 11.9, 0, 14), '#463b31');
    put(new THREE.SphereGeometry(0.9, 12, 8).scale(0.8, 1.9, 0.8).translate(0, 14.1, 0), '#5d4a35', 0.6);
    world.addPost(x, z, 1);
  }
}

/** Column with a gas flame beside the boulevard. */
function torch(out: Places, world: CollisionWorld) {
  const [x, z] = [136.4, -956.5], y = groundAt(x, z);
  const put = (g: THREE.BufferGeometry, c: string, glow = 0) => out.parts.push(part(g.translate(x, y, z), c, glow));
  put(cyl(4.5, 4.5, 0.4, 0, 0, 0, 24), '#c9c2b2');
  put(cyl(0.95, 0.7, 17, 0, 0.4, 0, 16), '#e4dfd2');
  put(cyl(0.8, 1.2, 0.8, 0, 17.4, 0, 16), '#b08a4a');
  put(cyl(0.6, 0.03, 1.9, 0, 18.1, 0, 7), '#ff9a3a', GLOW.neon);
  world.addPost(x, z, 1);
}
