import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import type { PlanarReflection } from '../engine/reflection';
import { traceUniforms } from '../engine/traces';
import { groundAt, groundSlope, type HeightGrid } from './terrain';
import { pointInArea, type Area, type CityMap } from './osmLoader';
import { PUDDLE } from './puddles';
import type { GraphEdge } from './roadGraph';
import { MICRO, MICRO_SIZE } from './micro';
import { GROUND, type SurfaceSet } from './textures';

export const sidewalkWidth = (kind: string) => (kind === 'm' ? 1.2 : kind === 'p' || kind === 's' ? 3.2 : 2.3);

/** Signed area in the x/z plane. */
export function flatArea(r: number[]) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
}

/** Triangulate rings; indices refer to the rings' points in order. */
export function triangulate(rings: number[][]): number[][] {
  const v = (r: number[]) => {
    const out: THREE.Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1]));
    return out;
  };
  return THREE.ShapeUtils.triangulateShape(v(rings[0]), rings.slice(1).map(v));
}

/** Offset both sides of a polyline by `w`, mitred at the bends. Returns [leftX, leftZ, rightX, rightZ] per point. */
export function offsetSides(pts: number[], w: number): number[] {
  const n = pts.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) {
      ax = pts[i * 2] - pts[i * 2 - 2];
      az = pts[i * 2 + 1] - pts[i * 2 - 1];
      const l = Math.hypot(ax, az) || 1;
      ax /= l; az /= l;
    }
    if (i < n - 1) {
      bx = pts[i * 2 + 2] - pts[i * 2];
      bz = pts[i * 2 + 3] - pts[i * 2 + 1];
      const l = Math.hypot(bx, bz) || 1;
      bx /= l; bz /= l;
    }
    let tx = ax + bx, tz = az + bz;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const cos = i === 0 || i === n - 1 ? 1 : Math.max(0.5, tx * bx + tz * bz);
    // Right of travel is (-dz, dx).
    const rx = (-tz * w) / cos;
    const rz = (tx * w) / cos;
    out.push(pts[i * 2] - rx, pts[i * 2 + 1] - rz, pts[i * 2] + rx, pts[i * 2 + 1] + rz);
  }
  return out;
}

const FLAG_CROSSING = 1;
const FLAG_PARKING = 2;
const FLAG_EDGE = 4;
const FLAG_STEPS = 8;
const FLAG_YELLOW = 16;
/** Grey granite instead of sandy cobbles. */
const FLAG_GRANITE = 32;
const FLAG_TRAM = 64;

/**
 * Surfaces are stacked in order without gaps between them. Each step up pulls a surface this
 * fraction of its distance towards the camera, which settles the depth test without moving it on screen.
 */
const LIFT = 0.0004;
/**
 * The same again in pixels: far away, where one row of pixels spans metres of road, the GPU's own
 * rounding of corners is larger than LIFT, and the pavement would flicker through the asphalt.
 */
const PIXEL_LIFT = 0.15;
/** Drawing order of the surfaces, bottom first. */
const RANK = { land: 0, apron: 1, green: 2, plaza: 3, path: 4, walk: 5, sidewalk: 6, corner: 7, asphalt: 8, cycle: 9 } as const;
/** For marks and shadows that lie on top of every surface. */
export const GROUND_LIFT = (1 - LIFT * 11).toFixed(5);
/** Polygon offset factor that goes with GROUND_LIFT. */
export const GROUND_OFFSET = -PIXEL_LIFT * 11;
/** Surfaces up to this rank stop where the water begins. */
const DRY_RANK = 3;
/** Paved ground reaches this far beyond the edge of a pedestrian street, up to the walls. */
const APRON = 14;

/** An upright face below the ground's edge: a quay (down to `foot`) or the side of a bridge deck (`thick`). */
export interface Bank {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  foot?: number;
  thick?: number;
}

/** x, z, across, along, past the start junction, past the end junction */
type Corner = [number, number, number, number, number, number];
const CHUNK = 500;

class GroundBuilder {
  pos: number[] = [];
  nor: number[] = [];
  /** layer + 8 * rank, half width, lanes (negative when one-way), flags */
  g: number[] = [];
  /** across, along, distance past the junction at the start, same at the end */
  r: number[] = [];
  /** Triangles by square of the city, so that squares out of view are skipped. */
  chunks = new Map<string, number[]>();
  private seen = new Map<string, number>();
  private slope = { x: 0, z: 0 };

