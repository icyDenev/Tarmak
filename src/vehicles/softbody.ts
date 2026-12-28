import * as THREE from 'three';
import { clamp } from '../util';
import { PARTS, type CarModel } from './carFormat';
import type { Crumple } from './crumple';

/** Points of the frame across, up and along the car. */
export const BX = 7, BY = 4, BZ = 12;
const N = BX * BY * BZ;
const at = (i: number, j: number, k: number) => i + BX * (j + BY * k);
/** Struts run to every neighbour that shares an edge or a face diagonal. */
const DIRS: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, -1, 0], [1, 0, 1], [1, 0, -1], [0, 1, 1], [0, 1, -1]];

/** Spring rate in N/m and damping in Ns/m of every strut. */
const STIFF = 5.2e5, DAMP = 220;
/** A strut cannot be folded shorter than this share of its length, and tears more than it stretches past the other. */
const DENSE = 0.32, TAUT = 1.22;

/** Crumpled sheet gives back this share of the push that bent it, from this share of its strength on. */
const GIVEBACK = 0.4, SPRUNG = 0.05;
/** Struts that a place on the car hangs from: eight frame points and their shares. */
export interface Mount {
  n: Int16Array;
  w: Float32Array;
}

/**
 * A car as a frame of weighted points joined by struts that spring back a little and then bend for good, in
 * the way of soft-body driving simulators. It moves freely in three dimensions, so a car that is run by it
 * can fold in any direction, spin, climb, roll over and land on its roof.
 *
 * The points lie on the shape of the real body, not in a box around it, and carry the weight of engine,
 * cabin and floor where those are.
 */
export class SoftBody {
  /** Position on the undamaged car, position and speed in the world, three numbers per point. */
  readonly rest = new Float64Array(N * 3);
  readonly p = new Float64Array(N * 3);
  readonly v = new Float64Array(N * 3);
  readonly mass = new Float64Array(N);
  /** Points on the outside. */
  readonly skin: number[] = [];
  /** The outside points of each level, counter-clockwise seen from above. */
  readonly rings: number[][] = [];
  readonly count = N;
  readonly hubs: Mount[];
  readonly struts: number;
  /** Where the origin of the car is, and its left, up and forward directions, after `frame`. */
  readonly origin = new THREE.Vector3();
  readonly left = new THREE.Vector3(1, 0, 0);
  readonly up = new THREE.Vector3(0, 1, 0);
  readonly ahead = new THREE.Vector3(0, 0, 1);
  /** Speed of the centre of mass, and turning speed, after `motion`. */
  readonly speed = new THREE.Vector3();
  readonly spin = new THREE.Vector3();
  /** Fastest folding of any strut in the last step, in m/s. */
  folding = 0;

  private readonly a: Int16Array;
  private readonly b: Int16Array;
  /** The first strut of every point. */
  private readonly first = new Int32Array(N + 1);
  /** Length now at rest, length when new, and the push in newtons at which it bends. */
  private readonly len: Float64Array;
  private readonly ease = new Float64Array(N);
  private readonly whole: Float64Array;
  private readonly yields: Float64Array;
  private readonly cabin: number[] = [];
  private readonly middle = new THREE.Vector3();
  /** Undoes the lopsided spread of the cabin's points, so that an unbent cabin reads as exactly straight. */
  private readonly spread = new THREE.Matrix3();
  private readonly shown = new Float32Array(N * 3);
  private readonly now = new Float32Array(N * 3);
  /** For every point of the crumple grid: where it hangs in the frame. */
  private readonly skinning: Mount;
  private readonly wear: Float32Array;
  private readonly width: Float32Array;
  private readonly rear: Float32Array;
  private readonly front: Float32Array;
  private readonly roof: Float32Array;
  private readonly floor: number;

