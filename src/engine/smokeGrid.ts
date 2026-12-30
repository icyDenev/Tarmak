import type { SmokeConfig } from '../config';

/** Edge of the smallest cells of air, metres. */
export const CELL = 0.035;
/** Each box of air has cells this many times as big as the one inside it. */
export const COARSER = 4;
/** Seconds after which the last wisp has gone. */
export const LIFE = 8;

/** A box divided into cells, stored as one flat picture: its layers, from the ground up, lie side by side in rows. */
export class Grid {
  readonly cols: number;
  readonly rows: number;
  constructor(readonly nx: number, readonly ny: number, readonly nz: number, readonly cell: number) {
    this.cols = Math.ceil(Math.sqrt((ny * nz) / nx));
    this.rows = Math.ceil(ny / this.cols);
  }
  get width() {
    return this.cols * this.nx;
  }
  get height() {
    return this.rows * this.nz;
  }
  get cells() {
    return this.nx * this.ny * this.nz;
  }
  /** The same box with cells `k` times as big. */
  coarser(k: number) {
    return k === 1 ? this : new Grid(this.nx / k, this.ny / k, this.nz / k, this.cell * k);
  }
}

/** The boxes for a quality setting, finest first: cells that carry smoke, and cells in which the air moves. */
export function boxes(q: SmokeConfig): { smoke: Grid; flow: Grid; light: Grid }[] {
  const [n, h] = q.fine, [m, k] = q.outer;
  const fine = new Grid(n, h, n, CELL);
  const around = new Grid(m, k, m, CELL * COARSER);
  const far = new Grid(m, k / 2, m, CELL * COARSER ** 2);
  return [{ smoke: fine, flow: fine.coarser(q.flow), light: fine.coarser(2) }, { smoke: around, flow: around, light: around }, { smoke: far, flow: far, light: far }];
}

/** Lower corner of a box around a point. Boxes move in whole cells of the box around them, so that cells always lie exactly in cells. */
export function corner(g: Grid, centre: number, step: number) {
  return Math.round((centre - (g.nx * g.cell) / 2) / step) * step;
}

export interface Extent { x0: number; x1: number; z0: number; z1: number; high: number }

/** Remembers where smoke was made, to know which part of the air has any. */
export class Trail {
  private spots: { x: number; z: number; age: number }[] = [];
  private fresh = 0;

  get empty() {
    return this.spots.length === 0;
  }
  /** Seconds since smoke was last made. */
  get quiet() {
    return this.spots.length ? this.spots[this.spots.length - 1].age : LIFE;
  }

  /** Smoke is being made at these points. */
  add(points: { x: number; z: number }[]) {
    if (this.fresh > 0 || !points.length) return;
    this.fresh = 0.08;
    for (const { x, z } of points) this.spots.push({ x, z, age: 0 });
  }

  update(dt: number) {
    this.fresh -= dt;
    for (const s of this.spots) s.age += dt;
    let n = 0;
    while (n < this.spots.length && this.spots[n].age >= LIFE) n++;
    if (n) this.spots.splice(0, n);
  }

  extent(out: Extent) {
    out.x0 = out.z0 = Infinity;
    out.x1 = out.z1 = -Infinity;
    out.high = 0;
    for (const s of this.spots) {
      // Clouds spread fast at first and ever more slowly.
      const r = 0.7 + 1.9 * Math.sqrt(s.age);
      out.x0 = Math.min(out.x0, s.x - r);
      out.x1 = Math.max(out.x1, s.x + r);
      out.z0 = Math.min(out.z0, s.z - r);
      out.z1 = Math.max(out.z1, s.z + r);
      out.high = Math.max(out.high, 0.9 + 1.7 * Math.sqrt(s.age));
    }
    return out;
  }
}
