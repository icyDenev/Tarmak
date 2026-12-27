import { clamp } from '../util';

/** Road classes: m motorway/trunk, p primary, s secondary, t tertiary, r residential, w pedestrian street. */
export type RoadKind = 'm' | 'p' | 's' | 't' | 'r' | 'w';

export interface Road {
  /** x, z pairs in metres. */
  pts: number[];
  kind: RoadKind;
  width: number;
  lanes: number;
  oneway: boolean;
  parking: boolean;
  cobble: boolean;
  name: string;
  localName: string;
}

export interface GraphNode {
  id: number;
  x: number;
  z: number;
  edges: number[];
  signal: boolean;
  /** Half-width of the widest road that meets here. */
  radius: number;
}

export interface GraphEdge {
  id: number;
  a: number;
  b: number;
  road: Road;
  pts: number[];
  /** Distance along the edge at each point. */
  cum: number[];
  len: number;
  /** Part of the main connected network that AI cars use. */
  drivable: boolean;
}

export interface EdgePos {
  edge: number;
  /** Distance from node `a`. */
  s: number;
  dist: number;
  x: number;
  z: number;
}

const CELL = 60;
const key = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;
const SPEED: Record<RoadKind, number> = { m: 25, p: 18, s: 16, t: 13, r: 10, w: 4 };

export class RoadGraph {
  nodes: GraphNode[] = [];
  edges: GraphEdge[] = [];
  private grid = new Map<number, number[]>();

  constructor(roads: Road[], signals: { x: number; z: number }[] = []) {
    const uses = new Map<string, number>();
    for (const r of roads) {
      const n = r.pts.length / 2;
      for (let i = 0; i < n; i++) {
        const k = key(r.pts[i * 2], r.pts[i * 2 + 1]);
        uses.set(k, (uses.get(k) ?? 0) + (i === 0 || i === n - 1 ? 2 : 1));
      }
    }
    const ids = new Map<string, number>();
    const nodeAt = (x: number, z: number) => {
      const k = key(x, z);
      let id = ids.get(k);
      if (id === undefined) {
        id = this.nodes.length;
        ids.set(k, id);
        this.nodes.push({ id, x, z, edges: [], signal: false, radius: 0 });
      }
      return id;
    };
    for (const road of roads) {
      const n = road.pts.length / 2;
      let start = 0;
      for (let i = 1; i < n; i++) {
        if (i < n - 1 && (uses.get(key(road.pts[i * 2], road.pts[i * 2 + 1])) ?? 0) < 2) continue;
        const pts = road.pts.slice(start * 2, i * 2 + 2);
        start = i;
        const cum = [0];
        for (let j = 1; j < pts.length / 2; j++)
          cum.push(cum[j - 1] + Math.hypot(pts[j * 2] - pts[j * 2 - 2], pts[j * 2 + 1] - pts[j * 2 - 1]));
        const len = cum[cum.length - 1];
        if (len < 0.3) continue;
        const a = nodeAt(pts[0], pts[1]);
        const b = nodeAt(pts[pts.length - 2], pts[pts.length - 1]);
        const id = this.edges.length;
        this.edges.push({ id, a, b, road, pts, cum, len, drivable: road.kind !== 'w' });
        for (const v of [a, b]) {
          this.nodes[v].edges.push(id);
          this.nodes[v].radius = Math.max(this.nodes[v].radius, road.width / 2);
        }
      }
    }
    for (const e of this.edges)
      for (let i = 0; i < e.pts.length / 2 - 1; i++) {
        const [x0, z0, x1, z1] = [e.pts[i * 2], e.pts[i * 2 + 1], e.pts[i * 2 + 2], e.pts[i * 2 + 3]];
        for (let cx = Math.floor(Math.min(x0, x1) / CELL); cx <= Math.floor(Math.max(x0, x1) / CELL); cx++)
          for (let cz = Math.floor(Math.min(z0, z1) / CELL); cz <= Math.floor(Math.max(z0, z1) / CELL); cz++) {
            const g = cx * 4096 + cz;
            const list = this.grid.get(g);
            if (!list) this.grid.set(g, [e.id]);
            else if (list[list.length - 1] !== e.id) list.push(e.id);
          }
      }
    this.markNetwork();
    for (const s of signals) {
      let best: GraphNode | null = null;
      let bd = 28;
      for (const n of this.nodes) {
        if (this.degree(n) < 3) continue;
        const d = Math.hypot(n.x - s.x, n.z - s.z);
        if (d < bd) [bd, best] = [d, n];
      }
      if (best) best.signal = true;
    }
  }

