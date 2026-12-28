import * as THREE from 'three';
import { clamp } from '../util';
import { PARTS, type CarModel } from './carFormat';
import { PLAIN, SIMD } from './crashCode';
import type { Crumple } from './crumple';

/** Points of the frame across, up and along the car. */
export const BX = 7, BY = 4, BZ = 12;
/** Rows are stored eight points wide; the eighth is a gap that weighs nothing. */
const ROW = 8;
const N = ROW * BY * BZ;
const at = (i: number, j: number, k: number) => i + ROW * (j + BY * k);
/** Struts run to every neighbour that shares an edge or a face diagonal. */
const DIRS: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, -1, 0], [1, 0, 1], [1, 0, -1], [0, 1, 1], [0, 1, -1]];

const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/** The compiled code: see scripts/crash/crash.c. Browsers from before 2021 to 2023 lack SIMD and get a slower build of the same source. */
const fast = bytes(SIMD);
const code = await WebAssembly.compile(WebAssembly.validate(fast) ? fast : bytes(PLAIN));

/** What crash.c offers. Everything else goes through its memory, at the places `layout` points to. */
interface Exports {
  memory: WebAssembly.Memory;
  layout(): number;
  step(dt: number, fine: number, faces: number, poles: number): void;
  nudge(dx: number, dz: number, vx: number, vz: number, turn: number): void;
  shift(dx: number, dy: number, dz: number): void;
  arrest(nx: number, nz: number, share: number): void;
  frame(): void;
  motion(): void;
  begin(): void;
  follow(): number;
}
/** Order of the pointers in `layout`. */
const PLACES = ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'ease', 'mass', 'restX', 'restY', 'restZ', 'strutA', 'strutB', 'len', 'whole', 'bend', 'real', 'spreadOut',
  'rings', 'skin', 'cabin', 'ground', 'hubN', 'hubW', 'gridN', 'gridW', 'dents', 'faces', 'poles', 'others', 'wheels', 'state'] as const;
/** Fields of the state in crash.c, counted in numbers of four bytes. */
export const S = {
  quarter: 0, grip: 1, brake: 2, cap: 3, strength: 4, x: 5, z: 6, nx: 7, nz: 8, kind: 9, wall: 10, post: 11, grindX: 12, grindZ: 13, grindSpeed: 14, folding: 15,
  origin: 16, left: 19, up: 22, ahead: 25, speed: 28, spin: 31, middle: 34, spread: 37, struts: 46, skins: 47, cabins: 48,
} as const;
/** How many numbers a face, a pole, another car and a wheel take, and how many fit. */
export const FACE = 9, POLE = 11, OTHER = 8, WHEEL = 8;
export const MAX_FACES = 2048, MAX_POLES = 256, MAX_OTHERS = 64;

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
 * cabin and floor where those are. This class sets the frame up and reads it; the sums are done by compiled
 * code in whose memory the arrays lie.
 */
export class SoftBody {
  readonly run: Exports;
  /** Every number of the compiled code, as single-precision and as whole numbers, and where each table starts. */
  readonly f: Float32Array;
  readonly i: Int32Array;
  readonly start4 = {} as Record<(typeof PLACES)[number], number>;
  /** Positions are measured from here, which keeps them exact far from the middle of the map. */
  readonly base = new THREE.Vector3();
  /** Position from `base`, and speed. */
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly restZ: Float32Array;
  /** Height of the ground under every point, from `base`. */
  readonly ground: Float32Array;
  /** All points, and those on the outside. */
  readonly points: number[] = [];
  readonly skin: number[] = [];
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

  private readonly hubs: Mount[];
  /** Shape of the body: half width along the car, ends across it, height all over, and its underside. */
  private readonly width: Float32Array;
  private readonly rear: Float32Array;
  private readonly front: Float32Array;
  private readonly roof: Float32Array;
  private readonly floor: number;

