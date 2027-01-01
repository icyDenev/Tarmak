import { pixelSize } from '../engine/pixelSize';
import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import type { PlanarReflection } from '../engine/reflection';
import { traceUniforms } from '../engine/traces';
import type { HeightGrid } from './terrain';
import { CEILING, DECK_EDGE } from './decks';
import { cutOut, offsetSides, outlineOf, type Outline } from './outline';
import { pointInArea, type Area, type CityMap } from './osmLoader';
import { PUDDLE } from './puddles';
import type { GraphEdge, RoadGraph } from './roadGraph';
import { MICRO, MICRO_SIZE } from './micro';
import { GROUND, type SurfaceSet } from './textures';

export const sidewalkWidth = (kind: string, rural = false) => (rural ? (kind === 'm' || kind === 'p' ? 1.2 : 0.7) : kind === 'm' ? 1.2 : kind === 'p' || kind === 's' ? 3.2 : 2.3);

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

const FLAG_CROSSING = 1;
const FLAG_PARKING = 2;
const FLAG_EDGE = 4;
const FLAG_STEPS = 8;
const FLAG_YELLOW = 16;
/** Grey granite instead of sandy cobbles. */
const FLAG_GRANITE = 32;
const FLAG_TRAM = 64;
/** Open land, whose `vR.x` says how built-up it is. */
const FLAG_WILD = 128;
/** Under the roof of a tunnel: lit by its own lamps, and neither rain nor snow gets in. */
const FLAG_ROOF = 256;
/** What grows on the grass layer: 0 is a lawn, and from CROP on it is a field. */
const WOOD = 1, SCRUB = 2, ORCHARD = 3, CROP = 4;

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

const face = { x: 0, z: 0 };

class GroundBuilder {
  pos: number[] = [];
  nor: number[] = [];
  /** The flat face a corner belongs to; the normal is rounded over neighbouring faces. */
  face: number[] = [];
  /** layer + 8 * rank, half width, lanes (negative when one-way), flags */
  g: number[] = [];
  /** across, along, distance past the junction at the start, same at the end */
  r: number[] = [];
  /** Triangles that are always drawn. */
  always: number[] = [];
  /** Triangles by square of the city, so that squares out of view are skipped. */
  chunks = new Map<string, number[]>();
  private seen = new Map<string, number>();
  private slope = { x: 0, z: 0 };

  /** `edge` is written as the half-width of plain areas: -1 marks the coarse ground of far tiles. */
  /** Cuttings, as four corners each: here the land and everything on it is left out. */
  private holes = new Map<string, number[][]>();
  /** Cells with a road below the ground, where nothing may hang down. */
  private hollow = new Set<string>();

