/** A tree of boxes around triangles, so that a ray only has to be tried against a few of them. */

const BINS = 12, LEAF = 4;

/** `tri` holds nine floats a triangle. Returns shared arrays that every worker can read. */
export function buildTree(tri) {
  const n = tri.length / 9;
  const lo = new Float32Array(n * 3), hi = new Float32Array(n * 3), mid = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) {
      const p = tri[i * 9 + a], q = tri[i * 9 + 3 + a], r = tri[i * 9 + 6 + a];
      lo[i * 3 + a] = Math.min(p, q, r);
      hi[i * 3 + a] = Math.max(p, q, r);
      mid[i * 3 + a] = (lo[i * 3 + a] + hi[i * 3 + a]) / 2;
    }
  const order = new Uint32Array(n).map((_, i) => i);
  const box = new Float32Array(new SharedArrayBuffer(n * 2 * 6 * 4));
  /** For a leaf the first triangle and the count; otherwise the first of two children and 0. */
  const link = new Uint32Array(new SharedArrayBuffer(n * 2 * 2 * 4));
  let used = 1;
  const todo = [[0, 0, n]];
  const count = new Uint32Array(BINS), bLo = new Float64Array(BINS * 3), bHi = new Float64Array(BINS * 3), right = new Float64Array(BINS);
  while (todo.length) {
    const [node, from, to] = todo.pop();
    const l = [Infinity, Infinity, Infinity], h = [-Infinity, -Infinity, -Infinity], ml = l.slice(), mh = h.slice();
    for (let k = from; k < to; k++)
      for (let a = 0; a < 3; a++) {
        const i = order[k] * 3 + a;
        if (lo[i] < l[a]) l[a] = lo[i];
        if (hi[i] > h[a]) h[a] = hi[i];
        if (mid[i] < ml[a]) ml[a] = mid[i];
        if (mid[i] > mh[a]) mh[a] = mid[i];
      }
    // A little wider than the triangles: single precision must not round one of them out of its box.
    for (let a = 0; a < 3; a++) {
      box[node * 6 + a] = l[a] - 0.001;
      box[node * 6 + 3 + a] = h[a] + 0.001;
    }
    let best = Infinity, axis = -1, cut = 0;
    if (to - from > LEAF)
      for (let a = 0; a < 3; a++) {
        const span = mh[a] - ml[a];
        if (span < 1e-4) continue;
        count.fill(0); bLo.fill(Infinity); bHi.fill(-Infinity);
        for (let k = from; k < to; k++) {
          const t = order[k], b = Math.min(BINS - 1, Math.floor(((mid[t * 3 + a] - ml[a]) / span) * BINS));
          count[b]++;
          for (let c = 0; c < 3; c++) {
            if (lo[t * 3 + c] < bLo[b * 3 + c]) bLo[b * 3 + c] = lo[t * 3 + c];
            if (hi[t * 3 + c] > bHi[b * 3 + c]) bHi[b * 3 + c] = hi[t * 3 + c];
          }
        }
        const sweep = (dir, out) => {
          const sl = [Infinity, Infinity, Infinity], sh = [-Infinity, -Infinity, -Infinity];
          let c = 0;
          for (let s = 0; s < BINS - 1; s++) {
            const b = dir > 0 ? s : BINS - 1 - s;
            c += count[b];
            for (let q = 0; q < 3; q++) {
              sl[q] = Math.min(sl[q], bLo[b * 3 + q]);
              sh[q] = Math.max(sh[q], bHi[b * 3 + q]);
            }
            const [x, y, z] = [sh[0] - sl[0], sh[1] - sl[1], sh[2] - sl[2]];
            out(b, c ? c * (x * y + y * z + z * x) : 0, c);
          }
        };
        sweep(-1, (b, cost) => (right[b] = cost));
        sweep(1, (b, cost, c) => {
          if (c && c < to - from && cost + right[b + 1] < best) [best, axis, cut] = [cost + right[b + 1], a, b];
        });
      }
    if (axis < 0) {
      link[node * 2] = from;
      link[node * 2 + 1] = to - from;
      continue;
    }
    let i = from, j = to - 1;
    const span = mh[axis] - ml[axis];
    while (i <= j) {
      const b = Math.min(BINS - 1, Math.floor(((mid[order[i] * 3 + axis] - ml[axis]) / span) * BINS));
      if (b <= cut) i++;
      else {
        const t = order[i];
        order[i] = order[j];
        order[j--] = t;
      }
    }
    link[node * 2] = used;
    link[node * 2 + 1] = 0;
    todo.push([used, from, i], [used + 1, i, to]);
    used += 2;
  }
  return { box, link, order };
}

