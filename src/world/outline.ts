import type { GraphEdge, RoadGraph } from './roadGraph';

/** The course of a road as it is drawn: how wide it is at every point, and which way it points at its ends. */
export interface Outline {
  pts: number[];
  cum: number[];
  /** Half the width of the carriageway at every point. */
  hw: number[];
  ys?: number[];
  len: number;
  /** Direction at the start and the end, shared with the road that goes on from there. */
  d0: [number, number] | null;
  d1: [number, number] | null;
}

/** A road that changes its width does so over this many metres. */
const TAPER = 16;
const known = new WeakMap<GraphEdge, Outline>();

const direction = (e: GraphEdge, end: boolean, away: boolean): [number, number] => {
  const n = e.pts.length;
  const [i, j] = end ? [n - 4, n - 2] : [0, 2];
  const l = (Math.hypot(e.pts[j] - e.pts[i], e.pts[j + 1] - e.pts[i + 1]) || 1) * (away === end ? -1 : 1);
  return [(e.pts[j] - e.pts[i]) / l, (e.pts[j + 1] - e.pts[i + 1]) / l];
};

/** Roads that follow each other share the angle and the width of the joint, so nothing gapes or juts out there. */
export function outlineOf(graph: RoadGraph, e: GraphEdge): Outline {
  const had = known.get(e);
  if (had) return had;
  const own = e.road.width / 2;
  const end = (node: number, last: boolean): { d: [number, number] | null; w: number } => {
    const here = direction(e, last, !last);
    let best = 0.6, d: [number, number] | null = null, w = own, cars = 0;
    for (const id of graph.nodes[node].edges) {
      const o = graph.edges[id];
      if (o === e || (o.road.kind === 'w') !== (e.road.kind === 'w')) continue;
      cars++;
      // Both seen in the direction in which this road is drawn.
      const there = direction(o, o.b === node, last);
      const cos = here[0] * there[0] + here[1] * there[1];
      if (cos <= best) continue;
      best = cos;
      const l = Math.hypot(here[0] + there[0], here[1] + there[1]);
      d = [(here[0] + there[0]) / l, (here[1] + there[1]) / l];
      w = Math.min(own, o.road.width / 2);
    }
    // At a junction the corners hide the change.
    return { d, w: cars === 1 ? w : own };
  };
  const [a, b] = [end(e.a, false), end(e.b, true)];
  const out: Outline = { pts: e.pts, cum: e.cum, ys: e.ys, hw: e.cum.map(() => own), len: e.len, d0: a.d, d1: b.d };
  if (a.w < own - 0.1 || b.w < own - 0.1) {
    const run = Math.min(TAPER, e.len * 0.45);
    const stops = [...e.cum];
    if (a.w < own) stops.push(run);
    if (b.w < own) stops.push(e.len - run);
    stops.sort((p, q) => p - q);
    out.pts = [];
    out.cum = [];
    out.hw = [];
    if (e.ys) out.ys = [];
    let k = 0;
    for (const s of stops) {
      if (out.cum.length && s - out.cum[out.cum.length - 1] < 0.05) continue;
      while (k < e.cum.length - 2 && e.cum[k + 1] <= s) k++;
      const t = (s - e.cum[k]) / (e.cum[k + 1] - e.cum[k] || 1);
      const mix = (v: number[], n: number, c: number) => v[k * n + c] + (v[(k + 1) * n + c] - v[k * n + c]) * t;
      out.pts.push(mix(e.pts, 2, 0), mix(e.pts, 2, 1));
      out.cum.push(s);
      out.hw.push(Math.min(own, a.w + ((own - a.w) * s) / run, b.w + ((own - b.w) * (e.len - s)) / run));
      if (e.ys) out.ys!.push(mix(e.ys, 1, 0));
    }
  }
  known.set(e, out);
  return out;
}

/** Offset both sides of a polyline by `w`, mitred at the bends. Returns [leftX, leftZ, rightX, rightZ] per point. */
export function offsetSides(pts: number[], w: number | number[], d0: [number, number] | null = null, d1: [number, number] | null = null): number[] {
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
    if (i === 0 && d0) [tx, tz] = d0;
    if (i === n - 1 && d1) [tx, tz] = d1;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const cos = Math.max(0.5, i === n - 1 ? tx * ax + tz * az : tx * bx + tz * bz);
    const half = typeof w === 'number' ? w : w[i];
    // Right of travel is (-dz, dx).
    const rx = (-tz * half) / cos;
    const rz = (tx * half) / cos;
    out.push(pts[i * 2] - rx, pts[i * 2 + 1] - rz, pts[i * 2] + rx, pts[i * 2 + 1] + rz);
  }
  return out;
}

/** The parts of a convex polygon outside a convex four-sided one. Whatever its corners carry after x and z is carried on. */
export function cutOut<C extends number[]>(poly: C[], quad: number[]): C[][] {
  let area = 0;
  for (let i = 0, j = 6; i < 8; j = i, i += 2) area += quad[j] * quad[i + 1] - quad[i] * quad[j + 1];
  if (Math.abs(area) < 1e-3) return [poly];
  const out: C[][] = [];
  let rest = poly;
  for (let i = 0; i < 8; i += 2) {
    const j = (i + 2) % 8;
    const [ex, ez] = [quad[j] - quad[i], quad[j + 1] - quad[i + 1]], l = (Math.hypot(ex, ez) || 1) * Math.sign(area);
    // Above zero on the inner side of this edge.
    const side = (c: C) => (ex * (c[1] - quad[i + 1]) - ez * (c[0] - quad[i])) / l;
    const d = rest.map(side);
    if (d.every((v) => v <= 1e-4)) return [poly];
    const inner: C[] = [], outer: C[] = [];
    rest.forEach((c, k) => {
      const m = (k + 1) % rest.length;
      if (d[k] >= -1e-6) inner.push(c);
      if (d[k] <= 1e-6) outer.push(c);
      if ((d[k] > 1e-6 && d[m] < -1e-6) || (d[k] < -1e-6 && d[m] > 1e-6)) {
        const t = d[k] / (d[k] - d[m]);
        const p = c.map((v, q) => v + (rest[m][q] - v) * t) as C;
        inner.push(p);
        outer.push(p);
      }
    });
    if (outer.length > 2) out.push(outer);
    rest = inner;
    if (rest.length < 3) return out;
  }
  return out;
}

/**
 * Whether the edge of a deck or cutting at this point lies on another carriageway at the same height, so that no
 * wall may stand there. A road that merely goes on where this one ends does not count.
 */
export function joinsLane(graph: RoadGraph, e: GraphEdge, x: number, z: number, y: number, land: number): boolean {
  let joins = false;
  graph.forNearby(x, z, 14, (f) => {
    if (f === e || joins || (!f.ys && Math.abs(land - y) > 0.5)) return;
    const { pts, hw, ys } = outlineOf(graph, f);
    for (let i = 0; i + 1 < hw.length; i++) {
      const [ax, az] = [pts[i * 2], pts[i * 2 + 1]], dx = pts[i * 2 + 2] - ax, dz = pts[i * 2 + 3] - az;
      const l2 = dx * dx + dz * dz || 1, raw = ((x - ax) * dx + (z - az) * dz) / l2;
      if ((raw < 0 && !i) || (raw > 1 && i + 2 === hw.length)) continue;
      const t = Math.max(0, Math.min(1, raw));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) > hw[i] + (hw[i + 1] - hw[i]) * t + 0.2) continue;
      if (ys && Math.abs(ys[i] + (ys[i + 1] - ys[i]) * t - y) > 2.2) continue;
      joins = true;
      return;
    }
  });
  return joins;
}
