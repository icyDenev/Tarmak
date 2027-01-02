import * as THREE from 'three';
import type { CityConfig } from '../config';
import { makeRng, pick, type Rng } from '../util';
import type { CollisionWorld } from './collision';
import { flatArea, triangulate } from './ground';
import { landAt as groundAt } from './terrain';
import { pointInArea, type Building, type CityMap, type Shop } from './osmLoader';
import { TRADES } from './facade/goods';
import { housePlan, pictureOf, shopOpen, shopSlide } from './facade/interiors';
import { emptyFixtures, type Fixtures } from './facade/furniture';
import { DETAIL, PLAINER, SHARE, ROOF_FLAT, ROOF_METAL, ROOF_TILE } from './facade/material';
import { BAY, FLOOR, layerOf, SHOP_FLOOR, type ModuleName } from './facade/modules';
import { motifCode } from './facade/motifs';
import { bar, block, corniceProfile, mould, offset, pier, plainCornice, type Profile, slat, TRIM, TRIM_METAL, TRIM_QUOIN } from './facade/relief';
import { findFamilies, type Family } from './facade/families';
import { BuildingIndex, planColumns, STYLES, styleOf, type BalconyKind } from './facade/plan';
import { NO_REFLECT } from '../engine/reflection';
import { orderRuns, pickRuns } from '../engine/runs';
import { isScenery } from './places';
import { findTenants, type Board } from './shops';

/** Side of the squares that the walls of a district are put together in, and of the smaller ones for what only shows from close by. */
const CHUNK = 250, CLOSE = 125;

class ChunkBuilder {
  /** Height added to everything: the ground floor of the building being added. */
  y0 = 0;
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  /** See `buildingMaterial`. */
  fac: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  /** Where each building begins in `idx`. */
  starts = [0];

  vert(x: number, y: number, z: number, n: number[], u: number, v: number, f: number[], c: THREE.Color) {
    this.pos.push(x, y + this.y0, z);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.fac.push(...f);
    this.col.push(c.r, c.g, c.b);
    return this.pos.length / 3 - 1;
  }
  /** Upright rectangle over the ground line from (ax, az) to (bx, bz). */
  wall(ax: number, az: number, bx: number, bz: number, y0: number, y1: number, k: number[], u0: number, u1: number, v0: number, v1: number, f: number[], t: THREE.Color) {
    const i = this.vert(ax, y0, az, k, u0, v0, f, t);
    this.vert(bx, y0, bz, k, u1, v0, f, t);
    this.vert(bx, y1, bz, k, u1, v1, f, t);
    this.vert(ax, y1, az, k, u0, v1, f, t);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** Flat polygon from world points, wound so that it faces `up`. */
  face(p: number[][], f: number[], c: THREE.Color) {
    const a = new THREE.Vector3(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]);
    const b = new THREE.Vector3(p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]);
    const n = a.cross(b).normalize();
    if (n.y < 0) {
      n.negate();
      p = p.slice().reverse();
    }
    // Tile rows run across the slope.
    const l = Math.hypot(n.x, n.z);
    const ids = p.map((q) => this.vert(q[0], q[1], q[2], [n.x, n.y, n.z],
      l > 0.05 ? (q[0] * n.z - q[2] * n.x) / l : q[0], l > 0.05 ? q[1] / Math.max(l, 0.3) : q[2], f, c));
    for (let i = 1; i < ids.length - 1; i++) this.idx.push(ids[0], ids[i], ids[i + 1]);
  }
  arrays(close = false): WallArrays {
    const ball = ballAround(this.pos);
    const n = this.pos.length / 3, normal = new Int8Array(n * 4), color = new Uint8Array(n * 4).fill(255), aFac = new Int16Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        normal[i * 4 + k] = Math.round(this.nor[i * 3 + k] * 127);
        color[i * 4 + k] = Math.round(Math.min(1, this.col[i * 3 + k]) * 255);
      }
      for (let k = 0; k < 4; k++) aFac[i * 4 + k] = Math.round(this.fac[i * 4 + k] * (k === 2 ? SHARE : 1));
    }
    const { runs, index } = orderRuns(this.pos, this.idx, this.starts);
    return { position: new Float32Array(this.pos), normal, aUv: new Float32Array(this.uv), aFac, color, index: n < 65536 ? new Uint16Array(index) : new Uint32Array(index), runs, ball, close };
  }
}

/** The buildings of one square as plain data, so that another thread can make them. */
export interface WallArrays {
  position: Float32Array;
  /** Four numbers per corner, as graphics cards like it: 127 is one. */
  normal: Int8Array;
  aUv: Float32Array;
  /** Whole numbers; the third is in units of 1 / SHARE. */
  aFac: Int16Array;
  /** Linear, 255 is one; the fourth is always 255. */
  color: Uint8Array;
  index: Uint16Array | Uint32Array;
  /** Which buildings are where in `index`; see engine/runs.ts. */
  runs: Float32Array;
  /** Middle and radius of a ball around it all. */
  ball: [number, number, number, number];
  /** Ground floors, mouldings and other fine parts. Drawn only near the camera; the rest looks complete without them. */
  close: boolean;
}
function ballAround(p: number[]): WallArrays['ball'] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    if (p[i] < lo[k]) lo[k] = p[i];
    if (p[i] > hi[k]) hi[k] = p[i];
  }
  const [x, y, z] = lo.map((v, k) => (v + hi[k]) / 2);
  return [x, y, z, Math.hypot(hi[0] - x, hi[1] - y, hi[2] - z)];
}
export function wallMesh(a: WallArrays, material: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 4, true));
  g.setAttribute('aUv', new THREE.BufferAttribute(a.aUv, 2));
  g.setAttribute('aFac', new THREE.BufferAttribute(a.aFac, 4));
  g.setAttribute('color', new THREE.BufferAttribute(a.color, 4, true));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...a.ball.slice(0, 3)), a.ball[3]);
  const m = new THREE.Mesh(g, material);
  m.matrixAutoUpdate = false;
  const reach = material.userData.reach as { value: number; full: number; mirrored: number } | undefined;
  const { close, runs } = a;
  m.onBeforeRender = (_r, _s, camera) => {
    // Mirrors leave the fine parts out, and show the plain ground floors from everywhere instead.
    const view = camera.layers.isEnabled(NO_REFLECT);
    if (reach) reach.value = view ? reach.full : 0;
    pickRuns(g, runs, camera, close ? reach?.value : view ? Infinity : reach?.mirrored);
  };
  m.onBeforeShadow = (_r, _o, _c, light) => (close ? void (g.drawRange.count = -1) : pickRuns(g, runs, light));
  return m;
}

/** Smallest box around a ring that is aligned with one of its edges. */
function orientedBox(r: number[]) {
  let best = { area: Infinity, x: 0, z: 0, ux: 1, uz: 0, hl: 0, hw: 0 };
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    let ux = r[j] - r[i];
    let uz = r[j + 1] - r[i + 1];
    const l = Math.hypot(ux, uz);
    if (l < 1) continue;
    ux /= l; uz /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < r.length; k += 2) {
      const a = r[k] * ux + r[k + 1] * uz;
      const b = -r[k] * uz + r[k + 1] * ux;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (area < best.area) {
      const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
      best = { area, x: ca * ux - cb * uz, z: ca * uz + cb * ux, ux, uz, hl: (a1 - a0) / 2, hw: (b1 - b0) / 2 };
    }
  }
  if (best.hl < best.hw) best = { ...best, ux: -best.uz, uz: best.ux, hl: best.hw, hw: best.hl };
  return best;
}