  constructor(model: CarModel, readonly crumple: Crumple, total: number) {
    this.run = new WebAssembly.Instance(code).exports as unknown as Exports;
    const { buffer } = this.run.memory;
    const f = (this.f = new Float32Array(buffer)), whole = (this.i = new Int32Array(buffer));
    PLACES.forEach((name, k) => (this.start4[name] = whole[this.run.layout() / 4 + k] / 4));
    const { start4: o } = this;
    const view = (name: (typeof PLACES)[number], count = N) => f.subarray(o[name], o[name] + count);
    [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.restZ, this.ground] = (['px', 'py', 'pz', 'vx', 'vy', 'vz', 'restZ', 'ground'] as const).map((n) => view(n));
    const mass = view('mass'), ease = view('ease'), restX = view('restX'), restY = view('restY'), { restZ, points, skin } = this;

    ({ width: this.width, rear: this.rear, front: this.front, roof: this.roof, floor: this.floor } = this.measure(model));
    const nose = model.hubs[0].z, tail = model.hubs[2].z;
    const cellFront = nose - 0.55, cellBack = tail + 0.25;
    const cabin: number[] = [];
    let sum = 0;
    for (let k = 0; k < BZ; k++) for (let j = 0; j < BY; j++) for (let i = 0; i < BX; i++) {
      const n = at(i, j, k);
      points.push(n);
      // On the outline of the body, at these shares of the way across, up and along.
      const u = i / (BX - 1), v = j / (BY - 1), w = k / (BZ - 1);
      restX[n] = (u * 2 - 1) * this.width[k];
      restY[n] = this.floor + (this.roof[i + k * BX] - this.floor) * v;
      const z = (restZ[n] = this.rear[i] + (this.front[i] - this.rear[i]) * w);
      // Floor, sills and running gear are heavy, the roof is light.
      let m = [1, 0.8, 0.36, 0.2][j];
      if (j < 2 && Math.abs(i - 3) < 2 && z > nose - 0.75 && z < nose + 0.35) m += 1.5;
      if (j < 2 && Math.abs(z - nose) < 0.25) m += 0.35;
      if (j < 2 && Math.abs(z - tail) < 0.25) m += 0.45;
      mass[n] = m;
      sum += m;
      if (i === 0 || i === BX - 1 || j === 0 || j === BY - 1 || k === 0 || k === BZ - 1) skin.push(n);
      if (j < 3 && z < cellFront && z > cellBack) cabin.push(n);
    }
    for (const n of points) ease[n] = 1 / (mass[n] *= total / sum);
    for (let j = 0; j < BY; j++) {
      const ring: number[] = [];
      for (let i = 0; i < BX - 1; i++) ring.push(at(i, j, BZ - 1));
      for (let k = BZ - 1; k > 0; k--) ring.push(at(BX - 1, j, k));
      for (let i = BX - 1; i > 0; i--) ring.push(at(i, j, 0));
      for (let k = 0; k < BZ - 1; k++) ring.push(at(0, j, k));
      whole.set(ring, o.rings + j * ring.length);
    }
    whole.set(skin, o.skin);
    whole.set(cabin, o.cabin);

    this.struts = this.join((a, b, [di, dj, dk], i, j) => this.strength(di, dj, dk, j + dj / 2, i + di / 2, (restZ[a] + restZ[b]) / 2, cellFront, cellBack, model), restX, restY);

    this.hubs = model.hubs.map((h) => this.mount([h.x * 0.82, h.y, h.z]));
    this.hubs.forEach((h, i) => {
      whole.set(h.n, o.hubN + i * 8);
      f.set(h.w, o.hubW + i * 8);
    });
    const { n: gridN, w: gridW } = this.mount(crumple.rest);
    new Int16Array(buffer, o.gridN * 4, gridN.length).set(gridN);
    f.set(gridW, o.gridW);
    crumple.keepIn(view('dents', crumple.d.length));

    const middle = [restX, restY, restZ].map((r) => cabin.reduce((t, n) => t + r[n], 0) / cabin.length);
    const c = new Float64Array(9);
    for (const n of cabin) {
      const r = [restX[n] - middle[0], restY[n] - middle[1], restZ[n] - middle[2]];
      for (let i = 0; i < 9; i++) c[i] += r[i % 3] * r[Math.floor(i / 3)];
    }
    const state = o.state;
    f.set(middle, state + S.middle);
    f.set(new THREE.Matrix3().fromArray(c).invert().elements, state + S.spread);
    whole.set([this.struts, skin.length, cabin.length], state + S.struts);
  }

