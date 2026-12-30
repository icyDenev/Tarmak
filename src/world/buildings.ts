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
import { ROOF_FLAT, ROOF_METAL, ROOF_TILE } from './facade/material';
import { BAY, FLOOR, layerOf, SHOP_FLOOR, type ModuleName } from './facade/modules';
import { findFamilies, type Family } from './facade/families';
import { BuildingIndex, planColumns, STYLES, styleOf, type BalconyKind } from './facade/plan';
import { isScenery } from './places';
import { findTenants, type Board } from './shops';

/** Small enough that the shadow pass and a narrow street skip most of the city. */
const CHUNK = 125;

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
  arrays(): WallArrays {
    return { position: new Float32Array(this.pos), normal: new Float32Array(this.nor), aUv: new Float32Array(this.uv), aFac: new Float32Array(this.fac), color: new Float32Array(this.col), index: new Uint32Array(this.idx), ball: ballAround(this.pos) };
  }
}

/** The buildings of one square as plain data, so that another thread can make them. */
export interface WallArrays {
  position: Float32Array;
  normal: Float32Array;
  aUv: Float32Array;
  aFac: Float32Array;
  color: Float32Array;
  index: Uint32Array;
  /** Middle and radius of a ball around it all. */
  ball: [number, number, number, number];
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
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
  g.setAttribute('aUv', new THREE.BufferAttribute(a.aUv, 2));
  g.setAttribute('aFac', new THREE.BufferAttribute(a.aFac, 4));
  g.setAttribute('color', new THREE.BufferAttribute(a.color, 3));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...a.ball.slice(0, 3)), a.ball[3]);
  const m = new THREE.Mesh(g, material);
  m.matrixAutoUpdate = false;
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