/** Move every corner inwards by d. Null when the shape is too thin for it. */
function insetRing(r: number[], d: number): number[] | null {
  const n = r.length / 2;
  const out: number[] = [];
  const sign = flatArea(r) > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    let ax = r[i * 2] - r[p * 2], az = r[i * 2 + 1] - r[p * 2 + 1];
    let bx = r[q * 2] - r[i * 2], bz = r[q * 2 + 1] - r[i * 2 + 1];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < d * 1.2 || lb < d * 1.2) return null;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    let nx = -(az + bz) * sign, nz = (ax + bx) * sign;
    const l = Math.hypot(nx, nz);
    if (l < 0.6) return null;
    nx /= l; nz /= l;
    const cos = Math.max(0.5, (-az * nx + ax * nz) * sign);
    out.push(r[i * 2] + (nx * d) / cos, r[i * 2 + 1] + (nz * d) / cos);
  }
  return flatArea(out) * sign > Math.abs(flatArea(r)) * 0.3 ? out : null;
}

export interface RoofSpot {
  x: number;
  z: number;
  y: number;
  yaw: number;
  area: number;
}
export interface BuiltBuildings {
  walls: WallArrays[];
  /** Blocks beyond the edge of a district, which throw no shadow. */
  backdrop: WallArrays | null;
  signs: Board[];
  roofs: RoofSpot[];
  fixtures: Fixtures;
}

/** `aspect` tells how wide the sign with a name is for its height. `lite` gives mouldings fewer faces. With `far`, only plain walls and roofs for a tile that is seen from afar. */
export function buildBuildings(map: CityMap, city: CityConfig, world: CollisionWorld, aspect: (name: string) => number, spare: Shop[] | null = null, far = false, lite = false): BuiltBuildings {
  const chunks = new Map<string, ChunkBuilder>();
  const signs: Board[] = [];
  const tenants = far ? new Map<number, Shop[]>() : findTenants(map);
  const roofs: RoofSpot[] = [];
  const chunkAt = (x: number, z: number, near = false) => {
    const size = near ? (map.scenery ? 128 : CLOSE) : !map.scenery ? CHUNK : far ? 1e5 : 256;
    const k = (near ? 'n' : '') + (map.scenery ? `${Math.floor(clampTo(x, map.box[0], map.box[2]) / size)},${Math.floor(clampTo(z, map.box[1], map.box[3]) / size)}` : `${Math.floor(x / size)},${Math.floor(z / size)}`);
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = new ChunkBuilder()));
    return c;
  };
  const index = new BuildingIndex(map);
  const site: Site = { map, city, world, index, families: city.american ? findFamilies(map, index) : null, signs, aspect, roofs, fixtures: emptyFixtures(), spare: spare ?? spareNames(map), far, lite };
  // Each house looks the same whatever stands around it, and near as well as far.
  map.buildings.forEach((b, i) => {
    if (b.guest) return;
    const seed = map.scenery ? Math.round(b.rings[0][0] * 10) * 31 + Math.round(b.rings[0][1] * 10) * 7919 : i * 7919 + 13;
    const [x, z] = b.rings[0], c = chunkAt(x, z), fine = far ? null : chunkAt(x, z, true);
    addBuilding(c, fine, b, i, site, makeRng(seed), tenants.get(i) ?? []);
    c.starts.push(c.idx.length);
    fine?.starts.push(fine.idx.length);
  });
  const backdrop = new ChunkBuilder();
  if (!map.scenery) addBackdrop(backdrop, map, city);
  return { walls: [...chunks].filter(([, c]) => c.idx.length).map(([k, c]) => c.arrays(k[0] === 'n')), backdrop: backdrop.idx.length ? backdrop.arrays() : null, signs, roofs, fixtures: site.fixtures };
}
const clampTo = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi - 0.01, v));

/** Everything a building needs to know about its surroundings, and where its parts are collected. */
interface Site {
  map: CityMap;
  city: CityConfig;
  world: CollisionWorld;
  index: BuildingIndex;
  /** In American cities: which outlines belong together, by building number. */
  families: Family[] | null;
  signs: Board[];
  aspect(name: string): number;
  far: boolean;
  lite: boolean;
  roofs: RoofSpot[];
  fixtures: Fixtures;
  /** Ordinary shops to fill gaps in the survey with. */
  spare: Shop[];
}

/** Trade names that several shops of the district share, so none of them stands for one real business. */
function spareNames(map: CityMap): Shop[] {
  const by = new Map<string, Shop[]>();
  for (const s of map.details.shops) by.set(s.name, [...(by.get(s.name) ?? []), s]);
  return [...by.values()].filter((l) => l.length > 3 && !['hotel', 'show', 'museum', 'bank'].includes(l[0].trade)).flat();
}

/** Parts of buildings that start higher than this can be driven under. */
const HEADROOM = 2.3;
/** Styles whose doors have no roof of their own. */
const NO_CANOPY = new Set<string>(['nyTenement', 'nyBrownstone', 'nyLoft', 'nyPrewar', 'nyGarage']);
/** Styles that a car mirrors as a wall of glass. */
const GLAZED = new Set<string>(['glass', 'nyGlass', 'office']);
const AWNINGS = new Set(['cafe', 'bakery', 'grocery', 'flowers', 'food', 'fast', 'wine', 'bar']);
const GREY = new THREE.Color('#a39d92'), WHITE = new THREE.Color('#ffffff'), PIPE = new THREE.Color('#8b8a84'), BRICK = new THREE.Color('#8d5843');
/** What stands out from the walls of a style: a plinth, a band above the ground floor, raised corners, a stone door frame, a rain pipe. `stone` piers go between shops in the colour of the house. */
interface Relief { plinth?: boolean; band?: boolean; corner?: boolean; portal?: boolean; pipe?: boolean; stone?: boolean }
const GRAND: Relief = { plinth: true, band: true, corner: true, portal: true, stone: true };
const SLEEK: Relief = {};
const RELIEF: Partial<Record<string, Relief>> = {
  usual: { plinth: true, band: true, pipe: true },
  old: { ...GRAND, pipe: true }, stone: GRAND, church: { plinth: true, corner: true }, inter: { plinth: true, band: true, pipe: true, portal: true }, medit: { plinth: true, portal: true },
  brick: { plinth: true, band: true, portal: true }, banded: { plinth: true }, panel: { plinth: true }, deco: {}, mimo: { plinth: true },
  grid: SLEEK, glass: SLEEK, condo: SLEEK, office: SLEEK, tower: SLEEK, timber: { plinth: true, corner: true },
  nyTenement: { band: true, stone: true }, nyBrownstone: { band: true, stone: true }, nyPrewar: { ...GRAND, corner: false }, nyLoft: { band: true, corner: true, stone: true }, nyDeco: { band: true, portal: true, stone: true },
  nyFlats: { band: true }, nyMullion: SLEEK, nyRibbon: SLEEK, nyGlass: SLEEK, nyPunched: { band: true }, nyGarage: { band: true },
};
const TILES = ['#b5613f', '#a9553a', '#c0714a'];

/** A stretch of wall between two corners. */
interface Side {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  nx: number;
  nz: number;
  len: number;
  bays: number;
  /** Whole bays counted round the building before this side. */
  u: number;
  kind: 'street' | 'yard' | 'party';
  /** Height above the ground floor up to which other buildings hide this wall; 0 where it reaches the ground. */
  foot: number;
  /** What stands in each bay of the ground floor, and the shop it belongs to. */
  ground: { name: ModuleName; y: number; shop: number }[];
}

