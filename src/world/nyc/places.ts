import * as THREE from 'three';
import type { Placement } from '../../engine/instancing';
import { makeRng } from '../../util';
import type { CollisionWorld } from '../collision';
import { type CityMap, pointInArea, type Shop } from '../osmLoader';
import { box, cyl, GLOW } from '../propModels';
import type { Board } from '../shops';
import { groundAt } from '../terrain';
import { dressNyc } from './looks';
import type { Screen } from './screens';
import { EAST, Parts, UPTOWN, wallAt, type Wall } from './walls';

/**
 * Well-known places of Midtown Manhattan, rebuilt from public facts: sizes, counts, materials and
 * colours. Simplified models of our own; every business name is invented.
 */
export interface NycPlaces {
  parts: THREE.BufferGeometry[];
  boards: Board[];
  screens: Screen[];
  flags: Placement[];
  /** Pools of light on the ground under the screens. */
  glows: Placement[];
  /** Everything a car can run into, added once the walls stand. */
  solids: ((world: CollisionWorld) => void)[];
}

const [E, U] = [EAST, UPTOWN];
const STEEL = '#ccd3d8', DARK = '#1f2326', PALE = '#e2dccf', GOLD = '#d2a13a', VERDIGRIS = '#6f9c86';
/** Grand Central's main hall, clear of the ramps on both sides: south-west corner, width and depth. */
const HALL = { x: 178, z: 384, w: 77, d: 66 };
const hallAt = (a: number, b: number): [number, number] => [HALL.x + E[0] * a + U[0] * b, HALL.z + E[1] * a + U[1] * b];
const CROWN: [number, number] = [394, 486];
const isFestive = (d: Date) => (d.getMonth() === 11) || (d.getMonth() === 10 && d.getDate() > 27) || (d.getMonth() === 0 && d.getDate() < 9);

const sign = (name: string, back: string, letters: string): Shop => ({ x: 0, z: 0, name, back, letters, trade: 'other' });

const cleared = new WeakSet<object>();
/** Take out what the map draws as plain blocks and `buildNyc` builds in detail. Runs once per map, before anything is built. */
export function clearNyc(map: CityMap) {
  if (cleared.has(map)) return;
  cleared.add(map);
  const at = (x: number, z: number, top: number) => (b: CityMap['buildings'][number]) => pointInArea(x, z, b) && b.height > top;
  const gone = [
    // The steel crown, the cathedral, the red steps, the curved canopy and hall of the terminal, the glass cube, the domed church on Park Avenue, the clock tower at Herald Square.
    at(CROWN[0], CROWN[1], 199.5), at(272, -289, 0), at(286, -315, 0), at(320, -285, 0), at(360, -262, 0), at(-416, -348, 0), at(155, 385, 0), at(211, 381, 0), at(175, 467, 0), at(-538, -57, 0), at(593, -867, 0), at(580, -145, 0), at(-640, 619, 0),
  ];
  map.buildings = map.buildings.filter((b) => !gone.some((g) => g(b)));
  // Built in detail as well: the clock tower at Herald Square and the giant.
  const { statues } = map.details, kept: number[] = [];
  for (let i = 0; i < statues.length; i += 3) if (![[-640, 619], [240, -323]].some(([x, z]) => Math.hypot(statues[i] - x, statues[i + 1] - z) < 9)) kept.push(...statues.slice(i, i + 3));
  map.details.statues = kept;
  // The restaurant behind the library has one floor.
  for (const b of map.buildings) if (pointInArea(-240, 298, b) && b.height < 30 && b.landmark !== 'nypl') b.height = 5.5;
  const ring = [hallAt(0, 0), hallAt(HALL.w, 0), hallAt(HALL.w, HALL.d), hallAt(0, HALL.d)].flat();
  const y = Math.max(...[0, 2, 4, 6].map((i) => groundAt(ring[i], ring[i + 1]))) + 0.05;
  map.buildings.push({ rings: [ring], y, base: 0, height: 27, portrait: { at: hallAt(30, 30), style: 'stone', wall: '#e8dfcb', columns: ['stoneBlank'], ground: ['stoneBlank', 'nyGranite'], balcony: null, roof: '#7d8f82' } });
  dressNyc(map);
}

/** Works out all places. Nothing here needs the finished walls, so that the names of the signs are known before they are painted. */
export function buildNyc(map: CityMap, today = new Date()): NycPlaces {
  const out: NycPlaces = { parts: [], boards: [], screens: [], flags: [], glows: [], solids: [] };
  const p = new Parts();
  timesSquare(map, p, out);
  steps(p, out);
  steelCrown(p, map);
  mast(p);
  terminal(p, out);
  cathedral(p, out);
  plaza(p, out, isFestive(today));
  musicHall(map, p, out);
  heraldSquare(map, p, out);
  libraryBack(p);
  domedChurch(p, out);
  goldCrown(p);
  cube(p, out);
  busTerminal(map, p, out);
  marquees(map, p, out);
  const slab = map.buildings.find((b) => b.height > 240 && pointInArea(277, 286, b));
  if (slab) for (const s of [1, -1]) letters(map, out, 277 + U[0] * 30 * s, 286 + U[1] * 30 * s, 'MEH LIFE', slab.y + slab.height - 9, 7.5, 34, 40);
  out.parts = p.list;
  return out;
}

/** A sign on the wall closest to a point. */
function letters(map: CityMap, out: NycPlaces, x: number, z: number, name: string, y: number, height: number, width: number, reach = 9, back = '#26282b', ink = '#ffffff', off = 0.15) {
  const w = high(map, x, z, y, reach);
  if (!w) return;
  const along = clampTo(w, x, z, width / 2);
  out.boards.push({ x: w.x + w.ux * along + w.nx * off, y, z: w.z + w.uz * along + w.nz * off, yaw: Math.atan2(w.nx, w.nz), width: Math.min(width, w.len), height, shop: sign(name, back, ink) });
}
const clampTo = (w: Wall, x: number, z: number, half: number) => {
  const most = Math.max(0, w.len / 2 - half);
  return Math.max(-most, Math.min(most, (x - w.x) * w.ux + (z - w.z) * w.uz));
};
/** The wall near a point that reaches a height, whether or not it starts at the pavement. */
function high(map: CityMap, x: number, z: number, y: number, reach: number): Wall | null {
  return wallAt({ buildings: map.buildings.filter((b) => b.y + b.height > y).map((b) => ({ ...b, base: 0 })) }, x, z, 5, reach);
}

/** Screen on the wall near a point, in a dark frame: width, height of its foot and top above the pavement. */
function screenOn(map: CityMap, p: Parts, out: NycPlaces, x: number, z: number, width: number, y0: number, y1: number) {
  const g = groundAt(x, z), w = high(map, x, z, g + Math.min(y0 + 3, y1), 14);
  if (!w) return;
  const wide = Math.min(width, w.len - 0.4), along = clampTo(w, x, z, wide / 2);
  const [cx, cz] = [w.x + w.ux * along, w.z + w.uz * along], y = g + (y0 + y1) / 2, h = y1 - y0;
  const put = p.frame(cx, y, cz, w.nx, w.nz);
  put(box(wide + 0.5, h + 0.5, 0.7, 0, 0, 0.25), DARK);
  // Service walk under it and struts above.
  put(box(wide + 0.5, 0.12, 1.3, 0, -h / 2 - 0.3, 0.65), '#33383b');
  out.screens.push({ x: cx + w.nx * 0.68, y, z: cz + w.nz * 0.68, yaw: Math.atan2(w.nx, w.nz), width: wide, height: h });
  if (y0 < 30) for (let k = -wide / 2 + 5; k < wide / 2; k += 12) out.glows.push({ x: cx + w.ux * k + w.nx * 9, y: 0, z: cz + w.uz * k + w.nz * 9, yaw: 0, sx: 1, sy: 1 });
}