/** Finds what a ray meets first. The answer is in `hit`; `t` is Infinity where there is nothing. */
export class Caster {
  constructor({ box, link, tri, solid }) {
    Object.assign(this, { box, link, tri, solid });
    this.stack = new Uint32Array(128);
    this.near = new Float64Array(128);
    this.hit = { t: Infinity, tri: -1 };
    this.seed = 1;
  }
  random() {
    let s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s;
    return (s >>> 0) / 4294967296;
  }
  /** Distance along the ray at which it enters a box, or Infinity. */
  enter(node, limit) {
    const { box } = this, i = node * 6;
    const x0 = (box[i] - this.ox) * this.ix, x1 = (box[i + 3] - this.ox) * this.ix;
    const y0 = (box[i + 1] - this.oy) * this.iy, y1 = (box[i + 4] - this.oy) * this.iy;
    const z0 = (box[i + 2] - this.oz) * this.iz, z1 = (box[i + 5] - this.oz) * this.iz;
    const a = Math.max(x0 < x1 ? x0 : x1, y0 < y1 ? y0 : y1, z0 < z1 ? z0 : z1, 0);
    const b = Math.min(x0 > x1 ? x0 : x1, y0 > y1 ? y0 : y1, z0 > z1 ? z0 : z1, limit);
    return a <= b ? a : Infinity;
  }
  /** `any` stops at the first thing in the way, which is all a shadow needs to know. */
  cast(ox, oy, oz, dx, dy, dz, any) {
    const { link, tri, solid, stack, near, hit } = this;
    // Level rays must not divide by zero.
    dx = Math.abs(dx) < 1e-9 ? 1e-9 : dx; dy = Math.abs(dy) < 1e-9 ? 1e-9 : dy; dz = Math.abs(dz) < 1e-9 ? 1e-9 : dz;
    this.ox = ox; this.oy = oy; this.oz = oz;
    this.ix = 1 / dx; this.iy = 1 / dy; this.iz = 1 / dz;
    let best = 1e9, found = -1, top = 0;
    stack[0] = 0; near[0] = this.enter(0, best);
    if (near[0] < Infinity) top = 1;
    while (top) {
      if (near[--top] > best) continue;
      const node = stack[top], first = link[node * 2], n = link[node * 2 + 1];
      if (!n) {
        const a = this.enter(first, best), b = this.enter(first + 1, best);
        const swap = a > b, far = swap ? a : b, close = swap ? b : a;
        if (far < Infinity) { stack[top] = swap ? first : first + 1; near[top++] = far; }
        if (close < Infinity) { stack[top] = swap ? first + 1 : first; near[top++] = close; }
        continue;
      }
      for (let k = first; k < first + n; k++) {
        const i = k * 9;
        const ax = tri[i], ay = tri[i + 1], az = tri[i + 2];
        const e1x = tri[i + 3] - ax, e1y = tri[i + 4] - ay, e1z = tri[i + 5] - az;
        const e2x = tri[i + 6] - ax, e2y = tri[i + 7] - ay, e2z = tri[i + 8] - az;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t < 1e-3 || t >= best) continue;
        // Leaves let part of the light through.
        if (solid[k] < 1 && this.random() > solid[k]) continue;
        best = t; found = k;
        if (any) { hit.t = t; hit.tri = k; return true; }
      }
    }
    hit.t = found < 0 ? Infinity : best;
    hit.tri = found;
    return found >= 0;
  }
}