  constructor(private grid: HeightGrid, private chunk = CHUNK, readonly edge = 0, private box?: readonly number[]) {}
  private cell(v: number, o: number) {
    return Math.floor((v - o) / this.grid.step);
  }
  hole(quad: number[], open = true) {
    const { x0, z0 } = this.grid;
    const xs = quad.filter((_, i) => !(i % 2)), zs = quad.filter((_, i) => i % 2);
    for (let i = this.cell(Math.min(...xs), x0); i <= this.cell(Math.max(...xs), x0); i++)
      for (let j = this.cell(Math.min(...zs), z0); j <= this.cell(Math.max(...zs), z0); j++) {
        this.hollow.add(`${i},${j}`);
        if (open) this.holes.set(`${i},${j}`, [...(this.holes.get(`${i},${j}`) ?? []), quad]);
      }
  }
  /** What the cuttings leave of a piece that lies within one cell of the grid. */
  private spare(s: Corner[]): Corner[][] {
    if (!this.holes.size) return [s];
    const mid = (k: number) => s.reduce((sum, c) => sum + c[k], 0) / s.length;
    let out = [s];
    for (const q of this.holes.get(`${this.cell(mid(0), this.grid.x0)},${this.cell(mid(1), this.grid.z0)}`) ?? []) out = out.flatMap((c) => cutOut(c, q));
    return out;
  }
  y(x: number, z: number) {
    return this.grid.at(x, z);
  }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, g: number[], r: number[], fx = nx, fy = ny, fz = nz) {
    this.pos.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    this.nor.push((nx / l) * 127, (ny / l) * 127, (nz / l) * 127, 0);
    const m = Math.hypot(fx, fy, fz) || 1;
    this.face.push(Math.round((fx / m) * 32767), Math.round((fy / m) * 32767), Math.round((fz / m) * 32767), 0);
    this.g.push(...g);
    this.r.push(...r);
    return this.pos.length / 3 - 1;
  }
  private draped(c: Corner, g: number[], fx: number, fz: number) {
    const key = `${Math.round(fx * 16000)},${Math.round(fz * 16000)},${Math.round(c[0] * 200)},${Math.round(c[1] * 200)},${Math.round(c[2] * 50)},${Math.round(c[3] * 20)}`;
    let id = this.seen.get(key);
    if (id === undefined) {
      this.grid.slope(c[0], c[1], this.slope);
      id = this.vert(c[0], this.y(c[0], c[1]), c[1], -this.slope.x, 1, -this.slope.z, g, [c[2], c[3], c[4], c[5]], -fx, 1, -fz);
      this.seen.set(key, id);
    }
    return id;
  }
  bucket(x: number, z: number) {
    // What sticks out over the edge of a tile stays with the square beside it, or it would be a mesh of its own.
    const part = (v: number, from: number, to: number) => Math.min(Math.max(0, Math.floor((v - from) / this.chunk)), Math.max(0, Math.ceil((to - from) / this.chunk) - 1));
    const b = this.box, k = b ? `${part(x, b[0], b[2])},${part(z, b[1], b[3])}` : `${Math.floor(x / this.chunk)},${Math.floor(z / this.chunk)}`;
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
    const { x0, z0, step } = this.grid;
    const u = (p: Corner) => (p[0] - x0) / step;
    const w = (p: Corner) => (p[1] - z0) / step;
    const flip = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0;
    for (const p of slice(flip ? [a, c, b] : [a, b, c], u))
      for (const q of slice(p, w))
        for (const whole of slice(q, (v) => u(v) - w(v))) for (const s of this.spare(whole)) {
          // Only stacked surfaces need to know their face exactly; the land at the bottom keeps its corners shared.
          if (g[0] >= 8) this.grid.facet(s.reduce((n, v) => n + v[0], 0) / s.length, s.reduce((n, v) => n + v[1], 0) / s.length, face);
          else face.x = face.z = 0;
          const ids = s.map((v) => this.draped(v, g, face.x, face.z));
          const out = this.bucket(s[0][0], s[0][1]);
          for (let i = 1; i < ids.length - 1; i++) if (ids[0] !== ids[i] && ids[i] !== ids[i + 1] && ids[i + 1] !== ids[0]) out.push(ids[0], ids[i], ids[i + 1]);
        }
  }
  area(a: Area, layer: number, rank: number, tint = 0, flags = 0) {
    const pts: Corner[] = [];
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1], 99, 0, -1, -1]);
    this.begin();
    for (const [i, j, k] of triangulate(a.rings)) this.tri(pts[i], pts[j], pts[k], [layer + 8 * rank, this.edge, tint, flags]);
  }
  disc(x: number, z: number, radius: number, layer: number, rank: number, tint = 0, flags = 0) {
    const n = this.grid.step > 8 && this.box ? 9 : 14;
    const rim = Array.from({ length: n }, (_, i): Corner => [x + Math.cos((i / n) * 6.28319) * radius, z + Math.sin((i / n) * 6.28319) * radius, 99, 0, -1, -1]);
    this.begin();
    for (let i = 0; i < n; i++) this.tri([x, z, 99, 0, -1, -1], rim[i], rim[(i + 1) % n], [layer + 8 * rank, 0, tint, flags]);
  }
  ribbon(e: Pick<Outline, 'pts' | 'cum' | 'len'> & Partial<Outline>, w: number, g: number[], startCut: number, endCut: number) {
    // A road that narrows takes its pavement along.
    const own = e.hw && Math.max(...e.hw);
    const side = offsetSides(e.pts, own ? e.hw!.map((h) => Math.max(0.5, h + w - own)) : w, e.d0, e.d1);
    this.begin();
    let prev: [Corner, Corner] | null = null;
    for (let i = 0; i < e.cum.length; i++) {
      const s = e.cum[i];
      // The lines on a carriageway keep their place while it narrows.
      const across = own === w ? e.hw![i] : w;
      const l: Corner = [side[i * 4], side[i * 4 + 1], -across, s, s - startCut, e.len - s - endCut];
      const r: Corner = [side[i * 4 + 2], side[i * 4 + 3], across, s, s - startCut, e.len - s - endCut];
      if (prev) {
        this.tri(prev[0], l, r, g);
        this.tri(prev[0], r, prev[1], g);
      }
      prev = [l, r];
    }
  }
  /** Flat polygon at one height; not cut, not draped. */
  level(a: Area, y: number, layer: number, bucket: number[] | null = null, swim = false) {
    const base = this.pos.length / 3;
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) this.vert(r[i], y, r[i + 1], 0, 1, 0, [layer, swim ? 1 : 0, 0, 0], [99, 0, -1, -1]);
    const out = bucket ?? this.always; // the default square is always drawn, for water that reaches past the horizon
    const p = this.pos;
    for (const t of triangulate(a.rings)) {
      const [i, j, k] = t.map((v) => (base + v) * 3);
      const up = (p[j + 2] - p[i + 2]) * (p[k] - p[i]) - (p[j] - p[i]) * (p[k + 2] - p[i + 2]) > 0;
      out.push(i / 3, (up ? j : k) / 3, (up ? k : j) / 3);
    }
  }
  /** Upright quad, seen from both sides, or only from the one that `faces` names. */
  wall(x0: number, z0: number, x1: number, z1: number, top0: number, top1: number, foot0: number, foot1: number, layer: number, flags = 0, ends = [[99, 0, -1, -1], [99, 0, -1, -1]], rise = 0, faces = [1, -1]) {
    const out = this.bucket((x0 + x1) / 2, (z0 + z1) / 2);
    for (const s of faces) {
      const [nx, nz] = [-(z1 - z0) * s, (x1 - x0) * s];
      const g = [layer + 8 * (DRY_RANK + 1), 0, 0, flags];
      // With `rise` the shader can tell how high up the wall it is.
      const [r, q] = ends, [rt, qt] = ends.map((c) => [c[0] + rise, ...c.slice(1)]);
      const a = this.vert(x0, foot0, z0, nx, 0, nz, g, r);
      this.vert(x1, foot1, z1, nx, 0, nz, g, q);
      this.vert(x1, top1, z1, nx, 0, nz, g, qt);
      this.vert(x0, top0, z0, nx, 0, nz, g, rt);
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
      for (const [x0, z0, x1, z1] of [[ax, az, cx, cz], [bx, bz, dx, dz]]) this.wall(x0, z0, x1, z1, t0, t1, this.y(x0, z0) - 0.3, this.y(x1, z1) - 0.3, layer);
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
        id = this.vert(x, rim ? this.y(x, z) : v[k], z, -this.slope.x, 1, -this.slope.z, [GROUND.concrete, 0, 0, 0], [99, 0, -1, -1]);
        ids.set(k, id);
      }
      return id;
    };
    const out = this.always;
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
        this.wall(ax, az, bx, bz, this.y(ax, az), this.y(bx, bz), this.y(ax, az) - 8, this.y(bx, bz) - 8, GROUND.concrete);
      }
  }
  /** Bare land over a tile, grass in the country and paved in town. `built` tells how built-up a point is; beyond the map `sea` lays water. */
  land([x0, z0, x1, z1]: readonly number[], built: (x: number, z: number) => number, sea: ((x: number, z: number) => boolean) | null) {
    const { step } = this.grid;
    const n = Math.round((x1 - x0) / step), rows = Math.round((z1 - z0) / step);
    const g = [GROUND.grass, this.edge, 0, FLAG_WILD];
    const first = this.pos.length / 3;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= n; i++) {
        const x = x0 + i * step, z = z0 + j * step;
        this.grid.slope(x, z, this.slope);
        this.vert(x, this.y(x, z), z, -this.slope.x, 1, -this.slope.z, g, [built(x, z), 0, -1, -1]);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const x = x0 + (i + 0.5) * step, z = z0 + (j + 0.5) * step;
        if (sea?.(x, z)) continue;
        if (this.holes.has(`${this.cell(x, this.grid.x0)},${this.cell(z, this.grid.z0)}`)) {
          const [ax, az] = [x - step / 2, z - step / 2];
          const p = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]): Corner => [ax + a * step, az + b * step, built(ax + a * step, az + b * step), 0, -1, -1]);
          this.begin();
          this.tri(p[0], p[1], p[2], g);
          this.tri(p[0], p[2], p[3], g);
          continue;
        }
        const a = first + j * (n + 1) + i;
        this.bucket(x, z).push(a, a + n + 1, a + n + 2, a, a + n + 2, a + 1);
      }
    // Where the fine ground of one tile meets the coarse ground of the next, a curtain hides the gap.
    // Whoever can look into the gap sees the higher side of it from outside.
    const curtain = (ax: number, az: number, bx: number, bz: number, out: number) => {
      const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
      if ([-0.1, 0.1].some((d) => this.hollow.has(`${this.cell(x + d, this.grid.x0)},${this.cell(z + d, this.grid.z0)}`))) return;
      if (!sea?.(x, z)) this.wall(ax, az, bx, bz, this.y(ax, az), this.y(bx, bz), this.y(ax, az) - 5, this.y(bx, bz) - 5, GROUND.grass, 0, undefined, 0, [out]);
    };
    for (let i = 0; i < n; i++) for (const z of [z0, z1]) curtain(x0 + i * step, z, x0 + (i + 1) * step, z, z === z0 ? -1 : 1);
    for (let j = 0; j < rows; j++) for (const x of [x0, x1]) curtain(x, z0 + j * step, x, z0 + (j + 1) * step, x === x0 ? 1 : -1);
    if (sea) for (let x = x0; x < x1; x += 64) for (let z = z0; z < z1; z += 64) if (sea(x + 32, z + 32)) this.level({ rings: [[x, z, x + 64, z, x + 64, z + 64, x, z + 64]] }, 0, GROUND.water, this.bucket(x, z));
  }
  /** A flat four-sided piece at any height. Corners run round it, seen from the side it faces. */
  quad(p: number[][], n: number[], g: number[], r: number[][]) {
    const a = this.vert(p[0][0], p[0][1], p[0][2], n[0], n[1], n[2], g, r[0]);
    for (let i = 1; i < 4; i++) this.vert(p[i][0], p[i][1], p[i][2], n[0], n[1], n[2], g, r[i % r.length]);
    this.bucket(p[0][0], p[0][2]).push(a, a + 1, a + 2, a, a + 2, a + 3);
  }
  /** A piece at any height that others may cover in part. Corners are x, z, across, along, to both ends, y. */
  private slab(corners: number[][], up: number[], g: number[], others: number[][]) {
    let left = [corners];
    for (const q of others) left = left.flatMap((c) => cutOut(c, q));
    for (const c of left) {
      const ids = c.map((v) => this.vert(v[0], v[6], v[1], up[0], up[1], up[2], g, v.slice(2, 6)));
      const out = this.bucket(c[0][0], c[0][1]);
      for (let i = 1; i + 1 < ids.length; i++) out.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  /** A road above or below the ground: carriageway, kerbs, parapets or walls, its thickness and what carries it. */
  deck(e: Outline, top: number[], bottom: Bottom[], sides: DeckSide[], under: { sunk: boolean; covered: boolean; portals: Portal[] }, beside: { all: number[][]; above: number[][] }) {
    const out = e.hw.map((w) => w + DECK_EDGE);
    const [lane, rim] = [offsetSides(e.pts, e.hw, e.d0, e.d1), offsetSides(e.pts, out, e.d0, e.d1)];
    const plain = [[99, 0, -1, -1]];
    const kerb = [GROUND.sidewalk + 8 * RANK.sidewalk, 0, 0, under.covered ? FLAG_ROOF : 0], ceiling = [GROUND.concrete + 8 * RANK.path, 0, 0, FLAG_ROOF], concrete = [GROUND.concrete + 8 * RANK.path, 0, 0, 0];
    const ys = e.ys!;
    for (let i = 0; i + 1 < ys.length; i++) {
      const [a, b, k, l] = [ys[i], ys[i + 1], i * 4, i * 4 + 4];
      const run = e.cum[i + 1] - e.cum[i] || 1, rise = (b - a) / run;
      const [dx, dz] = [(e.pts[i * 2 + 2] - e.pts[i * 2]) / run, (e.pts[i * 2 + 3] - e.pts[i * 2 + 1]) / run];
      const up = [-dx * rise, 1, -dz * rise];
      const lp = (s: number, q: number[], y: number, o: number) => [q[s + o], y, q[s + o + 1]];
      const at = (q: number[], s: number, o: number, across: number, end: boolean) => {
        const along = e.cum[end ? i + 1 : i];
        return [q[s + o], q[s + o + 1], across, along, along, e.len - along, end ? b : a];
      };
      this.slab([at(lane, k, 0, -e.hw[i], false), at(lane, k, 2, e.hw[i], false), at(lane, l, 2, e.hw[i + 1], true), at(lane, l, 0, -e.hw[i + 1], true)], up, top, beside.above);
      this.slab([at(rim, k, 0, 99, false), at(lane, k, 0, 99, false), at(lane, l, 0, 99, true), at(rim, l, 0, 99, true)], up, kerb, beside.all);
      this.slab([at(lane, k, 2, 99, false), at(rim, k, 2, 99, false), at(rim, l, 2, 99, true), at(lane, l, 2, 99, true)], up, kerb, beside.all);
      if (!under.sunk) this.quad([lp(k, rim, a - DECK, 2), lp(k, rim, a - DECK, 0), lp(l, rim, b - DECK, 0), lp(l, rim, b - DECK, 2)], [0, -1, 0], concrete, plain);
      else if (under.covered) this.quad([lp(k, rim, a + CEILING, 2), lp(k, rim, a + CEILING, 0), lp(l, rim, b + CEILING, 0), lp(l, rim, b + CEILING, 2)], [0, -1, 0], ceiling, [
        at(rim, k, 2, out[i], false), at(rim, k, 0, -out[i], false), at(rim, l, 0, -out[i + 1], true), at(rim, l, 2, out[i + 1], true)].map((c) => c.slice(2, 6)));
    }
    if (under.sunk) {
      for (const { x0, z0, x1, z1, y0, y1, rail, t0, t1, s0, s1, right } of sides) {
        if (!rail) continue;
        this.wall(x0, z0, x1, z1, t0!, t1!, y0 - 0.2, y1 - 0.2, GROUND.concrete, under.covered ? FLAG_ROOF : 0, [s0!, s1!].map((s) => [right ? 99 : 98, s, s, e.len - s]), 0.5);
        if (!under.covered) this.parapet(x0, z0, x1, z1, t0!, t1!);
      }
      for (const p of under.portals) {
        this.wall(p.x0, p.z0, p.x1, p.z1, p.top, p.top, p.foot, p.foot, GROUND.concrete);
        this.parapet(p.x0, p.z0, p.x1, p.z1, p.top, p.top);
      }
      return;
    }
    for (const s of sides) {
      const { x0, z0, x1, z1, y0, y1, nx, nz, rail } = s;
      const foot = (x: number, z: number, y: number) => (s.solid ? this.y(x, z) - 0.4 : y - DECK);
      const face = (h0: number, h1: number, l0: number, l1: number, off: number, side: number) => {
        const [ax, az, bx, bz] = [x0 - nx * off, z0 - nz * off, x1 - nx * off, z1 - nz * off];
        const q = [[ax, l0, az], [bx, l1, bz], [bx, h1, bz], [ax, h0, az]];
        // Left and right edges run the same way, so one of them is seen from the other side.
        if ((q[1][0] - q[0][0]) * nz - (q[1][2] - q[0][2]) * nx > 0 !== side < 0) q.reverse();
        this.quad(q, [nx * side, 0, nz * side], concrete, plain);
      };
      const h = rail ? KERB : 0;
      face(y0 + h, y1 + h, foot(x0, z0, y0), foot(x1, z1, y1), 0, 1);
      if (!rail) continue;
      face(y0 + h, y1 + h, y0 - 0.1, y1 - 0.1, 0.24, -1);
      const cap = [[x0, y0 + h, z0], [x1, y1 + h, z1], [x1 - nx * 0.24, y1 + h, z1 - nz * 0.24], [x0 - nx * 0.24, y0 + h, z0 - nz * 0.24]];
      if ((cap[1][2] - cap[0][2]) * (cap[2][0] - cap[0][0]) - (cap[1][0] - cap[0][0]) * (cap[2][2] - cap[0][2]) < 0) cap.reverse();
      this.quad(cap, [0, 1, 0], concrete, plain);
    }
    for (const { x, z, yaw, hl, hw: w, top: t, foot } of bottom) {
      const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
      const p = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [x + s * hl * f + c * w * r, z + c * hl * f - s * w * r]);
      for (let i = 0; i < 4; i++) {
        const [[ax, az], [bx, bz]] = [p[i], p[(i + 1) % 4]];
        this.wall(ax, az, bx, bz, t, t, foot, foot, GROUND.concrete);
      }
    }
  }
  /** A low wall round an opening in the ground. */
  private parapet(x0: number, z0: number, x1: number, z1: number, t0: number, t1: number) {
    const l = Math.hypot(x1 - x0, z1 - z0) || 1;
    const share = (x: number, z: number) => Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (z - z0) * (z1 - z0)) / (l * l)));
    this.fence([x0, z0, x1, z1], 0.3, (x, z) => t0 + (t1 - t0) * share(x, z) + PARAPET, GROUND.concrete);
  }
  private boxOf(list: number[]) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const i of list)
      for (let k = 0; k < 3; k++) {
        const v = this.pos[i * 3 + k];
        if (v < b[k]) b[k] = v;
        if (v > b[k + 3]) b[k + 3] = v;
      }
    return b;
  }
  arrays(): GroundArrays {
    const parts: GroundPart[] = [];
    // Top surfaces first, so that what they hide is never shaded.
    const add = (idx: number[], always: boolean) => parts.push({ always, index: new Uint32Array(byRank(idx, this.g).reverse().flat()), box: this.boxOf(idx) });
    for (const idx of this.chunks.values()) add(idx, false);
    if (this.always.length) add(this.always, true);
    return { position: new Float32Array(this.pos), normal: new Int8Array(this.nor), face: new Int16Array(this.face), aG: new Float32Array(this.g), aR: new Float32Array(this.r), parts };
  }
}