function timesSquare(map: CityMap, p: Parts, out: NycPlaces) {
  const on = (x: number, z: number, width: number, ...spans: [number, number][]) => { for (const [a, b] of spans) screenOn(map, p, out, x, z, width, a, b); };
  // The narrow tower at 43rd Street: screens from the first floor to the roof.
  on(-542, -47, 9, [6, 15], [16, 30], [31, 46], [47, 60], [61, 78]);
  on(-555, -28, 24, [7, 19], [21, 35]);
  on(-544, -22, 20, [7, 19], [21, 35]);
  // Its counterpart at 47th Street looks back down the square.
  on(-400, -379, 14, [6, 17]);
  on(-400, -388, 16, [20, 34], [35, 50], [51, 64], [65, 80]);
  // West side, from 42nd Street up.
  on(-566, -78, 22, [6, 18], [20, 30]);
  on(-574, -35, 14, [6, 20]);
  on(-540, -112, 26, [6, 22]);
  on(-526, -140, 22, [8, 24]);
  on(-510, -178, 26, [5, 13], [15, 24]);
  on(-500, -210, 20, [6, 22]);
  on(-478, -252, 20, [6, 20], [22, 33]);
  on(-466, -288, 14, [6, 30]);
  on(-458, -322, 20, [6, 15]);
  on(-453, -345, 16, [5, 13]);
  on(-450, -358, 12, [6, 14]);
  // East side.
  on(-499, -82, 24, [6, 18], [19, 25]);
  on(-490, -112, 22, [6, 22], [26, 44]);
  on(-470, -165, 28, [5, 17]);
  on(-462, -190, 18, [4, 17]);
  on(-442, -232, 22, [6, 18], [20, 34]);
  on(-428, -262, 16, [5, 15]);
  on(-405, -298, 20, [5, 15]);
  on(-393, -322, 18, [6, 19], [21, 40]);
  on(-364, -372, 18, [6, 20]);
  on(-352, -395, 16, [6, 22]);
  on(-432, -404, 26, [5, 18], [20, 32]);
  on(-428, -430, 18, [6, 18]);
  fillWalls(map, p, out);
  // The recruiting office on its island: ribbed dark metal, with a flag of light tubes on both long sides.
  const [ix, iz] = [-538.1, -56.9], iy = groundAt(ix, iz);
  for (const s of [-1, 1]) {
    const flag = p.frame(ix, iy, iz, E[0] * s, E[1] * s);
    flag(box(13.2, 6.4, 3.8, 0, 3.2, 1.9), '#4b5054', 0, 0.3); for (let h = 0.3; h < 6.3; h += 0.4) flag(box(13.24, 0.08, 0.1, 0, h, 3.82), '#2c3033');
    for (let i = 0; i < 13; i++) { const short = i > 5; flag(box(short ? 7 : 11.6, 0.26, 0.12, short ? 2.3 : 0, 1.15 + i * 0.35, 3.95), i % 2 ? '#8f8c86' : '#941019', GLOW.neon); }
    flag(box(4.5, 2.42, 0.1, -3.55, 4.31, 3.94), '#14307c', GLOW.neon);
    for (let i = 0; i < 30; i++) flag(new THREE.OctahedronGeometry(0.12).translate(-5.4 + (i % 6) * 0.74, 3.4 + Math.floor(i / 6) * 0.45, 4.02), '#a5a29b', GLOW.neon);
  }
  out.solids.push((world) => world.addBox({ x: ix, z: iz, yaw: Math.atan2(E[0], E[1]), hl: 3.8, hw: 6.6 }));
  // Four clocks and a globe on top of the stepped tower at 43rd Street.
  const [cx, cz] = [-549, -125], cy = groundAt(cx, cz);
  for (const d of [E, U, [-E[0], -E[1]], [-U[0], -U[1]]]) {
    const face = p.frame(cx, cy, cz, d[0], d[1]);
    face(new THREE.CylinderGeometry(3.7, 3.7, 0.5, 24).rotateX(Math.PI / 2).translate(0, 111, 6.6), '#c9b68f'); face(new THREE.CircleGeometry(3.3, 24).translate(0, 111, 6.9), '#efe6cc', GLOW.room);
    face(box(0.3, 2.6, 0.1, 0, 112.2, 7), '#2b2a26'); face(new THREE.BoxGeometry(0.3, 2, 0.1).rotateZ(1.1).translate(-0.8, 111.4, 7), '#2b2a26');
  }
  p.frame(cx, cy, cz, E[0], E[1])(new THREE.SphereGeometry(3, 16, 12).translate(0, 122.4, 0), '#e8dcb8', GLOW.room);
  // The round corner at 43rd Street.
  const [rx, rz] = [-505, -40], ry = groundAt(rx, rz);
  p.frame(rx, ry, rz, -0.35, -0.94)(cyl(8.6, 8.6, 32, 0, 5, 0, 36), DARK);
  out.screens.push({ x: rx, y: ry + 21, z: rz, yaw: Math.atan2(-0.35, -0.94), width: 30, height: 30, round: 8.75 });
  // The ball on its pole, and the numbers' frame below it.
  const top = Math.max(...map.buildings.filter((b) => pointInArea(-553, -14, b)).map((b) => b.y + b.height), 100);
  const mast = p.frame(-553, top, -14, U[0], U[1]);
  mast(cyl(0.35, 0.22, 23, 0, 0, 0, 8), '#d9dcde', 0, 2);
  mast(new THREE.IcosahedronGeometry(1.9, 2).translate(0, 21, 0), '#e8f4ff', GLOW.neon);
  mast(box(9, 0.4, 9, 0, 0.4, 0), '#8b9093');
  for (const s of [-1, 1]) mast(box(0.25, 4, 0.25, s * 3.4, 2.4, 3), '#8b9093');
}

/** Cover whatever else looks onto the square, so that it is bright from end to end. */
function fillWalls(map: CityMap, p: Parts, out: NycPlaces) {
  const rng = makeRng(1904), axis = (z: number) => -540 - (z + 30) * 0.365;
  for (const b of map.buildings) {
    if (b.base > 1 || b.height < 12 || b.rings[0].length > 36) continue;
    const r = b.rings[0];
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length, len = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]);
      const [x, z] = [(r[i] + r[j]) / 2, (r[i + 1] + r[j + 1]) / 2], side = axis(z) - x;
      if (len < 8 || z > -10 || z < -455 || Math.abs(side) > 55) continue;
      let [nx, nz] = [(r[j + 1] - r[i + 1]) / len, -(r[j] - r[i]) / len];
      if (pointInArea(x + nx, z + nz, b)) [nx, nz] = [-nx, -nz];
      // Only fronts that face the square, and not the ones behind something else.
      if (nx * side < Math.abs(side) * 0.55 || map.buildings.some((o) => o !== b && o.height > 8 && pointInArea(x + nx * 3, z + nz * 3, o))) continue;
      const n = Math.ceil(len / 24), g = groundAt(x, z), most = Math.min(b.height - 1, 24 + rng() * 34);
      for (let k = 0; k < n; k++) for (let y0 = 6 + rng() * 2; y0 < most - 5;) {
        const y1 = Math.min(most, y0 + 7 + rng() * 11), t = (k + 0.5) / n - 0.5, w = len / n - 1.2;
        const [cx, cz, cy] = [x + (r[j] - r[i]) * t, z + (r[j + 1] - r[i + 1]) * t, g + (y0 + y1) / 2];
        if (y1 - y0 > 4 && !out.screens.some((s) => Math.abs(s.y - cy) < (s.height + y1 - y0) / 2 + 0.6 && Math.hypot(s.x - cx, s.z - cz) < (s.width + w) / 2 + 0.6)) screenOn(map, p, out, cx, cz, w, y0, y1);
        y0 = y1 + 1.2 + rng() * 2;
      }
    }
  }
}

/** The red glass steps over the ticket booth on the north end of the square. */
function steps(p: Parts, out: NycPlaces) {
  const [x, z] = [-414, -349], y = groundAt(x, z), n = 16, w = 14, run = 0.88;
  const put = p.frame(x, y, z, -U[0], -U[1]);
  for (let i = 0; i < n; i++) {
    const h = ((i + 1) * 4.9) / n;
    put(box(w, 0.09, run - 0.04, 0, h, (n / 2 - i - 0.5) * run), '#d3121f', GLOW.neon);
    put(box(w, 0.2, 0.05, 0, h - 0.14, (n / 2 - i) * run), '#8f0c14', GLOW.neon);
  }
  // Glass sides, and the booth's windows on the street behind.
  for (const s of [-1, 1]) {
    const side = new THREE.Shape([new THREE.Vector2(-7, 0), new THREE.Vector2(7, 0), new THREE.Vector2(-7, 4.9)]);
    put(new THREE.ExtrudeGeometry(side, { depth: 0.08, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(s * (w / 2 + 0.1), 0, 0), '#b9d3da', 0, 2);
  }
  put(box(w, 4.6, 0.3, 0, 2.3, -7.1), '#e9eceb');
  for (let i = 0; i < 9; i++) put(box(1.2, 1.3, 0.1, -5.6 + i * 1.4, 1.9, -7.3), '#1d2529', 0, 2);
  put(box(w + 0.6, 0.9, 0.5, 0, 4.1, -7.35), '#c5131f', GLOW.neon);
  out.solids.push((world) => world.addBox({ x, z, yaw: Math.atan2(U[0], U[1]), hl: 7.3, hw: w / 2 + 0.2 }));
}

/** Seven tiers of steel arches with triangular windows, and the needle. */
function steelCrown(p: Parts, map: CityMap) {
  const shaft = map.buildings.filter((b) => pointInArea(CROWN[0], CROWN[1], b));
  if (!shaft.length) return;
  const y = Math.max(...shaft.map((b) => b.y + b.height));
  const profile = (w: number, h: number, k = 1.9) => Array.from({ length: 17 }, (_, i) => {
    const t = (i / 16) * 2 - 1;
    return new THREE.Vector2(t * w, h * (1 - Math.abs(t) ** k));
  });
  for (const dir of [E, U]) {
    const put = p.frame(CROWN[0], y, CROWN[1], dir[0], dir[1]);
    for (let t = 0; t < 7; t++) {
      // Every tier is an arch that runs through from front to back, narrower and set back from the last.
      const w = 10.6 * (1 - t * 0.115), h = 15 - t * 0.4, foot = t * 8.6, deep = 21.4 - t * 2.9;
      const curve = profile(w, h);
      put(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w, -9), ...curve, new THREE.Vector2(w, -9)]), { depth: deep, bevelEnabled: false }).translate(0, foot, -deep / 2), t % 2 ? '#c2cad0' : STEEL, 0, 2);
      for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
        const a = -0.78 + i * 0.26, r = 0.8;
        const [cx, cy] = [a * w * r, h * (1 - Math.abs(a) ** 1.9) * r - 0.4], q = 1.05 - t * 0.06;
        const tri = new THREE.BufferGeometry().setFromPoints([[-0.62, -0.7], [0.62, -0.7], [0, 0.95]].map(([u, v]) => new THREE.Vector3(cx + u * q * 1.2, foot + cy + v * q * 1.5, deep / 2 + 0.06)));
        tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
        tri.computeVertexNormals();
        put(s < 0 ? tri.rotateY(Math.PI) : tri, '#2a2d30', GLOW.lamp);
      }
    }
    // Eagle heads that look out from the corners below.
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) if (dir === E) put(new THREE.ConeGeometry(0.7, 5, 6).rotateX(Math.PI / 2 * sz).rotateY((Math.PI / 4) * sx * sz).translate(sx * 12, -1.5, sz * 12), STEEL, 0, 2);
  }
  p.frame(CROWN[0], y, CROWN[1], E[0], E[1])(new THREE.CylinderGeometry(0.12, 2.3, 60, 8).translate(0, 89, 0), STEEL, 0, 2);
}

