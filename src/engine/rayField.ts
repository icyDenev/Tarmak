import * as THREE from 'three';
import type { Building } from '../world/osmLoader';
import type { Placement } from './instancing';
import { span } from '../util';

/** Metres per texel, texels per tile side, and tiles per side of the window that travels with the car. */
export const TEXEL = 1.5;
export const TILE = 32;
export const TILES = 8;
export const SPAN = TILE * TILES;
export const LAYERS = 5;
const TILE_M = TILE * TEXEL;
/** Distances are only known up to here, which is also the longest step a ray takes. */
export const CAP = 24;
/** Rays see this far, in metres, wherever the car stands in its tile. */
export const RAY_REACH = (TILES / 2 - 0.5) * TILE_M - 4;
/** Texels are worked out in blocks of this many, so that a slow phone can stop between two of them. */
const BLOCK = 8;
const BLOCKS = (TILE / BLOCK) ** 2;

export type TreeKind = 'palm' | 'boulevard' | 'street' | 'conifer';
export const TREE_KINDS: TreeKind[] = ['street', 'boulevard', 'palm', 'conifer'];
/** Crowns as ellipsoids: height of the middle, radius, half the height. For trees of size 1, as `treeGeometry` draws them. */
export const CROWNS: Record<TreeKind, [number, number, number]> = {
  street: [4.4, 2.35, 2.3], boulevard: [5.9, 3.1, 3.1], palm: [8.4, 2.7, 1.2], conifer: [5.6, 1.7, 4.3],
};

/** A house as the car mirrors it. */
export type Mirrored = Pick<Building, 'rings' | 'base' | 'y' | 'height' | 'tint' | 'glazed'>;
/** Someone who keeps up with what stands around: `out` takes away what an earlier `put` brought. */
export interface RayWatcher {
  put(scene: RayScene): void;
  out(scene: RayScene): void;
}

/** What a ray can meet that stands still, in one part of the city. */
export interface RayScene {
  houses: Mirrored[];
  /** Outlines of grass, sand and water. */
  greens: { rings: number[][] }[];
  trees: { item: Placement; kind: TreeKind }[];
  lamps: Placement[];
  lampHead(l: Placement): { y: number; reach: number };
}

interface Edge { ax: number; az: number; dx: number; dz: number; len: number; b: Mirrored }
interface Tree { x: number; z: number; y: number; r: number; sx: number; sy: number; item: Placement }
interface Lamp { x: number; z: number; y: number; item: Placement }
interface Job { tx: number; tz: number; block: number; top: number; edges: Edge[]; houses: Mirrored[]; trees: Tree[]; lamps: Lamp[]; green: RayScene['greens'] }
/** Things by tile, and which part of the city each came with. */
type Files<T> = Map<number, { what: T; of: RayScene }[]>;

const half = THREE.DataUtils.toHalfFloat;
const WHITE = new THREE.Color('#b8b0a4');
const key = (x: number, z: number) => x * 65536 + z;
const wrap = (i: number) => ((i % TILES) + TILES) % TILES;

/**
 * The city around the car as rays see it: seen from above, each texel knows how far it is to the next wall, tree
 * and lamp, and which ones those are. A ray can therefore jump as far as nothing is in its way.
 *
 * Tiles are made when the car comes near and take the place of those left behind (texel addresses wrap round),
 * so the size of the city makes no difference. Layers of the texture:
 *   0  distance to a wall (negative inside), to a crown, to a lamp head; 1 on grass, sand or water
 *   1  top of the nearest wall, its direction as an angle, and how far along it this texel lies
 *   2  its colour, and 1 for glass
 *   3  the nearest tree: offset to it, 8 * kind + width, height
 *   4  the nearest lamp head: offset to it, height; and the ground under the nearest tree
 */