/** `c` takes what always shows, `fine` what only shows from close by. */
function addBuilding(c: ChunkBuilder, fine: ChunkBuilder | null, b: Building, self: number, site: Site, rng: Rng, tenants: Shop[]) {
  const { map, city, world, roofs, fixtures } = site;
  const rings = b.rings.map((r, i) => {
    // Outer rings run so that (-dz, dx) points out of the building; holes the other way round.
    if (flatArea(r) > 0 !== i > 0) {
      const o: number[] = [];
      for (let k = r.length - 2; k >= 0; k -= 2) o.push(r[k], r[k + 1]);
      return o;
    }
    return r;
  });
  const outer = rings[0];
  const area = Math.abs(flatArea(outer));
  const [x0, z0] = outer;
  c.y0 = b.y;
  if (fine) fine.y0 = b.y;
  let cx = 0, cz = 0;
  for (let i = 0; i < outer.length; i += 2) {
    cx += outer[i];
    cz += outer[i + 1];
  }
  cx /= outer.length / 2;
  cz /= outer.length / 2;

  const total = b.height;
  const seen = b.portrait;
  const family = site.families?.[self];
  // All parts of a building draw the same lot.
  const own = family ? makeRng(family.id * 7919 + 13) : rng;
  const guess = styleOf(b, cx, cz, area, city, own, family);
  const id = seen?.style ?? guess;
  let style = STYLES[id];
  const motif = seen?.columns ?? pick(own, style.motifs);
  if (seen?.balcony !== undefined) {
    const on = seen.columns?.find((c) => c.includes('Door')) ?? style.balcony?.on;
    style = { ...style, balcony: seen.balcony && on ? { on, kinds: [seen.balcony], share: 1 } : undefined };
  }
  if (seen && id !== 'inter') style = { ...style, coolers: 0 };
  const tint = new THREE.Color(seen?.wall ?? b.color ?? family?.color ?? (b.landmark ? '#f6f1e6' : pick(own, city.tints?.[id] ?? style.tints ?? city.wallTints)));
  const seed = Math.floor(own() * 64);
  b.tint = tint;
  b.glazed = GLAZED.has(id);
  const plain = seen?.ground ? { ...style, ground: seen.ground } : style;
  const roofColor = new THREE.Color(seen?.roof ?? pick(own, id === 'medit' ? TILES : city.roofTints));
  const domed = b.roof === 'd' || b.roof === 'y';
  const radius = Math.sqrt(area / Math.PI);
  const roofH = domed ? Math.min(b.roofHeight ?? radius * (b.roof === 'd' ? 1 : 0.9), total - b.base - 0.5) : 0;
  const wallTop = total - Math.max(0, roofH);
  const near = !site.far && (!!map.scenery || (Math.abs(cx) < map.half && Math.abs(cz) < map.half));
  // Beyond the edge of a district nobody gets close.
  const d = near ? fine : null;
  world.hi = b.y + total;
  const grounded = b.base < 1;
  const trades = grounded && total > 4 && id !== 'church' && b.landmark !== 'nypl' && near && seen?.shops !== 'none';

  if (site.far) {
    const first = layerOf(motif[Math.min(1, motif.length - 1)]), rest = [seed, city.litWindows * 0.9, 0], blank = [layerOf(style.blank), seed, 0, 0];
    for (const r of rings)
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length;
        const [ax, az, bx, bz] = [r[i], r[i + 1], r[j], r[j + 1]];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const k = [-(bz - az) / len, 0, (bx - ax) / len];
        const low = grounded ? Math.min(groundAt(ax, az), groundAt(bx, bz)) - b.y - 1 : b.base;
        const bays = Math.round(len / BAY), v = Math.max(1, Math.round((wallTop - Math.max(0, b.base)) / FLOOR));
        c.wall(ax, az, bx, bz, low, wallTop, k, 0, Math.max(1, bays), (low * v) / (wallTop || 1), v, bays ? [motifCode(motif, bays) ?? first, ...rest] : blank, tint);
      }
  }

  // ---- which walls face a street, a yard or a neighbour
  const sides: Side[] = [];
  let u = 0;
  for (const r of site.far ? [] : rings)
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      const [ax, az, bx, bz] = [r[i], r[i + 1], r[j], r[j + 1]];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const touching = (t: number) => {
        const [x, z] = [ax + (bx - ax) * t + nx * 0.9, az + (bz - az) * t + nz * 0.9];
        return site.index.near(x, z).some((o) => {
          const q = map.buildings[o];
          // A part that rises above its neighbour is not hidden by it.
          return o !== self && q.base < 1 && ((grounded && !seen) || q.y + q.height > b.y + (b.base + total) / 2) && pointInArea(x, z, q);
        });
      };
      /** How high the wall is hidden all along, by parts of the same building or by neighbours. */
      const hidden = (kin: boolean) => Math.min(...[0.2, 0.5, 0.8].map((t) => {
        const [x, z] = [ax + (bx - ax) * t + nx * 0.9, az + (bz - az) * t + nz * 0.9];
        let high = 0;
        for (const o of site.index.near(x, z)) {
          const q = map.buildings[o];
          if (o !== self && (site.families![o] === family) === kin && q.base <= b.base + 0.5 && pointInArea(x, z, q)) high = Math.max(high, q.y + q.height - (q.roof ? q.roofHeight ?? 0 : 0) - b.y);
        }
        return high;
      }));
      const [kin, strange] = family && near ? [hidden(true), hidden(false)] : [0, 0];
      const party = family ? strange > 0 || kin >= total : near && [0.2, 0.5, 0.8].filter(touching).length > 1;
      const foot = Math.max(kin, strange) > b.base + 1 ? Math.min(total, Math.max(kin, strange)) : 0;
      const street = !party && map.graph.clearance((ax + bx) / 2 + nx * 3, (az + bz) / 2 + nz * 3, 20) < 13;
      const bays = len < 1.7 ? 0 : Math.max(1, Math.round(len / BAY));
      sides.push({ ax, az, bx, bz, nx, nz, len, bays, u, kind: party ? 'party' : street ? 'street' : 'yard', foot, ground: [] });
      u += Math.max(1, bays);
    }

  // ---- ground floor
  const lots = trades ? tenants.slice() : [];
  const shut = (s: Side) => s.kind === 'party' || s.foot > 0;
  const streetBays = sides.reduce((n, s) => n + (s.kind === 'street' && !s.foot ? s.bays : 0), 0);
  if (trades && !lots.length && site.spare.length && total > 7 && streetBays > 1 && id !== 'garage' && seen?.shops !== false && rng() < (id === 'panel' ? 0.15 : 0.3)) {
    const s = sides.filter((q) => q.kind === 'street' && !q.foot && q.bays > 1).sort((p, q) => q.len - p.len)[0];
    if (s) lots.push({ ...pick(rng, site.spare), x: (s.ax + s.bx) / 2, z: (s.az + s.bz) / 2 });
  }
  // A row of shops along every front, between the ones the survey knows.
  if (trades && (seen?.shops ?? b.shops) && total > 5 && site.spare.length)
    for (const s of sides)
      for (let k = 1.5; s.kind === 'street' && !s.foot && k < s.bays; k += 3) {
        const [x, z] = [s.ax + ((s.bx - s.ax) * k) / s.bays, s.az + ((s.bz - s.az) * k) / s.bays];
        if (!lots.some((l) => Math.hypot(l.x - x, l.z - z) < 7)) lots.push({ ...pick(rng, site.spare), x, z });
      }
  const storey = !grounded ? 0 : wallTop < 5.2 ? wallTop : lots.length ? SHOP_FLOOR : FLOOR;
  for (const s of grounded ? sides : [])
    for (let k = 0; k < s.bays; k++) {
      const at = (t: number) => groundAt(s.ax + ((s.bx - s.ax) * t) / s.bays, s.az + ((s.bz - s.az) * t) / s.bays);
      const y = Math.min(0, Math.max(at(k), at(k + 0.5), at(k + 1)) + 0.04 - b.y);
      const plan = plain.ground;
      s.ground.push({ name: s.kind === 'party' ? style.blank : plan[Math.min(k, s.bays - 1 - k) % plan.length], y, shop: -1 });
    }
  const point = (s: Side, k: number, out = 0): [number, number] => [s.ax + ((s.bx - s.ax) * k) / s.bays + s.nx * out, s.az + ((s.bz - s.az) * k) / s.bays + s.nz * out];
  const taken = (s: Side, k: number) => s.ground[k].shop >= 0 || s.ground[k].name.startsWith('entry');
  // The way in is settled first: every house with flats has a door, long blocks have several.
  if (grounded && style.entry && id !== 'garage' && total > 4.6) {
    const free = sides.filter((s) => !shut(s) && s.bays > 0).sort((p, q) => (q.kind === 'street' ? 1 : 0) - (p.kind === 'street' ? 1 : 0) || q.len - p.len);
    const doors = Math.max(1, Math.min(5, Math.round((free[0]?.bays ?? 0) / 7)));
    for (let d = 0; d < doors && free.length; d++) {
      const s = free[0];
      const k = s.bays < 3 ? 0 : Math.min(s.bays - 1, Math.floor((s.bays * (d + 0.5)) / doors));
      if (s.bays === 1 && lots.length && s.kind === 'street') break;
      s.ground[k].name = city.american && style.entry === 'entryAlu' ? 'entryNew' : style.entry;
      if (id === 'nyPrewar' && s.kind === 'street') {
        const [x, z] = point(s, k + 0.5);
        fixtures.marquise.push({ x, y: b.y + s.ground[k].y - 0.04, z, yaw: Math.atan2(s.nx, s.nz), sx: 1, sy: 1, sz: 1, color: own() < 0.5 ? new THREE.Color('#1f4a35') : new THREE.Color('#5a1c24') });
      } else if (near && id !== 'old' && id !== 'stone' && !NO_CANOPY.has(id)) {
        const [x, z] = point(s, k + 0.5);
        fixtures.canopy.push({ x, y: b.y + s.ground[k].y - 0.04, z, yaw: Math.atan2(s.nx, s.nz), sx: s.len / s.bays / BAY, sy: 1, sz: 1 });
      }
    }
  }
  const suffix = style.shops === 'wood' ? 'Wood' : style.shops === 'dark' ? 'Dark' : '';
  lots.forEach((shop, n) => {
    const wish = shop.trade === 'grocery' || shop.trade === 'bank' || shop.trade === 'food' || shop.trade === 'cafe' ? 3 : 2;
    let best: { s: Side; k: number; w: number } | null = null, score = 60;
    for (const s of sides) {
      if (shut(s)) continue;
      for (let k = 0; k < s.bays; k++) {
        let w = 0;
        while (w < wish && k + w < s.bays && !taken(s, k + w)) w++;
        if (!w) continue;
        const [x, z] = point(s, k + w / 2);
        const d = Math.hypot(x - shop.x, z - shop.z) + (s.kind === 'street' ? 0 : 25) + (wish - w) * 3;
        if (d < score) [best, score] = [{ s, k, w }, d];
      }
    }
    if (!best) return;
    const { s, k, w } = best;
    let y = -Infinity;
    for (let i = k; i < k + w; i++) y = Math.max(y, s.ground[i].y);
    for (let i = k; i < k + w; i++) Object.assign(s.ground[i], { name: `${i === k + (w >> 1) ? 'shopDoor' : 'shopPane'}${suffix}`, y, shop: n });
    dressShop(shop, s, k, w, b.y + y, site, rng, wallTop - y > 4);
  });

  const lit = city.litWindows * (0.45 + (family ? own : rng)() * 1.0);
  const patch = style.patchwork && !seen ? -1 : 0;
  const floors = seen?.storeys ?? Math.max(0, Math.round((wallTop - b.base - storey) / FLOOR));
  const upper = b.base + storey;
  const rise = floors ? (wallTop - upper) / floors : 0;
  const decks = style.podium && grounded && total > style.podium.above && !seen?.columns ? style.podium.floors : 0;
  const split = decks ? upper + decks * rise : 0;
  /** Low enough to make out from the street what the top looks like. */
  const low = wallTop < 36;
  const trim = [TRIM, seed, 0, 0], sheet = [TRIM_METAL, seed, 0, 0];
  const full = d ? RELIEF[id] ?? RELIEF.usual! : null, relief = full && site.lite ? { ...full, plinth: false, pipe: false } : full;
  const fits = relief && wallTop > 4;
  const pale = tint.clone().lerp(WHITE, 0.2).multiplyScalar(0.92), base = tint.clone().lerp(GREY, 0.45).multiplyScalar(0.72);
  sides.forEach((s, turn) => {
    const { ax, az, bx, bz, nx, nz } = s;
    const n = Math.max(1, s.bays);
    const k = [nx, 0, nz];
    // Every wall counts its bays from its own corner, so each needs its own dice.
    const dice = (seed + turn * 11) % 64;
    const strip = (to: ChunkBuilder, i0: number, i1: number, lo: number, hi: number, v0: number, v1: number, f: number[], t = tint, u0 = i0) => {
      const p = (i: number) => [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n];
      const [[px, pz], [qx, qz]] = [p(i0), p(i1)];
      to.wall(px, pz, qx, qz, lo, hi, k, u0, u0 + i1 - i0, v0, v1, f, t);
    };
    /** Bays i0 to i1 of a wall that repeats a row of modules. */
    const row = (to: ChunkBuilder, motif: readonly ModuleName[], lo: number, hi: number, v0: number, v1: number, rest: number[]) => {
      const code = motifCode(motif, n);
      if (code !== null) return strip(to, 0, n, lo, hi, v0, v1, [code, ...rest]);
      const cols = planColumns(n, motif);
      for (let i = 0, j = 0; i < n; i = j) {
        while (j < n && cols[j] === cols[i]) j++;
        strip(to, i, j, lo, hi, v0, v1, [layerOf(cols[i]), ...rest]);
      }
    };
    const blank = [layerOf(style.blank), dice, 0, 0];
    const plinth = [layerOf('stoneBlank'), dice, 0, 0];

    // A wall against a neighbour hardly shows: one plain sheet from the ground to the roof.
    if (s.kind === 'party' && grounded) {
      const low = s.foot ? s.foot - 0.4 : Math.min(groundAt(ax, az), groundAt(bx, bz)) - b.y - 0.3;
      if (low < wallTop) strip(c, 0, n, low, wallTop, 0, (wallTop - low) / FLOOR, blank);
      if (near) {
        world.tag = -1;
        world.interior = { rooms: housePlan(id, s.ground.map((g) => g.name), self + s.u), slide: 0 };
        world.addSegment(ax, az, bx, bz);
      }
      return;
    }

    // Ground floor, bay by bay where the street climbs.
    if (grounded && !s.foot) {
      const cells = s.bays ? s.ground : [{ name: style.blank, y: Math.min(0, groundAt((ax + bx) / 2, (az + bz) / 2) - b.y), shop: -1 }];
      const land = (i: number) => groundAt(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n) - b.y;
      // From afar: one sheet for every row of shops, and one for what lies between them.
      const mark = d ? PLAINER : 0;
      for (let i = 0, j = 0; i < n; i = j) {
        const shop = cells[i].shop >= 0;
        while (j < n && cells[j].shop >= 0 === shop) j++;
        const low = Math.min(land(i), land(j), land((i + j) / 2)) - 0.3;
        const y = Math.min(...cells.slice(i, j).map((g) => g.y));
        if (shop) {
          const { shop: lot, name } = cells[i];
          strip(c, i, j, y, storey, 0, (storey - y) / SHOP_FLOOR, [layerOf(name.replace('Door', 'Pane') as ModuleName), lot * 7 + seed + mark, j - i, 1 + TRADES.indexOf(lots[lot].trade)], tint, 0);
          if (low < y - 0.2) strip(c, i, j, low, y, 0, (y - low) / FLOOR, [plinth[0], dice + mark, 0, 0], GREY);
        } else {
          const high = wallTop < 5.2 ? storey : FLOOR, rest = [dice + mark, lit * 0.8, 0];
          if (i === 0 && j === n && s.bays) row(c, plain.ground, low, storey, 1 - (storey - low) / high, 1, rest);
          else strip(c, i, j, low, storey, 1 - (storey - low) / high, 1, [layerOf(s.bays ? plain.ground[0] : style.blank), ...rest]);
        }
      }
      for (let i = 0; d && i < n; ) {
        const g = cells[i];
        let j = i + 1;
        while (j < n && cells[j].name === g.name && cells[j].shop === g.shop && Math.abs(cells[j].y - g.y) < 0.02) j++;
        const shop = g.shop >= 0 ? lots[g.shop] : null;
        let first = i;
        while (shop && first > 0 && cells[first - 1].shop === g.shop) first--;
        let last = j;
        while (shop && last < n && cells[last].shop === g.shop) last++;
        const f = shop ? [layerOf(g.name), g.shop * 7 + seed + DETAIL, last - first, 1 + TRADES.indexOf(shop.trade)] : [layerOf(g.name), dice + DETAIL, lit * 0.8, 0];
        const high = wallTop < 5.2 ? storey : shop ? SHOP_FLOOR : FLOOR;
        strip(d, i, j, g.y, g.y + high, 0, 1, f, tint, shop ? i - first : i);
        // Between this bay and the floor above: more storeys where the hill leaves room, then plain wall.
        let y = g.y + high;
        for (; storey - y > FLOOR * 0.9; y += FLOOR) strip(d, i, j, y, y + FLOOR, 0, 1, [layerOf(motif[0] === 'loggia' ? 'flatWindow' : motif[0]), dice + 1 + DETAIL, lit, 0]);
        if (storey - y > 0.01) strip(d, i, j, y, storey, 0.02, 0.02 + (storey - y) / FLOOR, [blank[0], dice + DETAIL, 0, 0]);
        const wide = s.len / n, from = i * wide, to = j * wide;
        if (shop && relief && high > 3.5) {
          // The board that carries the sign, and a pier on either side of the window.
          const dark = new THREE.Color(shop.back).multiplyScalar(0.55);
          if (i === first) bar(d, s, first * wide + 0.06, last * wide - 0.06, site.lite ? slat(0.12, g.y + 3.06, g.y + 3.78) : [[0, g.y + 3.06], [0.07, g.y + 3.06], [0.07, g.y + 3.66], [0.13, g.y + 3.7], [0.13, g.y + 3.76], [0, g.y + 3.79]], sheet, dark);
          for (const [edge, at] of [[i === first, from + 0.02], [j === last, to - 0.2]] as [boolean, number][]) if (edge) pier(d, s, at, at + 0.18, 0.09, g.y, g.y + 3.06, trim, relief.stone ? pale : dark);
        }
        if (fits && g.name.startsWith('entry') && relief.portal && high > 3) {
          const mid = (from + to) / 2;
          for (const side of [-1, 1]) pier(d, s, mid + side * 0.94 - 0.12, mid + side * 0.94 + 0.12, 0.14, g.y, g.y + 2.78, trim, pale);
          bar(d, s, mid - 1.16, mid + 1.16, site.lite ? slat(0.24, g.y + 2.78, g.y + 3.12) : [[0, g.y + 2.78], [0.17, g.y + 2.78], [0.17, g.y + 2.96], [0.28, g.y + 3.04], [0.28, g.y + 3.1], [0, g.y + 3.16]], trim, pale);
          bar(d, s, mid - 1.1, mid + 1.1, slat(0.42, g.y - 0.3, g.y + 0.03, true), trim, GREY);
        }
        i = j;
      }
      // What the house stands on, and a low plinth between the doors.
      for (let i = 0, j = 0; d && i < n; i = j) {
        const open = (q: number) => cells[q].shop >= 0 || cells[q].name.startsWith('entry') || !relief!.plinth;
        while (j < n && open(j) === open(i) && Math.abs(cells[j].y - cells[i].y) < 0.02) j++;
        const low = Math.min(land(i), land(j)) - 0.3, { y } = cells[i], f = [plinth[0], dice + DETAIL, 0, 0];
        if (open(i) || !fits) {
          if (low < y - 0.01) strip(d, i, j, low, y, 0, (y - low) / FLOOR, f, GREY);
        } else if (s.kind !== 'street') strip(d, i, j, low, y, 0, (y - low) / FLOOR, f, GREY);
        else bar(d, s, (i * s.len) / n - (i ? 0 : 0.07), (j * s.len) / n + (j < n ? 0 : 0.07), slat(0.07, low, y + 0.32, true, 0.05), trim, base);
      }
      // Each shop front is one wall to crash into, and so is each stretch between shops.
      for (let i = 0, j = 0; near && i < n; i = j) {
        while (j < n && cells[j].shop === cells[i].shop) j++;
        const { shop } = cells[i];
        world.tag = shop >= 0 ? -2 : -1;
        world.interior = shop >= 0
          ? { rooms: cells.slice(i, j).map(() => pictureOf(lots[shop].trade)), slide: shopSlide(shop * 7 + seed), closed: !shopOpen(shop * 7 + seed) }
          : { rooms: b.landmark === 'nypl' ? [pictureOf('book')] : housePlan(id, cells.slice(i, j).map((g) => g.name), self + s.u + i), slide: 0 };
        world.addSegment(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, ax + ((bx - ax) * j) / n, az + ((bz - az) * j) / n);
      }
    } else if (b.base < HEADROOM && near && !s.foot) {
      // Too low to drive under, but there is no wall down here that could break.
      world.tag = 0;
      world.addSegment(ax, az, bx, bz);
    }

    // Upper floors, in columns.
    if (!floors) return;
    const foot = Math.max(upper, s.foot && s.foot - 0.4);
    if (foot >= wallTop) return;
    const plainWall = !s.bays || s.kind === 'party';
    const cols = plainWall ? Array.from({ length: n }, () => style.blank) : planColumns(n, motif);
    if (split > foot) strip(c, 0, n, foot, split, (foot - upper) / rise, decks, [layerOf(style.podium!.on), dice, 0, 0]);
    const from = Math.max(split, foot);
    if (from < wallTop) row(c, plainWall ? [style.blank] : motif, from, wallTop, (from - upper) / rise, floors, [dice, lit, patch]);
    if (d && fits && s.len > 2.4 && s.kind === 'street') {
      const under = wallTop - (style.cornice ? 0.3 + style.cornice * 0.75 : 0);
      const ground = s.foot ? foot : Math.min(...s.ground.map((g) => g.y), 0) + 0.32;
      const bottom = s.ground.some((g, i) => g.shop >= 0 && (i === 0 || i === n - 1)) ? storey : ground;
      if (relief.corner && s.len > 5) if (low) for (const at of [-0.06, s.len - 0.44]) pier(d, s, at, at + 0.5, 0.06, foot === upper ? bottom : Math.max(bottom, foot), under, [TRIM_QUOIN, seed, 0, 0], pale);
      // Rain from the roof.
      if (relief.pipe && s.len > 8 && total < 40) {
        const at = relief.corner ? 0.6 : 0.16;
        pier(d, s, at, at + 0.1, 0.11, s.ground[0]?.shop >= 0 ? storey + 0.1 : ground - 0.3, under + 0.2, sheet, PIPE);
      }
    }
    if (city.bayWindows && id === 'inter' && !seen && s.kind === 'street' && s.bays > 3 && floors > 2 && (self * 7 + seed) % 10 < 7) {
      // Bay windows two bays wide, from the first floor to the last but one.
      const top = floors - (floors > 3 ? 1 : 0), y1 = upper + top * rise, off = 0.95;
      const at = s.bays > 8 ? [1, s.bays - 3] : [(s.bays >> 1) - 1];
      for (const i of at) {
        const p = (t: number, o: number) => [ax + ((bx - ax) * t) / n + nx * o, az + ((bz - az) * t) / n + nz * o];
        const [a, b0, b1, d] = [p(i, 0), p(i, off), p(i + 2, off), p(i + 2, 0)];
        const face = [layerOf(motif.includes('interWide') ? 'interWide' : 'interWindow'), seed, lit, 0];
        c.wall(b0[0], b0[1], b1[0], b1[1], upper, y1, k, i, i + 2, 0, top, face, tint);
        c.wall(a[0], a[1], b0[0], b0[1], upper, y1, [-nz, 0, nx], 0, off / BAY, 0, top, blank, tint);
        c.wall(b1[0], b1[1], d[0], d[1], upper, y1, [nz, 0, -nx], 0, off / BAY, 0, top, blank, tint);
        c.face([[a[0], y1, a[1]], [b0[0], y1, b0[1]], [b1[0], y1, b1[1]], [d[0], y1, d[1]]], [ROOF_METAL, seed, 0, 0], GREY);
        const v = [a, b0, b1, d].map((q) => c.vert(q[0], upper, q[1], [0, -1, 0], 0, 0, blank, tint));
        c.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]);
        cols[i] = cols[i + 1] = 'plain';
      }
    }
    if (near && s.bays && s.kind !== 'party') furnish(s, cols, { id, style, upper: b.y + upper, rise, floors, from: Math.max(decks, Math.ceil((foot - upper) / rise)), tint }, fixtures, rng);
  });
  // Yards and blind walls do without: nobody sees them from close by.
  const edge = new Map(sides.map((s) => [`${s.ax},${s.az}`, s]));
  const at = (i: number) => edge.get(`${outer[i * 2]},${outer[i * 2 + 1]}`);
  const joined = (i: number) => at(i)?.kind === 'party';
  const back = (i: number) => at(i)?.kind !== 'street';
  if (d && fits && relief.band) {
    // A band between the shops and the flats, and one below the top floor of grander houses.
    const bare = (i: number) => back(i) || at(i)!.foot > 0;
    const flat: Profile = [[0.1, -0.1], [0.1, 0.05]], course: Profile = site.lite ? flat : [[0.03, -0.1], [0.1, -0.05], [0.1, 0.05], [0, 0.08]];
    if (grounded && storey > 3 && floors) mould(d, outer, storey, course, trim, pale, bare, flat);
    if (style.cornice > 0.4 && floors > 2 && low) mould(d, outer, wallTop - rise, course, trim, pale, bare, flat);
  }
  const crowned = !site.far && style.cornice && !domed && total > 4 && b.landmark !== 'festival';
  if (crowned) {
    // The core throws the shadow and is what shows from afar; the real moulding goes round it.
    const o = style.cornice, h = 0.2 + o * 0.75;
    // Without shadows, and from further off than the real one shows, a slope does.
    const core: Profile = site.lite ? [[0, -h], [o, 0]] : [[0, -h], [o, -0.2], [o, 0], [0, 0]];
    if (d && low) {
      mould(c, outer, wallTop + 0.06, site.lite ? [[0, -h * 0.75], [o * 0.55, -0.04]] : [[0, -h * 0.75], [o * 0.55, -0.14], [o * 0.55, -0.04], [0, -0.04]], trim, pale, back);
      mould(c, outer, wallTop + 0.06, core, trim, pale, (i) => joined(i) || !back(i));
      mould(d, outer, wallTop + 0.06, site.lite ? plainCornice(o) : corniceProfile(o), trim, pale, back, plainCornice(o));
    } else mould(c, outer, wallTop + 0.06, core, trim, pale, joined);
  }
  /** A low wall round a flat roof, with a coping. */
  const parapet = () => {
    if (!d || !low || total < 4.4 || area < 30) return;
    const h = style.cornice ? 0.5 : 0.85, o = style.cornice ? -0.05 : 0.05;
    const wall: Profile = [[o, style.cornice ? 0.04 : -0.12], [o, h], [o - 0.28, h + 0.04], [o - 0.28, 0]];
    mould(d, outer, wallTop, wall, trim, GLAZED.has(id) ? PIPE : pale, back);
  };

  if (b.roof === 'd') {
    const gold = new THREE.Color(b.color ?? '#c9992e');
    const metal = seen?.roof ? roofColor : b.color ? gold : area < 500 ? gold : new THREE.Color('#5d8f7d');
    dome(c, cx, cz, wallTop, Math.min(radius, 26), Math.max(roofH, 1), [ROOF_METAL, seed, 0, 0], metal);
    capRoof(c, rings, wallTop, [ROOF_FLAT, seed, 0, 0], roofColor);
    return;
  }
  if (b.roof === 'y') {
    const f = [city.hipRoofs ? ROOF_METAL : ROOF_FLAT, seed, 0, 0];
    const col = new THREE.Color(seen?.roof ?? (city.hipRoofs ? '#7d8f7f' : '#8d8a84'));
    for (let i = 0; i < outer.length; i += 2) {
      const j = (i + 2) % outer.length;
      c.face([[outer[i], wallTop, outer[i + 1]], [outer[j], wallTop, outer[j + 1]], [cx, total, cz]], f, col);
    }
    return;
  }
  if (seen?.mansard) {
    const eaves = simplify(outer, 2);
    const inner = insetRing(eaves, 1.5);
    if (inner) {
      mansard(c, eaves, inner, wallTop, new THREE.Color(seen.mansard), tint, seed, lit);
      return;
    }
  }
  if (!seen?.flat && (id === 'medit' || (city.hipRoofs && style.cornice > 0.1 && id !== 'new' && id !== 'panel' && !(id === 'flats' && total > 16)) || b.roof === 'h') && b.landmark !== 'festival' && total < 30 && b.base < 1 && area > 40) {
    const f = [ROOF_TILE, seed, 0, 0];
    const box = rings.length === 1 ? orientedBox(outer) : null;
    if (box && area / box.area > 0.86 && box.hw < 9) {
      const e = 0.45;
      const [hl, hw] = [box.hl + e, box.hw + e];
      const rise = Math.min(4.2, hw * 0.55);
      const p = (a: number, w: number, y: number) => [box.x + box.ux * a - box.uz * w, y, box.z + box.uz * a + box.ux * w];
      const ridge = Math.max(0.01, hl - hw * 0.9);
      const y = wallTop - 0.1;
      const [A, B, C2, D] = [p(-hl, -hw, y), p(hl, -hw, y), p(hl, hw, y), p(-hl, hw, y)];
      const [R0, R1] = [p(-ridge, 0, y + rise), p(ridge, 0, y + rise)];
      c.face([A, B, R1, R0], f, roofColor);
      c.face([C2, D, R0, R1], f, roofColor);
      c.face([B, C2, R1], f, roofColor);
      c.face([D, A, R0], f, roofColor);
      if (d) {
        // Boarded eaves, a gutter, and a chimney or two on the ridge.
        const v = [A, B, C2, D].map((q) => d.vert(q[0], y - 0.03, q[2], [0, -1, 0], q[0], q[2], trim, pale));
        d.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]);
        const ring = [D, C2, B, A].flatMap((q) => [q[0], q[2]]);
        mould(d, flatArea(ring) > 0 ? ring : [A, B, C2, D].flatMap((q) => [q[0], q[2]]), y, GUTTER, sheet, PIPE, () => false);
        for (let i = 0; i < (ridge > 5 ? 2 : 1); i++) chimney(d, p((i ? 0.62 : -0.5) * ridge + 0.4, (own() - 0.5) * hw * 0.5, y), box, y + rise + 0.75, y + rise * 0.45, trim);
      }
      return;
    }
    const inner = insetRing(outer, 2.1);
    if (inner) {
      const n = outer.length;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        c.face([[outer[i], wallTop, outer[i + 1]], [outer[j], wallTop, outer[j + 1]], [inner[j], wallTop + 1.7, inner[j + 1]], [inner[i], wallTop + 1.7, inner[i + 1]]], f, roofColor);
      }
      capRoof(c, [inner, ...rings.slice(1)], wallTop + 1.7, f, roofColor);
      if (d) {
        mould(d, offset(outer, 0.03), wallTop + 0.06, GUTTER, sheet, PIPE, back);
        const e = { ux: (outer[2] - x0) / (Math.hypot(outer[2] - x0, outer[3] - z0) || 1), uz: (outer[3] - z0) / (Math.hypot(outer[2] - x0, outer[3] - z0) || 1) };
        for (let i = 0; i < inner.length && i < 12; i += 6) chimney(d, [inner[i] * 0.85 + cx * 0.15, 0, inner[i + 1] * 0.85 + cz * 0.15], e, wallTop + 3.1, wallTop + 1, trim);
      }
      return;
    }
  }
  capRoof(c, rings, wallTop, [ROOF_FLAT, seed, 0, 0], roofColor);
  parapet();
  if (near && grounded && area > 150 && total > 9 && !seen?.flat) {
    // The head of the lift or the stairs.
    const l = Math.hypot(outer[2] - x0, outer[3] - z0) || 1, [ux, uz] = [(outer[2] - x0) / l, (outer[3] - z0) / l];
    const [hw, hd] = [1.5 + own() * 1.2, 1.3 + own() * 0.9], side = own() < 0.5 ? -4.5 : 4.5;
    const [x, z] = [cx + ux * side, cz + uz * side];
    const inside = [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([i, j]) => pointInArea(x + ux * i * (hw + 1.4) - uz * j * (hd + 1.4), z + uz * i * (hw + 1.4) + ux * j * (hd + 1.4), b));
    if (inside) {
      const h = total > 30 ? 3.6 : 2.5;
      block(c, x, z, ux, uz, hw, hd, wallTop, wallTop + h, [layerOf('plain'), seed, 0, 0], tint.clone().lerp(GREY, 0.3), [ROOF_FLAT, seed, 0, 0]);
      if (d) block(d, x, z, ux, uz, hw + 0.16, hd + 0.16, wallTop + h - 0.1, wallTop + h + 0.1, trim, GREY);
    }
  }
  if (area > 160 && b.base < 40 && b.height - b.base > 3 && pointInArea(cx, cz, b)) roofs.push({ x: cx, z: cz, y: b.y + wallTop, yaw: Math.atan2(outer[2] - x0, outer[3] - z0), area });
}

