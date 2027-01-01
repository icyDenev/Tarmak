import * as THREE from 'three';
import { chamfered, turned } from './props/shapes';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DECK, type DeckShape } from './ground';
import { cyl, GLOW, part } from './propModels';
import type { GraphEdge, RoadGraph } from './roadGraph';

/** What lines the streets of Varna, after photos of them: steel masts, pipe fences, crash barriers and bridge railings. */

type P3 = readonly [number, number, number];

/** Straight bars, collected as plain numbers: thousands of them make one shape. */
export class Bars {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private glow: number[] = [];
  private c = new THREE.Color();

  /** A bar from a to b, `w` wide and `h` high, without its ends. With `flat` only the two sides are drawn. */
  add(a: P3, b: P3, w: number, h: number, color: string, metal = 0.5, flat = false) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, run = Math.hypot(d[0], d[2]);
    // Across: level, at a right angle to the bar; upright bars get any level direction.
    const s = run > 0.01 ? [-d[2] / run, 0, d[0] / run] : [1, 0, 0];
    const u = [(s[1] * d[2] - s[2] * d[1]) / l, (s[2] * d[0] - s[0] * d[2]) / l, (s[0] * d[1] - s[1] * d[0]) / l];
    const at = (p: P3, i: number, j: number) => [0, 1, 2].map((k) => p[k] + (s[k] * w * i + u[k] * h * j) / 2);
    const { r, g, b: bl } = this.c.set(color);
    const face = (i0: number, j0: number, i1: number, j1: number, n: number[]) => {
      const q = [at(a, i0, j0), at(a, i1, j1), at(b, i1, j1), at(b, i0, j0)];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        this.pos.push(...q[k]);
        this.nor.push(...n);
        this.col.push(r, g, bl);
        this.glow.push(0, metal);
      }
    };
    const back = (n: number[]) => n.map((v) => -v);
    face(1, 1, 1, -1, s);
    face(-1, -1, -1, 1, back(s));
    if (flat) return;
    face(-1, 1, 1, 1, u);
    face(1, -1, -1, -1, back(u));
  }
  /** The shape of all bars, turned the right way out. */
  geometry(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const { pos, nor } = this;
    for (let i = 0; i < pos.length; i += 9) {
      const e = [0, 1, 2].map((k) => pos[i + 3 + k] - pos[i + k]), f = [0, 1, 2].map((k) => pos[i + 6 + k] - pos[i + k]);
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      if (n[0] * nor[i] + n[1] * nor[i + 1] + n[2] * nor[i + 2] < 0) for (let k = 0; k < 3; k++) [pos[i + 3 + k], pos[i + 6 + k]] = [pos[i + 6 + k], pos[i + 3 + k]];
    }
    const g = new THREE.BufferGeometry();
    for (const [name, list, size] of [['position', pos, 3], ['normal', nor, 3], ['color', this.col, 3], ['aGlow', this.glow, 2]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(list), size));
    return g;
  }
}

const ZINC = '#a3a9ab', BLUE = '#4a7f9f';

/** Tall tapered steel mast with one arm over the road (+x). The lamp hangs at LAMP_HEAD.mast. */
export const mastGeometry = () => mergeGeometries([
  // A flange on a concrete footing, a tapered pole with a collar where its two lengths meet.
  part(chamfered(0.56, 0.06, 0.56, 0.02), '#a7a298'), part(turned([[0.22, 0.06], [0.22, 0.09], [0.14, 0.11], [0.11, 0.3], [0.088, 4.2], [0.1, 4.22], [0.1, 4.34], [0.08, 4.36], [0.055, 9.02], [0, 9.06]], 9), '#959b9d', 0, 1),
  ...[0.8, 2.36, 3.93, 5.5].map((a) => part(cyl(0.02, 0.018, 0.04, Math.cos(a) * 0.185, 0.09, Math.sin(a) * 0.185, 5), '#6d7376', 0, 1)),
  part(new THREE.CylinderGeometry(0.035, 0.05, 1.7, 6).rotateZ(-Math.PI / 2 + 0.16).translate(0.82, 9.08, 0), '#959b9d', 0, 1),
  part(new THREE.BoxGeometry(0.72, 0.1, 0.25).rotateZ(0.1).translate(1.95, 9.24, 0), '#6d7376', 0, 1), part(new THREE.BoxGeometry(0.46, 0.03, 0.19).rotateZ(0.1).translate(2, 9.18, 0), '#fff2dc', GLOW.lamp),
  // The door to the wiring, and a band of old posters.
  part(new THREE.BoxGeometry(0.1, 0.36, 0.02).translate(0, 0.75, 0.105), '#7b8183', 0, 1), part(cyl(0.106, 0.104, 0.32, 0, 1.4, 0, 10), '#cfcabb'),
]);

