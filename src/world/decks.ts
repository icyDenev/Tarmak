import type { Road } from './roadGraph';

/** Half-width of the solid part of a bridge deck: the carriageway and a kerb on each side. */
const deckHalf = (width: number) => width / 2 + DECK_EDGE;
export const DECK_EDGE = 1.1;
/** Room above the road in a tunnel, and how far below the ground a car has to be to count as in it. */
export const CEILING = 4.8;
const INSIDE = 1.6;
/** A car counts as standing on a deck that is at most this far above where it was a moment ago. */
const STEP_UP = 0.8;
/** Decks that end higher than this above the ground go on in another deck. */
const JOINED = 0.5;
const BEND = 2.5;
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
  sunk: boolean;
  covered: boolean;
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
        const s: Slab = { ax, az, dx, dz, l2, ya: r.ys[i], yb: r.ys[i + 1], half, first: i === 0, last: i === n - 2, sunk: !!r.sunk, covered: !!r.covered };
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
      // Past its end a piece only fills the gap on the outside of a bend, up to where the next one lies.
      const past = t < 0 ? -t : t > 1 ? t - 1 : 0;
      if (past && !(t < 0 ? s.first : s.last) && past * past * s.l2 > BEND * BEND) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - s.ax - s.dx * t, ez = z - s.az - s.dz * t;
      if (ex * ex + ez * ez > s.half * s.half) continue;
      const y = s.ya + (s.yb - s.ya) * t;
      // Where ramps run side by side, the one whose middle is closest; those out of reach below only if there is no other.
      if (s.sunk) {
        // There is no ground over a cutting; over a tunnel there is.
        if (s.covered && !(from < ground - INSIDE)) continue;
        const away = Math.sqrt(ex * ex + ez * ez);
        if (away > s.half - 0.8) continue;
        const score = away / s.half - 1;
        if (score < off) {
          off = score;
          best = y;
          this.under = s;
        }
        continue;
      }
      // The foot of a ramp counts as well, or a car there would climb onto the ramp next to it.
      if (y <= ground - 0.3 || y > from + STEP_UP) continue;
      const score = Math.abs(y - near) < STEP_UP ? Math.sqrt(ex * ex + ez * ez) / s.half + Math.abs(y - near) : 2 + near - y;
      if (score < off) {
        off = score;
        best = Math.max(y, ground);
        this.under = s;
      }
    }
    return best;
  }

  /** Whether a point lies in an open cutting. */
  open(x: number, z: number) {
    for (const s of this.cells.get(Math.floor(x / CELL) * 8192 + Math.floor(z / CELL)) ?? []) {
      if (!s.sunk || s.covered) continue;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.l2));
      if (Math.hypot(x - s.ax - s.dx * t, z - s.az - s.dz * t) < s.half - 0.6) return true;
    }
    return false;
  }

  /** Whether any deck covers a point, at whatever height. */
  covers(x: number, z: number, margin = 0) {
    for (const s of this.cells.get(Math.floor(x / CELL) * 8192 + Math.floor(z / CELL)) ?? []) {
      if (s.covered) continue;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.l2));
      if (Math.hypot(x - s.ax - s.dx * t, z - s.az - s.dz * t) < s.half + margin) return true;
    }
    return false;
  }
}