/** The ring without corners closer than d to the one before. */
function simplify(r: number[], d: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < r.length; i += 2) {
    const n = out.length;
    if (n && Math.hypot(r[i] - out[n - 2], r[i + 1] - out[n - 1]) < d) continue;
    if (n > 4 && i === r.length - 2 && Math.hypot(r[i] - out[0], r[i + 1] - out[1]) < d) continue;
    out.push(r[i], r[i + 1]);
  }
  return out;
}

/** A steep metal roof with a storey of dormer windows in it. */
function mansard(c: ChunkBuilder, outer: number[], inner: number[], y: number, color: THREE.Color, wall: THREE.Color, seed: number, lit: number) {
  const rise = 2.9, n = outer.length;
  const f = [ROOF_METAL, seed, 0, 0], pane = [layerOf('oldWindowWhite'), seed, lit, 0];
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const [ax, az, bx, bz] = [outer[i], outer[i + 1], outer[j], outer[j + 1]];
    c.face([[ax, y, az], [bx, y, bz], [inner[j], y + rise, inner[j + 1]], [inner[i], y + rise, inner[i + 1]]], f, color);
    const len = Math.hypot(bx - ax, bz - az);
    const count = Math.floor((len - 1.5) / BAY);
    if (count < 1) continue;
    const [ux, uz] = [(bx - ax) / len, (bz - az) / len];
    const k = [-uz, 0, ux];
    for (let d = 0; d < count; d++) {
      // Each dormer stands just behind the edge of the wall: front, two cheeks and a small roof.
      const m = (len * (d + 0.5)) / count;
      const p = (along: number, back: number): [number, number] => [ax + ux * (m + along) + uz * back, az + uz * (m + along) - ux * back];
      const [lo, hi, w] = [y + 0.45, y + 2.35, 0.72];
      const [l, r, lb, rb] = [p(-w, 0.2), p(w, 0.2), p(-w, 1.3), p(w, 1.3)];
      c.wall(l[0], l[1], r[0], r[1], lo, hi, k, 0.275, 0.725, 0.2, 0.87, pane, wall);
      c.face([[l[0], lo, l[1]], [l[0], hi, l[1]], [lb[0], hi, lb[1]]], f, color);
      c.face([[rb[0], hi, rb[1]], [r[0], hi, r[1]], [r[0], lo, r[1]]], f, color);
      const [a, b, g, h] = [p(-w - 0.12, 0.05), p(w + 0.12, 0.05), p(w + 0.12, 1.4), p(-w - 0.12, 1.4)];
      c.face([[a[0], hi, a[1]], [b[0], hi, b[1]], [g[0], hi + 0.25, g[1]], [h[0], hi + 0.25, h[1]]], f, color);
    }
  }
  capRoof(c, [inner], y + rise, f, color);
}