/** Pipe fence between two carriageways, as long as 2.5 m, along x. */
export function fenceGeometry(): THREE.BufferGeometry {
  const b = new Bars();
  for (const x of [-1.25, 1.2]) b.add([x, 0, 0], [x, 1.08, 0], 0.055, 0.055, ZINC, 1);
  for (const y of [0.2, 1.05]) b.add([-1.25, y, 0], [1.25, y, 0], 0.045, 0.045, ZINC, 1);
  for (let x = -1; x < 1.15; x += 0.24) b.add([x, 0.2, 0], [x, 1.05, 0], 0.022, 0.022, ZINC, 1, true);
  return b.geometry()!;
}

/** The high bridge to Asparuhovo, which has blue railings and wires for trolleybuses. */
const highBridge = (x: number, z: number) => x > -2700 && x < -1600 && z > 120 && z < 2250;

/** Railings, crash barriers and wires of a bridge. */
export function deckFurniture({ edge, sides }: DeckShape, graph: RoadGraph, bars: Bars) {
  const { road, ys } = edge;
  if (road.sunk || !ys) return;
  const [mx, mz] = [edge.pts[edge.pts.length >> 2 << 1], edge.pts[(edge.pts.length >> 2 << 1) + 1]];
  const high = highBridge(mx, mz) && (road.kind === 'm' || road.kind === 'p') && road.width > 7;
  const barrier = (road.kind === 'm' || road.kind === 'p') && road.width > 7;
  const colour = high ? BLUE : ZINC;
  for (const s of sides) {
    if (!s.rail) continue;
    // Between the carriageways of the high bridge there is only the crash barrier.
    const inner = high && road.oneway && !s.right;
    const len = Math.hypot(s.x1 - s.x0, s.z1 - s.z0);
    if (len < 0.3) continue;
    const at = (t: number, y: number, inwards = 0.12): P3 => [s.x0 + (s.x1 - s.x0) * t - s.nx * inwards, s.y0 + (s.y1 - s.y0) * t + y, s.z0 + (s.z1 - s.z0) * t - s.nz * inwards];
    const posts = Math.max(1, Math.round(len / 2.4));
    if (!inner) for (const [y, w] of [[1.12, 0.075], [0.42, 0.045]]) bars.add(at(0, y), at(1, y), w, w, colour, 0.35);
    if (!inner) for (let i = 0; i < posts; i++) {
      bars.add(at(i / posts, 0.25), at(i / posts, 1.12), 0.07, 0.07, colour, 0.35);
      for (let k = 1; k < 7; k++) bars.add(at((i + k / 7) / posts, 0.42), at((i + k / 7) / posts, 1.12), 0.028, 0.028, colour, 0.35, true);
    }
    if (!barrier) continue;
    // Steel barrier beside the lane: a folded band on short posts.
    for (const y of [0.56, 0.74]) bars.add(at(0, y, 1.02), at(1, y, 1.02), 0.07, 0.11, '#a9adac', 0.8);
    bars.add(at(0, 0.65, 0.99), at(1, 0.65, 0.99), 0.03, 0.12, '#8d9291', 0.8);
    for (let i = 0; i < posts; i++) bars.add(at(i / posts, 0, 0.95), at(i / posts, 0.72, 0.95), 0.09, 0.09, '#8d9291', 0.8);
  }
  if (!high) return;
  const p = { x: 0, z: 0, dx: 0, dz: 0 }, n = Math.max(1, Math.round(edge.len / 15));
  const wire = (s: number, off: number): P3 => {
    graph.at(edge, s, p);
    return [p.x - p.dz * off, graph.deckAt(edge, s)! + 5.75, p.z + p.dx * off];
  };
  for (let i = 0; i < n; i++) for (const off of [1.35, 1.95]) bars.add(wire((i * edge.len) / n, off), wire(((i + 1) * edge.len) / n, off), 0.03, 0.03, '#34383a', 0.5);
}
/** Beams under a bridge, and the heads its piers carry them on. */
export function deckBeams({ edge, piers }: DeckShape, bars: Bars) {
  const { road, ys, pts } = edge;
  if (road.sunk || !ys) return;
  const high = highBridge(pts[0], pts[1]) && road.width > 7, deep = high ? 1.7 : 0.7, grey = '#8d8a82';
  const off = road.width * (road.width > 9 ? 0.3 : 0.24);
  for (let i = 0; i + 1 < ys.length; i++) {
    const [x0, z0, x1, z1] = pts.slice(i * 2, i * 2 + 4), l = Math.hypot(x1 - x0, z1 - z0) || 1, [nx, nz] = [-(z1 - z0) / l, (x1 - x0) / l];
    const y = -DECK - deep / 2 + 0.05;
    for (const s of [-off, off]) bars.add([x0 + nx * s, ys[i] + y, z0 + nz * s], [x1 + nx * s, ys[i + 1] + y, z1 + nz * s], high ? 1.3 : 0.6, deep, grey, 0);
  }
  for (const p of piers) {
    if (p.top - p.foot < 9) continue;
    const [ax, az] = [Math.cos(p.yaw), -Math.sin(p.yaw)], w = Math.min(road.width * 0.5, p.hw + (high ? 2 : 1.2)), y = p.top - deep - 0.45;
    bars.add([p.x - ax * w, y, p.z - az * w], [p.x + ax * w, y, p.z + az * w], p.hl * 2 + 0.3, 1, grey, 0);
  }
}

