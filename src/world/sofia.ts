import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import { masses } from './facade/portraits';
import type { Building, CityMap } from './osmLoader';
import type { Places } from './places';
import { box, cyl, GLOW, part } from './propModels';
import { SOFIA_PIECES } from './sofiaPortraits';
import { NAMES } from './sofiaStreets';
import { groundAt } from './terrain';

/**
 * Well-known places of Sofia, on top of `sofiaPortraits.ts`: porches, monuments and street life.
 * Simplified original models from public facts such as sizes, counts and colours. Positions are
 * metres east and south of the map's centre.
 */

/** Streets with a shop in nearly every ground floor. */
const SHOPPING = new Set([NAMES.vitosha, 'Граф Игнатиев', 'Пиротска', 'Алабин', 'Солунска', 'Цар Шишман', 'Георги С. Раковски', 'бул. Княгиня Мария Луиза', 'бул. Патриарх Евтимий', 'Ангел Кънчев', 'Позитано']);

/** Statues that get a model of their own. */
const EAGLES: [number, number][] = [[905, 429], [913, 436], [885, 448], [893, 455]];
const LIONS: [number, number][] = [[-469, -111], [-476, -82]];
const RIDER = [476, 84], WISDOM = [-417, -383], SOLDIER_LION = [397, -187], LEVSKI = [718, -239];
const REMADE = [...EAGLES, ...LIONS, RIDER, WISDOM, SOLDIER_LION];

/** The palace of culture stands just past the edge of the map, at the end of the boulevard. */
const FRONT = [497, 42.1], ACADEMY = [467.3, -6.6];
const NDK = { x: -612, z: 1088 };
export const sofiaScenery = (x: number, z: number) => Math.hypot(x - NDK.x, z - NDK.z) < 125;

const middle = (r: number[]) => {
  let x = 0, z = 0;
  for (let i = 0; i < r.length; i += 2) {
    x += r[i];
    z += r[i + 1];
  }
  return [(x * 2) / r.length, (z * 2) / r.length];
};

const onVitosha = (map: Pick<CityMap, 'roads'>, x: number, z: number) => map.roads.some((r) => r.kind === 'w' && r.localName === NAMES.vitosha && r.pts.some((_, i) => i % 2 === 0 && i + 3 < r.pts.length && lineGap(x, z, r.pts, i) < 14));
function lineGap(x: number, z: number, p: number[], i: number) {
  const [dx, dz] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
  const t = Math.max(0, Math.min(1, ((x - p[i]) * dx + (z - p[i + 1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - p[i] - dx * t, z - p[i + 1] - dz * t);
}

/** Correct the map's rough shapes and mark the shopping streets. Runs before anything is built; a second run changes nothing. */
export function prepareSofia(map: Pick<CityMap, 'buildings' | 'details' | 'roads'>): number {
  let found = 0;
  const gone = new Set<object>(), more: Building[] = [];
  for (const p of SOFIA_PIECES) {
    const [x, z, h] = p.of;
    const b = map.buildings.find((q) => {
      if (Math.abs(q.height - h) > 0.05 || q.portrait) return false;
      const [a, c] = middle(q.rings[0]);
      return Math.hypot(a - x, c - z) < 1.6;
    });
    if (!b) continue;
    found++;
    if (p.gone) {
      gone.add(b);
      continue;
    }
    b.portrait = { at: [x, z], ...p };
    more.push(...masses(b, p.add));
    if (p.base !== undefined) b.base = p.base;
    if (p.top) b.height = p.top;
    if (p.rise) b.roofHeight = p.rise;
    else if (b.roof && b.roof !== 'h') b.roof = undefined;
    if (b.roof === 'h') b.roof = undefined;
  }
  for (const b of map.buildings) {
    // Kiosks and pavilions are glazed boxes, not garages.
    const [x, z] = middle(b.rings[0]);
    if (b.portrait || b.base > 0 || b.height > 4.6 || !onVitosha(map, x, z)) continue;
    b.height = 3.1;
    b.portrait = { at: [x, z], style: 'glass', wall: '#ffffff', columns: ['terrace'], ground: ['terrace'], flat: true, roof: '#3a3b3d', shops: false };
  }
  if (gone.size) map.buildings = map.buildings.filter((b) => !gone.has(b));
  map.buildings.push(...more);
  const s = map.details.statues, keep: number[] = [];
  for (let i = 0; i < s.length; i += 3) if (!REMADE.some(([x, z]) => Math.hypot(s[i] - x, s[i + 1] - z) < 4)) keep.push(s[i], s[i + 1], s[i + 2]);
  map.details.statues = keep;

  const near = new Set<number>(), key = (x: number, z: number) => Math.floor(x / 8) * 8192 + Math.floor(z / 8);
  for (const r of map.roads) {
    if (!SHOPPING.has(r.localName)) continue;
    const reach = r.width / 2 + 9;
    walk(r.pts, 5, (x, z) => {
      for (let i = -reach; i <= reach; i += 4) for (let j = -reach; j <= reach; j += 4) if (i * i + j * j <= reach * reach) near.add(key(x + i, z + j));
    });
  }
  for (const b of map.buildings) for (let i = 0; i < b.rings[0].length && !b.shops; i += 2) if (near.has(key(b.rings[0][i], b.rings[0][i + 1]))) b.shops = true;
  return found;
}

/** Visit points at even steps along a line, with the direction there. */
function walk(pts: number[], step: number, visit: (x: number, z: number, dx: number, dz: number) => void) {
  let left = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const [ax, az, bx, bz] = pts.slice(i, i + 4), len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    for (; left < len; left += step) visit(ax + ((bx - ax) * left) / len, az + ((bz - az) * left) / len, (bx - ax) / len, (bz - az) / len);
    left -= len;
  }
}

// ---- building blocks ----------------------------------------------------------------------------

const PALE = '#dfd9ca', DARK = '#33302c', BRONZE = '#5a5644', GOLD = '#c8952a', GRANITE = '#8f8d88', COPPER = '#7ba08e', ROUGH = '#85786a';
type Spot = [number, number];
/** Metal value of things that shine without rusting. */
const GILT = 2;

type Put = (g: THREE.BufferGeometry, color: string, metal?: number, glow?: number) => void;
/** Things put down at a place, with local +z pointing along (nx, nz) and heights counted from the ground there. */
function stand(out: Places, x: number, z: number, nx: number, nz: number, y = groundAt(x, z)): Put {
  const yaw = Math.atan2(nx, nz);
  return (g, color, metal = 0, glow = GLOW.none) => void out.parts.push(part(g, color, glow, metal).rotateY(yaw).translate(x, y, z));
}

/** A shape in the x/y plane with some thickness, its back at z. */
const slab = (s: THREE.Shape, depth: number, z: number) => new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 9 }).translate(0, 0, z);
/** Wall with round-topped openings, given as middle, width and height. */
function arches(w: number, h: number, depth: number, z: number, holes: [x: number, w: number, h: number][], y = 0) {
  const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(([a, b]) => new THREE.Vector2(a, b)));
  for (const [x, hw, hh] of holes) {
    const r = hw / 2, p = new THREE.Path();
    p.moveTo(x - r, 0.01);
    p.lineTo(x + r, 0.01);
    p.lineTo(x + r, hh - r);
    p.absarc(x, hh - r, r, 0, Math.PI, false);
    p.lineTo(x - r, 0.01);
    s.holes.push(p);
  }
  return slab(s, depth, z).translate(0, y, 0);
}
const gable = (w: number, h: number, depth: number, y: number, z: number) => slab(new THREE.Shape([[-w / 2, 0], [w / 2, 0], [0, h]].map(([a, b]) => new THREE.Vector2(a, b))), depth, z).translate(0, y, 0);

