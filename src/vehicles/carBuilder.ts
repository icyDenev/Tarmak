import * as THREE from 'three';
import type { CarBody } from '../config';
import type { StreetModel } from './streetFormat';
import { SURF } from './surfaces';

export { SURF };

/** Surfaces that only the cars of other drivers have: wheels whose spokes are painted on, the dark inside of a wheel, number plates. */
export const STREET_SURF = { ...SURF, spokes: 21, well: 22, plate: 23 } as const;
type Surf = keyof typeof STREET_SURF;
/** What turns with the wheels. */
export const TURNS: Surf[] = ['tyre', 'rim', 'disc', 'spokes', 'well'];

/** One kind of car on the street. */
export interface StreetKind {
  body: CarBody;
  model: StreetModel;
  /** What is bolted on. */
  extra?: 'police' | 'taxi';
  /** Heights of the number plates in front and behind. */
  plates: [number, number];
}

/** How many shapes there are from close by to far away. */
export const SHAPES = 3;

type V3 = [number, number, number];
/** Triangles, corner by corner. */
class Soup {
  pos: number[] = [];
  nor: number[] = [];
  /** Surface code and ambient occlusion, 0..1. */
  tag: number[] = [];

  tri(p: V3[], n: V3[], surf: Surf, ao = [1, 1, 1]) {
    for (let k = 0; k < 3; k++) {
      this.pos.push(...p[k]);
      this.nor.push(...n[k]);
      this.tag.push(STREET_SURF[surf], ao[k]);
    }
  }
  /** A flat piece of three or four corners. Whichever way round they came, its front faces where the normals point. */
  face(p: V3[], n: V3[], surf: Surf) {
    const [a, b, c] = p, u = b.map((v, k) => v - a[k]), v = c.map((q, k) => q - a[k]);
    const out = (u[1] * v[2] - u[2] * v[1]) * n[0][0] + (u[2] * v[0] - u[0] * v[2]) * n[0][1] + (u[0] * v[1] - u[1] * v[0]) * n[0][2];
    const [q, m] = out < 0 ? [[...p].reverse(), [...n].reverse()] : [p, n];
    for (let i = 2; i < q.length; i++) this.tri([q[0], q[i - 1], q[i]], [m[0], m[i - 1], m[i]], surf);
  }