/** Steel crash barrier along a line of points on the ground. */
export function crashBarrier(pts: number[], y: (x: number, z: number) => number, bars: Bars) {
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const [x0, z0, x1, z1] = pts.slice(i, i + 4), [h0, h1] = [y(x0, z0), y(x1, z1)];
    for (const [h, w] of [[0.54, 0.09], [0.63, 0.04], [0.72, 0.09]]) bars.add([x0, h0 + h, z0], [x1, h1 + h, z1], w, 0.1, w > 0.05 ? '#a9adac' : '#8d9291', 0.8);
    bars.add([x0, h0 - 0.1, z0], [x0, h0 + 0.7, z0], 0.08, 0.1, '#8d9291', 0.8);
  }
}

/** Whether the lamp masts of this road also carry wires. */
export const wired = (e: GraphEdge) => highBridge(e.pts[0], e.pts[1]) && !!e.ys && (e.road.kind === 'm' || e.road.kind === 'p') && e.road.width > 7;
/** The arm that holds them. */
export function wireArm(x: number, y: number, z: number, dx: number, dz: number, bars: Bars) {
  bars.add([x, y + 6.3, z], [x + dx * 4.6, y + 6.1, z + dz * 4.6], 0.05, 0.05, '#5b6164', 1);
  bars.add([x, y + 7.2, z], [x + dx * 3.4, y + 6.15, z + dz * 3.4], 0.02, 0.02, '#5b6164', 1, true);
}

const known = new WeakMap<GraphEdge, boolean>();
/** Whether the way back runs close beside this one-way road, on its left, with only a strip of grass between them. */
export function hasMedian(graph: RoadGraph, e: GraphEdge): boolean {
  let is = known.get(e);
  if (is !== undefined) return is;
  is = false;
  if (e.road.oneway && !e.ys && !e.rural && 'mpst'.includes(e.road.kind) && e.len > 20) {
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    graph.at(e, e.len / 2, p);
    graph.forNearby(p.x, p.z, 34, (o) => {
      if (is || o === e || !o.road.oneway || o.ys || !'mpst'.includes(o.road.kind)) return;
      for (let i = 0; i + 3 < o.pts.length; i += 2) {
        const [ox, oz] = [o.pts[i], o.pts[i + 1]], [vx, vz] = [o.pts[i + 2] - ox, o.pts[i + 3] - oz], l = Math.hypot(vx, vz) || 1;
        if ((vx * p.dx + vz * p.dz) / l > -0.9) continue;
        const t = ((p.x - ox) * vx + (p.z - oz) * vz) / (l * l);
        if (t < 0 || t > 1) continue;
        const [x, z] = [ox + vx * t - p.x, oz + vz * t - p.z], left = x * p.dz - z * p.dx;
        const strip = left - (e.road.width + o.road.width) / 2;
        if (strip > 1 && strip < 16) is = true;
      }
    });
  }
  known.set(e, is);
  return is;
}