/** Wings and lit bands on the mast of the tower at 34th Street. */
function mast(p: Parts) {
  const [x, z] = [-478, 838], y = groundAt(x, z);
  const put = p.frame(x, y, z, E[0], E[1]);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    put(new THREE.BoxGeometry(0.8, 42, 4.6).translate(0, 351, 5.4).rotateY(a), '#cfd2d2', 0, 2);
    put(new THREE.BoxGeometry(2.4, 44, 0.3).translate(0, 352, 5.2).rotateY(a), '#dfe6ea', GLOW.lamp);
  }
  put(cyl(5.2, 5.2, 3.2, 0, 372, 0, 16), '#dfe6ea', GLOW.lamp);
  put(cyl(5.6, 4.6, 5, 0, 376, 0, 16), '#cfd2d2', 0, 2);
  // Floodlit edges of the top terraces.
  for (const [w, h] of [[42, 291], [34, 311], [30, 321]]) for (let i = 0; i < 4; i++) put(new THREE.BoxGeometry(w, 0.7, 0.4).translate(0, h, w / 2 + 0.6).rotateY((i * Math.PI) / 2), '#e8ecee', GLOW.lamp);
  // The three-storey entrance on the avenue.
  const door = p.frame(x + E[0] * 65.5, groundAt(x + E[0] * 70, z + E[1] * 70), z + E[1] * 65.5, E[0], E[1]);
  door(box(26, 20, 1.2, 0, 10, 0.4), PALE);
  for (const k of [-6.4, 0, 6.4]) { door(box(3.8, 15.5, 0.3, k, 8.6, 1.1), DARK, 0, 2); door(box(0.5, 16, 0.5, k - 2.2, 8.4, 1.2), '#8d7a4e', 0, 2); door(box(0.5, 16, 0.5, k + 2.2, 8.4, 1.2), '#8d7a4e', 0, 2); }
  door(box(20, 1, 1.4, 0, 4.4, 1.3), '#8d7a4e', 0, 2);
}