/** A row of columns with plinths and capitals. */
function colonnade(put: Put, n: number, width: number, h: number, r: number, y: number, z: number, color = PALE) {
  for (let i = 0; i < n; i++) {
    const x = n > 1 ? (i / (n - 1) - 0.5) * width : 0;
    put(box(r * 2.7, 0.35, r * 2.7, x, y + 0.17, z), color);
    put(cyl(r, r * 0.84, h - 1, x, y + 0.35, z, 14), color);
    put(cyl(r * 0.86, r * 1.25, 0.35, x, y + h - 0.65, z, 10), color);
    put(box(r * 2.8, 0.32, r * 2.8, x, y + h - 0.16, z), color);
  }
}
const steps = (put: Put, w: number, n: number, z: number, color = '#b9b3a6') => {
  for (let i = 0; i < n; i++) put(box(w + (n - i) * 0.7, 0.18, 0.4 * (n - i) + 0.4, 0, 0.09 + i * 0.18, z + 0.2 * (n - i)), color);
};
const cross = (put: Put, x: number, y: number, z: number, s: number) => {
  put(box(0.12 * s, 1.6 * s, 0.12 * s, x, y + 0.8 * s, z), GOLD, GILT);
  put(box(0.9 * s, 0.12 * s, 0.12 * s, x, y + 1.1 * s, z), GOLD, GILT);
};
const onion = (r: number) => new THREE.LatheGeometry([[r * 0.72, 0], [r * 0.95, r * 0.3], [r, r * 0.75], [r * 0.82, r * 1.25], [r * 0.4, r * 1.75], [r * 0.12, r * 2.2], [0.001, r * 2.7]].map(([a, b]) => new THREE.Vector2(a, b)), 12);

/** Turn a unit vector's front into world offsets. */
const beside = (x: number, z: number, nx: number, nz: number, k: number, off: number): [number, number] => [x + nz * k + nx * off, z - nx * k + nz * off];

export function buildSofia(out: Places, map: Pick<CityMap, 'buildings' | 'roads' | 'graph' | 'terrain'>, world: CollisionWorld) {
  nevsky(out, world);
  theatre(out, world);
  party(out);
  council(out);
  churches(out, world);
  porticoes(out, world);
  parliament(out);
  monuments(out, world);
  eaglesBridge(out, world);
  boulevard(out, map, world);
  palaceOfCulture(out, map.terrain.far.at(NDK.x, NDK.z));
}

function nevsky(out: Places, world: CollisionWorld) {
  // West porch: three great arches under a gable, facing the square.
  const n: Spot = [-0.984, -0.177], [x, z] = [479.6, -151.8];
  const put = stand(out, x, z, ...n);
  put(arches(19, 9.6, 1, 4.6, [[-5.9, 3.8, 6.4], [0, 4.6, 7.8], [5.9, 3.8, 6.4]]), PALE);
  for (const s of [-1, 1]) put(arches(5, 9.6, 0.9, 0, [[0, 3.2, 6.2]]).rotateY((Math.PI / 2) * s).translate(s * 9.4, 0, 2.6), PALE);
  put(box(19.8, 0.5, 6.4, 0, 9.8, 2.7), '#f6f2e8');
  put(box(18.6, 0.3, 5.6, 0, 10.2, 2.6), COPPER);
  put(new THREE.CylinderGeometry(3.3, 3.3, 5.6, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 10, 2.6), COPPER);
  put(new THREE.CylinderGeometry(3.1, 3.1, 0.2, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 10, 5.5), '#d3b25c', 0.4);
  steps(put, 19, 5, 5.4, '#c9c4b6');
  for (const k of [-9, -3, 3, 9]) {
    const [px, pz] = beside(x, z, ...n, k, 5.1);
    world.addPost(px, pz, 0.8);
  }
  // Barrel roofs that end in round gables over the big windows: across the middle and at the west front.
  const barrel = (cx: number, cz: number, side: Spot, r: number, y: number, off: number, long: number) => {
    const wall = stand(out, ...beside(cx, cz, ...side, 0, off), ...side, 26.5);
    const half = (R: number, len: number, z: number) => new THREE.CylinderGeometry(R, R, len, 22, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, y, z);
    wall(half(r + 0.35, long, -long / 2 - 0.5), COPPER);
    wall(half(r, 0.6, -0.2), PALE);
    wall(new THREE.TorusGeometry(r - 0.25, 0.4, 6, 22, Math.PI).translate(0, y, 0.15), '#efeadf');
    wall(half(r * 0.62, 0.2, 0.12), '#1f2528', GILT);
    for (const k of [-0.36, -0.12, 0.12, 0.36]) wall(box(0.36, r * (Math.abs(k) > 0.2 ? 0.48 : 0.6), 0.3, k * r, y + r * (Math.abs(k) > 0.2 ? 0.24 : 0.3), 0.24), '#efeadf');
  };
  stand(out, 505, -148.4, ...n, 26.5)(new THREE.CylinderGeometry(6.6, 6.6, 32, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 0.55, 1).translate(0, 18, 0), COPPER);
  for (const s of [1, -1]) barrel(527, -144.5, [0.177 * s, -0.984 * s], 7, 11.4, 18, 18);
  barrel(489.5, -151.3, n, 6.2, 16.6, 6.2, 9);
  const top = stand(out, 0, 0, 0, 1, 26.5);
  for (const [cx, cz, h, s] of [[493, -151, 50.4, 1.9], [526, -144, 43.4, 2.1]]) cross(top, cx, h, cz, s);
}

function theatre(out: Places, world: CollisionWorld) {
  // Six white columns under a gilded gable, towards the City Garden, between two towers with chariots.
  const n: Spot = [-0.77, -0.64], [x, z] = [-34.4, 4];
  const put = stand(out, x, z, ...n);
  steps(put, 18, 6, 0.8);
  // Two pairs at the ends, two columns between them.
  const COLUMNS = [-7.7, -6.1, -2, 2, 6.1, 7.7];
  for (const k of COLUMNS) colonnade((g, ...rest) => put(g.translate(k, 0, 0), ...rest), 1, 0, 11.2, 0.6, 1.1, 0.4);
  for (const k of [-4.05, 0, 4.05]) put(arches(2.6, 4.2, 0.2, 0, [[0, 1.7, 3.4]]).translate(k, 1, -1.2), PALE);
  put(box(17.6, 1.5, 3.4, 0, 13, -0.5), PALE);
  put(box(18.2, 0.35, 4, 0, 13.9, -0.4), '#f6f2e8');
  put(gable(18, 4.4, 2.6, 14, -1.6), PALE);
  put(gable(15.4, 3.5, 0.16, 14.3, 1), '#c9b88e', 0.2);
  for (let i = 0; i < 9; i++) put(new THREE.SphereGeometry(0.42 - Math.abs(i - 4) * 0.045, 7, 6).scale(0.8, 1.5 - Math.abs(i - 4) * 0.12, 0.5).translate((i - 4) * 1.3, 15.1 + (4 - Math.abs(i - 4)) * 0.22, 1.2), GOLD, GILT);
  for (const k of COLUMNS) world.addPost(...beside(x, z, ...n, k, 0.4), 0.65);
  for (const s of [-1, 1]) {
    const at = beside(x, z, ...n, s * 11.8, -7.8), tower = stand(out, at[0], at[1], ...n, 23);
    tower(box(5.8, 6, 5.8, 0, 19.6, 0), '#a54a40');
    tower(box(7.8, 0.5, 7.8, 0, 16.8, 0), PALE);
    tower(box(6.6, 0.5, 6.6, 0, 22.4, 0), PALE);
    for (const [a, b] of [[-2.6, 2.92], [2.6, 2.92], [-1.1, 2.92], [1.1, 2.92]]) tower(box(0.6, 5, 0.3, a, 19.6, b), PALE);
    tower(box(1.3, 3, 0.1, 0, 19.5, 2.96), DARK, GILT);
    for (const t of [-1, 1]) tower(box(1.5, 3, 0.12, 0, 19.5, 2.92).rotateY((Math.PI / 2) * t), DARK, GILT);
    tower(new THREE.SphereGeometry(3.2, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.95, 0.72, 0.95).translate(0, 22.6, 0), '#6d7f74');
    // Chariot with its lions and the goddess who drives it.
    tower(box(2.6, 0.9, 1.5, 0, 24.9, 0), BRONZE);
    tower(cyl(0.42, 0.24, 1.7, 0, 25.3, 0, 8), BRONZE);
    tower(new THREE.SphereGeometry(0.24, 8, 6).translate(0, 27.2, 0), BRONZE);
    for (const a of [-0.85, 0, 0.85]) {
      tower(box(0.42, 0.72, 1.6, a, 25.2, 1.7), BRONZE);
      tower(new THREE.SphereGeometry(0.34, 8, 6).translate(a, 25.75, 2.5), BRONZE);
    }
    for (const a of [-1.2, 1.2]) tower(new THREE.TorusGeometry(0.6, 0.1, 5, 14).rotateY(Math.PI / 2).translate(a, 24.95, -0.2), BRONZE);
  }
}