/** Thickness of a bridge deck, and height of the walls along it. */
/** Land that is this built-up has paving between the houses instead of grass. */
export const PAVED = 0.68;
export const DECK = 1.3, PARAPET = 0.95;
/** The low kerb that carries the railing of a bridge. */
const KERB = 0.26;
/** One edge of a stretch of deck. */
export interface DeckSide {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y0: number;
  y1: number;
  /** Away from the road. */
  nx: number;
  nz: number;
  /** Has a wall along it; not where another carriageway joins. */
  rail: boolean;
  /** On the right-hand side of the road as it is drawn. */
  right: boolean;
  /** Filled in down to the ground. */
  solid: boolean;
  /** Top of the wall beside a road that lies in a cutting. */
  t0?: number;
  t1?: number;
  /** Metres along that road. */
  s0?: number;
  s1?: number;
}
/** The face over the mouth of a tunnel. */
export interface Portal {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  top: number;
  foot: number;
}
export interface DeckShape {
  edge: GraphEdge;
  sides: DeckSide[];
  piers: Bottom[];
  portals: Portal[];
}
/** A pier under a bridge. */
export interface Bottom {
  x: number;
  z: number;
  yaw: number;
  hl: number;
  hw: number;
  top: number;
  foot: number;
}
/** Ground surfaces as plain data, so that another thread can make them. All parts share one set of corners. */
export interface GroundArrays {
  position: Float32Array;
  normal: Int8Array;
  /** Normal of the flat face, which settles how far each surface is pulled forward. */
  face: Int16Array;
  aG: Float32Array;
  aR: Float32Array;
  parts: GroundPart[];
}
interface GroundPart {
  /** Reaches past the horizon. */
  always: boolean;
  index: Uint32Array;
  /** Smallest and largest x, y and z. */
  box: number[];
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

/** Where the water is in a whole city: a coarse picture, for ground seen from afar. */
export const seaUniforms = {
  uSea: { value: null as THREE.Texture | null },
  /** North-western corner, and one over its size. */
  uSeaAt: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** Beyond this the ground near the car has no water map. */
  uMapEdge: { value: 1000 },
};

/** Sort triangles by the rank of their surface. */
/** Triangles by the surface they belong to, bottom first. */
export function byRank(idx: ArrayLike<number>, g: ArrayLike<number>): number[][] {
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

/** What a tile of a whole city adds to its ground. */
export interface TileGround {
  /** 0 in the country, 1 in town. */
  built(x: number, z: number): number;
  /** Set beyond the edge of the map, where nothing is surveyed: true over the sea. */
  sea: ((x: number, z: number) => boolean) | null;
  decks: DeckShape[];
  /** Seen from afar only: coarse, and without small things. */
  far: boolean;
}

/** Every surface of a district's ground, or of one tile of a city, draped over its terrain. */
export function buildGround(map: CityMap, american: boolean, banks: Bank[], paving?: Paving, tile?: TileGround, dress: StreetDress = {}): GroundArrays {
  const { graph, terrain } = map;
  const far = tile?.far ?? false;
  const b = new GroundBuilder(far ? terrain.half! : terrain.grid, tile ? (far ? 512 : 512 / 3) : CHUNK, far ? -1 : 0, tile && map.box);
  const groundAt = (x: number, z: number) => b.y(x, z);
  if (tile) {
    // From afar a cutting looks like a road on the ground, and a tunnel like nothing.
    if (!far) graph.forNearby((map.box[0] + map.box[2]) / 2, (map.box[1] + map.box[3]) / 2, (map.box[2] - map.box[0]) * 0.75, (e) => {
      if (!e.road.sunk) return;
      const o = outlineOf(graph, e), q = offsetSides(o.pts, o.hw.map((w) => w + DECK_EDGE), o.d0, o.d1);
      for (let i = 0; i + 7 < q.length; i += 4) b.hole([q[i], q[i + 1], q[i + 2], q[i + 3], q[i + 6], q[i + 7], q[i + 4], q[i + 5]], !e.road.covered);
    });
    b.land(map.box, tile.built, tile.sea);
    const { woods, scrub, orchards, fields, yards } = map.scenery!;
    for (const a of fields) b.area(a, GROUND.grass, RANK.green, CROP + a.kind);
    for (const a of scrub) b.area(a, GROUND.grass, RANK.green, SCRUB);
    for (const a of orchards) b.area(a, GROUND.grass, RANK.green, ORCHARD);
    for (const a of woods) b.area(a, GROUND.grass, RANK.green, WOOD);
    for (const a of yards) b.area(a, a.kind ? GROUND.asphalt : GROUND.concrete, RANK.apron);
  } else {
    const R = map.half;
    b.area({ rings: [[-R, -R, R, -R, R, R, -R, R]] }, GROUND.concrete, RANK.land);
    b.scenery(terrain.far, R);
  }
  const special = map.parks.filter((a) => a.landmark);
  for (const a of map.parks) {
    // Gravel court with its lawn on top, or an ordinary lawn.
    const [x, z] = a.rings[0];
    const nested = !a.landmark && special.some((p) => pointInArea(x, z, p));
    b.area(a, a.landmark ? GROUND.sand : GROUND.grass, nested ? RANK.plaza : RANK.green);
  }
  for (const a of map.beaches) b.area(a, GROUND.sand, RANK.green);
  if (!tile) for (const a of map.water) b.level(a, a.level, GROUND.water);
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

  if (!far) for (const p of map.details.paths) {
    const cum = [0];
    for (let i = 2; i < p.pts.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p.pts[i] - p.pts[i - 2], p.pts[i + 1] - p.pts[i - 1]));
    b.ribbon({ pts: p.pts, cum, len: cum[cum.length - 1] }, p.width / 2, [GROUND.sidewalk + 8 * RANK.path, 0, 0, p.steps ? FLAG_STEPS : 0], 0, 0);
  }
  if (!far) for (const p of map.details.pools) {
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
  if (!far) for (const w of map.details.walls) b.fence(w.pts, w.hedge ? 0.7 : 0.32, (x, z) => groundAt(x, z) + w.height, w.hedge ? GROUND.grass : GROUND.concrete);

  const inside = (e: GraphEdge) => e.road.kind !== 'w';
  const level = (e: GraphEdge) => !e.ys || (far && !!e.road.sunk && !e.road.covered);
  for (const e of map.edges) {
    if (far || e.ys) continue;
    const hw = e.road.width / 2, o = outlineOf(graph, e);
    if (inside(e)) b.ribbon(o, hw + sidewalkWidth(e.road.kind, e.rural), [(e.rural ? GROUND.asphalt : GROUND.sidewalk) + 8 * RANK.sidewalk, hw, dress.yellowKerbs?.includes(e.road.name) ? 1 : 0, 0], 0, 0);
    else if (paving && (e.road.cobble || e.road.width >= 5)) {
      // Slabs from wall to wall, with the red strip in the middle.
      const gold = yellowRoad(e) ? FLAG_YELLOW : 0;
      b.ribbon(o, hw + APRON, [GROUND.pavers + 8 * RANK.apron, 0, 0, gold], 0, 0);
      b.ribbon(o, hw, [GROUND.pavers + 8 * RANK.walk, hw * 0.62, paving.red.includes(e.road.localName) ? 1 : 0, gold | tram(e)], 0, 0);
    } else b.ribbon(o, hw, [(paving ? GROUND.pavers : GROUND.cobble) + 8 * RANK.walk, 0, 0, 0], 0, 0);
  }
  if (!far) for (const n of map.nodes) {
    const near = n.edges.map((i) => graph.edges[i]).filter(level);
    const rural = near.length > 0 && near.every((e) => e.rural);
    const kinds = near.map((e) => e.road).filter((r) => r.kind !== 'w');
    if (!kinds.length) {
      // One surface where pedestrian streets meet or turn.
      const walks = near.map((e) => e.road);
      if (paving && walks.length > 1) {
        const red = walks.every((r) => paving.red.includes(r.localName));
        b.disc(n.x, n.z, Math.max(...walks.map((r) => r.width / 2)) * (red ? 0.62 : 1), GROUND.pavers, RANK.sidewalk, red ? 1 : 0);
      }
      continue;
    }
    const gold = n.edges.filter((i) => yellowRoad(graph.edges[i])).length * 2 > n.edges.length;
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2 + sidewalkWidth(r.kind, rural))), rural ? GROUND.asphalt : GROUND.sidewalk, RANK.sidewalk);
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2)), gold ? GROUND.pavers : kinds.every((r) => r.cobble) ? GROUND.cobble : GROUND.asphalt, RANK.corner, 0, gold ? FLAG_YELLOW : setts);
  }
  for (const e of map.edges) {
    if (!inside(e) || (far && e.road.kind === 'r' && e.len < 40)) continue;
    const cut = (id: number) => (graph.degree(graph.nodes[id]) >= 3 ? graph.nodes[id].radius + 1.5 : -1000);
    const r = e.road;
    let flags = 0;
    if ((r.kind !== 'r' || american) && !e.rural) flags |= FLAG_CROSSING;
    if (r.parking) flags |= FLAG_PARKING;
    if (r.kind === 'm' || r.kind === 'p') flags |= FLAG_EDGE;
    if (!level(e)) continue;
    flags |= tram(e);
    const gold = yellowRoad(e);
    flags |= gold ? FLAG_YELLOW : setts;
    b.ribbon(outlineOf(graph, e), r.width / 2, [(gold ? GROUND.pavers : r.cobble ? GROUND.cobble : GROUND.asphalt) + 8 * RANK.asphalt, r.width / 2, r.oneway ? -r.lanes : r.lanes, flags], cut(e.a), cut(e.b));
  }
  if (dress.cycle) {
    const cum = [0], p = dress.cycle;
    for (let i = 2; i < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    b.ribbon({ pts: p, cum, len: cum[cum.length - 1] }, 1.45, [GROUND.asphalt + 8 * RANK.cycle, 1.45, 0, 0], 0, 0);
  }
  for (const { edge, sides, piers, portals } of tile?.decks ?? []) {
    const r = edge.road;
    if (far && r.sunk) continue;
    b.deck(outlineOf(graph, edge), [GROUND.asphalt + 8 * RANK.asphalt, r.width / 2, r.oneway ? -r.lanes : r.lanes, (r.kind === 'm' || r.kind === 'p' ? FLAG_EDGE : 0) + (r.covered ? FLAG_ROOF : 0)], piers, sides, { sunk: !!r.sunk, covered: !!r.covered, portals }, far ? { all: [], above: [] } : lanesBeside(graph, edge));
  }
  return b.arrays();
}