/** The great front on 42nd Street: three tall arches between pairs of fluted columns, a clock under a group of figures, and the viaduct before it. */
function terminal(p: Parts, out: NycPlaces) {
  const [x, z] = hallAt(HALL.w / 2, 0), y = groundAt(x, z);
  const put = p.frame(x, y, z, -U[0], -U[1], GLOW.flood);
  const stone = '#d6cab3', light = '#ded3bd', shade = '#a1967f', w = HALL.w;
  const arch = (r: number, foot: number, spring: number, deep: number, at: number, color: string, metal = 0, glow = 0) => {
    const s = new THREE.Shape();
    s.moveTo(-r, foot); s.lineTo(-r, spring); s.absarc(0, spring, r, Math.PI, 0, true); s.lineTo(r, foot);
    put(new THREE.ExtrudeGeometry(s, { depth: deep, bevelEnabled: false, curveSegments: 10 }).translate(at, 0, 0), color, glow, metal);
  };
  // Shops at street level under a terrace with a balustrade.
  put(box(w + 1.5, 5.6, 2.6, 0, 2.8, 1), '#c4b8a0');
  for (let k = -33; k <= 33; k += 6.6) { put(box(4.6, 3.4, 0.2, k, 1.8, 2.32), '#2a2d2e', GLOW.room, 2); put(box(4.8, 0.12, 1.5, k, 3.9, 3), '#8e2323'); put(box(4.8, 0.45, 0.08, k, 3.7, 3.74), '#a42a2a'); }
  put(box(w + 2.4, 0.5, 4, 0, 5.8, 1.6), stone);
  put(box(w + 2, 0.22, 0.4, 0, 7.2, 3.3), light);
  for (let k = -w / 2; k <= w / 2; k += 1.1) put(box(0.26, 1, 0.26, k, 6.55, 3.3), light);
  for (const k of [-19, 0, 19]) {
    arch(5.5, 6, 17.6, 0.7, k, light);
    arch(4.9, 6, 17.5, 0.8, k, shade);
    arch(4.5, 6, 17.4, 0.9, k, '#20272b', 2, GLOW.room);
    for (const m of [-3, -1.5, 0, 1.5, 3]) put(box(0.2, 14.6 - Math.abs(m), 0.25, k + m, 13.2 - Math.abs(m) / 2, 0.98), '#4b5245');
    for (const m of [8.6, 11.2, 13.8, 16.4, 19]) put(box(m > 17 ? 8 : 9, 0.16, 0.25, k, m, 0.98), '#4b5245');
    put(box(1.5, 1.9, 1.2, k, 23, 0.7), light);
  }
  for (const k of [-28.5, -9.5, 9.5, 28.5]) {
    for (const s of [-2.4, 2.4]) {
      put(box(2.2, 1.2, 2.2, k + s, 6.6, 2), stone);
      put(cyl(0.98, 0.84, 14.8, k + s, 7.2, 2, 14), light);
      // Fluting, as dark grooves on the side that is seen.
      for (let i = -3; i <= 3; i++) put(box(0.1, 13.6, 0.08, k + s + Math.sin(i * 0.42) * 0.93, 14.4, 2 + Math.cos(i * 0.42) * 0.93), shade);
      put(box(2.1, 1, 2.1, k + s, 22.4, 2), light);
    }
    // Between the two columns a tall window, and an oval one above it.
    put(box(2, 7, 0.4, k, 10.6, 0.2), light); put(box(1.5, 6.2, 0.4, k, 10.4, 0.3), '#262c2f', GLOW.room, 2);
    put(new THREE.CircleGeometry(1.15, 16).scale(1, 1.25, 1).translate(k, 18.3, 0.16), light); put(new THREE.CircleGeometry(0.8, 16).scale(1, 1.3, 1).translate(k, 18.3, 0.22), '#262c2f', 0, 2);
  }
  put(box(w + 1.5, 2.4, 3.8, 0, 24.1, 1.2), stone);
  for (let k = -w / 2; k <= w / 2; k += 1.3) put(box(0.6, 0.4, 0.5, k, 25.4, 3.3), light);
  put(box(w + 3.4, 0.6, 5.6, 0, 25.9, 1.7), light);
  put(box(w, 3, 2.6, 0, 27.7, 0.6), '#cbbfa7');
  put(box(w + 0.8, 0.4, 3.2, 0, 29.3, 0.7), stone);
  // Round-headed blocks at both corners, and the clock with its three figures as one dark mass.
  for (const s of [-1, 1]) { put(new THREE.CylinderGeometry(3.6, 3.6, 2.4, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(s * (w / 2 - 4), 29, 0.8), stone); put(new THREE.SphereGeometry(1.7, 9, 7).scale(1.2, 1.1, 0.5).translate(s * (w / 2 - 4), 30.4, 2), shade); }
  put(box(21, 2.6, 3.6, 0, 30.2, 0.9), stone);
  const fig = (g: THREE.BufferGeometry, color = '#8f8672', glow = 0, metal = 0) => put(g.translate(0, -30, 0).scale(1.42, 1.42, 1.42).translate(0, 30, 0), color, glow, metal);
  fig(new THREE.TorusGeometry(1.95, 0.34, 7, 24).translate(0, 32, 1.4), '#a08a4c'); fig(new THREE.CircleGeometry(1.75, 24).translate(0, 32, 1.42), '#f2ead2', GLOW.room);
  for (const [l, a] of [[1.35, 0.6], [0.95, -1.1]]) fig(new THREE.BoxGeometry(0.14, l, 0.06).translate(0, l / 2, 0).rotateZ(a).translate(0, 32, 1.5), '#2b2a26');
  fig(new THREE.CylinderGeometry(3.6, 4.6, 2.6, 12).scale(1.25, 1, 0.42).translate(0, 32.4, 0.4));
  fig(cyl(0.62, 0.5, 1.6, -0.35, 34.2, 0.6, 9)); fig(cyl(0.3, 0.36, 1.7, 0.55, 33.4, 0.9, 7)); fig(cyl(0.6, 0.78, 1.5, 0, 35.4, 0.6, 9)); fig(new THREE.SphereGeometry(0.44, 9, 7).translate(0.1, 37.4, 0.7)); fig(new THREE.CylinderGeometry(0.55, 0.5, 0.2, 10).translate(0.1, 37.8, 0.7));
  fig(new THREE.CylinderGeometry(0.17, 0.24, 2, 6).rotateZ(1.25).translate(-1.5, 36.7, 0.9)); fig(new THREE.CylinderGeometry(0.17, 0.24, 1.6, 6).rotateZ(-0.7).translate(0.9, 36, 0.9));
  for (const s of [-1, 1]) {
    // The eagle's wings behind the middle figure, and one seated figure at each side.
    fig(new THREE.ConeGeometry(1.2, 3.4, 5).scale(1, 1, 0.35).rotateZ(-s * 0.95).translate(s * 1.9, 35.2, 0));
    fig(cyl(0.72, 0.62, 1.7, s * 3.3, 32.4, 0.9, 8)); fig(new THREE.SphereGeometry(0.42, 8, 6).translate(s * 3.2, 34.7, 1)); fig(new THREE.SphereGeometry(1.1, 9, 7).scale(1.9, 0.7, 0.9).translate(s * 4.6, 31.9, 1)); fig(new THREE.CylinderGeometry(0.18, 0.24, 1.7, 6).rotateZ(s * 0.9).translate(s * 4.2, 33.6, 1));
  }
  out.boards.push({ x: x - U[0] * 2.75, y: y + 30.1, z: z - U[1] * 2.75, yaw: Math.atan2(-U[0], -U[1]), width: 17, height: 1.6, shop: sign('GRANDER CENTRAL TERMINAL', '#cdc1a9', '#4a4334') });
  // The green pitched roof over the concourse behind.
  const [rx, rz] = hallAt(HALL.w / 2, HALL.d / 2);
  p.frame(rx, y + 27, rz, -U[0], -U[1])(new THREE.CylinderGeometry(0.35, 0.72, 8, 4, 1, false, Math.PI / 4).scale(w * 0.62, 1, HALL.d * 0.7).translate(0, 4, 0), VERDIGRIS);
  viaduct(p, out);
}

/** Park Avenue crosses 42nd Street on a flat steel arch. Only the bridge is drawn: in the game all roads stay on the ground, and lead through under it. */
function viaduct(p: Parts, out: NycPlaces) {
  // Along the middle of the avenue, southwards from the crossing with the ramps.
  const [dx, dz] = [-0.494, 0.869], at = (t: number): [number, number] => [201 + dx * t, 421 + dz * t];
  const NORTH = -20, FOOT = 18, END = 52, HALF = 5.9, [ox, oz] = at(0), y = groundAt(ox, oz);
  const put = p.frame(ox, y, oz, dx, dz), GREEN = '#8d9c86', RAIL = '#9aa892', STONE = '#8d8475';
  const under = (t: number) => 5.7 - 3.2 * Math.abs((t + 1) / 19) ** 4;
  for (const s of [-1, 1]) {
    const side = new THREE.Shape([[NORTH, 7], [FOOT, 7], ...Array.from({ length: 20 }, (_, i) => FOOT - (i * (FOOT - NORTH)) / 19).map((t) => [t, under(t)])].map(([t, h]) => new THREE.Vector2(-t, h)));
    put(new THREE.ExtrudeGeometry(side, { depth: 0.3, bevelEnabled: false }).rotateY(Math.PI / 2).translate(s * HALF - 0.15, 0, 0), GREEN);
    put(box(0.6, 0.22, FOOT - NORTH, s * (HALF + 0.1), 6.95, (FOOT + NORTH) / 2), RAIL);
  }
  for (let t = NORTH + 1; t < FOOT; t += 2.6) put(box(HALF * 2, 0.6, 0.25, 0, 6.25, t), '#737f6c');
  put(box(HALF * 2, 0.35, END - NORTH, 0, 6.8, (END + NORTH) / 2), '#5f6358');
  // Cast railing of rings, over the bridge and the stone part behind it.
  for (const s of [-1, 1]) {
    for (const h of [7.15, 8.2]) put(box(0.12, 0.12, END - NORTH, s * HALF, h, (END + NORTH) / 2), RAIL);
    for (let t = NORTH + 0.8; t < END; t += 1.6) put(new THREE.TorusGeometry(0.44, 0.07, 4, 10).rotateY(Math.PI / 2).translate(s * HALF, 7.68, t), RAIL);
    for (let t = NORTH; t < END; t += 8) put(box(0.35, 1.5, 0.35, s * HALF, 7.7, t), RAIL);
    // Stone walls with blind arches stand on both sides of the road.
    put(box(1.2, 6.7, END - FOOT, s * 5.3, 3.35, (END + FOOT) / 2), STONE);
    put(box(1.6, 8.7, 2, s * 5.3, 4.35, FOOT + 0.4), '#9a9181');
    for (let t = FOOT + 6; t < END - 3; t += 6.5) { put(box(0.15, 3.4, 4.2, s * 5.95, 2.2, t), '#23282a', 0, 2); put(new THREE.CylinderGeometry(2.1, 2.1, 0.15, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(s * 5.95, 3.9, t), '#23282a', 0, 2); }
    out.solids.push((world) => {
      const [cx, cz] = at((END + FOOT) / 2);
      world.addBox({ x: cx + dz * 5.3 * s, z: cz - dx * 5.3 * s, yaw: Math.atan2(dx, dz), hl: (END - FOOT) / 2, hw: 0.6 });
    });
  }
  put(box(12.6, 1.7, 0.8, 0, 6.6, END), '#9a9181');
  for (const s of [-1, 1]) {
    const [bx, bz] = at(7);
    out.boards.push({ x: bx + dz * (HALF + 0.2) * s, y: y + 6.4, z: bz - dx * (HALF + 0.2) * s, yaw: Math.atan2(dz * s, -dx * s), width: 4.6, height: 0.62, shop: sign('PERSHING SQUARE', '#1f4a37', '#e9ead9') });
  }
}

/** White marble, twin spires a hundred metres high, a rose window over the middle door. */
function cathedral(p: Parts, out: NycPlaces) {
  const W: [number, number] = [-E[0], -E[1]];
  const [x, z] = [278, -302.5], y = groundAt(x, z), marble = '#cbc7bb', trim = '#d9d5c9', grey = '#a29e92';
  const put = p.frame(x, y, z, W[0], W[1], GLOW.flood);
  const pinnacle = (a: number, h: number, d: number, s: number, foot = 0) => {
    put(box(s, h - foot, s, a, (h + foot) / 2, d), marble);
    put(new THREE.ConeGeometry(s * 0.68, s * 3.4, 4, 1).rotateY(Math.PI / 4).translate(a, h + s * 1.7, d), trim);
  };
  const lancet = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, 0); s.lineTo(-w, h); s.quadraticCurveTo(-w * 0.9, h + w * 1.3, 0, h + w * 1.9); s.quadraticCurveTo(w * 0.9, h + w * 1.3, w, h); s.lineTo(w, 0);
    return s;
  };
  const pointed = (a: number, foot: number, w: number, h: number, d: number, color: string, glow = 0, metal = 0, deep = 0.3) => put(new THREE.ExtrudeGeometry(lancet(w, h), { depth: deep, bevelEnabled: false, curveSegments: 5 }).translate(a, foot, d), color, glow, metal);
  // Middle of the front with its gable.
  const gable = new THREE.Shape([new THREE.Vector2(-7.5, 0), new THREE.Vector2(7.5, 0), new THREE.Vector2(7.5, 30), new THREE.Vector2(0, 47), new THREE.Vector2(-7.5, 30)]);
  put(new THREE.ExtrudeGeometry(gable, { depth: 2.4, bevelEnabled: false }).translate(0, 0, -2.4), marble);
  // A steep gable stands over each door, and the rose sits in a great pointed arch.
  const hood = (a: number, half: number, foot: number, top: number, d: number) => {
    const s = new THREE.Shape([new THREE.Vector2(-half, foot), new THREE.Vector2(half, foot), new THREE.Vector2(0, top)]);
    s.holes.push(new THREE.Path([new THREE.Vector2(-half * 0.74, foot - 0.01 + 0.3), new THREE.Vector2(0, top - (top - foot) * 0.2), new THREE.Vector2(half * 0.74, foot + 0.3)]));
    put(new THREE.ExtrudeGeometry(s, { depth: 0.7, bevelEnabled: false }).translate(a, 0, d), trim);
    put(new THREE.CircleGeometry(half * 0.2, 12).translate(a, foot + (top - foot) * 0.4, d + 0.3), trim);
    put(cyl(0.16, 0.05, 1.8, a, top - 0.2, d + 0.35, 5), trim);
  };
  pointed(0, 0, 5.2, 9.5, 0, trim, 0, 0, 1.6); pointed(0, 0, 4.4, 8.8, 0.8, grey, 0, 0, 0.9); pointed(0, 0, 3.6, 7.6, 0.9, trim, 0, 0, 0.9); pointed(0, 0, 2.9, 6.6, 1, '#4d463a', 0, 0, 0.9); pointed(0, 0, 2.5, 3.2, 1.1, '#5b4127', 0, 0, 0.9);
  hood(0, 6, 11, 23.5, 1);
  pointed(0, 21, 5.9, 8.6, 0, trim, 0, 0, 0.3); pointed(0, 21.4, 5.3, 8, 0, grey, 0, 0, 0.36);
  for (let i = -5; i <= 5; i++) pointed(i * 1.02, 20.3, 0.36, 1.5, 0.2, '#3a3d3d', 0, 0, 0.2);
  put(box(14.6, 0.5, 0.9, 0, 23, 0.2), trim);
  put(new THREE.TorusGeometry(4.2, 0.42, 6, 28).translate(0, 26.5, 0.42), trim);
  put(new THREE.CircleGeometry(4, 28).translate(0, 26.5, 0.4), '#28313a', GLOW.room, 2);
  for (let i = 0; i < 12; i++) put(new THREE.BoxGeometry(0.2, 3.9, 0.2).translate(0, 2, 0.25).rotateZ(i * 0.5236).translate(0, 26.5, 0.25), trim);
  for (let i = 0; i < 12; i++) put(new THREE.TorusGeometry(0.8, 0.12, 4, 10).translate(Math.cos((i + 0.5) * 0.5236) * 2.9, 26.5 + Math.sin((i + 0.5) * 0.5236) * 2.9, 0.45), trim);
  put(cyl(0.25, 0.1, 5, 0, 46.5, -1.2, 6), trim);
  put(box(2, 0.4, 0.4, 0, 49.5, -1.2), trim);
  for (const s of [-1, 1]) {
    const a = s * 14.2;
    // Tower: square, then eight-sided, then the openwork spire.
    put(box(11.6, 41, 11.6, a, 20.5, -5), marble);
    pointed(a, 0, 3.1, 6.4, 0.8, trim, 0, 0, 0.9); pointed(a, 0, 2.5, 5.7, 1, grey, 0, 0, 0.9); pointed(a, 0, 1.9, 4.8, 1.1, '#5b4127', 0, 0, 0.9);
    hood(a, 3.9, 7.6, 15.4, 0.9); hood(a, 2.9, 25.6, 30.2, 0.8);
    // Buttresses that step back as they rise.
    for (const e of [-5.1, 5.1]) for (const [foot, h, deep] of [[0, 15, 3.4], [0, 28, 2.3], [0, 40, 1.3]]) {
      put(box(1.9, h - foot, deep, a + e, (h + foot) / 2, 0.7 + deep / 2), marble);
      put(new THREE.ConeGeometry(1.35, 2.6, 4, 1).rotateY(Math.PI / 4).scale(1, 1, deep / 2.2).translate(a + e, h + 1.3, 0.7 + deep / 2), trim);
    }
    for (const h of [16.5, 28.4, 40.2]) put(box(12, 0.5, 12, a, h, -5), trim);
    pointed(a, 17, 2.4, 6, 0.75, trim, 0, 0, 0.2); pointed(a, 17.3, 1.9, 5.5, 0.8, '#28313a', 0, 2);
    for (const k of [-0.95, 0, 0.95]) put(box(0.13, 7, 0.1, a + k, 20.6, 1.15), trim);
    for (const k of [-1.7, 1.7]) { pointed(a + k, 29, 1.2, 7, 0.75, trim, 0, 0, 0.2); pointed(a + k, 29.2, 0.85, 6.6, 0.8, '#2b3035'); }
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { pinnacle(a + i * 5.9, 45, -5 + j * 5.9, 1.9); pinnacle(a + i * 3.7, 56, -5 + j * 3.7, 0.9, 41); }
    put(cyl(5, 4.7, 14, a, 41, -5, 8), marble);
    for (let i = 0; i < 8; i++) put(new THREE.ExtrudeGeometry(lancet(0.85, 8.4), { depth: 0.2, bevelEnabled: false, curveSegments: 4 }).translate(0, 42.6, 4.45).rotateY((i + 0.5) * 0.7854).translate(a, 0, -5), '#2b3035');
    put(cyl(5.4, 5.4, 0.7, a, 54.6, -5, 8), trim);
    put(new THREE.CylinderGeometry(0.16, 4.5, 43, 8).translate(a, 77, -5), marble);
    for (let i = 0; i < 8; i++) for (let k = 0; k < 9; k++) {
      const h = 57 + k * 4.4, r = 4.5 * (1 - (h - 55.5) / 43) + 0.1;
      put(new THREE.OctahedronGeometry(0.42 * (1 - k * 0.06)).translate(Math.cos((i + 0.5) * 0.7854) * r + a, h, Math.sin((i + 0.5) * 0.7854) * r - 5), trim);
    }
    put(box(1.6, 0.3, 0.3, a, 99.4, -5), trim); put(box(0.3, 3, 0.3, a, 99.4, -5), trim);
  }
  // Nave, aisles, crossing and choir behind.
  const hull = (w: number, h: number, rise: number, from: number, to: number, at = 0) => put(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w, 0), new THREE.Vector2(w, 0), new THREE.Vector2(w, h), new THREE.Vector2(0, h + rise), new THREE.Vector2(-w, h)]), { depth: to - from, bevelEnabled: false }).translate(at, 0, -to), marble);
  const slate = (w: number, h: number, rise: number, from: number, to: number) => { for (const s of [-1, 1]) { const l = Math.hypot(w, rise) + 0.5; put(new THREE.BoxGeometry(l, 0.3, to - from).rotateZ(-s * Math.atan2(rise, w)).translate((s * w) / 2, h + rise / 2 + 0.2, -(from + to) / 2), '#7f8487'); } };
  hull(8, 27, 9, 8, 92); slate(8, 27, 9, 8, 92);
  hull(15.5, 14, 0.5, 10, 88); put(box(31.4, 0.4, 78, 0, 14.5, -49), '#8b8f90');
  put(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-7, 0), new THREE.Vector2(7, 0), new THREE.Vector2(7, 27), new THREE.Vector2(0, 36), new THREE.Vector2(-7, 27)]), { depth: 45, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-22.5, 0, -58), marble);
  put(cyl(8, 8, 27, 0, 0, -92, 8), marble); put(new THREE.ConeGeometry(8.4, 9, 8).translate(0, 31.5, -92), '#7f8487');
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) {
    const d = -14 - i * 8.6;
    if (Math.abs(d + 58) < 8) continue;
    pinnacle(s * 16, 17, d, 1.1);
    for (const [u, foot, h, w] of [[15.55, 3, 6, 1.5], [8.05, 17, 5.5, 1.5]]) put(new THREE.ExtrudeGeometry(lancet(w, h), { depth: 0.15, bevelEnabled: false, curveSegments: 5 }).rotateY((s * Math.PI) / 2).translate(s * u, foot, d - 4.3), '#28313a', 0, 2);
    // Flying buttresses.
    put(new THREE.BoxGeometry(8.6, 0.6, 0.7).rotateZ(-s * 0.75).translate(s * 11.7, 20.4, d), marble);
  }
  for (const s of [-1, 1]) { put(new THREE.ExtrudeGeometry(lancet(3, 13), { depth: 0.2, bevelEnabled: false }).rotateY((s * Math.PI) / 2).translate(s * 22.6, 9, -51), '#28313a', 0, 2); for (const k of [-7.4, 7.4]) pinnacle(s * 22, 31, -51 + k, 1.4); }
  put(box(40, 0.35, 5, 0, 0.17, 3.2), '#c6c2b7'); put(box(36, 0.7, 3.4, 0, 0.35, 2.6), '#cfcbc0');
  out.solids.push((world) => {
    const yaw = Math.atan2(E[0], E[1]);
    const solid = (d: number, hl: number, hw: number) => world.addBox({ x: x + E[0] * d, z: z + E[1] * d, yaw, hl, hw });
    solid(3.2, 7.6, 20.4); solid(50, 40, 15.8); solid(51, 7.4, 22.6); solid(94, 6, 8);
  });
}

