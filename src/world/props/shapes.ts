import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Radius and height, from the foot up. */
export type Outline = readonly (readonly [r: number, y: number])[];

/** Something turned on a lathe, with a hard edge at every point of its outline; round along it instead with `soft`. */
export function turned(outline: Outline, seg = 12, soft = false): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [];
  const slope = outline.slice(1).map(([r1, y1], i) => {
    const [r0, y0] = outline[i], l = Math.hypot(r1 - r0, y1 - y0) || 1;
    return [(y1 - y0) / l, (r0 - r1) / l];
  });
  const mean = (i: number) => {
    const a = slope[Math.max(0, i - 1)], b = slope[Math.min(slope.length - 1, i)], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  for (let k = 0; k < slope.length; k++) {
    const [n0, n1] = soft ? [mean(k), mean(k + 1)] : [slope[k], slope[k]];
    const [[r0, y0], [r1, y1]] = [outline[k], outline[k + 1]];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
      const put = (r: number, y: number, t: number, n: number[]) => {
        pos.push(Math.cos(t) * r, y, Math.sin(t) * r);
        nor.push(Math.cos(t) * n[0], n[1], Math.sin(t) * n[0]);
      };
      if (r0 > 1e-5) {
        put(r0, y0, a, n0);
        put(r1, y1, b, n1);
        put(r0, y0, b, n0);
      }
      if (r1 > 1e-5) {
        put(r0, y0, a, n0);
        put(r1, y1, a, n1);
        put(r1, y1, b, n1);
      }
    }
  }
  return shape(pos, nor);
}

/** The same outline on a square plan: plinths, pedestals and capitals. `r` is half the width; `deep` stretches it from front to back. */
export function squared(outline: Outline, deep = 1): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [];
  for (let k = 0; k < outline.length - 1; k++) {
    const [[r0, y0], [r1, y1]] = [outline[k], outline[k + 1]], l = Math.hypot(r1 - r0, y1 - y0) || 1;
    for (let i = 0; i < 4; i++) {
      const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][i];
      // Seen from outside, `t` runs to the left.
      const put = (r: number, y: number, t: number) => {
        pos.push(c * r - s * r * t, y, (s * r + c * r * t) * deep);
        nor.push((c * (y1 - y0)) / l, (r0 - r1) / l, (s * (y1 - y0)) / l);
      };
      put(r0, y0, -1); put(r1, y1, 1); put(r0, y0, 1);
      put(r0, y0, -1); put(r1, y1, -1); put(r1, y1, 1);
    }
  }
  return shape(pos, nor);
}
const shape = (pos: number[], nor: number[]) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));

/** Shaft with flutes that catch the light. */
export function fluted(foot: number, top: number, h: number, y: number, flutes = 14): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(top, foot, h, flutes * 2, 1, true);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (i % (flutes * 2 + 1) % 2) p.setXYZ(i, p.getX(i) * 0.86, p.getY(i), p.getZ(i) * 0.86);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat.translate(0, y + h / 2, 0);
}

/** One slice through a sculpted body: its middle, its half widths, and how deep its folds are. */
export type Slice = readonly [y: number, rx: number, rz: number, x?: number, z?: number, fold?: number];
/** A smooth body through slices, for cloth and flesh. */
export function sculpted(slices: readonly Slice[], seg = 14, folds = 7): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  slices.forEach(([y, rx, rz, x = 0, z = 0, fold = 0]) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, k = 1 + fold * Math.sin(a * folds + y * 1.3);
      pos.push(x + Math.cos(a) * rx * k, y, z + Math.sin(a) * rz * k);
    }
  });
  const w = seg + 1;
  for (let j = 0; j < slices.length - 1; j++) for (let i = 0; i < seg; i++) {
    const a = j * w + i;
    idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // The seam is one line, so both of its sides share a normal.
  const n = g.getAttribute('normal');
  for (let j = 0; j < slices.length; j++) {
    const [a, b] = [j * w, j * w + seg], v = [0, 1, 2].map((k) => n.array[a * 3 + k] + n.array[b * 3 + k]), l = Math.hypot(...v) || 1;
    for (const i of [a, b]) n.setXYZ(i, v[0] / l, v[1] / l, v[2] / l);
  }
  return g;
}