  constructor(private grid: HeightGrid) {}

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, g: number[], r: number[]) {
    this.pos.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    this.nor.push((nx / l) * 127, (ny / l) * 127, (nz / l) * 127, 0);
    this.g.push(...g);
    this.r.push(...r);
    return this.pos.length / 3 - 1;
  }
  private draped(c: Corner, g: number[]) {
    const key = `${Math.round(c[0] * 200)},${Math.round(c[1] * 200)},${Math.round(c[2] * 50)},${Math.round(c[3] * 20)}`;
    let id = this.seen.get(key);
    if (id === undefined) {
      Object.assign(this.slope, groundSlope(c[0], c[1]));
      id = this.vert(c[0], groundAt(c[0], c[1]), c[1], -this.slope.x, 1, -this.slope.z, g, [c[2], c[3], c[4], c[5]]);
      this.seen.set(key, id);
    }
    return id;
  }
  bucket(x: number, z: number) {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let list = this.chunks.get(k);
    if (!list) this.chunks.set(k, (list = []));
    return list;
  }

  /** Start a surface: corners are shared only within it. */
  begin() {
    this.seen.clear();
  }
  /**
   * Lay a triangle on the terrain. It is cut along the grid's rows, columns and diagonals, so every
   * layer lies on exactly the same planes and none can poke through another.
   */
  tri(a: Corner, b: Corner, c: Corner, g: number[]) {
    const { half, step } = this.grid;
    const u = (p: Corner) => (p[0] + half) / step;
    const w = (p: Corner) => (p[1] + half) / step;
    const flip = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0;
    for (const p of slice(flip ? [a, c, b] : [a, b, c], u))
      for (const q of slice(p, w))
        for (const s of slice(q, (v) => u(v) - w(v))) {
          const ids = s.map((v) => this.draped(v, g));
          const out = this.bucket(s[0][0], s[0][1]);
          for (let i = 1; i < ids.length - 1; i++) if (ids[0] !== ids[i] && ids[i] !== ids[i + 1] && ids[i + 1] !== ids[0]) out.push(ids[0], ids[i], ids[i + 1]);
        }
  }
  area(a: Area, layer: number, rank: number, tint = 0, flags = 0) {
    const pts: Corner[] = [];
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1], 99, 0, -1, -1]);
    this.begin();
    for (const [i, j, k] of triangulate(a.rings)) this.tri(pts[i], pts[j], pts[k], [layer + 8 * rank, 0, tint, flags]);
  }
  disc(x: number, z: number, radius: number, layer: number, rank: number, tint = 0, flags = 0) {
    const n = 14;
    const rim = Array.from({ length: n }, (_, i): Corner => [x + Math.cos((i / n) * 6.28319) * radius, z + Math.sin((i / n) * 6.28319) * radius, 99, 0, -1, -1]);
    this.begin();
    for (let i = 0; i < n; i++) this.tri([x, z, 99, 0, -1, -1], rim[i], rim[(i + 1) % n], [layer + 8 * rank, 0, tint, flags]);
  }
  ribbon(e: { pts: number[]; cum: number[]; len: number }, w: number, g: number[], startCut: number, endCut: number) {
    const side = offsetSides(e.pts, w);
    this.begin();
    let prev: [Corner, Corner] | null = null;
    for (let i = 0; i < e.cum.length; i++) {
      const s = e.cum[i];
      const l: Corner = [side[i * 4], side[i * 4 + 1], -w, s, s - startCut, e.len - s - endCut];
      const r: Corner = [side[i * 4 + 2], side[i * 4 + 3], w, s, s - startCut, e.len - s - endCut];
      if (prev) {
        this.tri(prev[0], l, r, g);
        this.tri(prev[0], r, prev[1], g);
      }
      prev = [l, r];
    }
  }
  /** Flat polygon at one height; not cut, not draped. */
  level(a: Area, y: number, layer: number, bucket = this.bucket(1e6, 0), swim = false) {
    const base = this.pos.length / 3;
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) this.vert(r[i], y, r[i + 1], 0, 1, 0, [layer, swim ? 1 : 0, 0, 0], [99, 0, -1, -1]);
    const out = bucket; // the default square is always drawn, for water that reaches past the horizon
    const p = this.pos;
    for (const t of triangulate(a.rings)) {
      const [i, j, k] = t.map((v) => (base + v) * 3);
      const up = (p[j + 2] - p[i + 2]) * (p[k] - p[i]) - (p[j] - p[i]) * (p[k + 2] - p[i + 2]) > 0;
      out.push(i / 3, (up ? j : k) / 3, (up ? k : j) / 3);
    }
  }
  /** Upright quad, seen from both sides. */
  wall(x0: number, z0: number, x1: number, z1: number, top0: number, top1: number, foot0: number, foot1: number, layer: number) {
    const out = this.bucket((x0 + x1) / 2, (z0 + z1) / 2);
    for (const s of [1, -1]) {
      const [nx, nz] = [-(z1 - z0) * s, (x1 - x0) * s];
      const g = [layer + 8 * (DRY_RANK + 1), 0, 0, 0];
      const r = [99, 0, -1, -1];
      const a = this.vert(x0, foot0, z0, nx, 0, nz, g, r);
      this.vert(x1, foot1, z1, nx, 0, nz, g, r);
      this.vert(x1, top1, z1, nx, 0, nz, g, r);
      this.vert(x0, top0, z0, nx, 0, nz, g, r);
      if (s > 0) out.push(a, a + 1, a + 2, a, a + 2, a + 3);
      else out.push(a, a + 2, a + 1, a, a + 3, a + 2);
    }
  }
  /** A free-standing wall along a line, with a flat top. */
  fence(pts: number[], thick: number, top: (x: number, z: number) => number, layer: number) {
    const side = offsetSides(pts, thick / 2);
    const g = [layer + 8 * (DRY_RANK + 1), 0, 0, 0], r = [99, 0, -1, -1];
    for (let i = 0; i + 7 < side.length; i += 4) {
      const [ax, az, bx, bz, cx, cz, dx, dz] = side.slice(i, i + 8);
      const t0 = top((ax + bx) / 2, (az + bz) / 2), t1 = top((cx + dx) / 2, (cz + dz) / 2);
      for (const [x0, z0, x1, z1] of [[ax, az, cx, cz], [bx, bz, dx, dz]]) this.wall(x0, z0, x1, z1, t0, t1, groundAt(x0, z0) - 0.3, groundAt(x1, z1) - 0.3, layer);
      const v = this.vert(ax, t0, az, 0, 1, 0, g, r);
      this.vert(bx, t0, bz, 0, 1, 0, g, r);
      this.vert(dx, t1, dz, 0, 1, 0, g, r);
      this.vert(cx, t1, cz, 0, 1, 0, g, r);
      this.bucket(ax, az).push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
  /** The ground beyond the district, down to the horizon. */
  scenery(far: HeightGrid, half: number) {
    const { n, step, v } = far;
    const ids = new Map<number, number>();
    const at = (i: number, j: number) => {
      const k = j * n + i;
      let id = ids.get(k);
      if (id === undefined) {
        const x = -far.half + i * step, z = -far.half + j * step;
        const rim = Math.max(Math.abs(x), Math.abs(z)) <= half + 0.01;
        far.slope(x, z, this.slope);
        id = this.vert(x, rim ? groundAt(x, z) : v[k], z, -this.slope.x, 1, -this.slope.z, [GROUND.concrete, 0, 0, 0], [99, 0, -1, -1]);
        ids.set(k, id);
      }
      return id;
    };
    const out = this.bucket(1e6, 0);
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const x = -far.half + (i + 0.5) * step, z = -far.half + (j + 0.5) * step;
        if (Math.max(Math.abs(x), Math.abs(z)) < half) continue;
        const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
        out.push(a, c, d, a, d, b);
      }
    // A curtain round the district hides the steps between the fine and the coarse grid.
    const m = Math.round((half * 2) / this.grid.step);
    for (let i = 0; i < m; i++)
      for (const [x0, z0, x1, z1] of [[0, 0, 1, 0], [0, 1, 1, 1], [0, 0, 0, 1], [1, 0, 1, 1]]) {
        const p = (sx: number, sz: number, t: number) => (z0 === z1 ? [-half + ((i + t) * 2 * half) / m, sz ? half : -half] : [sx ? half : -half, -half + ((i + t) * 2 * half) / m]);
        const [ax, az] = p(x0, z0, 0), [bx, bz] = p(x1, z1, 1);
        this.wall(ax, az, bx, bz, groundAt(ax, az), groundAt(bx, bz), groundAt(ax, az) - 8, groundAt(bx, bz) - 8, GROUND.concrete);
      }
  }
}

/** Cut a convex polygon wherever `f` passes a whole number. */
function slice(p: Corner[], f: (v: Corner) => number): Corner[][] {
  const d = p.map(f);
  let lo = Infinity, hi = -Infinity;
  for (const v of d) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const E = 1e-6;
  const first = Math.floor(lo + E) + 1;
  if (first >= hi - E) return [p];
  const out: Corner[][] = [];
  let rest = p, rd = d;
  for (let c = first; c < hi - E; c++) {
    const low: Corner[] = [], high: Corner[] = [], hd: number[] = [];
    for (let i = 0; i < rest.length; i++) {
      const j = (i + 1) % rest.length;
      const a = rd[i] - c, b = rd[j] - c;
      if (a <= E) low.push(rest[i]);
      if (a >= -E) {
        high.push(rest[i]);
        hd.push(rd[i]);
      }
      if ((a < -E && b > E) || (a > E && b < -E)) {
        const t = a / (a - b);
        const m = rest[i].map((v, k) => v + (rest[j][k] - v) * t) as Corner;
        low.push(m);
        high.push(m);
        hd.push(c);
      }
    }
    if (low.length > 2) out.push(low);
    rest = high;
    rd = hd;
    if (rest.length < 3) return out;
  }
  out.push(rest);
  return out;
}