function capRoof(c: ChunkBuilder, rings: number[][], y: number, f: number[], color: THREE.Color) {
  const base = c.pos.length / 3;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) c.vert(r[i], y, r[i + 1], [0, 1, 0], r[i], r[i + 1], f, color);
  const p = c.pos;
  for (const [i, j, k] of triangulate(rings)) {
    const [a, b, d] = [(base + i) * 3, (base + j) * 3, (base + k) * 3];
    const up = (p[b + 2] - p[a + 2]) * (p[d] - p[a]) - (p[b] - p[a]) * (p[d + 2] - p[a + 2]);
    if (up > 0) c.idx.push(base + i, base + j, base + k);
    else c.idx.push(base + i, base + k, base + j);
  }
}

function dome(c: ChunkBuilder, x: number, z: number, y: number, r: number, h: number, f: number[], color: THREE.Color) {
  const rows = 7, cols = 18;
  const base = c.pos.length / 3;
  for (let j = 0; j <= rows; j++) {
    const a = (j / rows) * Math.PI * 0.5;
    for (let i = 0; i <= cols; i++) {
      const t = (i / cols) * Math.PI * 2;
      const n = new THREE.Vector3(Math.cos(t) * Math.cos(a) / r, Math.sin(a) / h, Math.sin(t) * Math.cos(a) / r).normalize();
      c.vert(x + Math.cos(t) * Math.cos(a) * r, y + Math.sin(a) * h, z + Math.sin(t) * Math.cos(a) * r, n.toArray(), i, j, f, color);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i;
      c.idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  // Domes are wider than what they stand on: a moulding round the foot, closed from below.
  const foot = Array.from({ length: cols }, (_, i) => [x + Math.cos((i / cols) * Math.PI * 2) * r, z + Math.sin((i / cols) * Math.PI * 2) * r]).reverse().flat();
  mould(c, foot, y, [[-r * 0.97, -0.02], [0.1, -0.02], [0.14, 0.1], [0, 0.16]], f, color, () => false);
  // Lantern and finial.
  for (const [w, y0, y1] of [[r * 0.14, y + h * 0.96, y + h * 1.22], [r * 0.035, y + h * 1.2, y + h * 1.5]]) {
    const q = [[-w, -w], [w, -w], [w, w], [-w, w]];
    for (let i = 0; i < 4; i++) {
      const [a, b] = [q[i], q[(i + 1) % 4]];
      const n = [(b[1] - a[1]) / (2 * w), 0, -(b[0] - a[0]) / (2 * w)];
      const v = c.vert(x + a[0], y0, z + a[1], n, 0, 0, f, color);
      c.vert(x + a[0], y1, z + a[1], n, 0, 1, f, color);
      c.vert(x + b[0], y1, z + b[1], n, 1, 1, f, color);
      c.vert(x + b[0], y0, z + b[1], n, 1, 0, f, color);
      c.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
}

/**
 * Plain blocks outside the playable square, so the city does not end at a cliff edge.
 * They are scenery only and can never be reached.
 */
function addBackdrop(c: ChunkBuilder, map: CityMap, city: CityConfig) {
  const rng = makeRng(4242);
  const heights = map.buildings.map((b) => b.height).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length * 0.6)] ?? 15;
  const tall = heights[Math.floor(heights.length * 0.97)] ?? 30;
  const step = 58;
  const reach = map.half + 640;
  for (let x = -reach; x <= reach; x += step)
    for (let z = -reach; z <= reach; z += step) {
      const px = x + (rng() - 0.5) * 16;
      const pz = z + (rng() - 0.5) * 16;
      const d = Math.max(Math.abs(px), Math.abs(pz)) - map.half;
      if (d < 85 || rng() < 0.22 || isScenery(city.id, px, pz)) continue;
      if (map.water.some((w) => [[0, 0], [30, 0], [-30, 0], [0, 30], [0, -30]].some(([ox, oz]) => pointInArea(px + ox, pz + oz, w)))) continue;
      const hw = 13 + rng() * 9;
      const hl = 13 + rng() * 10;
      const h = typical * (0.7 + rng() * 0.8) + (rng() < 0.12 ? tall * rng() : 0);
      const style = STYLES[pick(rng, city.facades[h > 55 ? 'tower' : h > 21 ? 'mid' : 'low'])];
      const tint = new THREE.Color(pick(rng, style.tints ?? city.wallTints));
      const f = [layerOf(style.motifs[0][0]), Math.floor(rng() * 64), city.litWindows * (0.5 + rng() * 0.8), 0];
      c.y0 = Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => map.terrain.far.at(px + i * hw, pz + j * hl))) - 0.5;
      const q = [px - hw, pz - hl, px - hw, pz + hl, px + hw, pz + hl, px + hw, pz - hl];
      for (let i = 0; i < 8; i += 2) {
        const j = (i + 2) % 8;
        const len = Math.hypot(q[j] - q[i], q[j + 1] - q[i + 1]);
        const n = [-(q[j + 1] - q[i + 1]) / len, 0, (q[j] - q[i]) / len];
        const u = Math.round(len / BAY), v = Math.round(h / FLOOR);
        const a = c.vert(q[i], 0, q[i + 1], n, 0, 0, f, tint);
        c.vert(q[j], 0, q[j + 1], n, u, 0, f, tint);
        c.vert(q[j], h, q[j + 1], n, u, v, f, tint);
        c.vert(q[i], h, q[i + 1], n, 0, v, f, tint);
        c.idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
      }
      capRoof(c, [q], h, [ROOF_FLAT, 0, 0, 0], new THREE.Color(pick(rng, city.roofTints)));
    }
}

