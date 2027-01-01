import type { Trade } from './facade/goods';
import { Decks } from './decks';
import { type Area, type Bounds, type Building, type BuildingKind, type CityMap, type Details, inBounds, type Scenery, type Shop } from './osmLoader';
import { type GraphEdge, RoadGraph, type Road, type RoadKind } from './roadGraph';
import { HeightGrid, type Terrain } from './terrain';

/** Points in whole decimetres, each as the difference from the one before. */
type Packed = number[];
type Props = Record<string, unknown>;
type RawFeature = [Props, Packed[]];

interface Header {
  version: number;
  center: [number, number];
  box: Bounds;
  tile: number;
  step: number;
  size: [number, number];
  attribution: string;
  index: Record<string, [number, number]>;
}
interface Shared {
  roads: RawFeature[];
  signals: Packed[];
  water: RawFeature[];
  names: string[];
  spare: string[][];
  places: { n: string; k: string; x: number; z: number }[];
  exits: { n: string; ref: string; x: number; z: number }[];
}

/** Junctions are added to long roads, so that each piece lies in one tile. */
const LONGEST = 200;

const unpack = (p: Packed, unit = 10) => {
  const out: number[] = new Array(p.length);
  let x = 0, z = 0;
  for (let i = 0; i < p.length; i += 2) {
    out[i] = (x += p[i]) / unit;
    out[i + 1] = (z += p[i + 1]) / unit;
  }
  return out;
};

async function inflate(bytes: Uint8Array<ArrayBuffer>) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export interface TileFeatures {
  buildings: Building[];
  parks: Area[];
  beaches: Area[];
  plazas: Area[];
  details: Details;
  scenery: Scenery;
}

/**
 * A whole city in one file, made by scripts/osm/regionBake.mjs. Streets, water and the lie of the land are read at once,
 * everything else tile by tile. The first eight bytes are a mark and the length of the header; the header lists
 * where each part lies.
 */
export class Region {
  readonly map: CityMap;
  readonly tile: number;
  readonly cols: number;
  readonly rows: number;
  private edges = new Map<string, GraphEdge[]>();
  private nodes = new Map<string, number[]>();
  private cache = new Map<string, Promise<TileFeatures>>();

  constructor(readonly url: string, private head: Header, private body: Uint8Array<ArrayBuffer>, readonly shared: Shared, private density: Uint8Array, terrain: Terrain, roads: Road[], readonly coarse = 1) {
    const { box, tile } = head;
    this.tile = tile;
    this.cols = Math.round((box[2] - box[0]) / tile);
    this.rows = Math.round((box[3] - box[1]) / tile);
    const signals = shared.signals.map((p) => ({ x: p[0] / 10, z: p[1] / 10 }));
    const graph = new RoadGraph(roads, signals, LONGEST);
    const at = { x: 0, z: 0, dx: 0, dz: 0 };
    for (const e of graph.edges) {
      graph.at(e, e.len / 2, at);
      e.rural = e.road.kind !== 'w' && this.built(at.x, at.z) < 0.3;
      push(this.edges, this.keyAt(at.x, at.z), e);
    }
    for (const n of graph.nodes) push(this.nodes, this.keyAt(n.x, n.z), n.id);
    this.map = {
      center: head.center, half: Math.max(...box.map(Math.abs)), bounds: box, box, attribution: head.attribution, roads, signals, graph, terrain,
      water: shared.water.map(([p, rings]) => ({ rings: rings.map((r) => unpack(r)), level: (p.lv as number) ?? 0 })),
      buildings: [], parks: [], beaches: [], plazas: [], edges: graph.edges, nodes: graph.nodes, details: noDetails(), region: this,
    };
  }

  /** How densely built-up a point is, 0..1. */
  built(x: number, z: number) {
    const n = (this.head.box[2] - this.head.box[0]) / DENSITY + 1, rows = (this.head.box[3] - this.head.box[1]) / DENSITY + 1;
    const u = Math.max(0, Math.min(n - 1.001, (x - this.head.box[0]) / DENSITY)), w = Math.max(0, Math.min(rows - 1.001, (z - this.head.box[1]) / DENSITY));
    const i = Math.floor(u), j = Math.floor(w), [fx, fz, k, d] = [u - i, w - j, j * n + i, this.density];
    const share = ((d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fz) + (d[k + n] * (1 - fx) + d[k + n + 1] * fx) * fz) / 255;
    // The centre is paved from wall to wall.
    return Math.max(share, Math.min(1, (900 - Math.max(Math.abs(x), Math.abs(z))) / 100));
  }

