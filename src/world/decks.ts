import type { Road } from './roadGraph';

/** Half-width of the solid part of a bridge deck: the carriageway and a kerb on each side. */
export const deckHalf = (width: number) => width / 2 + 1.1;
/** A car counts as standing on a deck that is at most this far above where it was a moment ago. */
const STEP_UP = 0.8;
/** Decks that end higher than this above the ground go on in another deck. */
const JOINED = 0.5;
const CELL = 32;

/** One straight piece of a deck. */
interface Slab {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  /** Length squared. */
  l2: number;
  ya: number;
  yb: number;
  half: number;
  /** Whether the deck begins or ends here, and so does not reach past the end. */
  first: boolean;
  last: boolean;
}

/**
 * Roads that run above the ground: bridges, viaducts and their ramps. With these a point of the map can have
 * several floors; which one counts depends on the height that is asked from.
 */
export class Decks {
  private cells = new Map<number, Slab[]>();
  /** The slab that the last call of `floor` stood on, or null for the ground. */
  under: Slab | null = null;

  constructor(roads: Road[]) {
    for (const r of roads) {
      if (!r.ys) continue;
      const n = r.ys.length;
      for (let i = 0; i + 1 < n; i++) {
        const [ax, az, bx, bz] = [r.pts[i * 2], r.pts[i * 2 + 1], r.pts[i * 2 + 2], r.pts[i * 2 + 3]];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
        if (l2 < 0.01) continue;
        const half = deckHalf(r.width) + 0.8;
        const s: Slab = { ax, az, dx, dz, l2, ya: r.ys[i], yb: r.ys[i + 1], half, first: i === 0, last: i === n - 2 };
        for (let cx = Math.floor((Math.min(ax, bx) - half) / CELL); cx <= Math.floor((Math.max(ax, bx) + half) / CELL); cx++)
          for (let cz = Math.floor((Math.min(az, bz) - half) / CELL); cz <= Math.floor((Math.max(az, bz) + half) / CELL); cz++) {
            const k = cx * 8192 + cz;
            const list = this.cells.get(k);
            if (list) list.push(s);
            else this.cells.set(k, [s]);
          }
      }
    }
  }

  /** Height of the floor under something at height `from`: a deck, or else the ground, which lies at `ground`. */
  floor(x: number, z: number, ground: number, from: number): number {
    this.under = null;
    const list = this.cells.get(Math.floor(x / CELL) * 8192 + Math.floor(z / CELL));
    if (!list) return ground;
    let best = ground, off = Infinity;
    // Without a height to start from, the topmost deck counts.
    const near = Math.min(from, 1e5);
    for (const s of list) {
      let t = ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.l2;
      if ((t < 0 && s.first && s.ya - ground < JOINED) || (t > 1 && s.last && s.yb - ground < JOINED)) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - s.ax - s.dx * t, ez = z - s.az - s.dz * t;
      if (ex * ex + ez * ez > s.half * s.half) continue;
      const y = s.ya + (s.yb - s.ya) * t;
      // Where ramps run side by side, the one whose middle is closest; those out of reach below only if there is no other.
      if (y <= ground || y > from + STEP_UP) continue;
      const score = Math.abs(y - near) < STEP_UP ? Math.sqrt(ex * ex + ez * ez) / s.half : 1 + near - y;
      if (score < off) {
        off = score;
        best = y;
        this.under = s;
      }
    }
    return best;
  }

  /** Whether any deck covers a point, at whatever height. */
  covers(x: number, z: number, margin = 0) {
    for (const s of this.cells.get(Math.floor(x / CELL) * 8192 + Math.floor(z / CELL)) ?? []) {
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.l2));
      if (Math.hypot(x - s.ax - s.dx * t, z - s.az - s.dz * t) < s.half + margin) return true;
    }
    return false;
  }
}