/** Columns before the end that looks down the Largo, and the spire where the star stood. */
function party(out: Places) {
  const put = stand(out, -165.5, -321.5, -0.98, -0.2);
  put(arches(25.4, 5, 0.9, 1, [[-5.2, 2.7, 4], [0, 2.7, 4], [5.2, 2.7, 4]]), ROUGH);
  put(box(25.2, 4.9, 0.2, 0, 2.4, 0.85), DARK, 1);
  steps(put, 17, 3, 1.9, '#8f867a');
  put(box(25.8, 0.4, 3.4, 0, 5.1, 0.5), PALE);
  colonnade(put, 6, 20.4, 14.4, 0.95, 5.2, 0.9, '#efe9dc');
  put(box(25.6, 2.2, 3.2, 0, 20.8, 0.4), '#ddd5c4');
  put(box(26.2, 0.5, 3.8, 0, 22.1, 0.5), PALE);
  const top = stand(out, -154, -319, -0.98, -0.2, 27.2);
  top(cyl(3, 2.6, 2.2, 0, 44.8, 0, 12), '#d3cbba');
  top(cyl(1.5, 1.1, 2.4, 0, 47, 0, 10), '#d3cbba');
  top(cyl(0.55, 0.16, 11, 0, 49.4, 0, 8), '#4b4a4a', 0.5);
  flag(top, 0, 58.6, 0, 3.4);
}
/** The portico of the Council of Ministers: tall columns over rough dark stone, small ones above, and a gable. */
function council(out: Places) {
  const put = stand(out, -206.7, -365.4, -0.21, 0.98);
  put(arches(19, 6, 1.4, 0.1, [[0, 3, 4.6]]), ROUGH);
  put(box(3.4, 4.8, 0.2, 0, 2.4, 0.2), DARK, 1);
  put(box(19.6, 0.4, 1.9, 0, 6.1, 0.9), PALE);
  colonnade(put, 6, 16.6, 10.6, 0.6, 6.2, 0.95, '#efe9dc');
  put(box(19, 1.5, 1.7, 0, 17.6, 0.9), '#e9e2d3');
  colonnade(put, 6, 16.6, 5.6, 0.42, 18.3, 0.95, '#efe9dc');
  put(box(19.4, 1, 1.9, 0, 24.4, 0.9), '#e9e2d3');
  put(gable(20.4, 3.6, 2.2, 24.9, -0.2), PALE);
  put(gable(17, 2.8, 0.14, 25.2, 2), '#cfc6b4');
  put(cyl(0.08, 0.05, 7, 0, 28.4, 0.4, 6), '#d8d8d4', 0.5);
  flag(put, 0, 34.8, 0.4, 2.4);
}
/** White, green and red. */
function flag(put: Put, x: number, y: number, z: number, w: number) {
  ['#f2f2ee', '#1f8a5b', '#c8302b'].forEach((c, i) => put(box(w, w * 0.2, 0.05, x + w / 2 + 0.05, y - i * w * 0.2, z), c));
}