const BALCONY = { iron: 'balconyIron', solid: 'balconySolid', bars: 'balconyBars', glass: 'balconyGlass' } as const;
const PLAIN_RENDER = new THREE.Color('#ffffff');

/** Balconies and air conditioners of one wall. */
function furnish(s: Side, cols: ModuleName[], h: { id: string; style: (typeof STYLES)[keyof typeof STYLES]; upper: number; rise: number; floors: number; from: number; tint: THREE.Color }, out: Fixtures, rng: Rng) {
  const yaw = Math.atan2(s.nx, s.nz);
  const wide = s.len / s.bays / BAY;
  const place = (i: number, y: number, lift = 0) => ({ x: s.ax + ((s.bx - s.ax) * i) / s.bays + s.nx * lift, y, z: s.az + ((s.bz - s.az) * i) / s.bays + s.nz * lift, yaw, sx: wide, sy: 1, sz: 1 });
  const { balcony } = h.style;
  let kind: BalconyKind | null = null;
  if (balcony) kind = balcony.kinds[Math.floor(rng() * balcony.kinds.length)];
  // One column of the front carries the fire escape, from the first floor to the last.
  const ladder = h.style.escape && s.kind === 'street' && cols.length > 2 && rng() < h.style.escape ? cols.length >> 1 : -1;
  if (ladder >= 0) for (let f = h.from; f < h.floors; f++) out.fireEscape.push({ ...place(ladder + 0.5, h.upper + f * h.rise + 0.45), sx: 1, sy: h.rise / FLOOR });
  cols.forEach((name, i) => {
    // A column has balconies on every floor or on none.
    const has = kind && balcony!.on === name && rng() < balcony!.share;
    for (let f = h.from; f < h.floors; f++) {
      const y = h.upper + f * h.rise;
      if (has) {
        // Many owners of older flats have walled their balcony in.
        const closed = (h.id === 'flats' || h.id === 'inter') && kind !== 'iron' && rng() < (h.id === 'flats' ? 0.45 : 0.2);
        out[closed ? 'balconyClosed' : BALCONY[kind!]].push({ ...place(i + 0.5, y + 0.04), color: closed ? (rng() < 0.4 ? PLAIN_RENDER : h.tint) : kind === 'solid' ? h.tint : PLAIN_RENDER });
      } else if (rng() < h.style.coolers && (i > 0 || s.bays === 1)) out.cooler.push({ ...place(i + 0.03, y + 0.75), sx: 1 });
    }
  });
}