  constructor(model: CarModel, readonly crumple: Crumple, total: number) {
    ({ width: this.width, rear: this.rear, front: this.front, roof: this.roof, floor: this.floor } = this.measure(model));
    const nose = model.hubs[0].z, tail = model.hubs[2].z;
    const cellFront = nose - 0.55, cellBack = tail + 0.25;
    let sum = 0;
    for (let k = 0; k < BZ; k++) for (let j = 0; j < BY; j++) for (let i = 0; i < BX; i++) {
      const n = at(i, j, k);
      this.place(i / (BX - 1), j / (BY - 1), k / (BZ - 1), n);
      const z = this.rest[n * 3 + 2];
      // Floor, sills and running gear are heavy, the roof is light.
      let m = [1, 0.8, 0.36, 0.2][j];
      if (j < 2 && Math.abs(i - 3) < 2 && z > nose - 0.75 && z < nose + 0.35) m += 1.5;
      if (j < 2 && Math.abs(z - nose) < 0.25) m += 0.35;
      if (j < 2 && Math.abs(z - tail) < 0.25) m += 0.45;
      this.mass[n] = m;
      sum += m;
      const edge = (i === 0 || i === BX - 1 ? 1 : 0) + (j === 0 || j === BY - 1 ? 1 : 0) + (k === 0 || k === BZ - 1 ? 1 : 0);
      if (edge) this.skin.push(n);
      if (j < 3 && z < cellFront && z > cellBack) this.cabin.push(n);
    }
    for (let n = 0; n < N; n++) this.ease[n] = 1 / (this.mass[n] *= total / sum);
    for (let j = 0; j < BY; j++) {
      const ring: number[] = [];
      for (let i = 0; i < BX - 1; i++) ring.push(at(i, j, BZ - 1));
      for (let k = BZ - 1; k > 0; k--) ring.push(at(BX - 1, j, k));
      for (let i = BX - 1; i > 0; i--) ring.push(at(i, j, 0));
      for (let k = 0; k < BZ - 1; k++) ring.push(at(0, j, k));
      this.rings.push(ring);
    }

    const list: [number, number, number, number][] = [];
    for (let k = 0; k < BZ; k++) for (let j = 0; j < BY; j++) for (let i = 0; i < BX; i++)
      for (const [di, dj, dk] of DIRS) {
        const [x, y, z] = [i + di, j + dj, k + dk];
        if (x < 0 || y < 0 || z < 0 || x >= BX || y >= BY || z >= BZ) continue;
        const a = at(i, j, k), b = at(x, y, z);
        const l = Math.hypot(this.rest[a * 3] - this.rest[b * 3], this.rest[a * 3 + 1] - this.rest[b * 3 + 1], this.rest[a * 3 + 2] - this.rest[b * 3 + 2]);
        const mz = (this.rest[a * 3 + 2] + this.rest[b * 3 + 2]) / 2;
        list.push([a, b, l, this.strength(di, dj, dk, (j + y) / 2, (i + x) / 2, mz, cellFront, cellBack, model)]);
      }
    this.struts = list.length;
    this.a = Int16Array.from(list, (s) => s[0]);
    this.b = Int16Array.from(list, (s) => s[1]);
    for (const [a] of list) this.first[a + 1]++;
    for (let n = 0; n < N; n++) this.first[n + 1] += this.first[n];
    this.whole = Float64Array.from(list, (s) => s[2]);
    this.len = this.whole.slice();
    this.yields = Float64Array.from(list, (s) => s[3]);

    this.hubs = model.hubs.map((h) => this.mount([h.x * 0.82, h.y, h.z]));
    this.skinning = this.mount(crumple.rest);
    this.wear = new Float32Array(N);
    let mx = 0, my = 0, mz = 0;
    for (const n of this.cabin) {
      mx += this.rest[n * 3];
      my += this.rest[n * 3 + 1];
      mz += this.rest[n * 3 + 2];
    }
    this.middle.set(mx, my, mz).divideScalar(this.cabin.length);
    const c = new Float64Array(9);
    for (const n of this.cabin) for (let i = 0; i < 9; i++) c[i] += (this.rest[n * 3 + (i % 3)] - this.middle.getComponent(i % 3)) * (this.rest[n * 3 + Math.floor(i / 3)] - this.middle.getComponent(Math.floor(i / 3)));
    this.spread.fromArray(c).invert();
  }