/** Sort triangles by the rank of their surface. */
function byRank(idx: number[], g: number[]): number[][] {
  const out: number[][] = Object.values(RANK).map(() => []);
  for (let i = 0; i < idx.length; i += 3) out[Math.floor(g[idx[i] * 4] / 8)].push(idx[i], idx[i + 1], idx[i + 2]);
  return out;
}

/** How the pedestrian streets and squares of a city are paved. Cobbled where this is left out. */
export interface Paving {
  /** Streets with a red strip down the middle, by local name. */
  red: string[];
  /** Where small yellow bricks lie instead, by a street's local name and a point of it. Squares have no name. */
  yellow?: (name: string, x: number, z: number) => boolean;
  /** Streets with tram rails, by local name. Pedestrian streets have them too. */
  trams?: string[];
}

/** What sets the streets of a city apart from others that are laid out alike. */
export interface StreetDress {
  /** Colour cast of the pavements. */
  walk?: [number, number, number];
  /** Streets with yellow kerbs, by name. */
  yellowKerbs?: string[];
  /** Middle line of a green cycle track. */
  cycle?: number[];
}

/**
 * Every surface of a city's ground, draped over its terrain. The meshes share one set of corners
 * and one material; each covers a square of the city.
 */
export function buildGround(map: CityMap, american: boolean, tex: SurfaceSet, reflection: PlanarReflection, banks: Bank[], paving?: Paving, dress: StreetDress = {}): { group: THREE.Group; disposables: { dispose(): void }[] } {
  const { graph, terrain } = map;
  const b = new GroundBuilder(terrain.grid);
  const R = map.half;
  b.area({ rings: [[-R, -R, R, -R, R, R, -R, R]] }, GROUND.concrete, RANK.land);
  b.scenery(terrain.far, R);
  const special = map.parks.filter((a) => a.landmark);
  for (const a of map.parks) {
    // Gravel court with its lawn on top, or an ordinary lawn.
    const [x, z] = a.rings[0];
    const nested = !a.landmark && special.some((p) => pointInArea(x, z, p));
    b.area(a, a.landmark ? GROUND.sand : GROUND.grass, nested ? RANK.plaza : RANK.green);
  }
  for (const a of map.beaches) b.area(a, GROUND.sand, RANK.green);
  for (const a of map.water) b.level(a, a.level, GROUND.water);
  const yellow = (name: string, x: number, z: number) => !!paving?.yellow?.(name, x, z);
  const yellowRoad = (e: GraphEdge) => {
    const m = (e.pts.length >> 2) * 2;
    return yellow(e.road.localName, e.pts[m], e.pts[m + 1]);
  };
  const tram = (e: GraphEdge) => (paving?.trams?.includes(e.road.localName) ? FLAG_TRAM : 0);
  const setts = paving?.yellow ? FLAG_GRANITE : 0;
  for (const a of map.plazas) {
    const r = a.rings[0];
    let x = 0, z = 0;
    for (let i = 0; i < r.length; i += 2) {
      x += (r[i] * 2) / r.length;
      z += (r[i + 1] * 2) / r.length;
    }
    b.area(a, paving ? GROUND.pavers : dress.walk ? GROUND.sidewalk : GROUND.cobble, RANK.plaza, 0, yellow('', x, z) ? FLAG_YELLOW : 0);
  }
  for (const s of banks) {
    const [h0, h1] = [groundAt(s.x0, s.z0), groundAt(s.x1, s.z1)];
    b.wall(s.x0, s.z0, s.x1, s.z1, h0, h1, s.foot ?? h0 - s.thick!, s.foot ?? h1 - s.thick!, GROUND.concrete);
  }

  for (const p of map.details.paths) {
    const cum = [0];
    for (let i = 2; i < p.pts.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p.pts[i] - p.pts[i - 2], p.pts[i + 1] - p.pts[i - 1]));
    b.ribbon({ pts: p.pts, cum, len: cum[cum.length - 1] }, p.width / 2, [GROUND.sidewalk + 8 * RANK.path, 0, 0, p.steps ? FLAG_STEPS : 0], 0, 0);
  }
  for (const p of map.details.pools) {
    // A basin with a low rim, filled to one level.
    const r = p.rings[0];
    let top = -Infinity;
    for (let i = 0; i < r.length; i += 2) top = Math.max(top, groundAt(r[i], r[i + 1]));
    if (p.swim) {
      // Paved deck.
      const loop = [...r, r[0], r[1]];
      const cum = [0];
      for (let i = 2; i < loop.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(loop[i] - loop[i - 2], loop[i + 1] - loop[i - 1]));
      b.ribbon({ pts: loop, cum, len: cum[cum.length - 1] }, 4.5, [GROUND.sidewalk + 8 * RANK.path, 0, 0, 0], 0, 0);
    }
    const rim = top + (p.swim ? 0.12 : 0.42);
    b.level(p, rim - 0.1, GROUND.water, b.bucket(r[0], r[1]), p.swim);
    b.fence([...r, r[0], r[1]], 0.36, () => rim, GROUND.sidewalk);
  }
  for (const w of map.details.walls) b.fence(w.pts, w.hedge ? 0.7 : 0.32, (x, z) => groundAt(x, z) + w.height, w.hedge ? GROUND.grass : GROUND.concrete);

  const inside = (e: GraphEdge) => e.road.kind !== 'w';
  for (const e of graph.edges) {
    const hw = e.road.width / 2;
    if (inside(e)) b.ribbon(e, hw + sidewalkWidth(e.road.kind), [GROUND.sidewalk + 8 * RANK.sidewalk, hw, dress.yellowKerbs?.includes(e.road.name) ? 1 : 0, 0], 0, 0);
    else if (paving && (e.road.cobble || e.road.width >= 5)) {
      // Slabs from wall to wall, with the red strip in the middle.
      const gold = yellowRoad(e) ? FLAG_YELLOW : 0;
      b.ribbon(e, hw + APRON, [GROUND.pavers + 8 * RANK.apron, 0, 0, gold], 0, 0);
      b.ribbon(e, hw, [GROUND.pavers + 8 * RANK.walk, hw * 0.62, paving.red.includes(e.road.localName) ? 1 : 0, gold | tram(e)], 0, 0);
    } else b.ribbon(e, hw, [(paving ? GROUND.pavers : GROUND.cobble) + 8 * RANK.walk, 0, 0, 0], 0, 0);
  }
  for (const n of graph.nodes) {
    const kinds = n.edges.map((i) => graph.edges[i].road).filter((r) => r.kind !== 'w');
    if (!kinds.length) {
      // One surface where pedestrian streets meet or turn.
      const walks = n.edges.map((i) => graph.edges[i].road);
      if (paving && walks.length > 1) {
        const red = walks.every((r) => paving.red.includes(r.localName));
        b.disc(n.x, n.z, Math.max(...walks.map((r) => r.width / 2)) * (red ? 0.62 : 1), GROUND.pavers, RANK.sidewalk, red ? 1 : 0);
      }
      continue;
    }
    const gold = n.edges.filter((i) => yellowRoad(graph.edges[i])).length * 2 > n.edges.length;
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2 + sidewalkWidth(r.kind))), GROUND.sidewalk, RANK.sidewalk);
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2)), gold ? GROUND.pavers : kinds.every((r) => r.cobble) ? GROUND.cobble : GROUND.asphalt, RANK.corner, 0, gold ? FLAG_YELLOW : setts);
  }
  for (const e of graph.edges) {
    if (!inside(e)) continue;
    const cut = (id: number) => (graph.degree(graph.nodes[id]) >= 3 ? graph.nodes[id].radius + 1.5 : -1000);
    const r = e.road;
    let flags = 0;
    if (r.kind !== 'r' || american) flags |= FLAG_CROSSING;
    if (r.parking) flags |= FLAG_PARKING;
    if (r.kind === 'm' || r.kind === 'p') flags |= FLAG_EDGE;
    flags |= tram(e);
    const gold = yellowRoad(e);
    flags |= gold ? FLAG_YELLOW : setts;
    b.ribbon(e, r.width / 2, [(gold ? GROUND.pavers : r.cobble ? GROUND.cobble : GROUND.asphalt) + 8 * RANK.asphalt, r.width / 2, r.oneway ? -r.lanes : r.lanes, flags], cut(e.a), cut(e.b));
  }
  if (dress.cycle) {
    const cum = [0], p = dress.cycle;
    for (let i = 2; i < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    b.ribbon({ pts: p, cum, len: cum[cum.length - 1] }, 1.45, [GROUND.asphalt + 8 * RANK.cycle, 1.45, 0, 0], 0, 0);
  }

  const position = new THREE.Float32BufferAttribute(b.pos, 3);
  const normal = new THREE.BufferAttribute(new Int8Array(b.nor), 4, true);
  const aG = new THREE.Float32BufferAttribute(b.g, 4);
  const aR = new THREE.Float32BufferAttribute(b.r, 4);

  // The surfaces differ only in how far they are pulled forward, so they share one shader program.
  const surface = (rank: number) => cityMaterial(new THREE.MeshStandardMaterial({ polygonOffset: rank > 0, polygonOffsetFactor: -PIXEL_LIFT * rank }), {
    key: `ground-${american}`,
    uniforms: {
      ...reflection.uniforms, ...traceUniforms,
      uGA: { value: tex.albedo }, uGD: { value: tex.detail },
      uCenterLine: { value: new THREE.Color(american ? '#e8a800' : '#e9e9e4') },
      uSkyRef: { value: new THREE.Color() },
      uWalk: { value: new THREE.Vector3(...(dress.walk ?? [1, 1, 1])) },
    },
    vertexPars: 'attribute vec4 aG; attribute vec4 aR; flat varying vec4 vG; flat varying float vRank; varying vec4 vR; varying vec3 vUp;',
    vertexMain: 'vRank = floor(aG.x / 8.0); vG = vec4(aG.x - vRank * 8.0, aG.yzw); vR = aR; vUp = normal;',
    project: `mvPosition.xyz *= 1.0 - ${LIFT} * vRank; gl_Position = projectionMatrix * mvPosition;`,
    fragmentPars: /* glsl */ `
      precision highp sampler2DArray;
      flat varying vec4 vG;
      flat varying float vRank;
      varying vec4 vR;
      varying vec3 vUp;
      uniform vec4 uMirror;
      uniform sampler2DArray uGA, uGD;
      uniform sampler2D uReflect;
      uniform mat4 uReflectMatrix;
      uniform float uReflectOn;
      uniform vec3 uCenterLine, uWalk;
      vec4 gDetail;
      float gPuddle, gPaint, gDamp, gSnow;
      vec2 gGrain; // slope of the finest bumps
      float gCavity, gSun; // light that reaches the gaps between stones, from the sky and from the sun
      uniform sampler2D uTrace, uTraceFar, uWave;
      uniform vec4 uTraceAt, uTraceFarAt, uWaveAt;
      uniform vec2 uTraceFine;
      vec3 gTilt; // slope of ruts and heaps, on top of the surface's own bumps
      // Ruts, heaps, squeezed film and wet prints around the car. The far map takes over where the near one ends.
      vec4 traces(vec2 p) {
        vec2 d = abs(p - uTraceAt.xy) / uTraceAt.z;
        float near = smoothstep(0.495, 0.44, max(d.x, d.y)) * uTraceAt.w;
        vec4 t = near > 0.0 ? max(textureLod(uTrace, p / uTraceAt.z, 0.0), 0.0) * near : vec4(0.0);
        d = abs(p - uTraceFarAt.xy) / uTraceFarAt.z;
        if (near < 1.0 && uTraceFarAt.w > 0.0 && max(d.x, d.y) < 0.495) t += max(textureLod(uTraceFar, p / uTraceFarAt.z, 0.0), 0.0) * (1.0 - near);
        return min(t, 1.0);
      }
      // Height of loose ground above its undisturbed level, as a share of the depth of a rut.
      float relief(vec4 t) { return t.g * 0.42 * (1.0 - t.r) - t.r; }
      float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      // Rings from raindrops: in every cell one drop lands, spreads and dies away, again and again.
      vec2 rainRings(vec2 p) {
        vec2 sum = vec2(0.0);
        for (int l = 0; l < 2; l++) {
          vec2 q = p * (l == 0 ? 3.1 : 4.7) + float(l) * 17.3;
          vec2 c = floor(q);
          float h = hash21(c), t = uTime * (1.1 + 0.5 * h) + h * 9.0, n = floor(t);
          t -= n;
          vec2 f = fract(q) - 0.5 - (vec2(hash21(c + n * 3.7), hash21(c - n * 5.1)) - 0.5) * 0.5;
          float r = length(f), front = t * 0.42;
          sum += f / max(r, 0.01) * sin((r - front) * 75.0) * smoothstep(0.075, 0.0, abs(r - front)) * (1.0 - t) * (1.0 - t);
        }
        return sum;
      }
      // How much of the snow is left in the lanes, where traffic has packed, thrown and melted it.
      float laneSnow(float across, float along, float edge, vec2 w) {
        float wander = texture2D(uNoise, vec2(along / 90.0, across * 0.01)).r - 0.5;
        vec4 n = texture2D(uNoise, w / 6.1), m = texture2D(uNoise, w / 1.3);
        // Smears run along the road, the way the wheels do.
        float smear = texture2D(uNoise, vec2(across * 0.9, along / 9.0)).a - 0.5;
        float lane = abs(mod(abs(across + wander * 1.1), 3.3) - 1.65);
        float ragged = (n.g - 0.5) * 0.16 + smear * 0.3;
        float off = abs(lane - 0.76) + ragged;
        // Most cars keep to the same two lines, a few do not.
        float worn = smoothstep(0.62, 0.02, off) + 0.45 * smoothstep(0.4, 0.0, abs(lane - 0.45 - (n.b - 0.5) * 1.8) + ragged);
        float churned = 0.3 + 0.2 * n.a;
        float left = 1.0 - clamp(max(worn * (0.8 + 0.25 * m.g), churned), 0.0, 1.0);
        // The kerb side keeps it, thrown there and shovelled up.
        return mix(left, 1.12 + 0.2 * (m.g - 0.5), smoothstep(1.5, 0.35, edge + ragged * 1.6));
      }
      bool gWater;
      float stripe(float x, float w) {
        float f = fwidth(x);
        return (1.0 - smoothstep(w - f, w + f, abs(x))) * clamp(w * 2.0 / max(f, 0.0001), 0.0, 1.0);
      }
      float box(float x, float a, float b) { float f = fwidth(x) + 0.0001; return smoothstep(a - f, a + f, x) * (1.0 - smoothstep(b - f, b + f, x)); }
      // Lane paint. Returns white coverage in x and centre-line coverage in y.
      vec2 markings() {
        vec2 m = vec2(0.0);
        float hw = vG.y, across = vR.x, along = vR.y;
        float lanes = abs(vG.z);
        bool oneway = vG.z < 0.0;
        int flags = int(vG.w + 0.5);
        float d = min(vR.z, vR.w);
        if (d < 0.0 || lanes < 0.5) return m;
        bool nearCross = d < 900.0 && (flags & ${FLAG_CROSSING}) != 0;
        if (nearCross) {
          m.x += box(d, 0.6, 3.6) * smoothstep(0.02, 0.10, 0.5 - abs(fract(across / 1.1) - 0.5) - 0.24) * step(abs(across), hw - 0.4);
          float side = vR.w < vR.z ? 1.0 : -1.0;
          if (oneway ? side > 0.0 : across * side > 0.0) m.x += box(d, 4.6, 5.0) * step(abs(across), hw - 0.3);
        }
        if (nearCross && d < 5.4) return m;
        bool parking = (flags & ${FLAG_PARKING}) != 0;
        float use = hw - (parking ? 2.2 : 0.35);
        float laneW = oneway ? 2.0 * use / lanes : use / max(1.0, floor(lanes * 0.5 + 0.01));
        float count = oneway ? lanes : max(1.0, floor(lanes * 0.5 + 0.01));
        float u = oneway ? across + use : abs(across);
        float k = floor(u / laneW + 0.5);
        if (k > 0.5 && k < count - 0.5) m.x += stripe(u - k * laneW, 0.07) * step(fract(along / 9.0), 0.36);
        if (!oneway && lanes > 1.5) {
          if (lanes > 3.5 || ${american}) m.y += stripe(abs(across) - 0.16, 0.06);
          else m.y += stripe(across, 0.07) * step(fract(along / 6.0), 0.5);
        }
        if (parking) {
          float p = abs(across) - use;
          m.x += stripe(p, 0.05) * 0.8 * step(fract(along / 6.0), 0.3);
          m.x += step(0.0, p) * step(p, 2.0) * stripe((fract(along / 6.0) - 0.15) * 6.0, 0.05) * 0.8;
        } else if ((flags & ${FLAG_EDGE}) != 0) m.x += stripe(abs(across) - use, 0.06);
        return m;
      }`,
    color: /* glsl */ `
      float layer = vG.x;
      gWater = layer > 5.5 && layer < 6.5;
      bool asphalt = layer < 0.5;
      if (vRank < ${DRY_RANK}.5 && !gWater && max(abs(vCityPos.x), abs(vCityPos.z)) < uMapHalf && texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).b > 0.5) discard;
      vec3 up = normalize(vUp);
      // Walls are textured from the side.
      vec2 w2 = up.y < 0.4 ? vec2(vCityPos.x + vCityPos.z, vCityPos.y) : vCityPos.xz;
      gTilt = vec3(0.0);
      vec4 mark = vec4(0.0);
      float give = 0.0; // how deep a tyre presses in here, metres
      if (!gWater && up.y > 0.6 && uTraceAt.w > 0.0) {
        vec3 toEye = cameraPosition - vCityPos;
        float dist = length(toEye);
        give = uSnow > 0.5 ? 0.07 : layer > 3.5 && layer < 4.5 ? 0.085 : layer > 2.5 && layer < 3.5 ? 0.03 : 0.0;
        if (give > 0.0 && uTraceFine.y > 0.5 && dist < 16.0) {
          // Follow the view ray down into the rut until it meets the ground.
          vec3 eye = toEye / dist;
          vec2 slide = -(eye.xz - up.xz * dot(eye, up)) / max(dot(eye, up), 0.14);
          float from = -0.3 * give, gap = 1.3 * give / uTraceFine.y, was = from, over = 0.0, wasOver = 0.0;
          float deep = from;
          for (int i = 0; i < 8; i++) {
            if (float(i) > uTraceFine.y) break;
            deep = from + gap * float(i);
            over = -deep - relief(traces(vCityPos.xz + slide * deep)) * give;
            if (over <= 0.0) break;
            was = deep; wasOver = over;
          }
          deep = over <= 0.0 && wasOver > 0.0 ? mix(was, deep, wasOver / (wasOver - over)) : over <= 0.0 ? 0.0 : deep;
          w2 += slide * deep * smoothstep(16.0, 11.0, dist);
        }
        vec2 crumble = (texture2D(uNoise, w2 * 1.9).ga - 0.5) * (give > 0.0 ? 0.05 : 0.02);
        vec2 at = w2 + crumble;
        mark = traces(at);
        if (give > 0.0 && dist < 60.0) {
          float e = max(uTraceFine.x, dist * 0.0022), h = relief(mark);
          vec2 g = vec2(relief(traces(at + vec2(e, 0.0))), relief(traces(at + vec2(0.0, e)))) - h;
          g = clamp(g * give / e, -1.6, 1.6) * smoothstep(60.0, 25.0, dist);
          gTilt = vec3(-g.x, 0.0, -g.y);
        }
      }
      int flags = int(vG.w + 0.5);
      bool gold = (flags & ${FLAG_YELLOW}) != 0;
      float scale = gold ? 1.5 : asphalt ? 5.0 : layer < 1.5 ? 4.8 : layer < 2.5 ? 2.6 : layer < 3.5 ? 6.0 : layer > 6.5 ? 2.6 : 9.0;
      vec4 lowN = texture2D(uNoise, w2 / ${PUDDLE.broad}.0);
      vec4 g0 = vec4(0.0);
      gGrain = vec2(0.0); gCavity = gSun = 1.0;
      gPaint = 0.0; gPuddle = 0.0; gDamp = 0.0; gSnow = 0.0;
      if (gWater) {
        vec2 a = texture(uGD, vec3(w2 / 23.0 + uTime * vec2(0.011, 0.006), 6.0)).rg;
        vec2 c = texture(uGD, vec3(w2 / 9.0 - uTime * vec2(0.014, 0.019), 6.0)).rg;
        gDetail = vec4((a + c) * 0.5, 0.05, 0.0);
        diffuseColor.rgb = mix(vec3(0.012, 0.045, 0.06), vec3(0.02, 0.10, 0.13), 1.0 - uNight);
        if (vG.y > 0.5) diffuseColor.rgb = vec3(0.05, 0.42, 0.52);
      } else {
        vec3 uvw = vec3(w2 / scale, layer);
        // Depth of the joints between the stones, in metres.
        float joint = asphalt ? 0.0 : layer < 1.5 ? 0.011 : layer < 2.5 ? 0.024 : layer > 6.5 ? 0.009 : 0.0;
        float away = length(vCityPos - cameraPosition), close = smoothstep(16.0, 9.0, away) * (1.0 - uSnow);
        #if BUMPS > 1
        // Only where it is needed: asking for a picture with given steps costs phones twice as much.
        vec2 gx = dFdx(uvw.xy), gy = dFdy(uvw.xy);
        bool deep = up.y > 0.6 && joint > 0.0 && close > 0.0;
        if (deep) {
          // Follow the view ray down between the stones; where it lands is found from the last two heights, so that it moves smoothly.
          vec3 eye = (cameraPosition - vCityPos) / away;
          vec2 run = -(eye.xz - up.xz * dot(eye, up)) / max(dot(eye, up), 0.2) * joint * close / scale;
          float at = 0.0, over = 1.0 - textureGrad(uGD, uvw, gx, gy).a, wasOver = over;
          for (int i = 1; i <= 7 && over > 0.0; i++) {
            wasOver = over;
            at = float(i) / 7.0;
            over = 1.0 - textureGrad(uGD, vec3(uvw.xy + run * at, layer), gx, gy).a - at;
          }
          if (at > 0.0) at -= -over / max(wasOver - over, 0.001) / 7.0;
          uvw.xy += run * at;
        }
        if (deep) {
          g0 = textureGrad(uGA, uvw, gx, gy);
          gDetail = textureGrad(uGD, uvw, gx, gy);
        } else
        #endif
        {
          g0 = texture(uGA, uvw);
          gDetail = texture(uGD, uvw);
        }
        #if BUMPS > 1
        if (deep && uNight < 0.9) {
          // A stone next to this spot can stand between it and the sun.
          vec2 out_ = uSunDir.xz / max(uSunDir.y, 0.12) * joint / scale;
          float over = max(textureGrad(uGD, vec3(uvw.xy + out_ * 0.3, layer), gx, gy).a - 0.3, textureGrad(uGD, vec3(uvw.xy + out_ * 0.7, layer), gx, gy).a - 0.7) - gDetail.a;
          gSun = 1.0 - 0.85 * smoothstep(0.0, 0.25, over) * close;
        }
        #endif
        if (joint > 0.0) gCavity = mix(1.0, 0.45 + 0.55 * smoothstep(0.0, 0.7, gDetail.a), 1.0 - uSnow);
        // The grain: stones in the asphalt, pores, blades, grains.
        // Past 70 m it is smaller than a pixel.
        float fine = clamp(14.0 / away, 0.0, 1.0) * smoothstep(70.0, 45.0, away);
        vec2 kind = asphalt ? vec2(${MICRO.asphalt}.0, ${MICRO_SIZE.asphalt.toFixed(2)}) : layer > 2.5 && layer < 3.5 ? vec2(${MICRO.grass}.0, ${MICRO_SIZE.grass.toFixed(2)})
          : layer > 3.5 && layer < 4.5 ? vec2(${MICRO.sand}.0, ${MICRO_SIZE.sand.toFixed(2)}) : vec2(${MICRO.concrete}.0, ${MICRO_SIZE.concrete.toFixed(2)});
        vec4 grain = micro(w2, kind.x, kind.y);
        gGrain = grain.xy * fine * (1.0 - uSnow);
        vec3 col = g0.rgb;
        if (asphalt) {
          // Grey and brownish stones, polished clean in the wheel tracks, in black binder.
          col *= mix(1.0, 0.42 + 1.05 * grain.w * (0.55 + 0.45 * grain.z), 0.25 + 0.6 * fine);
          col *= 1.0 + vec3(0.07, 0.0, -0.08) * (fract(grain.w * 7.0) - 0.5) * fine;
          if (vG.y > 0.0) {
            float lane = abs(mod(abs(vR.x), 3.3) - 1.65);
            float track = smoothstep(0.42, 0.12, abs(lane - 0.76)) * smoothstep(0.2, 0.6, lowN.b + 0.15);
            gDetail.b -= 0.16 * track;
            gGrain *= 1.0 - 0.3 * track;
            // What drips from engines ends up between the tracks.
            col *= 1.0 - 0.16 * smoothstep(0.4, 0.1, lane) * lowN.g;
          }
          gCavity = mix(1.0, 0.6 + 0.4 * smoothstep(0.1, 0.6, grain.z), fine);
        } else if (layer > 2.5 && layer < 3.5) {
          col *= mix(1.0, 0.45 + 1.35 * grain.w * (0.5 + 0.6 * grain.z), fine);
          gCavity = mix(1.0, 0.6 + 0.4 * grain.z, fine);
        } else col *= 1.0 + (grain.w - 0.5) * 0.34 * fine;
        // A second, larger sample breaks up the repetition.
        col *= 0.72 + 0.56 * texture(uGA, vec3(w2 / (scale * 7.3), layer)).a;
        if (layer > 0.5 && layer < 1.5) col *= uWalk;
        if (layer > 0.5 && layer < 1.5 && vG.y > 0.0) {
          float curb = 1.0 - smoothstep(0.26, 0.30, abs(vR.x) - vG.y);
          col = mix(col, vG.z > 0.5 ? vec3(0.62, 0.42, 0.05) * (0.8 + 0.4 * g0.a) : vec3(0.40, 0.39, 0.37), curb);
        }
        if (gold) col *= mix(vec3(1.06, 0.86, 0.47), vec3(0.98, 0.79, 0.44), lowN.b);
        else if (layer > 1.5 && layer < 2.5 && (flags & ${FLAG_GRANITE}) != 0) col *= vec3(0.72, 0.78, 0.90);
        if (layer > 6.5 && !gold) {
          // Red pavers between bands of grey-brown ones, set off by a dark row.
          float edge = vG.y > 0.0 ? abs(vR.x) - vG.y : -9.0, soft = fwidth(vR.x) + 0.01;
          float red = step(0.5, vG.z) * smoothstep(soft, -soft, edge);
          col *= mix(vec3(0.80, 0.75, 0.68), vec3(0.92, 0.49, 0.40), red);
          col *= 1.0 - 0.35 * step(0.5, vG.z) * smoothstep(0.12 + soft, 0.12 - soft, abs(edge));
        }
        if ((flags & ${FLAG_STEPS}) != 0) {
          // Each tread ends in a light edge above a dark riser.
          float t = fract(vR.y / 0.38);
          float far = clamp(fwidth(vR.y) * 2.5, 0.0, 1.0);
          col *= mix(0.45 + 0.75 * smoothstep(0.0, 0.3, t), 0.95, far);
        } else if (asphalt || layer < 2.5 || gold) {
          vec2 m = clamp(markings(), 0.0, 1.0);
          float wear = smoothstep(0.18, 0.5, g0.a * 0.6 + lowN.g * 0.5);
          m *= 0.45 + 0.5 * wear;
          // Paint goes first from the tops of the stones.
          if (asphalt) m *= 1.0 - 0.55 * smoothstep(0.55, 0.95, grain.z) * fine * (1.1 - wear);
          col = mix(col, vec3(0.72, 0.72, 0.69), m.x);
          col = mix(col, uCenterLine * 0.8, m.y);
          gPaint = max(m.x, m.y);
          if (vRank > 8.5) {
            // Two-way cycle track: green with white edges and a broken yellow line.
            float edge = stripe(abs(vR.x) - 1.34, 0.06), mid = stripe(vR.x, 0.05) * step(fract(vR.y / 3.6), 0.4);
            col = mix(mix(col * vec3(0.55, 1.15, 0.72), vec3(0.075, 0.16, 0.10), 0.7), vec3(0.72, 0.72, 0.69), edge * 0.8);
            col = mix(col, uCenterLine * 0.8, mid);
          }
          // Tyre-polished wheel tracks and darker patches of repaired road.
          col *= 0.86 + 0.28 * lowN.b;
        }
        if ((flags & ${FLAG_TRAM}) != 0) {
          // Rails 1.009 m apart, one track each way, polished by the wheels.
          float track = vG.z < 0.0 ? abs(vR.x) : abs(abs(vR.x) - 1.55);
          float rail = stripe(track - 0.5045, 0.035), groove = stripe(track - 0.455, 0.022);
          col = mix(col, vec3(0.42, 0.42, 0.43), rail);
          col = mix(col, vec3(0.05), groove);
          gDetail.b = mix(gDetail.b, 0.3, rail);
        }
        vec2 baked = texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).rg;
        col *= 1.0 - 0.6 * baked.g;
        // Water collects in the low spots of the noise and along the kerb.
        float gutter = asphalt ? smoothstep(${PUDDLE.kerbWidth.toFixed(1)}, 0.0, vG.y - abs(vR.x)) * step(0.1, vG.y) * ${PUDDLE.kerb} : 0.0;
        float take = asphalt ? 1.0 : layer < 2.5 ? 0.75 : layer > 4.5 ? 0.6 : 0.0;
        gPuddle = smoothstep(${PUDDLE.lo}, ${PUDDLE.hi}, lowN.r * 0.75 + texture2D(uNoise, w2 / ${PUDDLE.fine}.0).g * 0.25 + gutter) * uWet * take * smoothstep(${PUDDLE.steep}, ${PUDDLE.flat}, up.y);
        bool loose = layer > 2.5 && layer < 4.5;
        gDamp = uWet * (loose ? 0.5 : 1.0);
        if (!loose && uSnow < 0.5) {
          // A tyre squeezes the film off the road, which stays duller until the water closes again.
          float squeezed = mark.b * (0.75 + 0.5 * g0.a);
          gDamp *= 1.0 - 0.62 * min(squeezed, 1.0);
          gPuddle *= 1.0 - 0.7 * mark.b;
          // On a dry road it leaves water behind instead, first in the pores between the stones.
          gDamp = max(gDamp, smoothstep(0.0, 0.5, mark.a * 1.35 - (1.0 - g0.a) * 0.45));
          if (uWet < 0.5) gPuddle = max(gPuddle, smoothstep(0.5, 0.9, mark.a + (lowN.g - 0.5) * 0.5) * smoothstep(0.98, 0.999, up.y) * 0.85);
        }
        // Dirt that fell off the tread.
        float dirt = loose || uSnow > 0.5 ? 0.0 : smoothstep(0.1, 0.75, mark.g * 1.3 - g0.a * 0.45);
        col = mix(col, vec3(0.30, 0.235, 0.16) * (0.8 + 0.4 * g0.a), dirt * 0.85);
        gPaint *= 1.0 - dirt;
        if (uSnow > 0.5) {
          float left = 1.0, slush = 0.0;
          vec4 n = texture2D(uNoise, w2 / 2.3), f = texture2D(uNoise, w2 * 1.7);
          bool lanes = (asphalt || (layer > 1.5 && layer < 2.5)) && vG.y > 0.0;
          if (lanes) left = laneSnow(vR.x, vR.y, vG.y - abs(vR.x), w2);
          else if (asphalt) left = 0.32 + 0.5 * n.g;
          else if (layer < 1.5) left = 1.0 - 0.45 * smoothstep(0.52, 0.72, lowN.b + (n.g - 0.5) * 0.3);
          float untouched = left;
          // A fresh rut packs what is there; what it pushed aside lies on top.
          left = left * (1.0 - 0.72 * mark.r) + mark.g * 0.35 * (1.0 - mark.r);
          float cover = smoothstep(0.02, 0.36, left + (f.a - 0.5) * 0.2) * smoothstep(0.35, 0.7, up.y);
          float packed = max(mark.r, smoothstep(0.95, 0.35, untouched));
          slush = lanes || asphalt ? smoothstep(0.62, 0.15, left) : 0.0;
          // Fresh snow is nearly white; packed it turns grey and dense; slush is soaked with road water.
          vec3 snow = vec3(0.80, 0.84, 0.90) * (0.93 + 0.12 * lowN.g + 0.07 * (f.g - 0.5));
          snow = mix(snow, vec3(0.60, 0.65, 0.72) * (0.85 + 0.3 * f.a), packed * 0.62);
          snow = mix(snow, vec3(0.27, 0.265, 0.26) * (0.75 + 0.5 * f.a), slush * 0.8);
          // Walls of a rut shade its floor, and light seeps through them bluish.
          snow *= mix(vec3(1.0), vec3(0.62, 0.70, 0.82), mark.r * 0.5 * smoothstep(1.4, 0.3, length(gTilt)) * 0.5 + min(length(gTilt), 1.0) * 0.22);
          gSnow = uSnow * cover;
          gDamp = max(gDamp, lanes || asphalt ? 0.85 : 0.4);
          gPuddle = max(gPuddle * 0.0, slush * (1.0 - cover) * smoothstep(0.55, 0.75, n.b) * 0.7);
          col *= mix(1.0, 0.5, gDamp);
          col = mix(col, snow * (1.0 - 0.3 * baked.g), gSnow);
          gDamp = mix(gDamp, slush * 0.55, gSnow);
          gPuddle *= 1.0 - gSnow; gPaint *= 1.0 - gSnow;
          gDetail.rg = mix(gDetail.rg, vec2(0.5), gSnow * 0.93);
          gDetail.b = mix(gDetail.b, mix(0.92, 0.6, max(packed * 0.6, slush)), gSnow);
          // Its own unevenness, from drifts down to crumbs, and the step at the edge of what is left.
          float lump = left * 0.055 + (n.g * 0.012 + f.a * 0.006 * (0.5 + packed)) * cover;
          float far = clamp(length(vCityPos - cameraPosition) / 45.0, 0.0, 1.0);
          vec3 sx = dFdx(vCityPos), sy = dFdy(vCityPos), r1 = cross(sy, up), r2 = cross(up, sx);
          float det = dot(sx, r1);
          gTilt -= clamp(sign(det) * (dFdx(lump) * r1 + dFdy(lump) * r2) / max(abs(det), 1e-7), -0.8, 0.8) * (1.0 - far) * gSnow;
        } else {
          if (give > 0.0) {
            // Pressed sand shows its darker, moister inside; torn turf shows the soil.
            bool sand = layer > 3.5;
            float torn = sand ? mark.r : smoothstep(0.25, 0.75, mark.r * (0.7 + 0.7 * g0.a));
            col = mix(col, sand ? col * vec3(0.70, 0.66, 0.60) : mix(vec3(0.17, 0.125, 0.08), vec3(0.09, 0.066, 0.044), uWet), torn * (sand ? 0.75 : 0.85));
            col *= 1.0 + 0.16 * mark.g * (1.0 - mark.r);
            // Ground hidden from most of the sky by the walls around it.
            col *= 1.0 - 0.28 * mark.r;
            gDetail.rg = mix(gDetail.rg, vec2(0.5), mark.r * 0.7);
          }
          col *= mix(1.0, 0.55, gDamp);
        }
        // Water and snow fill the gaps.
        float filled = max(gPuddle, gSnow);
        gCavity = mix(gCavity, 1.0, filled); gSun = mix(gSun, 1.0, filled);
        gDetail.b = mix(gDetail.b, 0.5, gPaint * 0.7);
        diffuseColor.rgb = col;
      }`,
    roughness: 'roughnessFactor = mix(gDetail.b, vG.x > 2.5 && vG.x < 4.5 ? 0.7 : 0.34 + 0.18 * gDetail.b, gDamp); roughnessFactor = mix(roughnessFactor, 0.045, gPuddle); if (gWater) roughnessFactor = 0.12;',
    metalness: 'metalnessFactor = 0.0;',
    occlusion: 'gCavity',
    sunlit: 'gSun',
    snow: '0.0', // laid in the colour step, where the lanes are known
    normal: /* glsl */ `
      vec2 bump = (gDetail.rg - 0.5) * 2.0 + gGrain * (1.0 - 0.6 * gDamp);
      bump *= gWater ? 0.28 : mix(1.0, 0.04, gPuddle) * (1.0 - gPaint * 0.5);
      // Rings from the rain.
      float range = length(vViewPosition);
      if (uWet > 0.6 && gPuddle > 0.02 && range < 30.0) bump += rainRings(w2) * 0.075 * gPuddle * smoothstep(30.0, 12.0, range);
      // Waves the wheels and falling water have made.
      if (uWaveAt.w > 0.0 && !gWater) {
        vec2 o = abs(vCityPos.xz - uWaveAt.xy) / uWaveAt.z;
        float seen = smoothstep(0.49, 0.4, max(o.x, o.y));
        if (seen > 0.0) {
          vec2 q = vCityPos.xz / uWaveAt.z, e = vec2(1.0 / 256.0, 0.0);
          vec2 g = vec2(textureLod(uWave, q + e.xy, 0.0).r - textureLod(uWave, q - e.xy, 0.0).r, textureLod(uWave, q + e.yx, 0.0).r - textureLod(uWave, q - e.yx, 0.0).r) / (2.0 * uWaveAt.z / 256.0);
          bump -= clamp(g * 1.6, -0.45, 0.45) * seen * smoothstep(0.02, 0.4, gPuddle);
        }
      }
      float fadeN = clamp(60.0 / length(vViewPosition), 0.15, 1.0);
      vec3 worldN = up.y < 0.4 ? up : normalize(up + vec3(bump.x * fadeN, 0.0, bump.y * fadeN) + gTilt);
      normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);`,
    output: /* glsl */ `
      if (uReflectOn > 0.5 && (gWater || gDamp > 0.05)) {
        vec4 rp = uReflectMatrix * vec4(vCityPos, 1.0);
        vec2 ruv = rp.xy / rp.w + (worldN - up).xz * (gWater ? vec2(0.35, 0.5) : vec2(0.10, 0.16));
        float cosV = max(dot(normalize(cameraPosition - vCityPos), vec3(0.0, 1.0, 0.0)), 0.0);
        float fres = 0.03 + 0.97 * pow(1.0 - cosV, 4.0);
        float rough = gWater ? 0.8 : mix(3.4, 0.0, gPuddle);
        // Wet asphalt smears lights towards the viewer: average along the screen's vertical.
        vec3 refl = vec3(0.0);
        float spread = gWater ? 0.012 : mix(0.055, 0.0, gPuddle);
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(0.0, (float(i) - 1.5) * spread);
          refl += textureLod(uReflect, clamp(ruv + o, 0.002, 0.998), rough).rgb;
        }
        refl *= 0.25;
        float k = gWater ? 0.12 + 0.88 * fres : gDamp * mix(0.10 + 0.42 * fres, 0.34 + 0.62 * fres, gPuddle) * (1.0 - gPaint * 0.35) * (vG.x > 2.5 && vG.x < 4.5 ? 0.2 : 1.0); // blades and grains break the mirror up
        // Only ground close to the mirror's own plane can use its image.
        k *= smoothstep(0.7, 0.15, abs(dot(vCityPos, uMirror.xyz) + uMirror.w));
        outgoingLight = outgoingLight * (1.0 - k * 0.75) + min(refl, vec3(12.0)) * k;
      }`,
  });
  const group = new THREE.Group();
  group.name = 'ground';
  const mats = Object.values(RANK).map(surface);
  const disposables: { dispose(): void }[] = [...mats];
  const v = new THREE.Vector3();
  for (const [key, all] of b.chunks) for (const [rank, idx] of byRank(all, b.g).entries()) {
    if (!idx.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', position);
    geo.setAttribute('normal', normal);
    geo.setAttribute('aG', aG);
    geo.setAttribute('aR', aR);
    geo.setIndex(idx);
    const box = new THREE.Box3();
    for (const i of idx) box.expandByPoint(v.fromBufferAttribute(position, i));
    geo.boundingBox = box;
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(geo, mats[rank]);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = !key.startsWith('2000,');
    // After buildings and cars, so that hidden road is never shaded. Top surfaces first, for the same reason.
    mesh.renderOrder = 1 + (mats.length - rank) * 0.01;
    group.add(mesh);
    disposables.push(geo);
  }
  return { group, disposables };
}