/** Sign, awning and whatever a shop puts outside. */
function dressShop(shop: Shop, s: Side, k: number, w: number, y: number, site: Site, rng: Rng, tall: boolean) {
  const { fixtures, map } = site;
  const wide = s.len / s.bays;
  const at = (i: number, out: number) => ({ x: s.ax + ((s.bx - s.ax) * i) / s.bays + s.nx * out, z: s.az + ((s.bz - s.az) * i) / s.bays + s.nz * out });
  const yaw = Math.atan2(s.nx, s.nz);
  const aspect = site.aspect(shop.name);
  const width = Math.min(w * wide - 0.3, 0.62 * aspect);
  site.signs.push({ ...at(k + w / 2, 0.15), y: y + 3.38, yaw, width, height: width / aspect, shop });
  const color = new THREE.Color(shop.back);
  if (AWNINGS.has(shop.trade) && tall && rng() < 0.6) fixtures.awning.push({ ...at(k + w / 2, 0.08), y, yaw, sx: w * wide - 0.2, sy: 1, sz: 1, color });
  if (tall && shop.trade === 'pharmacy') fixtures.cross.push({ ...at(k + 0.02, 0), y: y + 4.1, yaw, sx: 1, sy: 1 });
  if (tall && shop.trade === 'optician') fixtures.spectacles.push({ ...at(k + 0.02, 0), y: y + 4.1, yaw, sx: 1, sy: 1 });
  // Only where the pavement leaves room.
  const put = (kind: 'terrace' | 'crates' | 'buckets' | 'aboard', i: number, out: number) => {
    const p = at(i, out);
    if (map.graph.clearance(p.x, p.z, 8) < 0.7 || site.index.near(p.x, p.z).some((o) => pointInArea(p.x, p.z, map.buildings[o]))) return;
    fixtures[kind].push({ ...p, y: 0, yaw, sx: 1, sy: 1 });
  };
  const door = k + (w >> 1);
  for (let i = k; i < k + w; i++) {
    if (i === door && w > 1) continue;
    if (shop.trade === 'cafe' || shop.trade === 'bar' || (shop.trade === 'food' && rng() < 0.6)) put('terrace', i + 0.5, 1.15);
    else if (shop.trade === 'grocery') put('crates', i + 0.5, 0.5);
    else if (shop.trade === 'flowers') put('buckets', i + 0.5, 0.45);
  }
  if (['cafe', 'bakery', 'fast', 'book', 'food', 'optician'].includes(shop.trade) && rng() < 0.5) put('aboard', door + 0.95, 1.5);
}

const GUTTER: Profile = [[0, -0.14], [0.05, -0.14], [0.12, -0.06], [0.12, 0.04], [0.02, 0.04]];

/** A brick chimney with a concrete cap. */
function chimney(c: ChunkBuilder, [x, , z]: number[], along: { ux: number; uz: number }, top: number, bottom: number, f: number[]) {
  block(c, x, z, along.ux, along.uz, 0.38, 0.26, bottom, top, f, BRICK);
  block(c, x, z, along.ux, along.uz, 0.46, 0.34, top, top + 0.09, f, GREY);
}