  /** Newtons a strut takes before it bends: soft at the bumpers, harder towards the cabin, hardest around it. */
  private strength(di: number, dj: number, dk: number, level: number, i: number, z: number, front: number, back: number, model: CarModel) {
    const tip = z > 0 ? model.hubs[0].z + 0.75 : model.hubs[2].z - 0.75;
    const base = z > 0 ? front : back;
    // 0 at the bumper, 1 at the cabin.
    const deep = clamp((tip - z) / (tip - base), 0, 1);
    const slant = di && dj ? 0.8 : dk && (di || dj) ? 0.7 : 1;
    // Rails and sills low down carry the load; pillars and roof bars are lighter.
    const height = level < 1.6 ? 1 : level < 2.3 ? 0.55 : 0.5;
    const rail = Math.abs(Math.abs(i - 3) - 2) < 0.8 ? 1.2 : 0.85;
    if (deep >= 1) return (dk && !di && !dj ? 21e3 : di && !dj && !dk ? 8.5e3 : 12e3) * slant * (level < 1.6 ? 1 : 0.8);
    return (2.6e3 + 16e3 * deep ** 1.3) * slant * height * rail;
  }

  /** Outline of the body: half width along the car, ends across it, and height all over. */
  private measure(model: CarModel) {
    const pos = model.body.getAttribute('position'), info = model.body.getAttribute('aInfo');
    const { lo, span } = this.crumple;
    const skip = [PARTS.indexOf('mirrorL'), PARTS.indexOf('mirrorR')];
    const width = new Float32Array(BZ), rear = new Float32Array(BX).fill(1e3), front = new Float32Array(BX).fill(-1e3), roof = new Float32Array(BX * BZ);
    let wide = 0, floor = 1e3;
    const each = (f: (x: number, y: number, z: number) => void) => {
      for (let i = 0; i < pos.count; i++) if (!skip.includes(info.getX(i))) f(pos.getX(i), pos.getY(i), pos.getZ(i));
    };
    each((x, y, z) => {
      floor = Math.min(floor, y);
      if (y < 0.25 || y > 0.95) return;
      wide = Math.max(wide, Math.abs(x));
      const k = clamp(Math.round(((z - lo.z) / span.z) * (BZ - 1)), 0, BZ - 1);
      width[k] = Math.max(width[k], Math.abs(x));
    });
    for (let k = 0; k < BZ; k++) width[k] = clamp(width[k], wide * 0.86, wide);
    each((x, y, z) => {
      if (y < 0.25 || y > 0.95) return;
      for (const s of [-1, 1]) {
        const i = clamp(Math.round(((x * s) / wide / 2 + 0.5) * (BX - 1)), 0, BX - 1);
        rear[i] = Math.min(rear[i], z);
        front[i] = Math.max(front[i], z);
      }
    });
    const far = Math.max(...front), near = Math.min(...rear);
    for (let i = 0; i < BX; i++) {
      front[i] = clamp(front[i], far - 0.4, far);
      rear[i] = clamp(rear[i], near, near + 0.4);
    }
    each((x, y, z) => {
      const w = ((z - near) / (far - near)) * (BZ - 1);
      for (const s of [-1, 1]) {
        const u = ((x * s) / wide / 2 + 0.5) * (BX - 1);
        const i = clamp(Math.round(u), 0, BX - 1), k = clamp(Math.round(w), 0, BZ - 1);
        roof[i + k * BX] = Math.max(roof[i + k * BX], y);
      }
    });
    for (let q = 0; q < roof.length; q++) roof[q] = Math.max(roof[q], floor + 0.5);
    return { width, rear, front, roof, floor: Math.max(floor, 0.1) };
  }

  /** Put frame point `n` at the shares `u`, `v`, `w` of the way across, up and along. */
  private place(u: number, v: number, w: number, n: number) {
    const i = Math.round(u * (BX - 1)), k = Math.round(w * (BZ - 1));
    const z = this.rear[i] + (this.front[i] - this.rear[i]) * w;
    this.rest[n * 3] = (u * 2 - 1) * this.width[k];
    this.rest[n * 3 + 1] = this.floor + (this.roof[i + k * BX] - this.floor) * v;
    this.rest[n * 3 + 2] = z;
  }