/** The sunken rink with its golden figure, the ring of flags, the tree in winter, and the giant with his rings on the avenue. */
function plaza(p: Parts, out: NycPlaces, festive: boolean) {
  // 'f' runs from the tall slab towards Fifth Avenue.
  const at = (f: number, s: number): [number, number] => [108 + E[0] * f + U[0] * s, -300 + E[1] * f + U[1] * s];
  const [x, z] = at(21, 0), y = groundAt(x, z);
  const put = p.frame(x, y, z, E[0], E[1]);
  put(box(33, 0.24, 17, 0, 0.1, 0), '#b4cad6', 0, 2);
  for (const s of [-1, 1]) { put(box(34, 0.9, 0.35, 0, 0.45, s * 8.9), '#8c8576'); put(box(0.35, 0.9, 18, s * 17, 0.45, 0), '#8c8576'); put(box(34, 0.08, 0.1, 0, 1.05, s * 8.9), '#b08d4a', 0, 2); }
  out.solids.push((world) => world.addBox({ x, z, yaw: Math.atan2(E[0], E[1]), hl: 9.1, hw: 17.2 }));
  // Golden figure in front of a wall of red granite, a ring around it and jets of water below.
  const [gx, gz] = at(10, 0), gold = p.frame(gx, y, gz, E[0], E[1]);
  gold(box(20, 4.2, 0.9, 0, 2.1, -1.4), '#8f5b4a'); gold(box(9, 1.1, 2.6, 0, 0.55, 0.4), '#6d6a62');
  gold(new THREE.TorusGeometry(2.2, 0.16, 6, 28).rotateX(-0.25).translate(0, 3.3, 0.6), GOLD, 0, 2);
  gold(new THREE.CapsuleGeometry(0.42, 1.4, 4, 9).rotateZ(1.15).translate(0, 3.4, 0.9), GOLD, 0, 2); gold(new THREE.SphereGeometry(0.34, 9, 7).translate(1.2, 4.05, 0.9), GOLD, 0, 2);
  for (const [a, l, u, v] of [[0.5, 1.5, 1.4, 4.6], [2.2, 1.4, 0.4, 2.9], [1.7, 1.7, -1.3, 3], [1.2, 1.6, -1.5, 2.5]]) gold(new THREE.CapsuleGeometry(0.17, l, 3, 7).rotateZ(-a).translate(u, v, 0.95), GOLD, 0, 2);
  for (let i = 0; i < 9; i++) gold(cyl(0.07, 0.03, 1.5 + (i % 3) * 0.4, -4 + i, 1.1, 0.9, 5), '#cfe4ea');
  // Flags all round, on poles close together.
  const colors = ['#b8202c', '#1f3f8f', '#f1efe8', '#1f7a3f', '#e8b820', '#2f86c9', '#d9622b'];
  let n = 0;
  const pole = (f: number, s: number) => {
    const [a, b] = at(f, s);
    out.flags.push({ x: a, y: 0, z: b, yaw: 0.6 + (n % 5) * 0.12, sx: 1, sy: 1, color: new THREE.Color(colors[(n * 3) % colors.length]) });
    n++;
  };
  for (let s = -21; s <= 21; s += 3.5) pole(33.5, s);
  for (let f = 12; f <= 32; f += 3.4) { pole(f, -21); pole(f, 21); }
  if (festive) {
    // The spruce stands behind the figure from the end of November.
    const [tx, tz] = at(4.6, 0), tree = p.frame(tx, y, tz, E[0], E[1]), rng = makeRng(1931);
    tree(cyl(0.5, 0.4, 3, 0, 0, 0, 8), '#5a4632');
    for (let i = 0; i < 11; i++) {
      const cone = new THREE.ConeGeometry(6.3 * (1 - (i / 11.6) ** 1.25), 4, 14, 1, true).toNonIndexed(), q = cone.getAttribute('position');
      for (let k = 0; k < q.count; k++) if (q.getY(k) < 0) q.setY(k, q.getY(k) - Math.abs(Math.sin(k * 12.9)) * 0.8);
      cone.computeVertexNormals();
      tree(cone.rotateY(i).translate(0, 3.8 + i * 1.75, 0), i % 2 ? '#27422b' : '#1f3824');
    }
    const bulbs = ['#ff3b30', '#ffcf3f', '#2fa8ff', '#36d06a', '#ff7ad1', '#ffffff'];
    for (let i = 0; i < 420; i++) {
      const h = rng() ** 1.35, a = rng() * 6.283, r = 6.3 * (1 - h ** 1.25) + 0.25;
      tree(new THREE.OctahedronGeometry(0.15).translate(Math.cos(a) * r, 2.4 + h * 19.4, Math.sin(a) * r), bulbs[i % 6], GLOW.neon);
    }
    for (let i = 0; i < 6; i++) tree(new THREE.ConeGeometry(0.3, 1.9, 4).translate(0, 0.9, 0).rotateZ(i * 1.0472).translate(0, 23.6, 0), '#fff6d8', GLOW.neon);
    out.solids.push((world) => world.addPost(tx, tz, 1.2));
  }
  // The bronze giant faces the cathedral, a skeleton globe on his shoulders.
  const [ax, az] = [240, -323.5], giant = p.frame(ax, groundAt(ax, az), az, E[0], E[1]), BRONZE = '#4f5b4c';
  giant(box(2.4, 2.8, 2.4, 0, 1.4, 0), '#a89d86');
  for (const s of [-1, 1]) { giant(new THREE.CapsuleGeometry(0.26, 1.7, 3, 8).rotateX(s * 0.25).translate(s * 0.35, 3.9, s * 0.3), BRONZE, 0, 0.4); giant(new THREE.CapsuleGeometry(0.2, 1.5, 3, 8).rotateZ(-s * 1.1).translate(s * 1.1, 6.7, 0), BRONZE, 0, 0.4); }
  giant(cyl(0.45, 0.72, 1.7, 0, 4.9, 0, 9), BRONZE, 0, 0.4); giant(new THREE.SphereGeometry(0.34, 9, 7).translate(0, 7, 0.25), BRONZE, 0, 0.4);
  for (const [a, b] of [[0, 0], [Math.PI / 2, 0], [0, Math.PI / 2], [0.5, 0.9]]) giant(new THREE.TorusGeometry(2.7, 0.1, 5, 32).rotateX(a).rotateY(b).translate(0, 9.6, 0), BRONZE, 0, 0.4);
  // Four square pillars before a hall of gold leaf, behind him.
  const [hx, hz] = [230.6, -328.4], porch = p.frame(hx, groundAt(ax, az), hz, E[0], E[1], GLOW.flood);
  porch(box(16, 13, 0.4, 0, 6.5, 0.1), '#b98f3e', GLOW.room); for (const k of [-7, -2.4, 2.4, 7]) porch(box(2, 14, 1.8, k, 7, 0.9), '#ddd2ba'); porch(box(16.2, 4, 2, 0, 15, 0.9), '#ddd2ba');
  // Beds of flowers between low hedges lead down to the rink.
  for (let i = 0; i < 5; i++) {
    const [bx, bz] = [176 + E[0] * (i * 9 - 18), -268 + E[1] * (i * 9 - 18)], bed = p.frame(bx, groundAt(bx, bz), bz, E[0], E[1]);
    bed(box(4.6, 0.5, 7, 0, 0.25, 0), '#8c8576'); bed(box(4.2, 0.95, 6.6, 0, 0.48, 0), '#2f5230');
    const blooms = [['#e3b51f', '#b04a9c', '#d9691f'], ['#b04a9c', '#e3b51f', '#c03a3a'], ['#d9691f', '#efe9dc', '#e3b51f']][i % 3];
    blooms.forEach((c, k) => bed(new THREE.SphereGeometry(1, 9, 5, 0, 6.3, 0, 1.57).scale(0.8, 0.65, 2.9).translate((k - 1) * 1.3, 0.9, 0), c));
    out.solids.push((world) => world.addBox({ x: bx, z: bz, yaw: Math.atan2(E[0], E[1]), hl: 3.5, hw: 2.3 }));
  }
  out.solids.push((world) => world.addBox({ x: ax, z: az, yaw: Math.atan2(E[0], E[1]), hl: 1.2, hw: 1.2 }));
}