export class RayField {
  readonly texture: THREE.DataArrayTexture;
  /** Height of the tallest thing in the window. Rays above it have nothing left to meet. */
  top = 0;
  /** Pixels of the tile that `step` finished last. */
  readonly data = new Uint16Array(TILE * TILE * 4 * LAYERS);
  private held = new Array<number>(TILES * TILES).fill(NaN);
  private tops = new Float32Array(TILES * TILES);
  private houses: Files<Mirrored> = new Map();
  private trees: Files<Tree> = new Map();
  private lamps: Files<Lamp> = new Map();
  private greens: { of: RayScene; a: RayScene['greens'][number]; x0: number; x1: number; z0: number; z1: number }[] = [];
  private job: Job | null = null;

  constructor(scene?: RayScene) {
    this.texture = new THREE.DataArrayTexture(new Uint16Array(SPAN * SPAN * 4 * LAYERS), SPAN, SPAN, LAYERS);
    const t = this.texture;
    t.type = THREE.HalfFloatType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    if (scene) this.put(scene);
  }

  /** Another part of the city has been put up. */
  put(scene: RayScene) {
    const file = <T>(to: Files<T>, what: T, x0: number, x1: number, z0: number, z1: number) => {
      for (let i = Math.floor((x0 - CAP) / TILE_M); i <= Math.floor((x1 + CAP) / TILE_M); i++)
        for (let j = Math.floor((z0 - CAP) / TILE_M); j <= Math.floor((z1 + CAP) / TILE_M); j++) {
          const list = to.get(key(i, j));
          if (list) list.push({ what, of: scene });
          else to.set(key(i, j), [{ what, of: scene }]);
          this.forget(i, j);
        }
    };
    for (const b of scene.houses) file(this.houses, b, ...bounds(b.rings[0]));
    for (const { item, kind } of scene.trees) {
      const r = CROWNS[kind][1] * item.sx;
      file(this.trees, { x: item.x, z: item.z, y: item.y, r, sx: TREE_KINDS.indexOf(kind) * 8 + Math.min(7.5, item.sx), sy: item.sy, item }, item.x - r, item.x + r, item.z - r, item.z + r);
    }
    for (const item of scene.lamps) {
      const { y, reach } = scene.lampHead(item), x = item.x + Math.cos(item.yaw) * reach, z = item.z - Math.sin(item.yaw) * reach;
      file(this.lamps, { x, z, y: item.y + y, item }, x, x, z, z);
    }
    for (const a of scene.greens) {
      const [x0, x1, z0, z1] = bounds(a.rings[0]);
      this.greens.push({ of: scene, a, x0, x1, z0, z1 });
    }
  }

  /** A part of the city has been taken down. */
  out(scene: RayScene) {
    for (const files of [this.houses, this.trees, this.lamps] as Files<unknown>[])
      for (const [k, list] of files) {
        const left = list.filter((f) => f.of !== scene);
        if (left.length === list.length) continue;
        if (left.length) files.set(k, left);
        else files.delete(k);
        this.forget(Math.floor((k + 32768) / 65536), ((k + 32768) & 65535) - 32768);
      }
    this.greens = this.greens.filter((g) => g.of !== scene);
  }

  private forget(i: number, j: number) {
    const slot = wrap(j) * TILES + wrap(i);
    if (this.held[slot] === key(i, j)) this.held[slot] = NaN;
    if (this.job && this.job.tx === i && this.job.tz === j) this.job = null;
  }

  /** Something at this place has been knocked over: work out the tiles around it again. */
  spoil(x: number, z: number) {
    for (let i = Math.floor((x - CAP) / TILE_M); i <= Math.floor((x + CAP) / TILE_M); i++)
      for (let j = Math.floor((z - CAP) / TILE_M); j <= Math.floor((z + CAP) / TILE_M); j++) this.forget(i, j);
  }