/** A round bar through points, thinner or thicker from one to the next. */
export function tube(points: readonly (readonly number[])[], radii: number | readonly number[], seg = 6, steps = 1): THREE.BufferGeometry {
  const v = points.map((p) => new THREE.Vector3(...p));
  const curve = steps > 1 ? new THREE.CatmullRomCurve3(v) : null;
  const n = curve ? (v.length - 1) * steps : v.length - 1;
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const at = (i: number) => (curve ? curve.getPoint(i / n) : v[i]);
  const side = new THREE.Vector3(), up = new THREE.Vector3(), dir = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    dir.copy(at(Math.min(n, i + 1))).sub(at(Math.max(0, i - 1))).normalize();
    if (i === 0) side.set(Math.abs(dir.y) > 0.9 ? 1 : 0, Math.abs(dir.y) > 0.9 ? 0 : 1, 0);
    side.addScaledVector(dir, -side.dot(dir)).normalize();
    up.crossVectors(dir, side);
    const t = (i / n) * (v.length - 1), k = Math.min(v.length - 2, Math.floor(t));
    const r = typeof radii === 'number' ? radii : radii[k] + (radii[k + 1] - radii[k]) * (t - k), p = at(i);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2, [c, s] = [Math.cos(a), Math.sin(a)];
      const m = [side.x * c + up.x * s, side.y * c + up.y * s, side.z * c + up.z * s];
      pos.push(p.x + m[0] * r, p.y + m[1] * r, p.z + m[2] * r);
      nor.push(...m);
    }
  }
  const w = seg + 1;
  for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) {
    const a = i * w + j;
    idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
  }
  const g = shape(pos, nor);
  g.setIndex(idx);
  return g;
}

/** A box with its upper edges cut off. */
export const chamfered = (w: number, h: number, d: number, cut: number, y = 0) => squared([[w / 2, y], [w / 2, y + h - cut], [w / 2 - cut, y + h], [0, y + h]], d / w);
export const ball = (r: number, x: number, y: number, z: number, seg = 8, rows = 6) => new THREE.SphereGeometry(r, seg, rows).translate(x, y, z);
export const join = (list: THREE.BufferGeometry[]) => mergeGeometries(list);

/** A standing figure in a long coat, 1.9 m high, with its feet at the origin and facing +z. Nobody in particular. `rough` is the same with far fewer faces. */
export function figure(rough = false): THREE.BufferGeometry[] {
  const seg = rough ? 7 : 16;
  const coat: Slice[] = [[0.1, 0.27, 0.22, 0, 0, 0.1], [0.45, 0.25, 0.2, 0, 0, 0.09], [0.8, 0.215, 0.17, 0.01, 0, 0.07], [1.02, 0.18, 0.135, 0.015, 0, 0.03], [1.2, 0.205, 0.145, 0.01, 0.01], [1.4, 0.225, 0.14, 0, 0.005], [1.5, 0.19, 0.115, 0, 0], [1.57, 0.085, 0.08, 0, 0.005], [1.64, 0.062, 0.065, 0, 0.015]];
  const head: Slice[] = [[1.6, 0.05, 0.055, 0, 0.02], [1.655, 0.07, 0.085, 0, 0.03], [1.72, 0.082, 0.1, 0, 0.025], [1.79, 0.086, 0.105, 0, 0.012], [1.86, 0.07, 0.088, 0, 0], [1.9, 0.03, 0.04, 0, -0.005], [1.905, 0.001, 0.001]];
  const pick = <T>(l: T[]) => (rough ? l.filter((_, i) => i % 2 === 0 || i === l.length - 1) : l);
  const body = [
    sculpted(pick(coat), seg, 6), sculpted(pick(head), rough ? 6 : 12).translate(0, -1.6, 0).scale(1.16, 1.06, 1.12).translate(0, 1.6, 0),
    // One hand holds a scroll against the chest, the other hangs by the side.
    tube([[0.2, 1.43, 0], [0.31, 1.15, 0.03], [0.12, 1.1, 0.21]], [0.075, 0.06, 0.042], rough ? 4 : 8, rough ? 1 : 4),
    tube([[-0.2, 1.43, 0], [-0.29, 1.12, -0.02], [-0.28, 0.82, 0.07]], [0.075, 0.058, 0.04], rough ? 4 : 8, rough ? 1 : 4),
  ];
  const shoulders = [-0.2, 0.2].map((x) => ball(0.082, x, 1.43, 0, rough ? 5 : 9, rough ? 3 : 6));
  if (rough) return [...body, ...shoulders];
  return [
    ...body, ...shoulders, tube([[0.02, 1.0, 0.2], [0.14, 1.24, 0.22]], 0.026, 7), ball(0.05, 0.1, 1.1, 0.215, 7, 5), ball(0.045, -0.275, 0.78, 0.08, 7, 5),
    // Nose, hair, collar, lapels and the shoes below the hem.
    ball(0.02, 0, 1.735, 0.132, 5, 4), new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, 1.7).scale(0.98, 0.85, 1.1).rotateX(-0.45).translate(0, 1.805, -0.005),
    tube([[-0.1, 1.5, 0.07], [0, 1.56, -0.09], [0.1, 1.5, 0.07]], 0.03, 6, 4), tube([[0.07, 1.53, 0.09], [0.035, 1.3, 0.155], [0.02, 0.9, 0.165], [0.03, 0.15, 0.21]], [0.028, 0.02, 0.014, 0.014], 5, 3),
    ...[-0.11, 0.12].map((x) => new THREE.SphereGeometry(0.08, 8, 5).scale(0.8, 0.7, 1.9).translate(x, 0.05, 0.13)),
  ];
}