function churches(out: Places, world: CollisionWorld) {
  // Russian church: gilded onions, a porch under a green gable, towards the boulevard.
  const top = stand(out, 0, 0, 0, 1, 26.5);
  for (const [x, z, y, r] of [[194.5, -130, 14.8, 1.5], [201, -127.2, 14.8, 1.5], [197.2, -137, 14.8, 1.5], [203.6, -133.8, 14.8, 1.5], [199, -132, 23, 1.2]]) {
    top(onion(r).translate(x, y, z), GOLD, GILT);
    cross(top, x, y + r * 2.6, z, 0.8);
  }
  const porch = stand(out, 193.6, -121.6, -0.44, 0.9);
  porch(arches(6.4, 5, 0.7, 5, [[-1.15, 1.7, 3.6], [1.15, 1.7, 3.6]]), '#d9cdb6');
  for (const s of [-1, 1]) {
    porch(arches(5.4, 5, 0.7, 0, [[0, 2.8, 3.8]]).rotateY((Math.PI / 2) * s).translate(s * 2.5, 0, 2.9), '#d9cdb6');
    porch(cyl(0.75, 0.6, 3.2, s * 2.7, 0, 5.3, 8), '#cfc2aa');
    porch(box(0.3, 7.2, 0.5, 0, 0, 0).rotateZ(s * 0.57).translate(s * 2, 7.9, 6), '#c9a23c', 0.6);
  }
  porch(gable(7.6, 6.2, 6.2, 4.9, -0.4), '#4f8a68');
  porch(gable(6.6, 5.3, 0.12, 5, 5.82), '#4d6f69', 0.2);
  porch(new THREE.CylinderGeometry(0.9, 0.9, 0.1, 18).rotateX(Math.PI / 2).translate(0, 7, 5.98), '#d3b25c', 0.4);
  // St Sofia: the long roof with its gable.
  const red = stand(out, 380.5, -227.8, -0.986, -0.165);
  red(gable(12.2, 2.6, 25, 13.5, -25), '#8fae9c');
  red(gable(11.4, 2.4, 0.2, 13.5, 0.02), '#a9705a');
  // Minaret: pink brick on a square foot, a white gallery, and a pointed lead roof.
  const minaret = stand(out, -338, -557, 1, 0);
  world.addPost(-338, -557, 1.7);
  minaret(box(3, 7, 3, 0, 3.3, 0), '#9c5c46');
  minaret(cyl(1.35, 1.2, 14.5, 0, 6.8, 0, 12), '#b9775e');
  minaret(cyl(1.25, 1.9, 1.4, 0, 19.6, 0, 12), '#e9e2d3');
  minaret(cyl(2, 2, 1, 0, 21, 0, 12), '#f3eee2');
  minaret(cyl(1, 0.95, 4.6, 0, 21.4, 0, 12), '#b9775e');
  minaret(cyl(1.25, 0.04, 6, 0, 26, 0, 12), '#7d8a93', 0.6);
  minaret(cyl(0.06, 0.03, 1.6, 0, 31.8, 0, 5), GOLD, GILT);
  // St Nedelya: an arcaded walk along the west and south sides, great round gables above it.
  const walk = (x: number, z: number, nx: number, nz: number, n: number) => {
    const at = stand(out, x, z, nx, nz), w = n * 3.6;
    at(arches(w + 0.8, 5.6, 0.5, 3.4, Array.from({ length: n }, (_, i): [number, number, number] => [(i - (n - 1) / 2) * 3.6, 3, 4.6])), '#a59b8c');
    for (let i = 0; i <= n; i++) at(cyl(0.26, 0.22, 2.9, (i - n / 2) * 3.6, 0.2, 3.95, 10), '#d8d0bf');
    at(box(w + 1.4, 0.3, 4.4, 0, 5.7, 2), '#8fae9c');
  };
  walk(-441, -247, -0.994, -0.11, 6);
  walk(-427, -232.4, -0.12, 0.993, 7);
  for (const [x, z, nx, nz] of [[-419, -231.6, -0.12, 0.993], [-416.5, -258, 0.12, -0.993]]) {
    const wall = stand(out, x, z, nx, nz);
    const half = (r: number, len: number, at: number) => new THREE.CylinderGeometry(r, r, len, 20, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 8.6, at);
    wall(half(6, 9, -4.6), '#aaa091');
    wall(new THREE.TorusGeometry(5.6, 0.35, 6, 20, Math.PI).translate(0, 8.6, 0), '#8b8276');
    for (const k of [-2.4, -0.8, 0.8, 2.4]) wall(box(1, 2.2, 0.1, k, 9.9, 0), DARK, GILT);
  }
  const west = stand(out, -440.5, -246.9, -0.994, -0.11);
  west(box(3, 4, 0.12, 0, 2, 0.2), '#54341f');
  for (const [x, z, h, s] of [[-416, -245, 27.2, 1.4], [-436.5, -247, 20.2, 1]]) cross(stand(out, x, z, 1, 0, 26.1), 0, h, 0, s);
  // Holy Seven: a great round gable with a domed porch on both sides, a round gable over the door below the belfry.
  for (const [k, side] of [[1, [0.754, -0.656]], [-1, [-0.754, 0.656]]] as [number, Spot][]) {
    const wall = stand(out, 91.3 + k * 0.754 * 12.7, 505.4 - k * 0.656 * 12.7, ...side);
    const half = (r: number, len: number, z: number) => new THREE.CylinderGeometry(r, r, len, 22, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 8.4, z);
    wall(box(10.4, 8.4, 0.5, 0, 4.2, 0.1), '#8d6f58');
    wall(half(5.2, 7, -3.2), '#8d6f58');
    for (const r of [4.9, 3.8]) wall(new THREE.TorusGeometry(r, 0.34, 6, 22, Math.PI).translate(0, 8.4, 0.4), '#d9d3c6');
    for (const s of [-1, 1]) wall(cyl(0.34, 0.3, 4, s * 4.4, 4.4, 0.55, 10), '#d9d3c6');
    for (const s of [-1.3, 0, 1.3]) wall(box(0.9, s ? 3.4 : 4.6, 0.12, s, s ? 8 : 8.6, 0.4), DARK, GILT);
    wall(arches(5, 4.8, 0.5, 3, [[0, 3, 4]]), '#cfc8ba');
    for (const s of [-1, 1]) wall(arches(3, 4.8, 0.5, 0, [[0, 1.8, 3.6]]).rotateY((Math.PI / 2) * s).translate(s * 2.3, 0, 1.6), '#cfc8ba');
    wall(new THREE.SphereGeometry(2.3, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 0.8).translate(0, 4.8, 1.5), '#858b8c');
  }
  const belfry = stand(out, 78.4 - 0.656 * 3.3, 491 - 0.754 * 3.3, -0.656, -0.754);
  belfry(arches(4.6, 4.6, 0.7, 0.4, [[0, 2.4, 3.7]]), '#cfc8ba');
  belfry(box(2.4, 3.6, 0.12, 0, 1.8, 0.1), '#3a2a1f');
  belfry(new THREE.TorusGeometry(2.2, 0.32, 6, 20, Math.PI).translate(0, 9.6, 0.1), '#d9d3c6');
  for (const s of [-0.9, 0, 0.9]) belfry(box(0.6, s ? 2.6 : 3.4, 0.12, s, s ? 8.7 : 9, 0.1), DARK, GILT);
  for (const [x, z, h, s] of [[78.4, 491, 22, 1.2], [91.3, 505.4, 20.4, 1.1]]) cross(stand(out, x, z, 1, 0), 0, h, 0, s);
  // Open arches of the belfry and the corner turrets, too narrow for a window of the usual walls.
  for (const [k, o, r, y, h] of [[-9.3, -9.3, 2.34, 13, 2.9], [9.3, -9.3, 2.34, 13, 2.9], [-9.3, 9.3, 2.34, 13, 2.9], [9.3, 9.3, 2.34, 13, 2.9], [0, 19.3, 3.22, 15, 3.1]]) {
    const ring = stand(out, 91.3 + 0.754 * k - 0.656 * o, 505.4 - 0.656 * k - 0.754 * o, -0.656, -0.754);
    for (let i = 0; i < 8; i++) {
      const turn = (i / 8) * Math.PI * 2, w = r * 0.42;
      ring(box(w, h - w / 2, 0.16, 0, y + (h - w / 2) / 2, r).rotateY(turn), DARK, 0.1);
      ring(new THREE.CylinderGeometry(w / 2, w / 2, 0.16, 12).rotateX(Math.PI / 2).translate(0, y + h - w / 2, r).rotateY(turn), DARK, 0.1);
      ring(new THREE.TorusGeometry(w / 2 + 0.16, 0.13, 5, 12, Math.PI).translate(0, y + h - w / 2, r + 0.06).rotateY(turn), '#e4dfd3');
      ring(cyl(0.15, 0.13, h - w / 2, 0, y, r + 0.06, 7).rotateY(turn + Math.PI / 8), '#e4dfd3');
    }
  }
  // Mosque: three small domes over the porch.
  const south = stand(out, -335.5, -556, -0.95, 0.2, 13.9);
  for (const x of [-9, -3, 3, 9]) south(cyl(0.24, 0.2, 4.4, x, 0, 3.4, 10), PALE);
  south(arches(19, 5.6, 0.5, 3.1, [[-6, 5.2, 4.9], [0, 5.2, 4.9], [6, 5.2, 4.9]]), '#c99b7e');
  south(box(19.4, 0.3, 4.4, 0, 5.7, 1.4), PALE);
  for (const x of [-6, 0, 6]) south(new THREE.SphereGeometry(2.4, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1).translate(x, 5.8, 1.2), '#858b8c');
  // Synagogue: a great white window between two turrets on the street side.
  const front = stand(out, -457.9, -621.9, -0.22, 0.98);
  front(arches(13, 17.4, 1, 0.1, [[0, 7.6, 14]]), '#efe8da');
  front(box(8, 14, 0.3, 0, 7, 0.2), '#d9ccb0');
  for (const x of [-2.2, 0, 2.2]) {
    front(new THREE.CylinderGeometry(0.75, 0.75, 0.2, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, 8.6, 0.4), DARK, GILT);
    front(box(1.5, 5, 0.2, x, 6.1, 0.4), DARK, GILT);
    front(box(1.5, 3.2, 0.2, x, 1.7, 0.4), '#5a4634');
  }
  for (const [x, y] of [[-1.1, 10.6], [1.1, 10.6], [0, 12.2]]) front(new THREE.CylinderGeometry(0.75, 0.75, 0.2, 16).rotateX(Math.PI / 2).translate(x, y, 0.4), DARK, GILT);
  for (let i = 0; i < 9; i++) front(box(0.8, 1.1, 0.5, (i - 4) * 1.3, 17.9, 0.7), '#efe8da');
  for (const s of [-1, 1]) {
    front(box(2.6, 21, 2.6, s * 7.4, 10.5, -0.2), '#e6d9c6');
    front(box(3, 0.4, 3, s * 7.4, 21.1, -0.2), '#f3ede1');
    front(new THREE.SphereGeometry(1.7, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.6).scale(1, 0.9, 1).translate(s * 7.4, 21.9, -0.2), '#45494c', 0.6);
  }
  // Market hall: the white entrance with its round gable, and the clock on the roof.
  const hall = stand(out, -353.3, -599.5, 0.97, 0.23);
  hall(arches(17, 9.6, 2, 0.1, [[-5.3, 2.8, 6.2], [0, 4.2, 8.6], [5.3, 2.8, 6.2]]), '#ece3d2');
  hall(box(16.6, 9, 0.2, 0, 4.5, 0.4), DARK, GILT);
  hall(new THREE.CylinderGeometry(8.6, 8.6, 2, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 0.42, 1).translate(0, 9.6, 1.1), '#e6dcc9');
  hall(new THREE.TorusGeometry(8.6, 0.4, 5, 24, Math.PI).scale(1, 0.42, 1).translate(0, 9.6, 2.1), '#f3ede1');
  for (const x of [-2.9, 2.9]) hall(cyl(0.5, 0.45, 5.6, x, 0, 2.4, 10), '#e6dcc9');
  hall(box(2.6, 4, 2.6, 0, 14, -0.6), '#e6dcc9');
  for (const x of [-1.1, 1.1]) for (const z of [-1.7, 0.5]) hall(box(0.4, 3, 0.4, x, 17.4, z), '#e6dcc9');
  hall(new THREE.CylinderGeometry(0.95, 0.95, 2.4, 18).rotateX(Math.PI / 2).translate(0, 17.6, -0.6), '#f1eee4');
  for (const z of [0.64, -1.84]) hall(box(0.08, 0.7, 0.05, 0, 17.9, z), DARK);
  hall(box(3, 0.3, 3, 0, 19, -0.6), '#e6dcc9');
  hall(new THREE.SphereGeometry(1.4, 12, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.1, 1).translate(0, 19.1, -0.6), '#5c5f5c', 0.6);
  hall(cyl(0.07, 0.02, 4, 0, 20.5, -0.6, 5), DARK);
  // Eternal flame and the lion by the red church.
  const soldier = stand(out, 392, -211, 0.1, 1);
  soldier(box(9, 0.5, 5, 0, 0.25, 0), GRANITE);
  soldier(box(4.4, 0.35, 2.6, 0, 0.6, -0.4), '#6e6c68');
  soldier(new THREE.ConeGeometry(0.22, 0.8, 7).translate(0, 1.2, 0), '#ff9a3c', 0, GLOW.neon);
}

