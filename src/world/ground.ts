import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import type { PlanarReflection } from '../engine/reflection';
import { groundAt, groundSlope, type HeightGrid } from './terrain';
import { pointInArea, type Area, type CityMap } from './osmLoader';
import { PUDDLE } from './puddles';
import type { GraphEdge } from './roadGraph';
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
const RANK = { land: 0, green: 1, plaza: 2, path: 3, sidewalk: 4, corner: 5, asphalt: 6 } as const;
/** For marks and shadows that lie on top of every surface. */
export const GROUND_LIFT = (1 - LIFT * 9).toFixed(5);
/** Polygon offset factor that goes with GROUND_LIFT. */
export const GROUND_OFFSET = -PIXEL_LIFT * 9;
/** Surfaces up to this rank stop where the water begins. */
const DRY_RANK = 2;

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
  area(a: Area, layer: number, rank: number) {
    const pts: Corner[] = [];
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1], 99, 0, -1, -1]);
    this.begin();
    for (const [i, j, k] of triangulate(a.rings)) this.tri(pts[i], pts[j], pts[k], [layer + 8 * rank, 0, 0, 0]);
  }
  disc(x: number, z: number, radius: number, layer: number, rank: number) {
    const n = 14;
    const rim = Array.from({ length: n }, (_, i): Corner => [x + Math.cos((i / n) * 6.28319) * radius, z + Math.sin((i / n) * 6.28319) * radius, 99, 0, -1, -1]);
    this.begin();
    for (let i = 0; i < n; i++) this.tri([x, z, 99, 0, -1, -1], rim[i], rim[(i + 1) % n], [layer + 8 * rank, 0, 0, 0]);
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

/**
 * Every surface of a city's ground, draped over its terrain. The meshes share one set of corners
 * and one material; each covers a square of the city.
 */
export function buildGround(map: CityMap, american: boolean, tex: SurfaceSet, reflection: PlanarReflection, banks: Bank[]): { group: THREE.Group; disposables: { dispose(): void }[] } {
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
  for (const a of map.plazas) b.area(a, GROUND.cobble, RANK.plaza);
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
    if (inside(e)) b.ribbon(e, hw + sidewalkWidth(e.road.kind), [GROUND.sidewalk + 8 * RANK.sidewalk, hw, 0, 0], 0, 0);
    else b.ribbon(e, hw, [GROUND.cobble + 8 * RANK.path, 0, 0, 0], 0, 0);
  }
  for (const n of graph.nodes) {
    const kinds = n.edges.map((i) => graph.edges[i].road).filter((r) => r.kind !== 'w');
    if (!kinds.length) continue;
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2 + sidewalkWidth(r.kind))), GROUND.sidewalk, RANK.sidewalk);
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2)), kinds.every((r) => r.cobble) ? GROUND.cobble : GROUND.asphalt, RANK.corner);
  }
  for (const e of graph.edges) {
    if (!inside(e)) continue;
    const cut = (id: number) => (graph.degree(graph.nodes[id]) >= 3 ? graph.nodes[id].radius + 1.5 : -1000);
    const r = e.road;
    let flags = 0;
    if (r.kind !== 'r' || american) flags |= FLAG_CROSSING;
    if (r.parking) flags |= FLAG_PARKING;
    if (r.kind === 'm' || r.kind === 'p') flags |= FLAG_EDGE;
    b.ribbon(e, r.width / 2, [(r.cobble ? GROUND.cobble : GROUND.asphalt) + 8 * RANK.asphalt, r.width / 2, r.oneway ? -r.lanes : r.lanes, flags], cut(e.a), cut(e.b));
  }

  const position = new THREE.Float32BufferAttribute(b.pos, 3);
  const normal = new THREE.BufferAttribute(new Int8Array(b.nor), 4, true);
  const aG = new THREE.Float32BufferAttribute(b.g, 4);
  const aR = new THREE.Float32BufferAttribute(b.r, 4);

  // The surfaces differ only in how far they are pulled forward, so they share one shader program.
  const surface = (rank: number) => cityMaterial(new THREE.MeshStandardMaterial({ polygonOffset: rank > 0, polygonOffsetFactor: -PIXEL_LIFT * rank }), {
    key: `ground-${american}`,
    uniforms: {
      ...reflection.uniforms,
      uGA: { value: tex.albedo }, uGD: { value: tex.detail },
      uCenterLine: { value: new THREE.Color(american ? '#e8a800' : '#e9e9e4') },
      uSkyRef: { value: new THREE.Color() },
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
      uniform vec3 uCenterLine;
      vec4 gDetail;
      float gPuddle, gPaint, gDamp, gSnow;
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
      gWater = layer > 5.5;
      bool asphalt = layer < 0.5;
      if (vRank < ${DRY_RANK}.5 && !gWater && max(abs(vCityPos.x), abs(vCityPos.z)) < uMapHalf && texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).b > 0.5) discard;
      vec3 up = normalize(vUp);
      // Walls are textured from the side.
      vec2 w2 = up.y < 0.4 ? vec2(vCityPos.x + vCityPos.z, vCityPos.y) : vCityPos.xz;
      float scale = asphalt ? 5.0 : layer < 1.5 ? 4.8 : layer < 2.5 ? 2.6 : layer < 3.5 ? 6.0 : 9.0;
      vec4 lowN = texture2D(uNoise, w2 / ${PUDDLE.broad}.0);
      vec4 g0 = vec4(0.0);
      gPaint = 0.0; gPuddle = 0.0; gDamp = 0.0; gSnow = 0.0;
      if (gWater) {
        vec2 a = texture(uGD, vec3(w2 / 23.0 + uTime * vec2(0.011, 0.006), 6.0)).rg;
        vec2 c = texture(uGD, vec3(w2 / 9.0 - uTime * vec2(0.014, 0.019), 6.0)).rg;
        gDetail = vec4((a + c) * 0.5, 0.05, 0.0);
        diffuseColor.rgb = mix(vec3(0.012, 0.045, 0.06), vec3(0.02, 0.10, 0.13), 1.0 - uNight);
        if (vG.y > 0.5) diffuseColor.rgb = vec3(0.05, 0.42, 0.52);
      } else {
        vec3 uvw = vec3(w2 / scale, layer);
        g0 = texture(uGA, uvw);
        gDetail = texture(uGD, uvw);
        vec3 col = g0.rgb;
        // A second, larger sample breaks up the repetition.
        col *= 0.72 + 0.56 * texture(uGA, vec3(w2 / (scale * 7.3), layer)).a;
        if (layer > 0.5 && layer < 1.5 && vG.y > 0.0) {
          float curb = 1.0 - smoothstep(0.26, 0.30, abs(vR.x) - vG.y);
          col = mix(col, vec3(0.40, 0.39, 0.37), curb);
        }
        if (vG.w > ${FLAG_STEPS - 1}.5) {
          // Each tread ends in a light edge above a dark riser.
          float t = fract(vR.y / 0.38);
          float far = clamp(fwidth(vR.y) * 2.5, 0.0, 1.0);
          col *= mix(0.45 + 0.75 * smoothstep(0.0, 0.3, t), 0.95, far);
        } else if (asphalt || layer < 2.5) {
          vec2 m = clamp(markings(), 0.0, 1.0);
          float wear = smoothstep(0.18, 0.5, g0.a * 0.6 + lowN.g * 0.5);
          m *= 0.45 + 0.5 * wear;
          col = mix(col, vec3(0.72, 0.72, 0.69), m.x);
          col = mix(col, uCenterLine * 0.8, m.y);
          gPaint = max(m.x, m.y);
          // Tyre-polished wheel tracks and darker patches of repaired road.
          col *= 0.86 + 0.28 * lowN.b;
        }
        vec2 baked = texture2D(uLampMap, vCityPos.xz / (2.0 * uMapHalf) + 0.5).rg;
        col *= 1.0 - 0.6 * baked.g;
        // Water collects in the low spots of the noise and along the kerb.
        float gutter = asphalt ? smoothstep(${PUDDLE.kerbWidth.toFixed(1)}, 0.0, vG.y - abs(vR.x)) * step(0.1, vG.y) * ${PUDDLE.kerb} : 0.0;
        float take = asphalt ? 1.0 : layer < 2.5 ? 0.75 : layer > 4.5 ? 0.6 : 0.0;
        gPuddle = smoothstep(${PUDDLE.lo}, ${PUDDLE.hi}, lowN.r * 0.75 + texture2D(uNoise, w2 / ${PUDDLE.fine}.0).g * 0.25 + gutter) * uWet * take * smoothstep(${PUDDLE.steep}, ${PUDDLE.flat}, up.y);
        gDamp = uWet * (layer > 2.5 && layer < 4.5 ? 0.5 : 1.0);
        if (uSnow > 0.0) {
          // Traffic packs the snow into slush along the wheel tracks; the kerbs keep it.
          float n = texture2D(uNoise, w2 / 3.7).g, driven = 0.0;
          if (asphalt || (layer > 2.5 && layer < 3.5 && vG.y > 0.0)) {
            float across = abs(vR.x), lane = abs(mod(across, 3.2) - 1.6);
            float track = smoothstep(0.52, 0.18, abs(lane - 0.78) + (n - 0.5) * 0.17);
            driven = vG.y > 0.0 ? max(track, 0.42) * smoothstep(0.3, 1.3, vG.y - across) : 0.6;
          } else if (layer < 2.5) driven = 0.22 + 0.25 * smoothstep(0.5, 0.7, lowN.b);
          gSnow = uSnow * (1.0 - smoothstep(0.25, 0.95, driven * (0.75 + n * 0.6)) * 0.92) * smoothstep(0.35, 0.7, up.y);
          gDamp = max(gDamp, uSnow * driven);
        }
        col *= mix(1.0, 0.55, gDamp);
        col = mix(col, vec3(0.70, 0.75, 0.82) * (0.86 + 0.2 * lowN.g) * (1.0 - 0.3 * baked.g), gSnow);
        gDamp *= 1.0 - gSnow; gPuddle *= 1.0 - gSnow; gPaint *= 1.0 - gSnow;
        gDetail.b = mix(gDetail.b, 0.9, gSnow);
        diffuseColor.rgb = col;
      }`,
    roughness: 'roughnessFactor = mix(gDetail.b, 0.34 + 0.18 * gDetail.b, gDamp); roughnessFactor = mix(roughnessFactor, 0.045, gPuddle); if (gWater) roughnessFactor = 0.12;',
    metalness: 'metalnessFactor = 0.0;',
    snow: '0.0', // laid in the colour step, where the lanes are known
    normal: /* glsl */ `
      vec2 bump = (gDetail.rg - 0.5) * 2.0;
      bump *= gWater ? 0.28 : mix(1.0, 0.04, gPuddle) * (1.0 - gPaint * 0.5);
      // Ripples from drizzle.
      if (uWet > 0.6 && !gWater) bump += (texture(uGD, vec3(w2 / 1.7 + uTime * vec2(0.21, -0.17), 6.0)).rg - 0.5) * 0.05 * gPuddle;
      float fadeN = clamp(60.0 / length(vViewPosition), 0.15, 1.0);
      vec3 worldN = up.y < 0.4 ? up : normalize(up + vec3(bump.x * fadeN, 0.0, bump.y * fadeN));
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
        float k = gWater ? 0.12 + 0.88 * fres : gDamp * mix(0.10 + 0.42 * fres, 0.34 + 0.62 * fres, gPuddle) * (1.0 - gPaint * 0.35);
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