/** A lit canopy along a wall, with rows of bulbs underneath and neon lines on its edge. */
function canopy(p: Parts, w: Wall, along: number, width: number, y: number, depth: number, height: number, face: string, neon: string) {
  const put = p.frame(w.x + w.ux * along, y, w.z + w.uz * along, w.nx, w.nz);
  put(box(width, height, depth, 0, 0, depth / 2), face);
  for (const s of [-1, 1]) { put(box(width + 0.1, 0.12, 0.12, 0, (s * height) / 2, depth + 0.04), neon, GLOW.neon); for (const k of [-1, 1]) put(box(0.12, 0.12, depth, (k * width) / 2, (s * height) / 2, depth / 2), neon, GLOW.neon); }
  for (let k = -width / 2 + 0.6; k < width / 2; k += 1.2) for (let d = 0.6; d < depth; d += 1.2) put(box(0.22, 0.05, 0.22, k, -height / 2 - 0.03, d), '#fff0cf', GLOW.neon);
}

/** The music hall on Sixth Avenue: the long marquee round the corner and tall neon letters above it. */
function musicHall(map: CityMap, p: Parts, out: NycPlaces) {
  const corner: [number, number] = [-17, -430];
  for (const [ox, oz] of [[E[0] * 12, E[1] * 12], [U[0] * 12, U[1] * 12]]) {
    const w = wallAt(map, corner[0] + ox, corner[1] + oz, 8, 14);
    if (!w) continue;
    const width = Math.min(34, w.len - 0.2), along = clampTo(w, corner[0], corner[1], width / 2), y = groundAt(corner[0], corner[1]);
    canopy(p, w, along, width, y + 6.4, 3.6, 3, '#1b1a4a', '#3a5cff');
    const put = p.frame(w.x + w.ux * along, y, w.z + w.uz * along, w.nx, w.nz);
    for (const h of [5.15, 5.35, 6.15, 6.35, 7.6]) put(box(width + 0.1, 0.09, 0.1, 0, h, 3.66), '#3f6bff', GLOW.neon);
    // Coloured light washes up the piers at night.
    for (let k = -width / 2 + 3; k < width / 2; k += 6.4) put(box(0.7, 24, 0.12, k, 21, 0.1), k % 2 > 0 ? '#c22a6e' : '#7a3fb8', GLOW.flood);
    out.boards.push({ x: w.x + w.ux * along + w.nx * 3.68, y: y + 7, z: w.z + w.uz * along + w.nz * 3.68, yaw: Math.atan2(w.nx, w.nz), width: Math.min(13, width), height: 1.15, shop: sign('RADIO PITY', '#1b1a4a', '#ff6a3c') });
    out.boards.push({ x: w.x + w.ux * along + w.nx * 3.68, y: y + 5.75, z: w.z + w.uz * along + w.nz * 3.68, yaw: Math.atan2(w.nx, w.nz), width: Math.min(9, width), height: 0.62, shop: sign('MUSIC HALL', '#1b1a4a', '#fff3d8') });
  }
  // The blade sign: letters one above the other.
  const [x, z] = [corner[0] - E[0] * 1.6 - U[0] * 1.6, corner[1] - E[1] * 1.6 - U[1] * 1.6], y = groundAt(x, z);
  const blade = p.frame(x, y, z, -E[0], -E[1]);
  blade(box(0.7, 25, 2.8, 0, 22, 0), '#1d1838'); for (const s of [-1, 1]) for (const k of [-0.4, 0.4]) blade(box(0.12, 25, 0.14, k, 22, s * 1.4), '#3f6bff', GLOW.neon);
  [...'RADIO PITY'].forEach((ch, i) => { if (ch !== ' ') for (const s of [-1, 1]) out.boards.push({ x: x + U[0] * 0.36 * s, y: y + 33 - i * 2.4, z: z + U[1] * 0.36 * s, yaw: Math.atan2(U[0] * s, U[1] * s), width: 2.2, height: 2.2, shop: sign(ch, '#1d1838', '#ff6a4a') }); });
}