/** Rows of columns before the big stone fronts. */
function porticoes(out: Places, world: CollisionWorld) {
  // Courts: twelve giant columns above five arched doors, and the two lions beside the stairs.
  const courts = stand(out, -476.6, -91, 0.974, 0.224);
  courts(arches(44, 5.4, 2.4, 0.2, [-14, -7, 0, 7, 14].map((x): [number, number, number] => [x, 3.4, 4.6])), '#d6cebd');
  courts(box(44.6, 0.4, 3.2, 0, 5.6, 1.4), PALE);
  colonnade(courts, 12, 40, 13.4, 0.78, 5.8, 1.5, '#e4ddce');
  courts(box(44, 1.8, 3, 0, 20.1, 1.3), '#ddd5c5');
  courts(box(45, 0.5, 3.8, 0, 21.2, 1.5), PALE);
  steps(courts, 40, 7, 2.8, '#c4beb0');
  for (const [x, z] of LIONS) lion(stand(out, x, z, 0.974, 0.224), 1.35);
  for (const [x, z] of LIONS) world.addBox({ x, z, yaw: 1.35, hl: 2.3, hw: 1.1 });
  lion(stand(out, SOLDIER_LION[0], SOLDIER_LION[1], -0.3, 0.95), 1.1);
  world.addBox({ x: SOLDIER_LION[0], z: SOLDIER_LION[1], yaw: 0, hl: 2, hw: 1 });

  // University: the entrance that looks at the crossroads, with a gable and the two brothers seated beside it.
  const uni = stand(out, 665.7, 110.7, -0.98, 0.12);
  steps(uni, 15, 8, 2, '#c4beb0');
  uni(arches(15, 7.4, 1, 2, [[-4.6, 3, 5.8], [0, 3, 5.8], [4.6, 3, 5.8]]), '#e4dfd2');
  uni(box(15.6, 0.4, 3.4, 0, 7.6, 1.5), PALE);
  for (const x of [-7, -5.9, -2.3, 2.3, 5.9, 7]) {
    uni(cyl(0.62, 0.54, 10.6, x, 8, 2.2, 12), PALE);
    uni(box(1.5, 0.8, 1.5, x, 18.6, 2.2), PALE);
  }
  for (const x of [-4.1, 0, 4.1]) {
    uni(box(2.4, 5.6, 0.2, x, 12.4, 0.7), DARK, GILT);
    uni(new THREE.CylinderGeometry(1.2, 1.2, 0.2, 14, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, 15.2, 0.7), DARK, GILT);
    uni(box(3, 0.9, 1, x, 8.8, 1.2), '#e4dfd2');
  }
  uni(box(16.4, 2, 3.4, 0, 20, 1.4), '#efe9da');
  uni(box(17, 0.5, 4, 0, 21.2, 1.4), PALE);
  // The green copper dome over the rounded front, with its round windows.
  uni(new THREE.SphereGeometry(10.5, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 0.9).translate(0, 22, -9.5), COPPER);
  uni(cyl(3.6, 3.6, 0.8, 0, 27.4, -9.5, 18), '#a9bcaa');
  for (let i = -2; i <= 2; i++) uni(new THREE.CylinderGeometry(0.7, 0.7, 0.8, 12).rotateX(Math.PI / 2).rotateY(i * 0.42).translate(Math.sin(i * 0.42) * 9.9, 23.6, Math.cos(i * 0.42) * 9 - 9.5), '#d9d4c4');
  // National Library.
  const library = stand(out, 746.8, -41.5, -0.98, -0.2);
  steps(library, 28, 5, 2.4);
  colonnade(library, 12, 26, 11.4, 0.6, 0.9, 2, '#efe5cc');
  library(box(28, 2, 3.6, 0, 13.2, 1.4), '#eae5d8');
  // Military club: the loggia, and the balustrade on its tower.
  const club = stand(out, 296.4, -92.8, 0.44, -0.9);
  club(arches(13.6, 5, 0.5, 2.6, [-5.2, -2.6, 0, 2.6, 5.2].map((x): [number, number, number] => [x, 1.9, 4.2])), '#f3dfae');
  club(box(14, 0.4, 3.4, 0, 5.2, 1.6), PALE);
  for (let i = 0; i <= 5; i++) club(cyl(0.24, 0.2, 3.6, (i - 2.5) * 2.6, 5.4, 2.8, 10), '#f3eee2');
  for (let i = 0; i < 26; i++) club(cyl(0.12, 0.08, 0.7, (i - 12.5) * 0.52, 5.4, 2.8, 5), '#f3eee2');
  club(box(13.6, 0.14, 0.3, 0, 6.2, 2.8), '#f3eee2');
  club(box(14.2, 0.5, 3.6, 0, 9.2, 1.6), PALE);
  const crown = stand(out, 305.6, -83.2, 0.44, -0.9);
  for (const t of [0, 1, 2, 3]) for (const [w, h, y] of [[9.8, 0.3, 21.4], [9.8, 0.25, 22.6]]) crown(box(w, h, 0.4, 0, y, 4.7).rotateY((t * Math.PI) / 2), '#f3eee2');
  for (const t of [0, 1, 2, 3]) for (let i = 0; i < 12; i++) crown(cyl(0.16, 0.1, 1, (i - 5.5) * 0.8, 21.5, 4.7, 5).rotateY((t * Math.PI) / 2), '#f3eee2');
  // Opera, towards Vrabcha.
  const opera = stand(out, 327, -327.7, 0.14, 0.99);
  steps(opera, 26, 6, 3);
  colonnade(opera, 8, 22, 13.4, 0.8, 1.1, 2.6, '#efe8d8');
  opera(box(24.4, 1.8, 4.4, 0, 15.4, 1.6), '#e6decc');
  opera(gable(25, 4.6, 4, 16.3, -0.4), '#e9e2d3');
  opera(gable(20, 3.3, 0.14, 16.8, 3.62), '#cfc6b2');
  // National Bank, towards the square: square piers under a flat canopy, wide steps, a clock on the tower.
  const bank = stand(out, -93.6, -215.3, 0.613, -0.79);
  steps(bank, 30, 5, 3.4, '#c9c0ac');
  for (let i = 0; i < 10; i++) bank(box(0.9, 5.2, 0.9, (i - 4.5) * 2.75, 3.4, 2.4), '#e3d9c3');
  bank(box(27.4, 0.6, 3.6, 0, 6.3, 1.7), '#e9dfc9');
  for (let i = 0; i < 9; i++) bank(box(1.5, 3.8, 0.1, (i - 4) * 2.75, 2.7, 0.12), DARK, GILT);
  bank(box(40.6, 0.45, 1.3, 0, 20.8, 0.3), '#e2d8c2');
  stand(out, -99.9, -174.9, 0.79, 0.62)(box(71, 0.45, 1.3, 0, 20.8, 0.3), '#e2d8c2');
  const clock = stand(out, -121.5 + 0.613 * 7.05, -219.5 - 0.79 * 7.05, 0.613, -0.79);
  for (let i = 0; i < 12; i++) clock(box(0.18, 0.5, 0.1, 0, 1.45, 0).rotateZ((i / 12) * Math.PI * 2).translate(-3.6, 27.6, 0.1), '#3a352c');
  clock(box(0.14, 1.2, 0.1, 0, 0.5, 0).translate(-3.6, 27.6, 0.12), '#3a352c');
  clock(box(0.14, 0.9, 0.1, 0, 0.35, 0).rotateZ(-2).translate(-3.6, 27.6, 0.12), '#3a352c');
  // Mineral baths: a round gable with a striped arch over a glazed wall, and a small porch.
  const baths = stand(out, -246.2, -537.9, -0.978, -0.208);
  const drum = (r: number, len: number, y: number, z: number) => new THREE.CylinderGeometry(r, r, len, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, y, z);
  baths(box(12, 9.8, 1, 0, 4.9, -0.1), '#ead9b4');
  baths(drum(6, 7, 9.8, -3), '#ead9b4');
  baths(drum(6.4, 0.7, 9.8, 0.2), '#dcd0b6');
  baths(drum(4, 0.2, 9.4, 0.62), DARK, GILT);
  baths(box(8, 9, 0.2, 0, 4.9, 0.62), DARK, GILT);
  for (let i = 0; i <= 14; i++) baths(box(0.42, 1.2, 0.2, 0, 4.7, 0.66).rotateZ((i / 14 - 0.5) * Math.PI).translate(0, 9.6, 0), i % 2 ? '#a9614a' : '#f6efe0');
  for (const k of [-2.2, 0, 2.2]) baths(box(0.16, 9, 0.12, k, 8, 0.76), '#e9e3d4');
  for (const y of [6.4, 9.4]) baths(box(8, 0.18, 0.12, 0, y, 0.76), '#e9e3d4');
  baths(arches(4.6, 5.6, 0.5, 2, [[0, 2.2, 4.4]]), '#f3ecdc');
  baths(gable(5, 1, 2, 5.6, 0.6), '#f3ecdc');
  steps(baths, 6, 4, 2.6, '#c9c0ac');
  for (const s of [-1, 1]) baths(cyl(2.2, 2.2, 11, s * 8, 0, -0.8, 14), '#f0e6d0');
  for (const s of [-1, 1]) for (let y = 0.8; y < 10.6; y += 1) baths(cyl(2.24, 2.24, 0.2, s * 8, y, -0.8, 14), '#a9614a');
  for (const s of [-1, 1]) baths(new THREE.SphereGeometry(2.3, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(s * 8, 11, -0.8), '#857b70');
  // Holy Synod: three arches under small green domes, a round gable with a gilded picture above.
  const synod = stand(out, 391.3, -124.6, 0.186, -0.983);
  synod(arches(11.6, 5.8, 0.6, 2.6, [[-3.7, 3, 4.9], [0, 3, 4.9], [3.7, 3, 4.9]]), '#e6d6bb');
  for (const s of [-1, 1]) synod(arches(3, 5.8, 0.5, 0, [[0, 2, 4.4]]).rotateY((Math.PI / 2) * s).translate(s * 5.5, 0, 1.4), '#e6d6bb');
  synod(box(12, 0.3, 3.4, 0, 5.9, 1.5), '#e6d6bb');
  for (const k of [-3.7, 0, 3.7]) {
    synod(new THREE.SphereGeometry(1.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 0.9).translate(k, 6, 1.6), '#5f9a7e');
    synod(box(1.7, 2.6, 0.16, k, 9.4, 0.16), DARK, GILT);
    synod(drum(0.85, 0.16, 10.7, 0.16).translate(k, 0, 0), DARK, GILT);
    synod(new THREE.TorusGeometry(1.1, 0.2, 6, 16, Math.PI).translate(k, 10.7, 0.2), '#f3ecdc');
    synod(box(0.14, 3, 0.1, k, 9.6, 0.28), '#e9e3d4');
  }
  synod(box(11.8, 1.4, 0.3, 0, 13.9, 0.15), '#7a5444');
  synod(drum(2.6, 0.9, 15, -0.2), '#efe6d2');
  synod(drum(1.7, 0.12, 15, 0.3), GOLD, 0.5);
  steps(synod, 11, 4, 3.2, '#c9c0ac');
  // National Gallery's foreign wing: dark hipped roofs, two turrets with spires, a round gable between them.
  const hip = (x: number, z: number, y: number, w: number, top: number, h: number) => stand(out, x, z, -0.984, -0.18, 27.4)(new THREE.CylinderGeometry(top / Math.SQRT2, w / Math.SQRT2, h, 4).rotateY(Math.PI / 4).translate(0, y + h / 2, 0), '#4a5154', 0.2);
  for (const [x, z] of [[634.8, -229.5], [619.9, -147.4]]) {
    hip(x, z, 18.05, 15, 11, 3.2);
    hip(x, z, 21.2, 11, 7, 0.8);
  }
  hip(628.2, -188.2, 20.05, 20, 14, 3.6);
  const wing = stand(out, 617.8, -190, -0.984, -0.18, 27.4);
  for (const s of [-1, 1]) {
    wing(new THREE.LatheGeometry([[3.1, 0], [3, 0.8], [2.5, 2.6], [1.5, 3.8], [0.9, 4.2], [0.8, 5.4], [1, 5.6], [0.4, 6.6], [0.06, 7], [0.04, 9.6]].map(([r, y]) => new THREE.Vector2(r, y)), 14).translate(s * 8.2, 20.1, -3), '#4a5154', 0.2);
    wing(box(5.8, 20, 0.5, s * 8.2, 10, 0.2), '#f4f0e4');
    for (const y of [4.6, 9.8, 15.4]) wing(box(1.4, 2.6, 0.1, s * 8.2, y, 0.46), DARK, GILT);
  }
  wing(box(10.4, 1.4, 0.6, 0, 20.6, 0.1), '#f4f0e4');
  wing(drum(3.3, 0.8, 21.2, 0.1), '#f4f0e4');
  wing(drum(1.3, 0.1, 21.5, 0.56), DARK, GILT);
  wing(arches(11, 5.4, 0.8, 1, [[-3.9, 1.9, 4.2], [-1.3, 1.9, 4.2], [1.3, 1.9, 4.2], [3.9, 1.9, 4.2]]), '#f4f0e4');
  wing(box(11.4, 0.4, 2.2, 0, 5.6, 0.9), '#f4f0e4');
  steps(wing, 14, 7, 2, '#c4beb0');
  // Tall zinc bell on the corner of the insurers' house of around 1910.
  const bell = stand(out, 170.2, -94.2, 0, -1);
  bell(new THREE.LatheGeometry([[5.5, 0], [5.4, 1.2], [5, 3.4], [4.1, 5.8], [3, 7.4], [3.1, 7.9], [2.2, 8.3], [2, 9.8], [2.3, 10.1], [1.4, 10.6], [1.3, 12], [1.6, 12.3], [1.1, 13.4], [0.3, 14.3], [0.08, 16]].map(([r, y]) => new THREE.Vector2(r, y)), 16).translate(0, 26, 0), '#87939a', 0.35);
  for (const k of [-0.7, 0, 0.7]) {
    bell(new THREE.CylinderGeometry(0.6, 0.6, 0.5, 14).rotateX(Math.PI / 2).translate(0, 28.6, 5).rotateY(k), DARK, GILT);
    bell(new THREE.TorusGeometry(0.75, 0.16, 6, 16).translate(0, 28.6, 5.2).rotateY(k), '#e4dccf');
  }
}

/** A lion that strides along local x, on its plinth. */
function lion(put: Put, s: number) {
  const g = (q: THREE.BufferGeometry, y = 0) => put(q.scale(s, s, s).translate(0, y, 0), BRONZE, 0.25);
  put(box(3.4 * s, 1.5 * s, 1.5 * s, 0, 0.75 * s, 0), GRANITE);
  const y = 1.5 * s;
  g(new THREE.SphereGeometry(0.5, 10, 8).scale(2, 0.85, 0.75).translate(-0.1, 1.05, 0), y);
  g(new THREE.SphereGeometry(0.58, 10, 8).scale(0.9, 1.1, 0.85).translate(0.75, 1.4, 0), y);
  g(new THREE.SphereGeometry(0.33, 8, 7).translate(1.22, 1.6, 0), y);
  g(box(0.3, 0.24, 0.28, 1.5, 1.5, 0), y);
  for (const [x, z, t] of [[0.85, 0.25, 0.2], [0.55, -0.25, -0.2], [-0.75, 0.25, -0.25], [-0.95, -0.25, 0.2]]) g(new THREE.CylinderGeometry(0.17, 0.13, 1, 7).rotateZ(t).translate(x, 0.5, z), y);
  g(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 5).rotateZ(0.9).translate(-1.45, 0.95, 0), y);
}

