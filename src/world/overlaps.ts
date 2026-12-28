import { flatArea } from './ground';
import type { Building, CityMap } from './osmLoader';

/**
 * OpenStreetMap often draws a building twice: once as a whole and again as its parts. Where two of
 * them share a wall or a roof, both would be drawn at the same depth and flicker through each other.
 */

/** How far the hidden wall or roof is pulled back, in metres. */
const GAP = 0.06;
/** Surfaces closer than this fight. */
const TOUCH = 0.04;
const CELL = 12;
const PARALLEL = 0.9995;

interface Wall {
  building: number;
  ring: number[];
  /** Offsets of the two corners in the ring. */
  a: number;
  b: number;
  /** Unit vector out of the building. */
  nx: number;
  nz: number;
}

const bottom = (b: Building) => b.y + b.base;
const top = (b: Building) => b.y + b.height;

/** Calls `visit` for every pair of items whose boxes share a grid cell, once per shared cell. */
function pairs<T>(items: T[], box: (t: T) => [number, number, number, number], visit: (a: T, b: T) => void) {
  const grid = new Map<number, number[]>();
  items.forEach((it, i) => {
    const [x0, z0, x1, z1] = box(it);
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const k = cx * 8192 + cz;
        const list = grid.get(k);
        if (!list) {
          grid.set(k, [i]);
          continue;
        }
        for (const j of list) visit(items[j], it);
        list.push(i);
      }
  });
}

function wallsOf(buildings: Building[]): Wall[] {
  const out: Wall[] = [];
  buildings.forEach((building, i) => building.rings.forEach((ring, k) => {
    // Outer rings and holes wind either way in the data.
    const side = flatArea(ring) > 0 === k > 0 ? 1 : -1;
    for (let a = 0; a < ring.length; a += 2) {
      const b = (a + 2) % ring.length;
      const dx = ring[b] - ring[a], dz = ring[b + 1] - ring[a + 1];
      const len = Math.hypot(dx, dz);
      if (len > 0.3) out.push({ building: i, ring, a, b, nx: (-dz / len) * side, nz: (dx / len) * side });
    }
  }));
  return out;
}

/**
 * How far wall `w` must be pulled back to stand clear behind wall `v`: 0 when they do not touch.
 * Both face the same way; walls that face each other are never seen together.
 */
export function clash(w: Wall, v: Wall): number {
  if (w.nx * v.nx + w.nz * v.nz < PARALLEL) return 0;
  const [ux, uz] = [v.nz, -v.nx];
  const along = (r: number[], i: number) => (r[i] - v.ring[v.a]) * ux + (r[i + 1] - v.ring[v.a + 1]) * uz;
  const out = (r: number[], i: number) => (r[i] - v.ring[v.a]) * v.nx + (r[i + 1] - v.ring[v.a + 1]) * v.nz;
  const [w0, w1, v1] = [along(w.ring, w.a), along(w.ring, w.b), along(v.ring, v.b)];
  const lo = Math.max(Math.min(w0, w1), Math.min(0, v1)), hi = Math.min(Math.max(w0, w1), Math.max(0, v1));
  if (hi - lo < 0.2) return 0;
  const [o0, o1] = [out(w.ring, w.a), out(w.ring, w.b)];
  const at = (t: number) => o0 + ((o1 - o0) * (t - w0)) / (w1 - w0);
  const [p, q] = [at(lo), at(hi)];
  if (p * q > 0 && Math.min(Math.abs(p), Math.abs(q)) > TOUCH) return 0;
  return Math.max(p, q) + GAP;
}

const settled = new WeakSet<object>();

/** Pull one of every two coinciding walls and roofs back behind the other. Returns how many were moved. */
export function separateOverlaps(map: Pick<CityMap, 'buildings'>): number {
  const { buildings } = map;
  // A map is kept between runs.
  if (settled.has(buildings)) return 0;
  settled.add(buildings);
  let moved = 0;
  // A wall pulled clear of one neighbour can land on another, so look again a few times.
  for (let pass = 0; pass < 4; pass++) {
    const back = new Map<Wall, number>();
    pairs(wallsOf(buildings), ({ ring, a, b }) => [Math.min(ring[a], ring[b]) - 0.1, Math.min(ring[a + 1], ring[b + 1]) - 0.1, Math.max(ring[a], ring[b]) + 0.1, Math.max(ring[a + 1], ring[b + 1]) + 0.1], (v, w) => {
      if (v.building === w.building || v.nx * w.nx + v.nz * w.nz < PARALLEL) return;
      const p = buildings[v.building], q = buildings[w.building];
      if (Math.min(top(p), top(q)) - Math.max(bottom(p), bottom(q)) < 0.2) return;
      // The taller building keeps its wall, so its front is one piece from pavement to roof.
      const [front, behind] = top(q) > top(p) + 0.01 ? [w, v] : [v, w];
      const by = clash(behind, front);
      if (by > 0) back.set(behind, Math.max(back.get(behind) ?? 0, by));
    });
    for (const [{ ring, a, b, nx, nz }, by] of back)
      for (const i of [a, b]) {
        ring[i] -= nx * by;
        ring[i + 1] -= nz * by;
      }
    moved += back.size;
    if (!back.size) break;
  }
  return moved + separateRoofs(buildings);
}

function separateRoofs(buildings: Building[]): number {
  let moved = 0;
  const box = (b: Building): [number, number, number, number] => {
    const r = b.rings[0];
    let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < r.length; i += 2) {
      x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
      z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
    }
    return [x0, z0, x1, z1];
  };
  const boxes = new Map(buildings.map((b) => [b, box(b)]));
  pairs(buildings, (b) => boxes.get(b)!, (p, q) => {
    if (Math.abs(top(p) - top(q)) > TOUCH) return;
    const [a, b] = [boxes.get(p)!, boxes.get(q)!];
    // Neighbours that merely touch are fine; only a real overlap counts.
    if (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) < 0.5 || Math.min(a[3], b[3]) - Math.max(a[1], b[1]) < 0.5) return;
    const small = (a[2] - a[0]) * (a[3] - a[1]) < (b[2] - b[0]) * (b[3] - b[1]) ? p : q;
    small.height -= GAP + Math.max(0, top(small) - top(small === p ? q : p));
    moved++;
  });
  return moved;
}