  /** Number of car roads that meet at a node. */
  degree(n: GraphNode) {
    let d = 0;
    for (const e of n.edges) if (this.edges[e].road.kind !== 'w') d++;
    return d;
  }

  /**
   * Keep AI traffic on the largest network where every road can be left again: dead-end one-way
   * streets at the district's edge are dropped, then the largest connected piece is kept.
   */
  private markNetwork() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of this.edges) {
        if (!e.drivable || !e.road.oneway) continue;
        const leaves = this.nodes[e.b].edges.some((o) => o !== e.id && this.canEnter(this.edges[o], e.b));
        const enters = this.nodes[e.a].edges.some((o) => o !== e.id && this.canLeaveTo(this.edges[o], e.a));
        if (!leaves || !enters) {
          e.drivable = false;
          changed = true;
        }
      }
    }
    const comp = new Int32Array(this.nodes.length).fill(-1);
    const size: number[] = [];
    for (const n of this.nodes) {
      if (comp[n.id] >= 0) continue;
      const c = size.length;
      let total = 0;
      const stack = [n.id];
      comp[n.id] = c;
      while (stack.length) {
        const v = stack.pop()!;
        for (const id of this.nodes[v].edges) {
          const e = this.edges[id];
          if (!e.drivable) continue;
          total += e.len;
          const w = e.a === v ? e.b : e.a;
          if (comp[w] < 0) {
            comp[w] = c;
            stack.push(w);
          }
        }
      }
      size.push(total);
    }
    const main = size.indexOf(Math.max(...size));
    for (const e of this.edges) if (comp[e.a] !== main) e.drivable = false;
  }

  private canEnter(e: GraphEdge, node: number) {
    return e.drivable && (e.a === node || (e.b === node && !e.road.oneway));
  }
  private canLeaveTo(e: GraphEdge, node: number) {
    return e.drivable && (e.b === node || (e.a === node && !e.road.oneway));
  }

  /** Legal exits from a node. */
  exits(node: number) {
    return this.nodes[node].edges.filter((id) => this.canEnter(this.edges[id], node));
  }

  /** Point and unit direction at distance s along an edge. */
  at(edge: GraphEdge, s: number, out = { x: 0, z: 0, dx: 0, dz: 0 }) {
    s = clamp(s, 0, edge.len);
    let i = 1;
    while (i < edge.cum.length - 1 && edge.cum[i] < s) i++;
    const l = edge.cum[i] - edge.cum[i - 1] || 1;
    const t = (s - edge.cum[i - 1]) / l;
    const p = edge.pts;
    const [x0, z0, x1, z1] = [p[i * 2 - 2], p[i * 2 - 1], p[i * 2], p[i * 2 + 1]];
    out.x = x0 + (x1 - x0) * t;
    out.z = z0 + (z1 - z0) * t;
    out.dx = (x1 - x0) / l;
    out.dz = (z1 - z0) / l;
    return out;
  }

  nearest(x: number, z: number, maxDist = 200, accept: (e: GraphEdge) => boolean = () => true): EdgePos | null {
    let best: EdgePos | null = null;
    let bd = maxDist;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const rings = Math.ceil(maxDist / CELL);
    for (let r = 0; r <= rings; r++) {
      if (best && bd < (r - 1) * CELL) break;
      for (let i = -r; i <= r; i++)
        for (let j = -r; j <= r; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
          for (const id of this.grid.get((cx + i) * 4096 + cz + j) ?? []) {
            const e = this.edges[id];
            if (!accept(e)) continue;
            for (let k = 0; k < e.pts.length / 2 - 1; k++) {
              const x0 = e.pts[k * 2];
              const z0 = e.pts[k * 2 + 1];
              const dx = e.pts[k * 2 + 2] - x0;
              const dz = e.pts[k * 2 + 3] - z0;
              const l2 = dx * dx + dz * dz || 1;
              const t = clamp(((x - x0) * dx + (z - z0) * dz) / l2, 0, 1);
              const px = x0 + dx * t;
              const pz = z0 + dz * t;
              const d = Math.hypot(x - px, z - pz);
              if (d < bd) {
                bd = d;
                best = { edge: id, s: e.cum[k] + Math.sqrt(l2) * t, dist: d, x: px, z: pz };
              }
            }
          }
        }
    }
    return best;
  }

  /**
   * A* over the network. Returns node ids from the start to the goal, or null.
   * With `lawful` false (police), one-way streets may be driven the wrong way at a cost.
   */
  route(from: number, to: number, lawful = false, avoid?: Set<number>): number[] | null {
    if (from === to) return [from];
    const goal = this.nodes[to];
    const h = (n: GraphNode) => Math.hypot(n.x - goal.x, n.z - goal.z) / 25;
    const g = new Map<number, number>([[from, 0]]);
    const prev = new Map<number, number>();
    const closed = new Set<number>();
    const heap: [number, number][] = [[h(this.nodes[from]), from]];
    while (heap.length) {
      const [, v] = heapPop(heap);
      if (v === to) {
        const path = [v];
        let c = v;
        while (prev.has(c)) path.push((c = prev.get(c)!));
        return path.reverse();
      }
      if (closed.has(v)) continue;
      closed.add(v);
      for (const id of this.nodes[v].edges) {
        const e = this.edges[id];
        if (!e.drivable) continue;
        const against = e.road.oneway && e.b === v;
        if (against && lawful) continue;
        const w = e.a === v ? e.b : e.a;
        if (closed.has(w)) continue;
        let cost = e.len / SPEED[e.road.kind];
        if (against) cost *= 1.5;
        if (avoid?.has(w)) cost += 25;
        const ng = g.get(v)! + cost;
        if (ng < (g.get(w) ?? Infinity)) {
          g.set(w, ng);
          prev.set(w, v);
          heapPush(heap, [ng + h(this.nodes[w]), w]);
        }
      }
    }
    return null;
  }

  edgeBetween(a: number, b: number): GraphEdge | null {
    let best: GraphEdge | null = null;
    for (const id of this.nodes[a].edges) {
      const e = this.edges[id];
      if ((e.a === a && e.b === b) || (e.b === a && e.a === b)) if (!best || e.len < best.len) best = e;
    }
    return best;
  }

  /** Roads whose centre line passes within `r` of a point. */
  forNearby(x: number, z: number, r: number, fn: (e: GraphEdge) => void) {
    const seen = new Set<number>();
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++)
        for (const id of this.grid.get(cx * 4096 + cz) ?? [])
          if (!seen.has(id)) {
            seen.add(id);
            fn(this.edges[id]);
          }
  }

  /** Smallest distance from a point to the edge of any carriageway (negative when on a road). */
  clearance(x: number, z: number, r: number, skip = -1) {
    let best = Infinity;
    this.forNearby(x, z, r + 20, (e) => {
      if (e.id === skip) return;
      for (let k = 0; k < e.pts.length / 2 - 1; k++) {
        const x0 = e.pts[k * 2];
        const z0 = e.pts[k * 2 + 1];
        const dx = e.pts[k * 2 + 2] - x0;
        const dz = e.pts[k * 2 + 3] - z0;
        const t = clamp(((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        best = Math.min(best, Math.hypot(x - x0 - dx * t, z - z0 - dz * t) - e.road.width / 2);
      }
    });
    return best;
  }
}

function heapPush(h: [number, number][], v: [number, number]) {
  h.push(v);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function heapPop(h: [number, number][]) {
  const top = h[0];
  const last = h.pop()!;
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (l + 1 < h.length && h[l + 1][0] < h[m][0]) m = l + 1;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}