function parliament(out: Places) {
  // Low white wings in front, a higher block behind them, and three wooden doors under the motto.
  const put = stand(out, FRONT[0], FRONT[1], -0.44, 0.9);
  put(arches(13.4, 9.4, 0.8, 0.1, [[-3, 2.2, 5.4], [0, 2.2, 5.4], [3, 2.2, 5.4]], 0.6), '#f6f2e6');
  put(box(12, 6, 0.2, 0, 3.4, 0.15), '#9a5f2e');
  for (const x of [-3, 0, 3]) {
    for (const s of [-0.55, 0.55]) for (const y of [2.2, 3.9]) put(box(0.6, 1.2, 0.06, x + s, y, 0.28), DARK, GILT);
    put(box(0.1, 4, 0.1, x, 2.6, 0.28), '#6f421d');
  }
  put(box(9.4, 0.8, 0.12, 0, 8.4, 0.96), '#d9d2bd');
  put(box(14, 0.4, 1.6, 0, 9.9, 0.5), '#fbf9f2');
  steps(put, 10, 5, 0.9, '#a9a49a');
  for (const x of [-6.4, 6.4]) {
    put(box(1.6, 1.2, 3, x, 0.6, 2.2), '#a9a49a');
    put(cyl(0.12, 0.08, 4, x, 1.2, 2.2, 8), DARK);
    for (const [a, c] of [[0, 0], [-0.6, 0], [0.6, 0], [0, 0.6], [0, -0.6]]) put(cyl(0.16, 0.24, 0.55, x + a, a || c ? 4.6 : 5.3, 2.2 + c, 6), '#f4e9c8', 0, GLOW.lamp);
  }
  // The higher block: a parapet with urns and the round crest.
  const block = stand(out, 502.7, 31.8, -0.44, 0.9);
  block(box(29, 0.9, 0.6, 0, 14, -0.4), '#fbf9f2');
  block(new THREE.CylinderGeometry(2.4, 2.4, 0.7, 20, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 14.2, -0.1), '#fbf9f2');
  block(box(4.8, 1, 0.7, 0, 13.9, -0.1), '#fbf9f2');
  block(new THREE.CylinderGeometry(1, 1, 0.1, 14).rotateX(Math.PI / 2).translate(0, 15, 0.28), DARK, 0.4);
  for (const x of [-10, -6.4, 6.4, 10]) block(cyl(0.3, 0.7, 0.9, x, 14.4, -0.3, 10), DARK, 0.4);
  for (const x of [-14, 14]) {
    block(box(1.6, 2, 1.6, x, 14.6, -0.6), '#fbf9f2');
    block(cyl(1, 0.2, 1.2, x, 15.6, -0.6, 8), DARK, 0.4);
  }
  block(cyl(0.07, 0.04, 5.6, 0, 16.4, -0.4, 6), '#d9dcdc');
  flag(block, 0, 21.6, -0.4, 2.4);
  // Academy of sciences: the gabled entrance on the boulevard.
  const academy = stand(out, ACADEMY[0], ACADEMY[1], 0.98, 0.2);
  for (const x of [-7.4, -5.9, 5.9, 7.4]) academy(box(0.8, 11.4, 0.5, x, 12.8, 0.3), '#f6f0e0');
  academy(box(17, 1.2, 1.2, 0, 19, 0.3), '#f6f0e0');
  academy(gable(18, 4.6, 1.6, 19.6, -0.6), '#f6f0e0');
  academy(gable(15.4, 3.6, 0.12, 19.9, 1), '#efd189');
  colonnade(academy, 4, 7, 4.4, 0.4, 0.3, 1.8, '#e8e2d4');
  academy(box(8.6, 0.7, 2.6, 0, 5, 1.2), '#e8e2d4');
}