/** `aspect` tells how wide the sign with a name is for its height. With `far`, only plain walls and roofs for a tile that is seen from afar. */
export function buildBuildings(map: CityMap, city: CityConfig, world: CollisionWorld, aspect: (name: string) => number, spare: Shop[] | null = null, far = false): BuiltBuildings {
  const chunks = new Map<string, ChunkBuilder>();
  const signs: Board[] = [];
  const tenants = far ? new Map<number, Shop[]>() : findTenants(map);
  const roofs: RoofSpot[] = [];
  const chunkAt = (x: number, z: number) => {
    const size = !map.scenery ? CHUNK : far ? 1e5 : 256;
    const k = map.scenery ? `${Math.floor(clampTo(x, map.box[0], map.box[2]) / size)},${Math.floor(clampTo(z, map.box[1], map.box[3]) / size)}` : `${Math.floor(x / size)},${Math.floor(z / size)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = new ChunkBuilder()));
    return c;
  };
  const index = new BuildingIndex(map);
  const site: Site = { map, city, world, index, families: city.american ? findFamilies(map, index) : null, signs, aspect, roofs, fixtures: emptyFixtures(), spare: spare ?? spareNames(map), far };
  // Each house looks the same whatever stands around it, and near as well as far.
  map.buildings.forEach((b, i) => {
    if (b.guest) return;
    const seed = map.scenery ? Math.round(b.rings[0][0] * 10) * 31 + Math.round(b.rings[0][1] * 10) * 7919 : i * 7919 + 13;
    addBuilding(chunkAt(b.rings[0][0], b.rings[0][1]), b, i, site, makeRng(seed), tenants.get(i) ?? []);
  });
  const backdrop = new ChunkBuilder();
  if (!map.scenery) addBackdrop(backdrop, map, city);
  return { walls: [...chunks.values()].filter((c) => c.idx.length).map((c) => c.arrays()), backdrop: backdrop.idx.length ? backdrop.arrays() : null, signs, roofs, fixtures: site.fixtures };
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
const GREY = new THREE.Color('#a39d92');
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

function addBuilding(c: ChunkBuilder, b: Building, self: number, site: Site, rng: Rng, tenants: Shop[]) {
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
  world.hi = b.y + total;
  const grounded = b.base < 1;
  const trades = grounded && total > 4 && id !== 'church' && b.landmark !== 'nypl' && near && seen?.shops !== 'none';

  if (site.far) {
    const name = motif[Math.min(1, motif.length - 1)];
    const f = [layerOf(name === 'loggia' ? 'flatWindow' : name), seed, city.litWindows * 0.9, 0], blank = [layerOf(style.blank), seed, 0, 0];
    for (const r of rings)
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length;
        const [ax, az, bx, bz] = [r[i], r[i + 1], r[j], r[j + 1]];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const k = [-(bz - az) / len, 0, (bx - ax) / len];
        const low = grounded ? Math.min(groundAt(ax, az), groundAt(bx, bz)) - b.y - 1 : b.base;
        const bays = Math.round(len / BAY), v = Math.max(1, Math.round((wallTop - Math.max(0, b.base)) / FLOOR));
        c.wall(ax, az, bx, bz, low, wallTop, k, 0, Math.max(1, bays), (low * v) / (wallTop || 1), v, bays ? f : blank, tint);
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
  for (const s of sides) {
    const { ax, az, bx, bz, nx, nz } = s;
    const n = Math.max(1, s.bays);
    const k = [nx, 0, nz];
    const strip = (i0: number, i1: number, lo: number, hi: number, v0: number, v1: number, f: number[], t = tint, u0 = s.u + i0) => {
      const p = (i: number) => [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n];
      const [[px, pz], [qx, qz]] = [p(i0), p(i1)];
      c.wall(px, pz, qx, qz, lo, hi, k, u0, u0 + i1 - i0, v0, v1, f, t);
    };
    const blank = [layerOf(style.blank), seed, 0, 0];
    const plinth = [layerOf('stoneBlank'), seed, 0, 0];

    // A wall against a neighbour hardly shows: one plain sheet from the ground to the roof.
    if (s.kind === 'party' && grounded) {
      const low = s.foot ? s.foot - 0.4 : Math.min(groundAt(ax, az), groundAt(bx, bz)) - b.y - 0.3;
      if (low < wallTop) strip(0, n, low, wallTop, 0, (wallTop - low) / FLOOR, blank);
      if (near) {
        world.tag = -1;
        world.interior = { rooms: housePlan(id, s.ground.map((g) => g.name), self + s.u), slide: 0 };
        world.addSegment(ax, az, bx, bz);
      }
      continue;
    }

    // Ground floor, bay by bay where the street climbs.
    if (grounded && !s.foot) {
      const cells = s.bays ? s.ground : [{ name: style.blank, y: Math.min(0, groundAt((ax + bx) / 2, (az + bz) / 2) - b.y), shop: -1 }];
      for (let i = 0; i < n; ) {
        const g = cells[i];
        let j = i + 1;
        while (j < n && cells[j].name === g.name && cells[j].shop === g.shop && Math.abs(cells[j].y - g.y) < 0.02) j++;
        const shop = g.shop >= 0 ? lots[g.shop] : null;
        let first = i;
        while (shop && first > 0 && cells[first - 1].shop === g.shop) first--;
        let last = j;
        while (shop && last < n && cells[last].shop === g.shop) last++;
        const f = shop ? [layerOf(g.name), g.shop * 7 + seed, last - first, 1 + TRADES.indexOf(shop.trade)] : [layerOf(g.name), seed, lit * 0.8, 0];
        const high = wallTop < 5.2 ? storey : shop ? SHOP_FLOOR : FLOOR;
        strip(i, j, g.y, g.y + high, 0, 1, f, tint, shop ? i - first : s.u + i);
        // Between this bay and the floor above: more storeys where the hill leaves room, then plain wall.
        let y = g.y + high;
        for (; storey - y > FLOOR * 0.9; y += FLOOR) strip(i, j, y, y + FLOOR, 0, 1, [layerOf(s.kind === 'party' ? style.blank : motif[0] === 'loggia' ? 'flatWindow' : motif[0]), seed + 1, lit, 0]);
        if (storey - y > 0.01) strip(i, j, y, storey, 0.02, 0.02 + (storey - y) / FLOOR, blank);
        const low = Math.min(groundAt(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n), groundAt(ax + ((bx - ax) * j) / n, az + ((bz - az) * j) / n)) - b.y - 0.3;
        if (low < g.y - 0.01) strip(i, j, low, g.y, 0, (g.y - low) / FLOOR, plinth, GREY);
        i = j;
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
    if (!floors) continue;
    const foot = Math.max(upper, s.foot && s.foot - 0.4);
    if (foot >= wallTop) continue;
    const cols = !s.bays || s.kind === 'party' ? Array.from({ length: n }, () => style.blank) : planColumns(n, motif);
    for (let i = 0; i < n; ) {
      let j = i + 1;
      while (j < n && cols[j] === cols[i]) j++;
      const look = [layerOf(cols[i]), seed, lit, patch];
      if (split > foot) strip(i, j, foot, split, (foot - upper) / rise, decks, [layerOf(style.podium!.on), seed, 0, 0]);
      strip(i, j, Math.max(split, foot), wallTop, (Math.max(split, foot) - upper) / rise, floors, look);
      i = j;
    }
    if (city.bayWindows && id === 'inter' && !seen && s.kind === 'street' && s.bays > 3 && floors > 2 && (self * 7 + seed) % 10 < 7) {
      // Bay windows two bays wide, from the first floor to the last but one.
      const top = floors - (floors > 3 ? 1 : 0), y1 = upper + top * rise, off = 0.95;
      const at = s.bays > 8 ? [1, s.bays - 3] : [(s.bays >> 1) - 1];
      for (const i of at) {
        const p = (t: number, o: number) => [ax + ((bx - ax) * t) / n + nx * o, az + ((bz - az) * t) / n + nz * o];
        const [a, b0, b1, d] = [p(i, 0), p(i, off), p(i + 2, off), p(i + 2, 0)];
        const face = [layerOf(motif.includes('interWide') ? 'interWide' : 'interWindow'), seed, lit, 0];
        c.wall(b0[0], b0[1], b1[0], b1[1], upper, y1, k, s.u + i, s.u + i + 2, 0, top, face, tint);
        c.wall(a[0], a[1], b0[0], b0[1], upper, y1, [-nz, 0, nx], 0, off / BAY, 0, top, blank, tint);
        c.wall(b1[0], b1[1], d[0], d[1], upper, y1, [nz, 0, -nx], 0, off / BAY, 0, top, blank, tint);
        c.face([[a[0], y1, a[1]], [b0[0], y1, b0[1]], [b1[0], y1, b1[1]], [d[0], y1, d[1]]], [ROOF_METAL, seed, 0, 0], GREY);
        const v = [a, b0, b1, d].map((q) => c.vert(q[0], upper, q[1], [0, -1, 0], 0, 0, blank, tint));
        c.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]);
        cols[i] = cols[i + 1] = 'plain';
      }
    }
    if (near && s.bays && s.kind !== 'party') furnish(s, cols, { id, style, upper: b.y + upper, rise, floors, from: Math.max(decks, Math.ceil((foot - upper) / rise)), tint }, fixtures, rng);
  }
  if (!site.far && style.cornice && !domed && total > 4 && b.landmark !== 'festival') cornice(c, outer, wallTop, style.cornice, [layerOf('plain'), seed, 0, 0], tint, (i) => sides.some((s) => s.kind === 'party' && s.ax === outer[i * 2] && s.az === outer[i * 2 + 1]));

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
      return;
    }
  }
  capRoof(c, rings, wallTop, [ROOF_FLAT, seed, 0, 0], roofColor);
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

/** A moulded edge below the roof, mitred at the corners. */
function cornice(c: ChunkBuilder, ring: number[], top: number, out: number, f: number[], color: THREE.Color, hidden: (edge: number) => boolean) {
  const n = ring.length / 2;
  const rim: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const [ax, az] = [ring[i * 2] - ring[p * 2], ring[i * 2 + 1] - ring[p * 2 + 1]], [bx, bz] = [ring[q * 2] - ring[i * 2], ring[q * 2 + 1] - ring[i * 2 + 1]];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    // Outward normals of the two walls that meet here.
    const [n0x, n0z, n1x, n1z] = [-az / la, ax / la, -bz / lb, bx / lb];
    const k = out / Math.max(0.5, 1 + n0x * n1x + n0z * n1z);
    rim.push(ring[i * 2] + (n0x + n1x) * k, ring[i * 2 + 1] + (n0z + n1z) * k);
  }
  const deep = 0.16 + out * 0.4;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az, bx, bz] = [rim[i * 2], rim[i * 2 + 1], rim[j * 2], rim[j * 2 + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.3 || hidden(i)) continue;
    const k = [-(bz - az) / len, 0, (bx - ax) / len];
    const y = top + 0.06;
    c.wall(ax, az, bx, bz, y - deep * 0.6, y, k, 0, len / BAY, 0.5, 0.6, f, color);
    const [cx, cz, dx, dz] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    // The sloping soffit, and the top.
    for (const [y0, y1, up] of [[y - deep * 0.6, y - deep - out * 0.35, -1], [y, y, 1]]) {
      const m = up > 0 ? [0, 1, 0] : [k[0] * 0.6, -0.8, k[2] * 0.6];
      const v = c.vert(ax, y0, az, m, 0, 0.5, f, color);
      c.vert(bx, y0, bz, m, len / BAY, 0.5, f, color);
      c.vert(dx, y1, dz, m, len / BAY, 0.6, f, color);
      c.vert(cx, y1, cz, m, 0, 0.6, f, color);
      if (up > 0) c.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      else c.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
    }
  }
}