  /** Do a little of the outstanding work. True once a tile is complete, and in `data`; its place is in `out`. Null when all is done. */
  step(x: number, z: number, out: THREE.Vector3): boolean | null {
    const job = (this.job ??= this.next(x, z));
    if (!job) return null;
    this.block(job, (job.block % (TILE / BLOCK)) * BLOCK, Math.floor(job.block / (TILE / BLOCK)) * BLOCK);
    if (++job.block < BLOCKS) return false;
    this.job = null;
    const slot = wrap(job.tz) * TILES + wrap(job.tx);
    this.held[slot] = key(job.tx, job.tz);
    this.tops[slot] = job.top;
    this.top = Math.max(...this.tops);
    out.set(wrap(job.tx) * TILE, wrap(job.tz) * TILE, 0);
    return true;
  }

  /** The closest tile that is missing. */
  private next(x: number, z: number): Job | null {
    const i0 = Math.round(x / TILE_M) - TILES / 2, j0 = Math.round(z / TILE_M) - TILES / 2;
    let best = Infinity, tx = 0, tz = 0;
    for (let i = i0; i < i0 + TILES; i++)
      for (let j = j0; j < j0 + TILES; j++) {
        if (this.held[wrap(j) * TILES + wrap(i)] === key(i, j)) continue;
        const d = span((i + 0.5) * TILE_M - x, (j + 0.5) * TILE_M - z);
        if (d < best) [best, tx, tz] = [d, i, j];
      }
    if (best === Infinity) return null;
    const k = key(tx, tz);
    const houses = (this.houses.get(k) ?? []).map((f) => f.what);
    const edges: Edge[] = [];
    const [x0, z0, x1, z1] = [tx * TILE_M - CAP, tz * TILE_M - CAP, (tx + 1) * TILE_M + CAP, (tz + 1) * TILE_M + CAP];
    let top = 0;
    for (const b of houses) {
      top = Math.max(top, b.y + b.height);
      for (const r of b.rings)
        for (let i = 0; i < r.length; i += 2) {
          const n = (i + 2) % r.length;
          const [ax, az, bx, bz] = [r[i], r[i + 1], r[n], r[n + 1]];
          if (Math.min(ax, bx) > x1 || Math.max(ax, bx) < x0 || Math.min(az, bz) > z1 || Math.max(az, bz) < z0) continue;
          const len = span(bx - ax, bz - az);
          if (len > 0.05) edges.push({ ax, az, dx: (bx - ax) / len, dz: (bz - az) / len, len, b });
        }
    }
    const trees = (this.trees.get(k) ?? []).map((f) => f.what).filter((t) => !t.item.down);
    for (const t of trees) top = Math.max(top, t.y + 12 * t.sy);
    const lamps = (this.lamps.get(k) ?? []).map((f) => f.what).filter((l) => !l.item.down);
    for (const l of lamps) top = Math.max(top, l.y + 1);
    const green = this.greens.filter((g) => g.x0 < x1 && g.x1 > x0 && g.z0 < z1 && g.z1 > z0).map((g) => g.a);
    return { tx, tz, block: 0, top, edges, houses, trees, lamps, green };
  }