/** Carriageways of other decks at the same height that overlap this one, as four corners each. Of two that overlap, the wider is `above`. */
function lanesBeside(graph: RoadGraph, e: GraphEdge): { all: number[][]; above: number[][] } {
  const all: number[][] = [], above: number[][] = [];
  const mid = { x: 0, z: 0, dx: 0, dz: 0 };
  graph.at(e, e.len / 2, mid);
  const [lo, hi] = [Math.min(...e.ys!) - 1, Math.max(...e.ys!) + 1];
  const box = [Infinity, Infinity, -Infinity, -Infinity], m = e.road.width / 2 + 1.5;
  for (let i = 0; i < e.pts.length; i += 2) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], e.pts[i] - m), Math.min(box[1], e.pts[i + 1] - m), Math.max(box[2], e.pts[i] + m), Math.max(box[3], e.pts[i + 1] + m)];
  graph.forNearby(mid.x, mid.z, e.len / 2 + 25, (o) => {
    if (o === e || !o.ys) return;
    const line = outlineOf(graph, o), q = offsetSides(line.pts, line.hw, line.d0, line.d1);
    const wins = o.road.width > e.road.width + 0.05 || (Math.abs(o.road.width - e.road.width) <= 0.05 && o.id < e.id);
    for (let i = 0; i + 7 < q.length; i += 4) {
      const [y0, y1] = [line.ys![i / 4], line.ys![i / 4 + 1]];
      if (Math.max(y0, y1) < lo || Math.min(y0, y1) > hi) continue;
      const quad = [q[i], q[i + 1], q[i + 2], q[i + 3], q[i + 6], q[i + 7], q[i + 4], q[i + 5]];
      const xs = [quad[0], quad[2], quad[4], quad[6]], zs = [quad[1], quad[3], quad[5], quad[7]];
      if (Math.min(...xs) > box[2] || Math.max(...xs) < box[0] || Math.min(...zs) > box[3] || Math.max(...zs) < box[1]) continue;
      all.push(quad);
      if (wins) above.push(quad);
    }
  });
  return { all, above };
}