  /**
   * Lay the struts out in groups of four that share no point, so that each group can be worked out at once.
   * They go from the tail to the nose; in an order that jumps about, folded metal keeps trembling for longer.
   */
  private join(strength: (a: number, b: number, dir: [number, number, number], i: number, j: number) => number, restX: Float32Array, restY: Float32Array) {
    const { f, i: whole, restZ, start4: o } = this;
    let s = 0;
    const add = (a: number, b: number, dir: [number, number, number], i: number, j: number, real: boolean) => {
      whole[o.strutA + s] = a;
      whole[o.strutB + s] = b;
      f[o.real + s] = real ? 1 : 0;
      f[o.whole + s] = f[o.len + s] = real ? Math.hypot(restX[a] - restX[b], restY[a] - restY[b], restZ[a] - restZ[b]) : 1;
      f[o.bend + s] = real ? strength(a, b, dir, i, j) : 1;
      s++;
    };
    for (let k = 0; k < BZ; k++) for (let j = 0; j < BY; j++) for (const dir of DIRS) {
      const [di, dj, dk] = dir;
      if (!dj && !dk) {
        // Along a row the ends are neighbours in memory and would share points; take the same strut of all four rows.
        if (j === 0) for (let i = 0; i < BX - 1; i++) {
          whole[o.spreadOut + s / 4] = 1;
          for (let row = 0; row < BY; row++) add(at(i, row, k), at(i + 1, row, k), dir, i, row, true);
        }
      } else if (j + dj >= 0 && j + dj < BY && k + dk >= 0 && k + dk < BZ) {
        for (let i = 0; i < ROW; i++) add(at(i, j, k), at(i + di, j + dj, k + dk), dir, i, j, i + di < BX);
      }
    }
    return s;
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
    const { f, i, px, py, pz, vx, vy, vz, restZ, start4: o } = this;
    const d = new THREE.Vector3(), r = new THREE.Vector3();
    this.base.copy(origin).round();
    for (const n of this.points) {
      r.set(f[o.restX + n], f[o.restY + n], restZ[n]);
      r.add(this.crumple.sample(r.x, r.y, r.z, d)).applyQuaternion(q);
      px[n] = origin.x - this.base.x + r.x;
      py[n] = origin.y - this.base.y + r.y;
      pz[n] = origin.z - this.base.z + r.z;
      vx[n] = speed.x + turn * r.z;
      vy[n] = speed.y;
      vz[n] = speed.z - turn * r.x;
    }
    // Metal that is bent already stays bent.
    for (let s = 0; s < this.struts; s++) {
      if (!f[o.real + s]) continue;
      const a = i[o.strutA + s], b = i[o.strutB + s];
      f[o.len + s] = Math.hypot(px[a] - px[b], py[a] - py[b], pz[a] - pz[b]);
    }
    this.folding = 0;
    this.frame();
    this.motion();
    this.run.begin();
  }

  /** Where a wheel is mounted, in the world. */
  hub(wheel: number, out: THREE.Vector3) {
    const { n, w } = this.hubs[wheel];
    out.copy(this.base);
    for (let c = 0; c < 8; c++) {
      out.x += this.px[n[c]] * w[c];
      out.y += this.py[n[c]] * w[c];
      out.z += this.pz[n[c]] * w[c];
    }
    return out;
  }

  /** Change the place and speed of the whole car, as something else that runs into it does. */
  nudge(dx: number, dz: number, vx: number, vz: number, turn: number) {
    if (dx || dz || vx || vz || turn) this.run.nudge(dx, dz, vx, vz, turn);
  }

  /** Keep `base` close to the car. */
  recenter() {
    const { base, origin, run } = this;
    const dx = Math.round(origin.x - base.x), dy = Math.round(origin.y - base.y), dz = Math.round(origin.z - base.z);
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < 8) return;
    run.shift(dx, dy, dz);
    base.set(base.x + dx, base.y + dy, base.z + dz);
  }

  /** Work out where the car is and which way it faces. */
  frame() {
    const { f, start4: { state } } = this;
    this.run.frame();
    this.origin.fromArray(f, state + S.origin).add(this.base);
    this.left.fromArray(f, state + S.left);
    this.up.fromArray(f, state + S.up);
    this.ahead.fromArray(f, state + S.ahead);
  }

  /** Speed and turning speed of the car as a whole. */
  motion() {
    this.run.motion();
    this.speed.fromArray(this.f, this.start4.state + S.speed);
    this.spin.fromArray(this.f, this.start4.state + S.spin);
  }

  /** Hand the shape of the frame on to the dents that the bodywork follows. Call `frame` first. */
  follow() {
    if (this.run.follow()) this.crumple.changed();
  }
}