  col(x: number) {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.head.box[0]) / this.tile)));
  }
  row(z: number) {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.head.box[1]) / this.tile)));
  }
  private keyAt(x: number, z: number) {
    return `${this.col(x)},${this.row(z)}`;
  }
  boxOf(col: number, row: number): Bounds {
    const [x, z] = [this.head.box[0] + col * this.tile, this.head.box[1] + row * this.tile];
    return [x, z, x + this.tile, z + this.tile];
  }

  /** What stands in a tile. The features are fresh copies while `keep` tiles have been asked for since. */
  features(col: number, row: number): Promise<TileFeatures> {
    const key = `${col},${row}`;
    let job = this.cache.get(key);
    if (job) this.cache.delete(key);
    else job = this.read(key).then(parseTile);
    this.cache.set(key, job);
    if (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value!);
    return job;
  }
  private async read(name: string): Promise<RawFeature[]> {
    const part = this.head.index[name];
    if (!part) return [];
    return JSON.parse(new TextDecoder().decode(await inflate(this.body.slice(part[0], part[0] + part[1]))));
  }

  /** The map of one tile, with the buildings next door that its streets and walls have to mind. */
  async tileMap(col: number, row: number): Promise<CityMap> {
    const box = this.boxOf(col, row);
    const { map } = this;
    const edges = this.edges.get(`${col},${row}`) ?? [];
    const reach = [...box];
    for (const e of edges)
      for (let i = 0; i < e.pts.length; i += 2) {
        reach[0] = Math.min(reach[0], e.pts[i]);
        reach[1] = Math.min(reach[1], e.pts[i + 1]);
        reach[2] = Math.max(reach[2], e.pts[i]);
        reach[3] = Math.max(reach[3], e.pts[i + 1]);
      }
    const jobs: Promise<TileFeatures>[] = [this.features(col, row)];
    for (let r = row - 1; r <= row + 1; r++)
      for (let c = col - 1; c <= col + 1; c++) if ((r !== row || c !== col) && r >= 0 && c >= 0 && r < this.rows && c < this.cols) jobs.push(this.features(c, r));
    const [own, ...others] = await Promise.all(jobs);
    const copy = (b: Building, guest: boolean): Building => ({ ...b, rings: b.rings.map((r) => r.slice()), guest });
    const buildings = own.buildings.map((b) => copy(b, false));
    for (const o of others) for (const b of o.buildings) if (b.rings[0].some((_, i, r) => i % 2 === 0 && inBounds(reach as unknown as Bounds, r[i], r[i + 1], -20))) buildings.push(copy(b, true));
    const boards = this.shared.exits.filter((e) => inBounds(box, e.x, e.z)).flatMap((e) => this.boardFor(e));
    const wide: Bounds = [box[0] - 60, box[1] - 60, box[2] + 60, box[3] + 60];
    const water = map.water.map((w) => ({ level: w.level, rings: w.rings.map((r) => clipRing(r, wide)).filter((r) => r.length > 5) })).filter((w) => w.rings.length);
    return {
      ...map, region: undefined, box, buildings, water, edges, nodes: (this.nodes.get(`${col},${row}`) ?? []).map((id) => map.graph.nodes[id]),
      parks: own.parks.slice(), beaches: own.beaches.slice(), plazas: own.plazas.slice(),
      details: { ...own.details, paths: own.details.paths.slice(), shops: own.details.shops.map((s) => ({ ...s })) },
      scenery: { ...own.scenery, boards },
    };
  }

  /** A sign over the carriageway that leads up to an exit. */
  private boardFor(exit: Shared['exits'][number]): Scenery['boards'] {
    const { graph } = this.map;
    const p = graph.nearest(exit.x, exit.z, 12, (e) => e.road.kind === 'm' && !e.ys);
    if (!p || !exit.n) return [];
    const e = graph.edges[p.edge], at = graph.at(e, p.s);
    return [{ x: p.x, z: p.z, yaw: Math.atan2(at.dx, at.dz), text: exit.n, edge: e.id }];
  }

  /** Trade names that several shops of the city share, so none of them stands for one real business. */
  get spareShops(): Shop[] {
    return this.shared.spare.map(([name, back, letters, trade]) => ({ x: 0, z: 0, name, back, letters, trade: trade as Trade }));
  }
}
const KEEP = 60;
/** Spacing of the grid that says how built-up the land is. */
const DENSITY = 64;