function monuments(out: Places, world: CollisionWorld) {
  // The Tsar Liberator on his horse: black granite, a bronze ring of figures and a broad stepped foot.
  {
    const put = stand(out, RIDER[0], RIDER[1], 0.44, -0.9);
    const stone = '#978a7d';
    for (let i = 0; i < 3; i++) put(box(9.6 - i * 1.3, 0.35, 10.6 - i * 1.3, 0, 0.17 + i * 0.35, 0), '#a39a8e');
    put(box(5.4, 1.5, 6.6, 0, 1.8, 0), stone);
    put(box(4.4, 1.3, 5.6, 0, 3.2, 0), stone);
    for (const s of [-1, 1]) put(box(2.4, 0.8, 0.1, 0, 3.2, 2.84 * s), BRONZE, 0.2);
    // The bronze throng of soldiers and people round all four sides.
    put(box(3.7, 2, 4.9, 0, 4.85, 0), BRONZE, 0.2);
    for (let i = 0; i < 34; i++) {
      const t = (i / 34) * 2 * Math.PI, m = Math.max(Math.abs(Math.sin(t)) / 2.05, Math.abs(Math.cos(t)) / 2.65), h = 1.5 + ((i * 7) % 5) * 0.16;
      put(cyl(0.3, 0.18, h, Math.sin(t) / m, 3.85, Math.cos(t) / m, 6), BRONZE, 0.2);
      put(new THREE.SphereGeometry(0.17, 6, 5).translate(Math.sin(t) / m, 4 + h, Math.cos(t) / m), BRONZE, 0.2);
    }
    put(box(3.4, 1.5, 4.6, 0, 6.5, 0), stone);
    put(box(4.2, 0.35, 5.4, 0, 7.4, 0), stone);
    put(box(3.8, 0.4, 5, 0, 7.8, 0), stone);
    // Stone balustrade round the foot.
    for (let i = 0; i < 40; i++) {
      if (i % 20 > 17) continue;
      const t = (i / 40) * 2 * Math.PI, at: Spot = [Math.sin(t) * 8.6, Math.cos(t) * 8.6];
      put(box(1.42, 0.25, 0.4, 0, 1.05, 0).rotateY(t).translate(at[0], 0, at[1]), '#cfc8ba');
      put(box(1.42, 0.25, 0.45, 0, 0.12, 0).rotateY(t).translate(at[0], 0, at[1]), '#cfc8ba');
      for (const k of [-0.45, 0, 0.45]) put(cyl(0.13, 0.09, 0.7, k, 0.24, 0, 6).rotateY(t).translate(at[0], 0, at[1]), '#d9d3c6');
    }
    horse(put, 8, 1.75);
    world.addPost(RIDER[0], RIDER[1], 8.8);
  }
  // St Sofia: a slender column with the goddess, a wreath in one hand and an owl on her arm.
  {
    const put = stand(out, WISDOM[0], WISDOM[1], 0.3, 0.95);
    put(box(4.4, 1.6, 4.4, 0, 0.8, 0), '#3f4042');
    put(box(2.4, 12, 2.4, 0, 7.6, 0), '#46484a');
    put(box(1.7, 2.6, 1.7, 0, 14.6, 0), '#46484a');
    put(cyl(1.3, 0.75, 3.4, 0, 15.9, 0, 12), '#2f2c27', 0.3);
    put(cyl(0.72, 0.95, 2.2, 0, 19.2, 0, 12), '#2f2c27', 0.3);
    put(new THREE.SphereGeometry(0.56, 12, 9).scale(0.9, 1.15, 0.95).translate(0, 22.3, 0), GOLD, GILT);
    put(cyl(0.62, 0.7, 0.5, 0, 22.7, 0, 12), '#2f2c27', 0.3);
    for (const s of [-1, 1]) put(new THREE.CylinderGeometry(0.17, 0.2, 2.6, 7).rotateZ(1.25 * s).translate(s * 1.7, 20.6, 0), GOLD, GILT);
    put(new THREE.TorusGeometry(0.6, 0.12, 6, 16).translate(-3.1, 20.9, 0), GOLD, GILT);
    put(new THREE.SphereGeometry(0.4, 8, 7).scale(0.8, 1.2, 0.8).translate(2.6, 21.5, 0), '#2f2c27', 0.3);
    world.addBox({ x: WISDOM[0], z: WISDOM[1], yaw: 0.3, hl: 2.3, hw: 2.3 });
  }
  // Vasil Levski: a cross-shaped pillar of grey granite.
  {
    const put = stand(out, LEVSKI[0], LEVSKI[1], 1, 0);
    const grey = '#9b978f', taper = (w0: number, w1: number, h: number, y: number) => new THREE.CylinderGeometry(w1 / Math.SQRT2, w0 / Math.SQRT2, h, 4).rotateY(Math.PI / 4).translate(0, y + h / 2, 0);
    for (let i = 0; i < 3; i++) put(box(7 - i * 1.1, 0.32, 7 - i * 1.1, 0, 0.16 + i * 0.32, 0), GRANITE);
    put(taper(3.7, 3.5, 1.6, 0.9), grey);
    put(taper(2.9, 2.5, 4.4, 2.5), grey);
    put(taper(2.7, 3.9, 0.7, 6.9), grey);
    put(box(4, 0.25, 4, 0, 7.7, 0), '#87837b');
    put(taper(2.1, 0.95, 5.6, 7.8), '#a5a198');
    put(taper(0.95, 0.05, 0.5, 13.4), '#a5a198');
    for (const t of [0, 1, 2, 3]) {
      const turn = (t * Math.PI) / 2;
      put(box(1.7, 1.2, 0.3, 0, 3.9, 1.4).rotateY(turn), '#8a867e');
      put(new THREE.CylinderGeometry(0.62, 0.62, 0.3, 18).rotateX(Math.PI / 2).translate(0, 5.5, 1.28).rotateY(turn), t === 1 ? BRONZE : '#8a867e', t === 1 ? 0.3 : 0);
      put(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 14).rotateX(Math.PI / 2).translate(0, 10.6, 0.8).rotateY(turn), '#8a867e');
    }
    world.addBox({ x: LEVSKI[0], z: LEVSKI[1], yaw: 0, hl: 3.4, hw: 3.4 });
  }
}