/** The striped brick church with the tiled dome on Park Avenue at 51st Street. */
function domedChurch(p: Parts, out: NycPlaces) {
  const [x, z] = [555, -158.8], y = groundAt(x, z), BRICK = '#bd8a6c', STONE = '#d6cebc', PORCH = '#cdc6b6', SLATE = '#6f6660', LEAD = '#33373a';
  const put = p.frame(x, y, z, -E[0], -E[1], GLOW.flood);
  /** A block with bands of stone round it. */
  const block = (w: number, h: number, d: number, a: number, at: number, bands = 3) => {
    put(box(w, h, d, a, h / 2, at), BRICK);
    for (let i = 1; i <= bands; i++) put(box(w + 0.12, 0.45, d + 0.12, a, (h * i) / (bands + 1), at), STONE);
    put(box(w + 0.5, 0.7, d + 0.5, a, h - 0.35, at), STONE);
  };
  const round = (half: number, spring: number) => { const s = new THREE.Shape(); s.moveTo(-half, 0); s.lineTo(-half, spring); s.absarc(0, spring, half, Math.PI, 0, true); s.lineTo(half, 0); return s; };
  const arch = (a: number, foot: number, half: number, spring: number, d: number, color: string, deep = 0.3, glow = 0, metal = 0) => put(new THREE.ExtrudeGeometry(round(half, spring), { depth: deep, bevelEnabled: false, curveSegments: 9 }).translate(a, foot, d), color, glow, metal);
  const roof = (w: number, h: number, rise: number, from: number, to: number, across = false) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w, 0), new THREE.Vector2(w, 0), new THREE.Vector2(0, rise)]), { depth: to - from, bevelEnabled: false }).translate(0, h, -to);
    put(across ? g.translate(0, 0, (from + to) / 2).rotateY(Math.PI / 2).translate(0, 0, -37.5) : g, SLATE);
  };
  // Nave, side aisles, crossing and the parish house on the south side.
  block(19, 24, 27, 0, -17.5); block(30, 11, 24, 0, -17, 2); block(43, 23, 21, 0, -37.5); block(24, 21, 14, 0, -55, 2); block(18.5, 15, 34, 29.2, -44.5);
  roof(9.9, 24, 5.5, 4, 30); roof(10.9, 23, 6, 16, 59, true);
  // Gabled front: a tall arch with its window, brick piers with stone corners.
  const front = new THREE.Shape([new THREE.Vector2(-9.5, 0), new THREE.Vector2(9.5, 0), new THREE.Vector2(9.5, 24.5), new THREE.Vector2(0, 30), new THREE.Vector2(-9.5, 24.5)]);
  put(new THREE.ExtrudeGeometry(front, { depth: 1, bevelEnabled: false }).translate(0, 0, -4), BRICK);
  arch(0, 9, 6, 9, -3, STONE, 0.25); arch(0, 9, 5.2, 9, -2.95, '#bfb7a6', 0.3); arch(0, 9.5, 4.4, 8.2, -2.85, LEAD, 0.3, GLOW.room, 2);
  for (const a of [-2.6, -0.9, 0.9, 2.6]) put(box(0.35, 11, 0.3, a, 15, -2.4), STONE);
  put(box(9, 0.6, 0.3, 0, 17.6, -2.4), STONE);
  for (const s of [-1, 1]) {
    put(box(3.6, 26, 3.6, s * 10.2, 13, -4.6), BRICK); put(box(4, 0.8, 4, s * 10.2, 26, -4.6), STONE);
    for (let h = 9; h < 25; h += 2.1) put(box(3.75, 0.7, 3.75, s * 10.2, h, -4.6), STONE);
    const rake = Math.hypot(9.5, 5.5); put(new THREE.BoxGeometry(rake + 0.6, 0.6, 1.6).rotateZ(-s * Math.atan2(5.5, 9.5)).translate(s * 4.75, 27.5, -3.3), STONE);
  }
  for (let i = 0; i < 9; i++) arch((i - 4) * 1.5, 24.6, 0.4, 0.9, -2.98, LEAD, 0.1);
  // Limestone porch with three round doorways.
  put(box(31.4, 9.4, 5, 0, 4.7, -2.4), PORCH); put(box(32, 0.7, 5.6, 0, 9.5, -2.4), STONE);
  for (let i = 0; i < 4; i++) put(box(30 - i, 0.18, 3.2 - i * 0.7, 0, 0.09 + i * 0.18, 1.6 - i * 0.35), '#bdb6a8');
  for (const [a, half, spring] of [[0, 3.1, 4.7], [-9.4, 2.3, 4.2], [9.4, 2.3, 4.2]]) {
    arch(a, 0.6, half, spring, 0.1, STONE, 0.7); arch(a, 0.6, half * 0.82, spring, 0.25, '#b9b09d', 0.6); arch(a, 0.6, half * 0.64, spring, 0.35, '#e0d8c6', 0.53);
    put(box(half * 1.1, spring - 0.7, 0.2, a, 0.6 + (spring - 0.7) / 2, 0.85), '#7a4b2a'); put(box(0.08, spring - 0.8, 0.24, a, spring / 2, 0.86), '#33241a');
    for (const s of [-1, 1]) for (const k of [0.76, 0.98]) put(cyl(0.2, 0.2, spring - 0.4, a + s * half * k, 0.6, 0.95, 8), '#c9b79b');
  }
  for (const s of [-1, 1]) { put(box(3.6, 1.2, 0.3, s * 5.2, 6, 0.25), '#e0d8c6'); for (const k of [-1, 0, 1]) put(cyl(0.17, 0.17, 4.6, s * 5.2 + k * 1.3, 0.7, 0.4, 7), '#c9b79b'); }
  // Arched windows along the nave, and a rose at each end of the crossing.
  for (const s of [-1, 1]) {
    const side = p.frame(x + E[0] * 17.5 - U[0] * s * 9.6, y, z + E[1] * 17.5 - U[1] * s * 9.6, -U[0] * s, -U[1] * s, GLOW.flood);
    for (const a of [-8, 0, 8]) { side(new THREE.ExtrudeGeometry(round(2.5, 5), { depth: 0.2, bevelEnabled: false, curveSegments: 8 }).translate(a, 12, 0), STONE); side(new THREE.ExtrudeGeometry(round(1.9, 4.8), { depth: 0.25, bevelEnabled: false, curveSegments: 8 }).translate(a, 12.4, 0.05), LEAD, GLOW.room, 2); for (const k of [-0.65, 0.65]) side(box(0.2, 6, 0.2, a + k, 15.5, 0.3), STONE); }
    const end = p.frame(x + E[0] * 37.5 - U[0] * s * 21.6, y, z + E[1] * 37.5 - U[1] * s * 21.6, -U[0] * s, -U[1] * s, GLOW.flood);
    end(new THREE.CircleGeometry(4.6, 22).translate(0, 16.6, 0.1), STONE); end(new THREE.CircleGeometry(3.9, 22).translate(0, 16.6, 0.2), LEAD, GLOW.room, 2); end(new THREE.CircleGeometry(0.8, 10).translate(0, 16.6, 0.3), STONE);
    for (let i = 0; i < 6; i++) end(new THREE.BoxGeometry(7.8, 0.24, 0.1).rotateZ((i * Math.PI) / 6).translate(0, 16.6, 0.27), STONE);
  }
  // Rows of small round-headed windows on the parish house.
  const [hx, hz] = [x + E[0] * 44.5 - U[0] * 38.45, z + E[1] * 44.5 - U[1] * 38.45], house = p.frame(hx, y, hz, -U[0], -U[1], GLOW.flood), gate = p.frame(x + E[0] * 27.45 - U[0] * 29.2, y, z + E[1] * 27.45 - U[1] * 29.2, -E[0], -E[1], GLOW.flood);
  for (const [wall, n] of [[house, 9], [gate, 5]] as const) for (let i = 0; i < n; i++) for (const [foot, half, h] of [[1.2, 0.95, 1.7], [5.2, 0.7, 1.4], [9.3, 0.7, 1.4]]) {
    wall(new THREE.ExtrudeGeometry(round(half + 0.25, h), { depth: 0.12, bevelEnabled: false, curveSegments: 5 }).translate((i - (n - 1) / 2) * 3.5, foot, 0), STONE);
    wall(new THREE.ExtrudeGeometry(round(half, h), { depth: 0.18, bevelEnabled: false, curveSegments: 5 }).translate((i - (n - 1) / 2) * 3.5, foot + 0.12, 0), LEAD, i % 3 ? GLOW.room : 0, 2);
  }
  // Eight-sided drum and the dome: ribs over panels of pale and coloured tile.
  put(new THREE.CylinderGeometry(8.6, 8.6, 9, 8).rotateY(Math.PI / 8).translate(0, 29, -37.5), BRICK); put(new THREE.CylinderGeometry(9.1, 9.1, 0.8, 8).rotateY(Math.PI / 8).translate(0, 33.8, -37.5), STONE); put(new THREE.CylinderGeometry(8.9, 8.9, 0.6, 8).rotateY(Math.PI / 8).translate(0, 30.4, -37.5), STONE);
  for (let i = 0; i < 8; i++) put(box(3.4, 1.7, 0.3, 0, 32.1, 7.95).rotateY((i * Math.PI) / 4).translate(0, 0, -37.5), LEAD);
  put(new THREE.SphereGeometry(8.2, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.92, 1).translate(0, 34, -37.5), '#d3bfae');
  for (let i = 0; i < 12; i++) {
    put(new THREE.TorusGeometry(8.25, 0.17, 4, 9, Math.PI / 2).scale(1, 0.92, 1).rotateY((i * Math.PI) / 6).translate(0, 34, -37.5), '#efe7d8');
    for (const [e, r] of [[0.35, 1.15], [0.78, 0.75]]) put(new THREE.CircleGeometry(r, 4).rotateX(-e).translate(0, Math.sin(e) * 7.7, Math.cos(e) * 8.35).rotateY(((i + 0.5) * Math.PI) / 6).translate(0, 34, -37.5), i % 2 ? '#a8654d' : '#6f8f97');
  }
  put(cyl(0.7, 0.9, 1.2, 0, 41.4, -37.5, 8), STONE); put(box(0.14, 2.2, 0.14, 0, 43.6, -37.5), GOLD, 0, 1); put(box(1, 0.14, 0.14, 0, 43.9, -37.5), GOLD, 0, 1);
  out.solids.push((world) => {
    const yaw = Math.atan2(-E[0], -E[1]), solid = (d: number, a: number, hl: number, hw: number) => world.addBox({ x: x + E[0] * d - U[0] * a, z: z + E[1] * d - U[1] * a, yaw, hl, hw });
    solid(14.5, 0, 14.6, 15.7); solid(45, 0, 18, 21.5); solid(44.5, 29.2, 17, 9.3);
  });
}

/** Gilded stone on the setbacks and the top of the black brick tower beside Bryant Park. */
function goldCrown(p: Parts) {
  const y = 21.4 + 103, put = p.frame(-317.5, y, 351.6, U[0], U[1], GLOW.flood);
  put(box(16.4, 0.9, 12.4, 0, 0.2, 0), GOLD); put(box(11, 6, 8, 0, 3, 0), '#2b2726'); put(box(11.6, 1, 8.6, 0, 6.2, 0), GOLD); put(box(6.4, 5, 5, 0, 8.6, 0), '#2b2726'); put(box(7, 0.9, 5.6, 0, 11.2, 0), GOLD);
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    for (const [a, d, h, foot, r] of [[7.6, 5.6, 5, 0, 0.7], [5.1, 3.7, 4, 6, 0.55], [2.9, 2.2, 3, 11, 0.45]]) { put(box(r * 1.6, h * 0.6, r * 1.6, s * a, foot + h * 0.3, t * d), '#2b2726'); put(new THREE.ConeGeometry(r * 1.2, h * 0.7, 4).rotateY(Math.PI / 4).translate(s * a, foot + h * 0.95, t * d), GOLD); }
    put(new THREE.ConeGeometry(0.6, 3, 4).rotateY(Math.PI / 4).translate(s * 2.6, 7.6, t * 4.4), GOLD);
  }
  put(new THREE.ConeGeometry(2.6, 5, 4).rotateY(Math.PI / 4).translate(0, 14, 0), GOLD);
}

/** Windows between stone ribs and a row of arches: the library as it is seen from the park. */
function libraryBack(p: Parts) {
  const w = { x: -226.1, z: 290.2, len: 96 };
  const put = p.frame(w.x, groundAt(w.x, w.z), w.z, -E[0], -E[1], GLOW.flood), n = Math.floor(w.len / 2.9);
  put(box(w.len, 29, 0.4, 0, 14.5, 0.1), '#d8d2c2');
  for (let i = 0; i < n; i++) put(box(1.05, 12.5, 0.2, (i - (n - 1) / 2) * 2.9, 8.2, 0.32), '#23282b', 0, 2);
  put(box(w.len, 0.6, 0.9, 0, 16.6, 0.4), '#e4dfd2');
  for (let i = 0; i < 9; i++) {
    const s = new THREE.Shape();
    s.moveTo(-2, 0); s.lineTo(-2, 2.6); s.absarc(0, 2.6, 2, Math.PI, 0, true); s.lineTo(2, 0);
    const a = ((i - 4) * w.len) / 9.4;
    put(new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: false, curveSegments: 7 }).scale(1.2, 1.14, 1).translate(a, 18.6, 0.25), '#e4dfd2');
    put(new THREE.ExtrudeGeometry(s, { depth: 0.25, bevelEnabled: false, curveSegments: 7 }).translate(a, 18.8, 0.32), '#2a3033', GLOW.room, 2);
  }
  put(box(w.len + 0.8, 0.9, 1.5, 0, 28.8, 0.5), '#e4dfd2');
}