  /** A block with its edges and corners cut off. Without `cut` it is a plain one, for where nobody can tell. */
  block(w: number, h: number, d: number, x: number, y: number, z: number, surf: Surf, cut: number) {
    const half = [w / 2, h / 2, d / 2], mid = [x, y, z];
    const at = (s: V3, flat: number): V3 => [0, 1, 2].map((k) => mid[k] + s[k] * (half[k] - (k === flat ? 0 : cut))) as V3;
    const unit = (v: number[]) => { const l = Math.hypot(...v); return v.map((c) => c / l) as V3; };
    const add = (p: V3[], n: V3) => this.face(p, p.map(() => n), surf);
    for (let k = 0; k < 3; k++) for (const s of [1, -1]) {
      const [a, b] = [(k + 1) % 3, (k + 2) % 3], corner = (p: number, q: number) => { const c: V3 = [0, 0, 0]; c[k] = s; c[a] = p; c[b] = q; return c; };
      const n: V3 = [0, 0, 0];
      n[k] = s;
      add([corner(1, 1), corner(-1, 1), corner(-1, -1), corner(1, -1)].map((c) => at(c, k)), n);
      if (cut) for (const t of [1, -1]) {
        const e: V3 = [0, 0, 0];
        e[k] = s;
        e[a] = t;
        const [p, q] = [corner(t, 1), corner(t, -1)];
        add([at(p, k), at(q, k), at(q, a), at(p, a)], unit(e));
      }
    }
    if (cut) for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) add([0, 1, 2].map((k) => at([sx, sy, sz], k)), unit([sx, sy, sz]));
  }

  /** A modelled part, moved to (x, y, z) and turned to the other side of the car if `flip`. */
  model(g: THREE.BufferGeometry, name: (code: number) => Surf, x = 0, y = 0, z = 0, flip = false) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), info = g.getAttribute('aInfo'), index = g.index!, s = flip ? -1 : 1;
    for (let t = 0; t < index.count; t += 3) {
      const i = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const codes = i.map((v) => info.getX(v));
      this.tri(i.map((v) => [p.getX(v) * s + x, p.getY(v) + y, p.getZ(v) * s + z]), i.map((v) => [n.getX(v) * s, n.getY(v), n.getZ(v) * s]), name(codes[1] === codes[2] ? codes[1] : codes[0]), i.map((v) => info.getY(v) / 255));
    }
  }

  /** A wheel turned from a few rings: a tyre, and a dish on which the shader paints the spokes. `w` is the width of the tyre. */
  wheel(r: number, w: number, hub: THREE.Vector3, parts: number, far: boolean) {
    const s = Math.sign(hub.x);
    // Distance from the middle of the car's side of the tyre, radius, and the normal as (outwards, away from the axle).
    const lip = r * 0.7, face = w * 0.42;
    const rings: [number, number, number, number, Surf][] = far
      ? [[-w / 2, r, 0, 1, 'tyre'], [face, r, 0, 1, 'tyre'], [face, r, 1, 0.3, 'tyre'], [face, lip, 1, 0, 'tyre'], [face, lip, 1, 0, 'spokes'], [face - 0.03, 0, 1, 0, 'spokes']]
      : [[-w / 2, r * 0.97, -0.3, 1, 'tyre'], [-w * 0.3, r, 0, 1, 'tyre'], [w * 0.3, r, 0.1, 1, 'tyre'], [w * 0.47, r * 0.93, 0.8, 0.6, 'tyre'], [face, lip, 1, -0.1, 'tyre'],
        [face, lip, 0.7, -0.7, 'spokes'], [face - 0.035, lip * 0.9, 0.9, -0.3, 'spokes'], [face - 0.02, 0, 1, 0, 'spokes']];
    const point = ([o, q]: number[], a: number): V3 => [hub.x + o * s, hub.y + Math.cos(a) * q, hub.z + Math.sin(a) * q];
    const normal = ([, , o, q]: (number | Surf)[], a: number): V3 => { const l = Math.hypot(+o, +q); return [(+o * s) / l, (Math.cos(a) * +q) / l, (Math.sin(a) * +q) / l]; };
    for (let i = 0; i + 1 < rings.length; i++) {
      const [p, q] = [rings[i], rings[i + 1]];
      if (p[4] !== q[4] || (p[0] === q[0] && p[1] === q[1])) continue;
      for (let k = 0; k < parts; k++) {
        const [a, b] = [k, k + 1].map((v) => (v / parts) * Math.PI * 2 * s);
        const ring = (v: typeof p, at: number) => [point(v as unknown as number[], at), normal(v, at)] as const;
        const [c0, c1, c2, c3] = [ring(p, a), ring(p, b), ring(q, b), ring(q, a)];
        if (q[1] === 0) this.face([c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], p[4]);
        else this.face([c0[0], c1[0], c2[0], c3[0]], [c0[1], c1[1], c2[1], c3[1]], p[4]);
      }
    }
  }
}

/** How far the body reaches forwards (`way` 1) or backwards (-1) where a plate is to go. */
function reach(s: Soup, y: number, way: number, w: number, h: number) {
  let out = 0;
  for (let i = 0; i < s.pos.length; i += 3) if (Math.abs(s.pos[i]) < w / 2 && Math.abs(s.pos[i + 1] - y) < h / 2 + 0.02) out = Math.max(out, s.pos[i + 2] * way);
  return out;
}