/** The sea and every lake of a whole city. */
export function buildWater(map: CityMap): GroundArrays {
  const b = new GroundBuilder(map.terrain.grid);
  for (const a of map.water) b.level(a, a.level, GROUND.water);
  return b.arrays();
}

/** One material per rank: they differ only in how far they are pulled forward, so they share one shader program. */
/** `worn` gives the sun-bleached, much repaired streets of Varna: pale asphalt, small paving stones, dry grass. */
export function groundMaterial(american: boolean, tex: SurfaceSet, reflection: PlanarReflection, worn = false, walk: readonly number[] = [1, 1, 1]): THREE.MeshStandardMaterial {
  return cityMaterial(new THREE.MeshStandardMaterial(), {
    key: `ground-${american}-${worn}`,
    uniforms: {
      ...reflection.uniforms, ...traceUniforms,
      uGA: { value: tex.albedo }, uGD: { value: tex.detail },
      uSea: seaUniforms.uSea, uSeaAt: seaUniforms.uSeaAt, uMapEdge: seaUniforms.uMapEdge,
      uPixel: pixelSize,
      uCenterLine: { value: new THREE.Color(american ? '#e8a800' : '#e9e9e4') },
      uSkyRef: { value: new THREE.Color() },
      uWalk: { value: new THREE.Vector3(...(walk as [number, number, number])) },
    },
    vertexPars: 'attribute vec4 aG; attribute vec4 aR; attribute vec4 aFace; uniform vec2 uPixel; flat varying vec4 vG; flat varying float vRank; varying vec4 vR; varying vec3 vUp;',
    vertexMain: 'vRank = floor(aG.x / 8.0); vG = vec4(aG.x - vRank * 8.0, aG.yzw); vR = aR; vUp = normal;',
    // What polygonOffset does, but with an amount for every surface, so that all of them fit in one mesh. Depth changes evenly
    // across the screen on a flat face, by an amount that follows from its normal and its distance to the camera.
    project: /* glsl */ `
      mvPosition.xyz *= 1.0 - ${LIFT} * vRank;
      gl_Position = projectionMatrix * mvPosition;
      if (vRank > 0.5) {
        vec3 faceN = normalMatrix * aFace.xyz;
        float away = min(dot(faceN, mvPosition.xyz), -0.05);
        vec2 slope = vec2(projectionMatrix[0][2] + projectionMatrix[3][2] * faceN.x / away, projectionMatrix[1][2] + projectionMatrix[3][2] * faceN.y / away) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
        slope = abs(slope) * 2.0 * uPixel;
        gl_Position.z -= ${PIXEL_LIFT} * vRank * max(slope.x, slope.y) * gl_Position.w;
      }`,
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
      uniform sampler2D uSea;
      uniform vec4 uSeaAt;
      uniform float uMapEdge;
      // What covers the open land: forest floor, dry scrub, orchards and crops in rows.
      vec3 growth(vec3 col, float kind, vec2 p, vec4 n) {
        float light = dot(col, vec3(0.35, 0.5, 0.15));
        if (kind < 1.5) return mix(col, vec3(0.105, 0.082, 0.05), 0.55 + 0.3 * n.g) * 0.8;
        if (kind < 2.5) return mix(col, light * vec3(1.9, 1.6, 0.95), 0.35 + 0.5 * n.b);
        if (kind < 3.5) return mix(col, light * vec3(1.7, 1.45, 0.95), 0.25 * n.g);
        float crop = kind - 4.0, turn = crop * 2.39996;
        float across = dot(p, vec2(cos(turn), sin(turn)));
        float f = fwidth(across), fade = clamp(1.0 - f * 1.4, 0.0, 1.0);
        float row = 0.5 + 0.5 * sin(across * 8.4 + n.r * 2.0);
        float tram = smoothstep(0.35, 0.15, abs(abs(mod(across, 21.0) - 10.5) - 0.9)) * clamp(1.0 - f * 0.8, 0.0, 1.0);
        float which = mod(crop, 5.0);
        vec3 soil = vec3(0.155, 0.112, 0.072) * (0.8 + 0.4 * n.g);
        vec3 c = which < 0.5 ? soil * 0.85
          : which < 1.5 ? mix(soil, vec3(0.10, 0.17, 0.045), 0.62 + 0.3 * n.b)
          : which < 2.5 ? vec3(0.36, 0.29, 0.155) * (0.8 + 0.35 * n.g)
          : which < 3.5 ? mix(soil, col, 0.6 + 0.3 * n.b)
          : mix(vec3(0.27, 0.235, 0.125), col, 0.35 * n.b);
        c *= 1.0 - 0.38 * row * fade * (which < 1.5 ? 1.0 : 0.6);
        return mix(c, soil * 0.9, tram * 0.7) * (0.82 + 0.36 * light / 0.12 * 0.5);
      }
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
      bool distant = vG.y < -0.5;
      if (vRank < ${DRY_RANK}.5 && !gWater) {
        if (distant ? texture2D(uSea, (vCityPos.xz - uSeaAt.xy) * uSeaAt.zw).r > 0.5
          : max(abs(vCityPos.x), abs(vCityPos.z)) < uMapEdge && texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).b > 0.5) discard;
      }
      bool roofed = vG.w > ${FLAG_ROOF}.0 - 0.5;
      float wetHere = roofed ? 0.0 : uWet, snowHere = roofed ? 0.0 : uSnow;
      if (vG.w > ${FLAG_WILD}.0 - 0.5 && !roofed) {
        // Grass in the country gives way to paving where houses stand close together.
        vec2 wild = texture2D(uNoise, vCityPos.xz / 47.0).ga;
        layer = vR.x + (wild.x - 0.5) * 0.7 + (texture2D(uNoise, vCityPos.xz / 5.0).a - 0.5) * 0.25 > ${PAVED} ? ${worn ? `(texture2D(uNoise, vCityPos.xz / 71.0).b + (texture2D(uNoise, vCityPos.xz / 9.0).g - 0.5) * 0.22 > 0.51 ? ${GROUND.grass}.0 : wild.y > 0.44 ? ${GROUND.asphalt}.0 : ${GROUND.concrete}.0)` : `${GROUND.concrete}.0`} : ${GROUND.grass}.0;
      }
      asphalt = layer < 0.5;
      farLamp = asphalt ? 0.3 : 0.12;
      vec3 up = normalize(vUp);
      // Walls are textured from the side.
      vec2 w2 = up.y < 0.4 ? vec2(vCityPos.x + vCityPos.z, vCityPos.y) : vCityPos.xz;
      gTilt = vec3(0.0);
      vec4 mark = vec4(0.0);
      float give = 0.0; // how deep a tyre presses in here, metres
      if (!gWater && up.y > 0.6 && uTraceAt.w > 0.0) {
        vec3 toEye = cameraPosition - vCityPos;
        float dist = length(toEye);
        give = snowHere > 0.5 ? 0.07 : layer > 3.5 && layer < 4.5 ? 0.085 : layer > 2.5 && layer < 3.5 ? 0.03 : 0.0;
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
        bool slabs = ${worn} && layer > 0.5 && layer < 1.5 && up.y > 0.6 && vG.w < ${FLAG_STEPS - 1}.5;
        if (slabs) scale = 2.1;
        vec3 uvw = vec3(w2 / scale, slabs ? ${GROUND.pavers}.0 : layer);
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
            over = 1.0 - textureGrad(uGD, vec3(uvw.xy + run * at, uvw.z), gx, gy).a - at;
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
          float over = max(textureGrad(uGD, vec3(uvw.xy + out_ * 0.3, uvw.z), gx, gy).a - 0.3, textureGrad(uGD, vec3(uvw.xy + out_ * 0.7, uvw.z), gx, gy).a - 0.7) - gDetail.a;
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
        if (${worn}) {
          vec4 zone = texture2D(uNoise, w2 / 83.0);
          if (asphalt) {
            // Bleached by the sun, with darker squares where it was dug up and closed again.
            col = mix(vec3(dot(col, vec3(0.333))), col, 0.6) * vec3(1.05, 1.0, 0.93) * (1.45 + 0.5 * zone.g);
            vec2 q = vG.y > 0.0 ? vec2(vR.x / 2.7 + 0.5, vR.y / 7.3) : w2 / 6.1;
            float h = hash21(floor(q) + floor(vG.y * 7.0));
            vec2 f = abs(fract(q) - 0.5), s = fwidth(q) + 0.012;
            float room = 0.47 - 0.25 * fract(h * 57.0);
            float patch_ = step(0.86, h) * smoothstep(s.x, -s.x, f.x - 0.47) * smoothstep(s.y, -s.y, f.y - room);
            col *= 1.0 - (0.18 + 0.24 * fract(h * 31.0)) * patch_;
            col *= 1.0 + (texture2D(uNoise, w2 / 3.1).b - 0.5) * 0.35;
          } else if (slabs) {
            // Each stretch of pavement has the colour of the year it was laid in.
            vec3 grey = vec3(1.12, 1.10, 1.04), sandy = vec3(1.25, 1.08, 0.82), red = vec3(1.18, 0.88, 0.74);
            vec3 laid = mix(mix(grey, sandy, smoothstep(0.50, 0.54, zone.r)), red, smoothstep(0.60, 0.63, zone.a));
            col *= laid * (0.78 + 0.4 * lowN.g);
          } else if (layer > 2.5 && layer < 3.5 && vG.z < 0.5) {
            // Straw and bare earth between the green.
            float light = dot(col, vec3(0.35, 0.5, 0.15)), dry = smoothstep(0.36, 0.62, zone.g * 0.5 + texture2D(uNoise, w2 / 7.0).b * 0.5);
            col = mix(mix(col, vec3(light) * vec3(0.95, 1.0, 0.62), 0.35), light * vec3(1.75, 1.45, 0.85), 0.7 * dry);
            col = mix(col, vec3(0.24, 0.19, 0.125) * (0.7 + 0.6 * g0.a), 0.55 * smoothstep(0.54, 0.78, lowN.b * 0.5 + texture2D(uNoise, w2 / 2.6).g * 0.5));
          }
          // Old concrete seen from the side: pale, with streaks where the rain runs down.
          if (!roofed && up.y < 0.4 && layer > 4.5 && layer < 5.5) col *= vec3(1.75, 1.68, 1.52) * (0.72 + 0.5 * texture2D(uNoise, vec2(w2.x / 1.9, w2.y / 14.0)).g);
          if (roofed && up.y < 0.6) {
            // The walls of the tunnel: pale and grimy, a row of columns on one side, seams on the other.
            float side = floor(abs(vR.x) + 0.01), tall = fract(abs(vR.x)) * 2.0;
            col = vec3(0.50, 0.48, 0.44) * (0.75 + 0.35 * g0.a) * (0.72 + 0.5 * texture2D(uNoise, vec2(vR.y / 2.3, vCityPos.y / 9.0)).g);
            if (up.y < -0.5) {
              float rib = abs(fract(vR.y / 1.75) - 0.5), w = fwidth(vR.y / 1.75) + 0.03;
              col *= mix(0.38, 1.0, smoothstep(0.24 - w, 0.24 + w, rib));
            } else if (side < 98.5) {
              float gap = abs(fract(vR.y / 5.0) - 0.5) * 5.0, w = fwidth(vR.y) + 0.05;
              float open_ = smoothstep(0.42 - w, 0.42 + w, gap) * box(tall, 0.05, 0.86);
              col *= 1.0 - 0.8 * open_ * (0.75 + 0.25 * smoothstep(2.4, 0.5, gap));
            } else col *= 1.0 - 0.45 * stripe(fract(vR.y / 2.5) - 0.5, 0.012);
            if (up.y > -0.5) col *= 0.55 + 0.45 * smoothstep(0.0, 0.28, tall);
          }
        }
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
        if (layer > 2.5 && layer < 3.5 && vG.z > 0.5) col = growth(col, vG.z, w2, lowN);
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
        vec2 baked = texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).rg * lampNear(vCityPos);
        col *= 1.0 - 0.6 * baked.g;
        // Water collects in the low spots of the noise and along the kerb.
        float gutter = asphalt ? smoothstep(${PUDDLE.kerbWidth.toFixed(1)}, 0.0, vG.y - abs(vR.x)) * step(0.1, vG.y) * ${PUDDLE.kerb} : 0.0;
        float take = asphalt ? 1.0 : layer < 2.5 ? 0.75 : layer > 4.5 ? 0.6 : 0.0;
        gPuddle = smoothstep(${PUDDLE.lo}, ${PUDDLE.hi}, lowN.r * 0.75 + texture2D(uNoise, w2 / ${PUDDLE.fine}.0).g * 0.25 + gutter) * wetHere * take * smoothstep(${PUDDLE.steep}, ${PUDDLE.flat}, up.y);
        bool loose = layer > 2.5 && layer < 4.5;
        gDamp = wetHere * (loose ? 0.5 : 1.0);
        if (!loose && snowHere < 0.5) {
          // A tyre squeezes the film off the road, which stays duller until the water closes again.
          float squeezed = mark.b * (0.75 + 0.5 * g0.a);
          gDamp *= 1.0 - 0.62 * min(squeezed, 1.0);
          gPuddle *= 1.0 - 0.7 * mark.b;
          // On a dry road it leaves water behind instead, first in the pores between the stones.
          gDamp = max(gDamp, smoothstep(0.0, 0.5, mark.a * 1.35 - (1.0 - g0.a) * 0.45));
          if (wetHere < 0.5) gPuddle = max(gPuddle, smoothstep(0.5, 0.9, mark.a + (lowN.g - 0.5) * 0.5) * smoothstep(0.98, 0.999, up.y) * 0.85);
        }
        // Dirt that fell off the tread.
        float dirt = loose || snowHere > 0.5 ? 0.0 : smoothstep(0.1, 0.75, mark.g * 1.3 - g0.a * 0.45);
        col = mix(col, vec3(0.30, 0.235, 0.16) * (0.8 + 0.4 * g0.a), dirt * 0.85);
        gPaint *= 1.0 - dirt;
        if (snowHere > 0.5) {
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
          gSnow = snowHere * cover;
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
            col = mix(col, sand ? col * vec3(0.70, 0.66, 0.60) : mix(vec3(0.17, 0.125, 0.08), vec3(0.09, 0.066, 0.044), wetHere), torn * (sand ? 0.75 : 0.85));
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
      if (roofed) {
        // Daylight reaches in from the mouths; further in only the two rows of lamps under the ceiling count.
        float depth = min(vR.z, vR.w), inside = smoothstep(-2.0, 22.0, depth);
        float beat = 0.5 + 0.5 * cos((vR.y - 1.5) * 6.28319 / 7.0);
        bool above = up.y < -0.5;
        vec3 lit = vec3(1.0, 0.86, 0.66) * (above ? 0.34 : up.y > 0.5 ? 0.62 : 0.72) * (0.8 + 0.2 * beat);
        vec3 own = diffuseColor.rgb * (lit + cityLight(vCityPos, up, up, vec2(1.0)));
        float daylight = exp(-max(depth, 0.0) / 7.0) * (above ? 0.5 : 0.9);
        outgoingLight = outgoingLight * daylight + own * inside;
        if (above) outgoingLight += vec3(1.0, 0.87, 0.68) * 3.2 * ${worn ? 'smoothstep(0.2, 0.15, length(vec2(abs(vR.x) - 2.75, (fract(vR.y / 7.0) - 0.215) * 7.0))) * 3.0' : 'box(abs(vR.x), 2.6, 2.9) * box(fract(vR.y / 7.0), 0.04, 0.39)'};
      }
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
}

/** Put ground on the graphics card, one mesh for each square of it. */
export function groundMeshes(a: GroundArrays, mat: THREE.Material): { meshes: THREE.Mesh[]; geometries: THREE.BufferGeometry[] } {
  const attributes = {
    position: new THREE.BufferAttribute(a.position, 3),
    normal: new THREE.BufferAttribute(a.normal, 4, true),
    aFace: new THREE.BufferAttribute(a.face, 4, true),
    aG: new THREE.BufferAttribute(a.aG, 4),
    aR: new THREE.BufferAttribute(a.aR, 4),
  };
  const geometries: THREE.BufferGeometry[] = [];
  const meshes = a.parts.map(({ always, index, box: b }) => {
    const geo = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(attributes)) geo.setAttribute(name, attribute);
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const box = new THREE.Box3(new THREE.Vector3(...b.slice(0, 3)), new THREE.Vector3(...b.slice(3)));
    geo.boundingBox = box;
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = !always;
    // After buildings and cars, so that hidden road is never shaded.
    mesh.renderOrder = 1;
    geometries.push(geo);
    return mesh;
  });
  return { meshes, geometries };
}