const push = <T>(m: Map<string, T[]>, k: string, v: T) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};
const noDetails = (): Details => ({ trees: [], conifers: [], jets: [], statues: [], paths: [], walls: [], pools: [], shops: [] });

/** The part of a ring that lies in a box. */
export function clipRing(ring: number[], [x0, z0, x1, z1]: Bounds): number[] {
  let r = ring;
  for (const [axis, at, side] of [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]]) {
    const out: number[] = [];
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [a, b] = [(r[j + axis] - at) * side, (r[i + axis] - at) * side];
      if (a < 0 !== b < 0) {
        const t = a / (a - b);
        out.push(r[j] + (r[i] - r[j]) * t, r[j + 1] + (r[i + 1] - r[j + 1]) * t);
      }
      if (b >= 0) out.push(r[i], r[i + 1]);
    }
    r = out;
  }
  return r;
}

function parseTile(raw: RawFeature[]): TileFeatures {
  const out: TileFeatures = { buildings: [], parks: [], beaches: [], plazas: [], details: noDetails(), scenery: { woods: [], scrub: [], orchards: [], fields: [], yards: [], masts: [], boards: [] } };
  const { details: d, scenery: s } = out;
  for (const [p, packed] of raw) {
    const rings = packed.map((r) => unpack(r));
    const [pts] = rings;
    switch (p.t) {
      case 'building':
        out.buildings.push({
          rings, y: p.y as number, height: p.h as number, base: (p.mh as number) ?? 0, roof: p.r as Building['roof'], roofHeight: p.rh as number | undefined,
          color: p.c as string | undefined, kind: p.b as BuildingKind | undefined, landmark: p.lm as string | undefined,
        });
        break;
      case 'park': out.parks.push({ rings, landmark: p.lm as string | undefined }); break;
      case 'beach': out.beaches.push({ rings }); break;
      case 'plaza': out.plazas.push({ rings }); break;
      case 'wood': s.woods.push({ rings, kind: p.n ? 1 : 0 }); break;
      case 'scrub': s.scrub.push({ rings }); break;
      case 'orchard': s.orchards.push({ rings, kind: p.v ? 1 : 0 }); break;
      case 'field': s.fields.push({ rings, kind: (p.s as number) ?? 0 }); break;
      case 'yard': s.yards.push({ rings, kind: p.p ? 1 : 0 }); break;
      case 'mast': s.masts.push({ x: pts[0], z: pts[1], kind: p.k as Scenery['masts'][number]['kind'], height: p.h as number | undefined }); break;
      case 'trees': d.trees.push(...pts); break;
      case 'conifers': d.conifers.push(...pts); break;
      case 'jet': d.jets.push(...pts); break;
      case 'statue': d.statues.push(...pts, p.s as number); break;
      case 'path': d.paths.push({ pts, width: p.w as number, steps: !!p.s }); break;
      case 'wall': d.walls.push({ pts, height: p.h as number, hedge: !!p.g }); break;
      case 'pool': d.pools.push({ rings, swim: !!p.s }); break;
      case 'shop': d.shops.push({ x: pts[0], z: pts[1], name: p.n as string, back: p.b as string, letters: p.f as string, trade: (p.k as Trade) ?? 'other' });
    }
  }
  return out;
}

/**
 * Heights in centimetres, each as its zigzag distance from the plane through its three neighbours to the north-west;
 * the low bytes of all points before the high ones.
 */
function parseHeights(b: Uint8Array, h: Header): HeightGrid {
  const [n, rows] = h.size;
  const count = n * rows;
  const v = new Float32Array(count);
  const cm = new Uint16Array(count);
  for (let k = 0; k < count; k++) {
    const z = b[k] | (b[count + k] << 8);
    const west = k % n > 0, north = k >= n;
    cm[k] = (west ? cm[k - 1] : 0) + (north ? cm[k - n] : 0) - (west && north ? cm[k - n - 1] : 0) + ((z >>> 1) ^ -(z & 1));
    v[k] = cm[k] / 100;
  }
  const half = Math.max(...h.box.map(Math.abs));
  return new HeightGrid(half, h.step, null, { x0: h.box[0], z0: h.box[1], n, rows, v });
}