  private block(job: Job, i0: number, j0: number) {
    const { data } = this;
    const ox = job.tx * TILE_M, oz = job.tz * TILE_M;
    const mx = ox + (i0 + BLOCK / 2) * TEXEL, mz = oz + (j0 + BLOCK / 2) * TEXEL;
    // Only what can be the nearest thing for some texel of this block is looked at again.
    const slack = BLOCK * TEXEL * Math.SQRT2;
    const few = <T>(list: T[], dist: (t: T) => number, counts: (t: T) => boolean = () => true) => {
      const d = list.map(dist);
      const most = Math.min(CAP + slack, d.reduce((m, v, i) => (v < m && counts(list[i]) ? v : m), Infinity) + slack);
      return list.filter((_, i) => d[i] <= most);
    };
    const edges = few(job.edges, (e) => toEdge(e, mx, mz), (e) => e.b.base < 1);
    const trees = few(job.trees, (t) => far(t.x - mx, t.z - mz) - t.r);
    const lamps = few(job.lamps, (l) => far(l.x - mx, l.z - mz));
    const put = (i: number, j: number, layer: number, a: number, b: number, c: number, d: number) => {
      const o = ((layer * TILE + j) * TILE + i) * 4;
      data[o] = half(a);
      data[o + 1] = half(b);
      data[o + 2] = half(c);
      data[o + 3] = half(d);
    };
    for (let j = j0; j < j0 + BLOCK; j++) {
      const z = oz + (j + 0.5) * TEXEL;
      const houses = job.houses.map((b) => ({ b, cuts: cross(b.rings, z) })).filter((h) => h.cuts.length);
      const green = job.green.map((a) => cross(a.rings, z)).filter((c) => c.length);
      for (let i = i0; i < i0 + BLOCK; i++) {
        const x = ox + (i + 0.5) * TEXEL;
        // The tallest part that stands here. Parts that begin higher up count only above others; the rest can be driven under.
        let home: Mirrored | null = null, solid = false;
        for (const { b, cuts } of houses) {
          if (!within(cuts, x)) continue;
          solid ||= b.base < 1;
          if (!home || b.y + b.height > home.y + home.height) home = b;
        }
        if (!solid) home = null;
        let wall = CAP, edge: Edge | null = null;
        for (const e of edges) {
          if (!home && e.b.base >= 1) continue;
          const d = toEdge(e, x, z);
          // Where a tower and its base share a wall, the tower counts.
          if (d < wall - 0.05 || (d < wall + 0.05 && edge && e.b.y + e.b.height > edge.b.y + edge.b.height)) [wall, edge] = [Math.min(d, wall), e];
        }
        let crown = CAP, tree: Tree | null = null;
        for (const t of trees) {
          const d = far(t.x - x, t.z - z) - t.r;
          if (d < crown) [crown, tree] = [d, t];
        }
        let glow = CAP, lamp: Lamp | null = null;
        for (const l of lamps) {
          const d = far(l.x - x, l.z - z);
          if (d < glow) [glow, lamp] = [d, l];
        }
        put(i, j, 0, home ? -wall : wall, crown, glow, green.some((c) => within(c, x)) ? 1 : 0);
        const b = home ?? edge?.b;
        put(i, j, 1, b ? b.y + b.height : -999, edge ? Math.atan2(edge.dz, edge.dx) : 0, edge ? (x - edge.ax) * edge.dx + (z - edge.az) * edge.dz : 0, 0);
        const c = b?.tint ?? WHITE;
        put(i, j, 2, c.r, c.g, c.b, b?.glazed ? 1 : 0);
        put(i, j, 3, tree ? tree.x - x : 999, tree ? tree.z - z : 999, tree?.sx ?? 1, tree?.sy ?? 1);
        put(i, j, 4, lamp ? lamp.x - x : 999, lamp ? lamp.z - z : 999, lamp?.y ?? 0, tree?.y ?? 0);
      }
    }
  }

  dispose() {
    this.texture.dispose();
  }
}

function bounds(r: number[]): [number, number, number, number] {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]);
    x1 = Math.max(x1, r[i]);
    z0 = Math.min(z0, r[i + 1]);
    z1 = Math.max(z1, r[i + 1]);
  }
  return [x0, x1, z0, z1];
}

/** Where the outline of an area crosses a line of constant z. */
function cross(rings: number[][], z: number): number[] {
  const out: number[] = [];
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1] > z !== r[j + 1] > z) out.push(((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]);
  return out;
}
/** Inside when an odd number of crossings lies to one side. */
function within(cuts: number[], x: number) {
  let odd = false;
  for (const c of cuts) if (x < c) odd = !odd;
  return odd;
}

/** Much faster than Math.hypot, which guards against numbers that do not occur here. */
const far = (x: number, z: number) => Math.sqrt(x * x + z * z);

function toEdge(e: Edge, x: number, z: number) {
  const px = x - e.ax, pz = z - e.az;
  const t = Math.max(0, Math.min(e.len, px * e.dx + pz * e.dz));
  return far(px - e.dx * t, pz - e.dz * t);
}