function heraldSquare(map: CityMap, p: Parts, out: NycPlaces) {
  // Granite clock tower with a niche, where two bell ringers stand below a goddess.
  const [mx, mz] = [-640, 619], my = groundAt(mx, mz), tower = p.frame(mx, my, mz, -U[0], -U[1], GLOW.flood), GRANITE = '#cfc7b6', BRONZE = '#3f463d';
  tower(box(5.4, 1.4, 3.6, 0, 0.7, 0), '#b4ac9b'); tower(box(4.4, 8, 2, 0, 5, -0.4), GRANITE);
  for (const s of [-1, 1]) tower(box(0.9, 8, 0.9, s * 1.85, 5, 0.75), GRANITE);
  tower(new THREE.TorusGeometry(1.4, 0.18, 5, 14, Math.PI).translate(0, 7.1, 0.7), '#ddd6c6');
  tower(box(5.2, 0.6, 3.4, 0, 9.3, 0), '#ddd6c6'); tower(box(3.2, 2.4, 2.2, 0, 10.8, 0), GRANITE); tower(box(3.6, 0.35, 2.6, 0, 12.1, 0), '#ddd6c6');
  for (const s of [-1, 1]) tower(new THREE.CircleGeometry(0.85, 18).rotateY(s < 0 ? Math.PI : 0).translate(0, 10.8, s * 1.13), '#f2ead2', GLOW.room);
  for (const s of [-1, 1]) for (const [a, len, turn] of [[0.1, 0.62, 0.5], [0.06, 0.78, -1.1]]) tower(box(a, len, 0.04, 0, len / 2, 0).rotateZ(turn).translate(0, 10.8, s * 1.17), '#23282a', 0, 0.5);
  // The niche is darker stone; the goddess stands on a block above the bell and the two men who strike it.
  tower(box(2.8, 5.7, 0.12, 0, 4.25, 0.62), '#8f8878'); tower(new THREE.CircleGeometry(1.4, 14, 0, Math.PI).translate(0, 7.1, 0.69), '#8f8878');
  tower(box(1.5, 0.35, 0.9, 0, 4.15, 0.95), GRANITE); tower(cyl(0.05, 0.05, 0.5, 0, 3.6, 1.05, 5), BRONZE, 0, 0.4);
  tower(new THREE.CylinderGeometry(0.22, 0.62, 1.05, 14).translate(0, 3.1, 1.05), '#5d5a3c', 0, 0.7);
  const figure = (a: number, foot: number, h: number, d: number, lean: number) => {
    const g = [new THREE.CylinderGeometry(h * 0.1, h * 0.17, h * 0.5, 9).translate(0, h * 0.25, 0), new THREE.CylinderGeometry(h * 0.13, h * 0.1, h * 0.32, 9).translate(0, h * 0.64, 0), new THREE.SphereGeometry(h * 0.075, 9, 7).translate(0, h * 0.91, 0), new THREE.CylinderGeometry(h * 0.035, h * 0.035, h * 0.42, 6).rotateZ(1.15).translate(-Math.sign(lean) * h * 0.24, h * 0.72, h * 0.05)];
    for (const q of g) tower(q.rotateZ(lean * 0.12).translate(a, foot, d), BRONZE, 0, 0.4);
  };
  figure(0, 4.32, 2.7, 0.95, 0.01); figure(-1.15, 1.4, 1.95, 1.25, -1); figure(1.15, 1.4, 1.95, 1.25, 1);
  out.solids.push((world) => world.addBox({ x: mx, z: mz, yaw: Math.atan2(-U[0], -U[1]), hl: 1.8, hw: 2.7 }));
  // The department store between 34th and 35th Street, with flags along its front.
  const w = wallAt(map, -680, 620, 20, 20);
  if (!w) return;
  const y = groundAt(w.x, w.z);
  const put = p.frame(w.x, y, w.z, w.nx, w.nz);
  for (let k = -w.len / 2 + 4; k < w.len / 2 - 2; k += 6.2) {
    put(box(0.9, 26, 0.5, k, 21, 0.2), '#ddceb2'); put(box(1.4, 1, 0.8, k, 34.4, 0.3), '#e8dcc4');
    put(box(5, 0.2, 2.2, k + 3.1, 4.5, 1.1), '#8d1b22'); put(box(5, 0.5, 0.1, k + 3.1, 4.3, 2.2), '#a3222a');
  }
  put(box(w.len, 1.2, 1.4, 0, 36, 0.5), '#e8dcc4');
  put(box(w.len, 0.7, 0.9, 0, 7.6, 0.3), '#e8dcc4');
  letters(map, out, w.x, w.z, "MACEY'S", y + 40, 4.6, 21, 20, '#8f1820', '#ffffff', 0.5);
  letters(map, out, w.x + w.ux * 24, w.z + w.uz * 24, "WORLD'S LARGEST-ISH STORE", y + 10.5, 2.2, 22, 20, '#8f1820', '#ffffff', 0.6);
}

/** The glass cube on the plaza at 59th Street. */
function cube(p: Parts, out: NycPlaces) {
  const [x, z] = [593, -867], y = groundAt(x, z), put = p.frame(x, y, z, -E[0], -E[1]), s = 9.8;
  put(box(s - 0.3, s - 0.3, s - 0.3, 0, s / 2, 0), '#a9bfc8', 0, 2);
  for (const k of [-1, 0, 1]) for (const j of [-1, 1]) { put(box(0.07, s, 0.07, (k * s) / 3, s / 2, (j * s) / 2), '#e8eef0', 0, 2); put(box(0.07, s, 0.07, (j * s) / 2, s / 2, (k * s) / 3), '#e8eef0', 0, 2); }
  put(box(s, 0.12, s, 0, s, 0), '#e8eef0', 0, 2);
  // A pear, not the other fruit.
  const pear = new THREE.LatheGeometry([[0, 0], [0.85, 0.12], [1.1, 0.7], [0.95, 1.25], [0.55, 1.8], [0.4, 2.3], [0, 2.55]].map(([a, b]) => new THREE.Vector2(a, b)), 14);
  put(pear.scale(1, 1, 0.12).translate(0, 4.6, s / 2 + 0.1), '#ffffff', GLOW.neon);
  put(new THREE.SphereGeometry(0.42, 7, 5).scale(1.2, 0.5, 0.15).rotateZ(0.6).translate(0.45, 7.45, s / 2 + 0.1), '#ffffff', GLOW.neon);
  out.solids.push((world) => world.addBox({ x, z, yaw: Math.atan2(E[0], E[1]), hl: s / 2, hw: s / 2 }));
}

/** Steel cross-braces in front of the bus terminal on Eighth Avenue. */
function busTerminal(map: CityMap, p: Parts, out: NycPlaces) {
  const w = wallAt(map, -850, -80, 40, 25);
  if (!w) return;
  const y = groundAt(w.x, w.z), put = p.frame(w.x, y, w.z, w.nx, w.nz), n = Math.round(w.len / 15), step = w.len / n;
  for (let i = 0; i < n; i++) {
    const a = (i + 0.5 - n / 2) * step, h = 26, l = Math.hypot(step, h / 2);
    for (const s of [-1, 1]) for (const k of [0, 1]) put(new THREE.BoxGeometry(0.7, l, 0.6).rotateZ(s * Math.atan2(step, h / 2)).translate(a, 8 + (k + 0.5) * (h / 2), 0.9), '#6b4a38', 0, 0.3);
  }
  for (const h of [8, 21, 34]) put(box(w.len, 0.9, 1, 0, h, 0.8), '#7a5440', 0, 0.3);
  letters(map, out, w.x, w.z, 'PORT OF NO AUTHORITY', y + 10.5, 2.4, 24, 25, '#1d2d4d', '#ffffff', 1.4);
}

/** What is on tonight. None of these shows exist. */
const SHOWS = ['CATTITUDE', 'LEOPOLD!', 'THE UNDERSTUDY', 'WICKETS', 'KINDA BLUE SUEDE', 'HAMILTOON', 'TWO LEFT FEET', 'INTERMISSION', 'STAGE FRIGHT', 'A TALE OF TWO SUBWAYS', 'MIND THE GAP', 'BRIGHT LIGHTS, NO PARKING', 'THE LAST ENCORE', 'TAXI!'];

const HOUSES = ['MAJESTICK', 'SHOEBERT', 'BELASKO', 'LYRICK', 'PALAIS', 'BOOTHE'];

/** Every theatre has a canopy over the pavement, with tonight's show on it. */
function marquees(map: CityMap, p: Parts, out: NycPlaces) {
  const done: Wall[] = [];
  for (const s of map.details.shops) {
    if (s.trade !== 'show') continue;
    const w = wallAt(map, s.x, s.z, 7, 25);
    if (!w || map.graph.clearance(w.x + w.nx * 4, w.z + w.nz * 4, 14) > 12 || done.some((d) => Math.hypot(d.x - w.x, d.z - w.z) < 9)) continue;
    done.push(w);
    const width = Math.min(11, w.len - 1), along = clampTo(w, s.x, s.z, width / 2 + 0.4);
    const [x, z] = [w.x + w.ux * along, w.z + w.uz * along];
    // It must not hang over the carriageway.
    const depth = Math.min(3, map.graph.clearance(x + w.nx, z + w.nz, 12) + 0.6);
    if (depth < 1.2) continue;
    const y = w.y + 4.6;
    canopy(p, w, along, width, y, depth, 1.25, done.length % 2 ? '#5a1a1c' : '#2c2622', '#ffb347');
    // Every other house has its name down the front, one letter below the other.
    if (done.length % 2 && w.top - w.y > 15 && depth > 1.8) {
      const name = HOUSES[(done.length >> 1) % HOUSES.length], [bx, bz] = [x + w.ux * (width / 2 - 0.6) + w.nx * 1, z + w.uz * (width / 2 - 0.6) + w.nz * 1], tall = name.length * 0.92 + 0.5;
      const blade = p.frame(bx, y + 1.6, bz, w.nx, w.nz);
      blade(box(0.4, tall, 1.25, 0, tall / 2, 0), '#efe8d4'); for (const s of [-1, 1]) blade(box(0.44, tall, 0.07, 0, tall / 2, s * 0.62), '#ffb347', GLOW.neon);
      [...name].forEach((ch, i) => { for (const s of [-1, 1]) out.boards.push({ x: bx + w.ux * 0.21 * s, y: y + 1.6 + tall - 0.7 - i * 0.92, z: bz + w.uz * 0.21 * s, yaw: Math.atan2(w.ux * s, w.uz * s), width: 0.9, height: 0.86, shop: sign(ch, '#efe8d4', '#1c1a18') }); });
    }
    out.boards.push({ x: x + w.nx * (depth + 0.05), y, z: z + w.nz * (depth + 0.05), yaw: Math.atan2(w.nx, w.nz), width: Math.min(width - 0.6, 7), height: 0.95, shop: { ...s, name: /^theat/i.test(s.name) ? SHOWS[done.length % SHOWS.length] : s.name, back: '#f6f1e2', letters: '#23201c' } });
  }
}

export function flagGeometry(): THREE.BufferGeometry[] {
  // The cloth is white and takes the colour of its copy.
  const cloth = new THREE.PlaneGeometry(1.9, 1.15, 6, 1), q = cloth.getAttribute('position');
  for (let i = 0; i < q.count; i++) q.setZ(i, Math.sin((q.getX(i) + 1) * 2.6) * 0.16 * (q.getX(i) + 1));
  cloth.computeVertexNormals();
  const back = cloth.clone().rotateY(Math.PI).scale(-1, 1, -1);
  return [cloth.translate(1, 5.4, 0), back.translate(1, 5.4, 0)];
}