/** A walking horse with its rider, along local +z. */
function horse(put: Put, y: number, s: number) {
  const g = (q: THREE.BufferGeometry) => put(q.scale(s, s, s).translate(0, y, 0), BRONZE, 0.25);
  g(new THREE.SphereGeometry(0.42, 12, 9).scale(0.85, 0.95, 2.2).translate(0, 1.35, 0));
  g(new THREE.CylinderGeometry(0.2, 0.36, 1, 9).rotateX(0.7).translate(0, 1.95, 0.95));
  g(new THREE.CylinderGeometry(0.11, 0.18, 0.7, 8).rotateX(1.95).translate(0, 2.32, 1.42));
  for (const [x, z, t] of [[0.2, 0.7, -0.1], [-0.2, 0.75, -0.55], [0.2, -0.7, 0.2], [-0.2, -0.65, -0.1]]) g(new THREE.CylinderGeometry(0.14, 0.075, 1.15, 7).rotateX(t).translate(x, 0.58, z - t * 0.3));
  g(new THREE.CylinderGeometry(0.04, 0.13, 1, 6).rotateX(-0.35).translate(0, 1.15, -1.05));
  g(new THREE.CylinderGeometry(0.19, 0.24, 0.8, 9).translate(0, 2.1, 0));
  g(new THREE.SphereGeometry(0.15, 9, 7).translate(0, 2.68, 0.02));
  for (const x of [-1, 1]) {
    g(new THREE.CylinderGeometry(0.1, 0.09, 0.8, 7).rotateX(0.25).translate(x * 0.4, 1.35, 0.1));
    g(new THREE.CylinderGeometry(0.07, 0.06, 0.6, 6).rotateX(-0.8).translate(x * 0.27, 2.1, 0.25));
  }
}

/** Four granite columns at the corners of the bridge, each with an eagle that spreads its wings over a ring of bronze. */
function eaglesBridge(out: Places, world: CollisionWorld) {
  for (const [x, z] of EAGLES) {
    const d = Math.hypot(899 - x, 442 - z) || 1;
    const put = stand(out, x, z, (x - 899) / d, (z - 442) / d);
    // A square granite pillar that narrows upwards, four lanterns on iron arms, a ball, and the eagle with its wings spread.
    const verdigris = '#4f6a60', square = (w0: number, w1: number, h: number, y: number) => new THREE.CylinderGeometry(w1 / Math.SQRT2, w0 / Math.SQRT2, h, 4).rotateY(Math.PI / 4).translate(0, y + h / 2, 0);
    put(box(2.4, 1.4, 2.4, 0, 0.7, 0), GRANITE);
    put(box(1.9, 0.5, 1.9, 0, 1.6, 0), '#a8a59e');
    put(square(1.45, 1.05, 6, 1.8), '#b0aa9e');
    put(square(1.1, 1.7, 0.4, 7.8), '#b0aa9e');
    put(box(1.75, 0.22, 1.75, 0, 8.3, 0), '#a8a295');
    put(square(1.3, 0.6, 0.4, 8.4), '#b0aa9e');
    put(new THREE.SphereGeometry(0.42, 12, 9).translate(0, 9.1, 0), '#aba598');
    put(box(1.45, 0.16, 1.45, 0, 4.9, 0), '#2c2e2d', 0.4);
    for (const t of [0, 1, 2, 3]) {
      const turn = (t * Math.PI) / 2;
      put(box(0.09, 0.09, 1.1, 0, 4.9, 1.2).rotateY(turn), '#2c2e2d', 0.4);
      put(box(0.07, 0.9, 0.07, 0, 4.6, 0.8).rotateX(-0.2).rotateY(turn), '#2c2e2d', 0.4);
      put(cyl(0.17, 0.32, 0.75, 0, 5, 1.7, 6).rotateY(turn), '#f1ead2', 0, GLOW.lamp);
      put(cyl(0.36, 0.08, 0.3, 0, 5.75, 1.7, 6).rotateY(turn), '#2c2e2d', 0.4);
    }
    put(new THREE.SphereGeometry(0.36, 10, 8).scale(0.95, 0.8, 1.9).rotateX(-0.25).translate(0, 9.8, 0), verdigris, 0.2);
    put(new THREE.SphereGeometry(0.2, 8, 7).translate(0, 10.1, 0.72), verdigris, 0.2);
    put(new THREE.ConeGeometry(0.08, 0.28, 6).rotateX(Math.PI / 2 + 0.4).translate(0, 10.05, 0.96), verdigris, 0.2);
    put(box(0.55, 0.06, 0.8, 0, 9.65, -0.85), verdigris, 0.2);
    for (const s of [-1, 1]) {
      const wing = new THREE.Shape([[0, 0.3], [0.9, 0.5], [2, 0.35], [2.4, 0.1], [2.25, -0.35], [1.7, -0.6], [0.9, -0.7], [0, -0.5]].map(([a, b]) => new THREE.Vector2(a * s, b)));
      put(slab(wing, 0.12, -0.06).rotateX(-1.15).rotateZ(0.14 * s).translate(0.15 * s, 9.95, 0), verdigris, 0.2);
    }
    world.addBox({ x, z, yaw: 0, hl: 1.2, hw: 1.2 });
  }
}

/** Café terraces on both sides of Vitosha Boulevard, with the middle left free. */
function boulevard(out: Places, map: Pick<CityMap, 'roads' | 'graph'>, world: CollisionWorld) {
  const colors = ['#e9e3d4', '#7c2a2a', '#2f4a3c', '#d9cdb4', '#34383d'].map((c) => new THREE.Color(c));
  for (const r of map.roads) {
    if (r.localName !== NAMES.vitosha || r.kind !== 'w') continue;
    walk(r.pts, 3.7, (x, z, dx, dz) => {
      if (z < -40) return;
      const along = z / 26, set = Math.floor(along);
      for (const s of [-1, 1]) {
        // Terraces of a few parasols each, with gaps between them.
        if (((set * 7 + (s > 0 ? 3 : 0)) % 5 + 5) % 5 > 2 || along - set < 0.16) continue;
        const off = 6.6;
          const px = x - dz * s * off, pz = z + dx * s * off;
          if (world.distance(px, pz, 2) < 1.9 || map.graph.nodes.some((n) => Math.hypot(n.x - px, n.z - pz) < n.radius + 8 && n.edges.length > 2)) continue;
          out.props.parasol.push({ x: px, y: 0, z: pz, yaw: Math.atan2(dx, dz), sx: 1.1, sy: 1, color: colors[((set * 3 + s) % 5 + 5) % 5] });
          out.props.flowerBox.push({ x: x - dz * s * 4.3, y: 0, z: z + dx * s * 4.3, yaw: Math.atan2(dx, dz) + Math.PI / 2, sx: 1, sy: 1 });
      }
    });
  }
}

/** National Palace of Culture: a white, eight-cornered block with slanting ribs, seen from the park. */
function palaceOfCulture(out: Places, y: number) {
  const put = stand(out, NDK.x, NDK.z, 0.23, -0.973, y);
  const ring = (w: number, d: number, h: number, at: number, color: string, metal = 0) => {
    const [a, b, c] = [w / 2, d / 2, Math.min(w, d) * 0.27];
    const s = new THREE.Shape([[-a + c, -b], [a - c, -b], [a, -b + c], [a, b - c], [a - c, b], [-a + c, b], [-a, b - c], [-a, -b + c]].map(([p, q]) => new THREE.Vector2(p, q)));
    put(new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, at, 0), color, metal);
  };
  ring(122, 82, 9, 0, '#4b5358', GILT);
  ring(128, 88, 2.2, 9, '#e9e7e0');
  ring(112, 74, 17, 11, '#59626a', GILT);
  ring(116, 78, 3, 28, '#efede6');
  ring(92, 60, 9, 31, '#5d666d', GILT);
  ring(96, 64, 3.4, 40, '#efede6');
  ring(97, 65, 1.6, 43.4, '#7f9a8c');
  // Broad white piers in pairs, and a closed white middle over the entrance.
  for (const s of [-1, 1]) put(box(19, 21, 1.8, 0, 19.5, s * 37.8), '#f1efe8');
  for (let i = 0; i <= 14; i++) for (const s of [-1, 1]) if (Math.abs(i - 7) > 1) put(box(2.9, 17, 1.6, (i / 14 - 0.5) * 72, 19.5, s * 37.4), '#f1efe8');
  for (let i = 0; i <= 14; i++) for (const s of [-1, 1]) put(box(1.6, 17, 0.9, s * 56.4, 19.5, (i / 14 - 0.5) * 32), '#f1efe8');
}