/** Bridges and tunnels begin at the height of the fine ground. On a coarser one their ends move with it, and the change fades towards the other end. */
function meetGround(roads: Road[], fine: HeightGrid, grid: HeightGrid) {
  for (const { pts, ys } of roads) {
    if (!ys) continue;
    const along = [0];
    for (let i = 1; i < ys.length; i++) along.push(along[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]));
    const len = along[along.length - 1] || 1;
    const gap = (i: number) => {
      const [x, z] = [pts[i * 2], pts[i * 2 + 1]], y = fine.at(x, z);
      return Math.abs(ys[i] - y) < 0.5 ? grid.at(x, z) - y : 0;
    };
    const first = gap(0), last = gap(ys.length - 1);
    for (let i = 0; i < ys.length; i++) ys[i] += first + ((last - first) * along[i]) / len;
  }
}

/** Where a motorway leaves the map its two carriageways are joined, so that traffic can turn round and come back. */
function turnRounds(roads: Road[], [x0, z0, x1, z1]: Bounds): Road[] {
  const gap = (x: number, z: number) => Math.min(x - x0, x1 - x, z - z0, z1 - z);
  /** The last point of a road well inside the map, seen from the end that leaves it. */
  const inner = (r: Road, end: boolean) => {
    const n = r.pts.length / 2;
    const at = (k: number) => (end ? n - 1 - k : k) * 2;
    if (gap(r.pts[at(0)], r.pts[at(0) + 1]) > 3) return null;
    for (let k = 1; k < n - 1; k++) if (gap(r.pts[at(k)], r.pts[at(k) + 1]) > 45) return [r.pts[at(k)], r.pts[at(k) + 1]];
    return null;
  };
  const main = roads.filter((r) => r.kind === 'm' && r.oneway && !r.ys);
  const back = main.flatMap((r) => inner(r, false) ? [inner(r, false)!] : []);
  return main.flatMap((r): Road[] => {
    const a = inner(r, true);
    const b = a && back.filter((q) => Math.hypot(q[0] - a[0], q[1] - a[1]) < 130).sort((p, q) => Math.hypot(p[0] - a[0], p[1] - a[1]) - Math.hypot(q[0] - a[0], q[1] - a[1]))[0];
    return a && b ? [{ pts: [...a, ...b], kind: 't', width: 7.3, lanes: 1, oneway: true, parking: false, cobble: false, name: '', localName: '' }] : [];
  });
}

/** `coarse` leaves only every so many points of the height grid. The ground is cut along its lines, so this decides how many triangles it has. */
export async function openRegion(bytes: Uint8Array<ArrayBuffer>, url: string, coarse = 1): Promise<Region> {
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'TRMK') throw new Error('This is not a city file.');
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + len))) as Header;
  const body = bytes.subarray(8 + len);
  const part = (name: string) => inflate(body.slice(head.index[name][0], head.index[name][0] + head.index[name][1]));
  const [heights, built, shared] = await Promise.all([part('heights'), part('built'), part('shared').then((b) => JSON.parse(new TextDecoder().decode(b)) as Shared)]);
  const roads = shared.roads.map(([p, [pts]]): Road => ({
    pts: unpack(pts, 100), kind: p.k as RoadKind, width: p.w as number, lanes: p.l as number, oneway: !!p.o, parking: !!p.p, cobble: !!p.c,
    name: (p.n as string) ?? '', localName: (p.nl as string) ?? '', ys: (p.ys as number[] | undefined)?.map((y) => y / 100), covered: !!p.tu,
  }));
  roads.push(...turnRounds(roads, head.box));
  const fine = parseHeights(heights, head), grid = coarse > 1 ? fine.coarser(coarse) : fine;
  if (coarse > 1) meetGround(roads, fine, grid);
  const terrain: Terrain = { grid, far: fine.coarser(8), half: fine.coarser(4), flat: false };
  for (const r of roads) r.sunk = !!r.ys && r.ys.reduce((s, y, i) => s + y - terrain.grid.at(r.pts[i * 2], r.pts[i * 2 + 1]), 0) < 0;
  terrain.decks = new Decks(roads);
  return new Region(url, head, body, shared, built, terrain, roads, coarse);
}