  /** Which struts carry each of the points `xyz` of the undamaged car. */
  private mount(xyz: ArrayLike<number>): Mount {
    const count = xyz.length / 3;
    const out: Mount = { n: new Int16Array(count * 8), w: new Float32Array(count * 8) };
    const lerpAt = (a: Float32Array, f: number, stride = 1, base = 0) => {
      const i = Math.min(Math.floor(f), a.length / stride - 1), m = Math.min(i + 1, Math.floor(a.length / stride) - 1);
      return a[base + i * stride] + (a[base + m * stride] - a[base + i * stride]) * (f - i);
    };
    for (let q = 0; q < count; q++) {
      const [x, y, z] = [xyz[q * 3], xyz[q * 3 + 1], xyz[q * 3 + 2]];
      let u = (BX - 1) / 2, w = (BZ - 1) / 2;
      // Width depends on where along the car, length on where across it.
      for (let pass = 0; pass < 3; pass++) {
        u = clamp((x / lerpAt(this.width, w) / 2 + 0.5) * (BX - 1), 0, BX - 1);
        const r = lerpAt(this.rear, u), f = lerpAt(this.front, u);
        w = clamp(((z - r) / (f - r)) * (BZ - 1), 0, BZ - 1);
      }
      const i = Math.min(BX - 2, Math.floor(u)), k = Math.min(BZ - 2, Math.floor(w));
      const fu = u - i, fw = w - k;
      const top = (1 - fw) * ((1 - fu) * this.roof[i + k * BX] + fu * this.roof[i + 1 + k * BX]) + fw * ((1 - fu) * this.roof[i + (k + 1) * BX] + fu * this.roof[i + 1 + (k + 1) * BX]);
      const h = clamp(((y - this.floor) / (top - this.floor)) * (BY - 1), 0, BY - 1);
      const j = Math.min(BY - 2, Math.floor(h)), fv = h - j;
      for (let c = 0; c < 8; c++) {
        out.n[q * 8 + c] = at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2));
        out.w[q * 8 + c] = (c & 1 ? fu : 1 - fu) * (c & 2 ? fv : 1 - fv) * (c & 4 ? fw : 1 - fw);
      }
    }
    return out;
  }

  /** Take over a car that stands at `origin`, turned by `q`, in the shape it has now. `turn` is its yaw rate. */
  start(origin: THREE.Vector3, q: THREE.Quaternion, speed: THREE.Vector3, turn: number) {
    const { rest, p, v, now, shown } = this;
    const d = new THREE.Vector3(), r = new THREE.Vector3();
    for (let n = 0; n < N; n++) {
      this.crumple.sample(rest[n * 3], rest[n * 3 + 1], rest[n * 3 + 2], d);
      now.set([d.x, d.y, d.z], n * 3);
      r.set(rest[n * 3] + d.x, rest[n * 3 + 1] + d.y, rest[n * 3 + 2] + d.z).applyQuaternion(q);
      p[n * 3] = origin.x + r.x;
      p[n * 3 + 1] = origin.y + r.y;
      p[n * 3 + 2] = origin.z + r.z;
      v[n * 3] = speed.x + turn * r.z;
      v[n * 3 + 1] = speed.y;
      v[n * 3 + 2] = speed.z - turn * r.x;
    }
    shown.set(now);
    // Metal that is bent already stays bent.
    for (let s = 0; s < this.struts; s++) {
      const a = this.a[s] * 3, b = this.b[s] * 3;
      this.len[s] = Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
    }
    this.folding = 0;
    this.frame();
    this.motion();
  }

  /** Let the struts push and pull for `h` seconds, and gravity pull. */
  flex(h: number) {
    const { p, v, ease, first, b: B, len, whole, yields } = this;
    let most = 0;
    // The busiest loop of the game while a crash lasts: some two million struts a second. The struts are sorted
    // by the point they start from, so that its place and speed are read and written only once.
    for (let n = 0, s = 0; n < N; n++) {
      const a = n * 3, px = p[a], py = p[a + 1], pz = p[a + 2], ea = ease[n] * h;
      let vx = v[a], vy = v[a + 1], vz = v[a + 2];
      for (const end = first[n + 1]; s < end; s++) {
        const nb = B[s], b = nb * 3;
        const dx = p[b] - px, dy = p[b + 1] - py, dz = p[b + 2] - pz;
        const wx = v[b], wy = v[b + 1], wz = v[b + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz), w = 1 / l;
        // Speed at which the strut gets longer.
        const rate = ((wx - vx) * dx + (wy - vy) * dy + (wz - vz) * dz) * w;
        const f0 = STIFF * (l - len[s]), size = f0 < 0 ? -f0 : f0, base = yields[s];
        let f = f0;
        if (size > base * SPRUNG) {
          let y = size;
          if (size > base) {
            // Folded metal gets harder, and solid in the end; stretched metal soon goes taut.
            const ratio = len[s] / whole[s];
            y = base * (ratio < 1 ? 1 + (1 - ratio) * 1.4 + (ratio < DENSE + 0.12 ? (DENSE + 0.12 - ratio) * 160 : 0) : 1 + (ratio - 1) * 3 + (ratio > TAUT ? (ratio - TAUT) * 160 : 0));
          }
          if (size > y) {
            f = f0 < 0 ? -y : y;
            len[s] = l - f / STIFF;
            const r = rate < 0 ? -rate : rate;
            if (r > most) most = r;
          } else if (f0 * rate < 0) f *= GIVEBACK;
        }
        f = (f + DAMP * rate) * w;
        const fa = f * ea, fb = f * ease[nb] * h;
        vx += dx * fa;
        vy += dy * fa;
        vz += dz * fa;
        v[b] = wx - dx * fb;
        v[b + 1] = wy - dy * fb;
        v[b + 2] = wz - dz * fb;
      }
      v[a] = vx;
      v[a + 1] = vy;
      v[a + 2] = vz;
    }
    this.folding = Math.max(this.folding, most);
    const g = 9.81 * h;
    for (let n = 1; n < N * 3; n += 3) v[n] -= g;
  }
  travel(h: number) {
    const { p, v } = this;
    for (let n = 0; n < N * 3; n++) p[n] += v[n] * h;
  }

  /** Position (into `out`) and speed (into `vel`) of a mounted place. */
  locate(m: Mount, out: THREE.Vector3, vel: THREE.Vector3) {
    out.set(0, 0, 0);
    vel.set(0, 0, 0);
    for (let c = 0; c < 8; c++) {
      const n = m.n[c] * 3, w = m.w[c];
      out.x += this.p[n] * w; out.y += this.p[n + 1] * w; out.z += this.p[n + 2] * w;
      vel.x += this.v[n] * w; vel.y += this.v[n + 1] * w; vel.z += this.v[n + 2] * w;
    }
  }
  /** Push a mounted place with an impulse in Ns. */
  shove(m: Mount, x: number, y: number, z: number) {
    for (let c = 0; c < 8; c++) {
      const k = m.w[c] / this.mass[m.n[c]], n = m.n[c] * 3;
      this.v[n] += x * k;
      this.v[n + 1] += y * k;
      this.v[n + 2] += z * k;
    }
  }
  /** Change the speed of the whole car, as something else that runs into it does. */
  nudge(dx: number, dz: number, vx: number, vz: number, turn: number) {
    const { p, v, origin } = this;
    for (let n = 0; n < N * 3; n += 3) {
      v[n] += vx + turn * (p[n + 2] - origin.z);
      v[n + 2] += vz - turn * (p[n] - origin.x);
      p[n] += dx;
      p[n + 2] += dz;
    }
  }

  /** Work out where the car is and which way it faces from its cabin, which bends least. */
  frame() {
    const { p, rest, cabin, middle, left, up, ahead, origin } = this;
    let cx = 0, cy = 0, cz = 0;
    for (const n of cabin) {
      cx += p[n * 3];
      cy += p[n * 3 + 1];
      cz += p[n * 3 + 2];
    }
    cx /= cabin.length;
    cy /= cabin.length;
    cz /= cabin.length;
    left.set(0, 0, 0);
    ahead.set(0, 0, 0);
    const e = this.spread.elements;
    for (const n of cabin) {
      const x = p[n * 3] - cx, y = p[n * 3 + 1] - cy, z = p[n * 3 + 2] - cz;
      const rx = rest[n * 3] - middle.x, ry = rest[n * 3 + 1] - middle.y, rz = rest[n * 3 + 2] - middle.z;
      const u = rx * e[0] + ry * e[1] + rz * e[2], w = rx * e[6] + ry * e[7] + rz * e[8];
      left.x += x * u; left.y += y * u; left.z += z * u;
      ahead.x += x * w; ahead.y += y * w; ahead.z += z * w;
    }
    ahead.normalize();
    left.addScaledVector(ahead, -left.dot(ahead)).normalize();
    up.copy(ahead).cross(left);
    origin.set(cx, cy, cz).addScaledVector(left, -middle.x).addScaledVector(up, -middle.y).addScaledVector(ahead, -middle.z);
  }

  /** Speed and turning speed of the car as a whole. */
  motion() {
    const { p, v, mass, speed, spin } = this;
    let m = 0, x = 0, y = 0, z = 0;
    speed.set(0, 0, 0);
    for (let n = 0; n < N; n++) {
      const w = mass[n], q = n * 3;
      m += w;
      x += p[q] * w; y += p[q + 1] * w; z += p[q + 2] * w;
      speed.x += v[q] * w; speed.y += v[q + 1] * w; speed.z += v[q + 2] * w;
    }
    x /= m; y /= m; z /= m;
    speed.divideScalar(m);
    // Turning about each axis of the car on its own is close enough for something so nearly a box.
    let lx = 0, ly = 0, lz = 0, ix = 0, iy = 0, iz = 0;
    const { left, up, ahead } = this;
    for (let n = 0; n < N; n++) {
      const w = mass[n], q = n * 3;
      const rx = p[q] - x, ry = p[q + 1] - y, rz = p[q + 2] - z, vx = v[q] - speed.x, vy = v[q + 1] - speed.y, vz = v[q + 2] - speed.z;
      const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
      lx += w * (hx * left.x + hy * left.y + hz * left.z);
      ly += w * (hx * up.x + hy * up.y + hz * up.z);
      lz += w * (hx * ahead.x + hy * ahead.y + hz * ahead.z);
      const a = rx * left.x + ry * left.y + rz * left.z, b = rx * up.x + ry * up.y + rz * up.z, c = rx * ahead.x + ry * ahead.y + rz * ahead.z;
      ix += w * (b * b + c * c);
      iy += w * (a * a + c * c);
      iz += w * (a * a + b * b);
    }
    spin.set(0, 0, 0).addScaledVector(left, lx / ix).addScaledVector(up, ly / iy).addScaledVector(ahead, lz / iz);
  }

  /** Hand the shape of the frame on to the crumple grid that the bodywork follows. Call `frame` first. */
  follow() {
    const { p, rest, origin: o, left, up, ahead, now, shown, wear, crumple } = this;
    let moved = 0;
    for (let n = 0; n < N * 3; n += 3) {
      const x = p[n] - o.x, y = p[n + 1] - o.y, z = p[n + 2] - o.z;
      now[n] = x * left.x + y * left.y + z * left.z - rest[n];
      now[n + 1] = x * up.x + y * up.y + z * up.z - rest[n + 1];
      now[n + 2] = x * ahead.x + y * ahead.y + z * ahead.z - rest[n + 2];
      moved = Math.max(moved, Math.abs(now[n] - shown[n]), Math.abs(now[n + 1] - shown[n + 1]), Math.abs(now[n + 2] - shown[n + 2]));
    }
    // Trembling of a few tenths of a millimetre is not worth a new shape.
    if (moved < 4e-4) return;
    wear.fill(0);
    for (let s = 0; s < this.struts; s++) {
      const bent = Math.abs(this.len[s] / this.whole[s] - 1);
      if (bent < 0.02) continue;
      const a = this.a[s], b = this.b[s];
      wear[a] = Math.max(wear[a], bent);
      wear[b] = Math.max(wear[b], bent);
    }
    const { n: N8, w: W8 } = this.skinning, { d } = crumple;
    for (let q = 0, m = d.length / 4; q < m; q++) {
      let x = 0, y = 0, z = 0, k = 0;
      for (let c = q * 8, e = c + 8; c < e; c++) {
        const n = N8[c], w = W8[c], t = n * 3;
        x += (now[t] - shown[t]) * w;
        y += (now[t + 1] - shown[t + 1]) * w;
        z += (now[t + 2] - shown[t + 2]) * w;
        k += wear[n] * w;
      }
      d[q * 4] += x;
      d[q * 4 + 1] += y;
      d[q * 4 + 2] += z;
      d[q * 4 + 3] = Math.max(d[q * 4 + 3], Math.min(1, (k - 0.03) * 1.25));
    }
    shown.set(now);
    crumple.changed();
  }
}