/** One car in one of its shapes, as a soup of triangles. */
export function streetShape(kind: StreetKind, shape: number, american: boolean): Soup {
  const { body, model, extra, plates } = kind, s = new Soup();
  const names = Object.keys(SURF) as (keyof typeof SURF)[];
  const byCode = new Map<number, Surf>(names.map((n) => [SURF[n], n]));
  s.model(model.bodies[shape], (c) => byCode.get(c)!);
  const nose = body.length / 2, z = body.roof, near = shape === 0, cut = [0.012, 0.012, 0][shape];
  // The plates sit on whatever is there.
  const [w, h] = american ? [0.31, 0.155] : [0.52, 0.112];
  if (shape < 2) [1, -1].forEach((way, i) => {
    const at = (reach(s, plates[i], way, w, h) + 0.006) * way;
    const [a, b, c, d] = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]): V3 => [(x * way) / 2, plates[i] + y / 2, at]), n: V3 = [0, 0, way];
    // Their shade says how high up on the plate a corner is, for the writing.
    s.tri([a, b, c], [n, n, n], 'plate', [0, 0, 1]);
    s.tri([a, c, d], [n, n, n], 'plate', [0, 1, 1]);
  });
  if (extra === 'police') {
    const y = body.height + 0.03;
    if (shape < 2) s.block(1.12, 0.05, 0.3, 0, y, z, 'trim', cut);
    for (const [side, surf] of [[1, 'red'], [-1, 'blue']] as const) s.block(0.5, 0.1, 0.24, 0.29 * side, y + 0.07, z, surf, cut && 0.03);
    if (near) {
      s.block(0.07, 0.09, 0.22, 0, y + 0.07, z, 'white', 0.01);
      // Push bar.
      for (const [bw, bh, bd, x, py, pz] of [[1.0, 0.07, 0.08, 0, 0.42, 0.12], [1.0, 0.07, 0.08, 0, 0.62, 0.1], [0.07, 0.36, 0.12, 0.42, 0.5, 0.08], [0.07, 0.36, 0.12, -0.42, 0.5, 0.08]]) s.block(bw, bh, bd, x, py, nose + pz, 'trim', 0.02);
    } else if (shape === 1) s.block(1.0, 0.26, 0.08, 0, 0.52, nose + 0.1, 'trim', 0);
  }
  if (extra === 'taxi') s.block(0.62, 0.17, 0.2, 0, body.height + 0.09, z, 'white', cut && 0.035);
  const wheel = (c: number): Surf => (c === SURF.tyre ? 'tyre' : c === SURF.disc ? 'disc' : c === SURF.trim ? 'well' : 'rim');
  model.hubs.forEach((hub, i) => {
    if (!near) return s.wheel(body.wheelRadius, 0.23, hub, shape === 1 ? 14 : 8, shape === 2);
    s.model(model.wheel, wheel, hub.x, hub.y, hub.z, i % 2 === 1);
    // The caliper holds on to the disc from behind, and does not turn.
    s.block(0.06, 0.15, 0.07, hub.x - Math.sign(hub.x) * 0.01, hub.y + 0.02, hub.z - body.wheelRadius * 0.42, 'caliper', 0);
  });
  return s;
}

/** Texels in one row of the texture. */
export const ROW = 1024;
/** Where the corners of a car lie, in metres, for whole numbers of 11, 11 and 13 bits. */
export const SPAN = { x: 2.4, y: 2.4, z: 6.8 };
/** Two whole numbers of 32 bits for each corner: where it is, its normal, its surface and its ambient occlusion. */
function pack(s: Soup, to: Uint32Array, first: number) {
  const whole = (v: number, most: number) => Math.round(Math.min(1, Math.max(0, v)) * most);
  for (let i = 0; i < s.tag.length / 2; i++) {
    const [x, y, z] = [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]];
    const [nx, ny, nz] = [s.nor[i * 3], s.nor[i * 3 + 1], s.nor[i * 3 + 2]], sum = Math.abs(nx) + Math.abs(ny) + Math.abs(nz) || 1;
    // Normals are laid on an octahedron and unfolded.
    let [u, v] = [nx / sum, ny / sum];
    if (nz < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
    to[(first + i) * 2] = whole(x / SPAN.x + 0.5, 2047) | (whole(y / SPAN.y, 2047) << 11) | (whole(u * 0.5 + 0.5, 1023) << 22);
    to[(first + i) * 2 + 1] = whole(z / SPAN.z + 0.5, 8191) | (whole(v * 0.5 + 0.5, 1023) << 13) | (s.tag[i * 2] << 23) | (whole(s.tag[i * 2 + 1], 15) << 28);
  }
}

export interface StreetShapes {
  /** Every corner of every car in every shape. */
  texture: THREE.DataTexture;
  /** First corner by shape and kind. */
  first: number[][];
  /** Corners of a shape, the same for every kind of car. */
  corners: number[];
}

/**
 * Put all cars into one texture, from which the vertex shader fetches its corners. So cars of every kind are drawn in one
 * call, without BatchedMesh, which phones without multi-draw turn back into a call for each car.
 * Kinds with fewer triangles than others are filled up with empty ones, which draw nothing.
 */
export function packStreet(kinds: StreetKind[], american: boolean): StreetShapes {
  const soups = Array.from({ length: SHAPES }, (_, shape) => kinds.map((k) => streetShape(k, shape, american)));
  const corners = soups.map((list) => Math.max(...list.map((s) => s.tag.length / 2)));
  const rows = Math.ceil((corners.reduce((a, b) => a + b) * kinds.length) / ROW);
  const data = new Uint32Array(ROW * rows * 2);
  let at = 0;
  const first = soups.map((list, shape) => list.map((s) => {
    pack(s, data, at);
    at += corners[shape];
    return at - corners[shape];
  }));
  const texture = new THREE.DataTexture(data, ROW, rows, THREE.RGIntegerFormat, THREE.UnsignedIntType);
  texture.internalFormat = 'RG32UI';
  texture.needsUpdate = true;
  return { texture, first, corners };
}
