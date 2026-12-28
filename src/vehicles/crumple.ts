import * as THREE from 'three';
import { clamp } from '../util';
import { PARTS, type CarModel } from './carFormat';

/** Nodes of the deformation grid across, up and along the car. */
export const NX = 9, NY = 5, NZ = 19;
const N = NX * NY * NZ;
/** A frozen copy of the grid for every panel that has been torn off. */
const COPIES = PARTS.length;
/** Folded metal cannot be pressed flatter than this share of its length, and sheet hardly stretches. */
const DENSE = 0.3, TAUT = 1.05;
/** Points that describe the outline of the car at bumper height. */
export const OUTLINE = 32;
const at = (i: number, j: number, k: number) => i + NX * (j + NY * k);

const HALF = 2 ** -112;
const single = new Float32Array(1), bits = new Uint32Array(single.buffer);

/** Room for `slots` grids next to each other, all undented. */
export function gridTexture(slots: number) {
  const t = new THREE.Data3DTexture(new Uint16Array(N * 4 * slots), NX * slots, NY, NZ);
  t.format = THREE.RGBAFormat;
  t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * The bodywork as a coarse grid of nodes that yields for good when it is pushed. The mesh follows the grid
 * in the vertex shader, and the crash solver reads the outline from it, so the shape that is seen is the
 * shape that collides.
 */
export class Crumple {
  readonly lo: THREE.Vector3;
  readonly span: THREE.Vector3;
  /** Displacement of every node in metres, and how badly the metal around it is folded, 0..1. */
  d: Float32Array = new Float32Array(N * 4);
  /** Undamaged outline as x, z pairs, counter-clockwise from the middle of the nose. */
  readonly outline: Float32Array;
  /** The grid that keeps moving, on its own because it is sent to the graphics card in every frame of a crash. */
  readonly texture = gridTexture(1);
  /** The grids of torn-off panels, side by side. */
  readonly torn = gridTexture(COPIES);
  /** Grid that each panel follows: 0 while it is on the car, then its number in `torn` plus one. */
  readonly slots = new Float32Array(PARTS.length);
  touched = false;
  /** Undamaged position of every node. */
  readonly rest = new Float32Array(N * 3);
  /** How easily a node gives. The cabin is a stiff cell, the ends are made to fold. */
  private readonly give = new Float32Array(N);
  private dirty = false;
  private t = new THREE.Vector3();

  constructor(readonly model: CarModel, readonly hl: number, readonly hw: number) {
    const box = new THREE.Box3();
    for (const p of model.parts) if (p.half.x) box.expandByPoint(p.center.clone().sub(p.half)).expandByPoint(p.center.clone().add(p.half));
    this.lo = box.min.clone();
    this.span = box.getSize(new THREE.Vector3());
    const { lo, span } = this;
    // The cell reaches from the firewall, just behind the front wheels, to the rear wheels.
    const front = model.hubs[0].z - 0.5, back = model.hubs[2].z + 0.15;
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const n = at(i, j, k);
      const z = lo.z + (span.z * k) / (NZ - 1);
      this.rest.set([lo.x + (span.x * i) / (NX - 1), lo.y + (span.y * j) / (NY - 1), z], n * 3);
      const out = Math.max(z - front, back - z);
      this.give[n] = clamp(0.3 + out * 1.6, 0.22, 1);
    }
    this.outline = this.trace();
  }

  /** The outermost bodywork between knee and hip height, seen from above. */
  private trace() {
    const pos = this.model.body.getAttribute('position'), info = this.model.body.getAttribute('aInfo');
    const far = new Float32Array(OUTLINE);
    const { hl, hw } = this;
    const mirror = [PARTS.indexOf('mirrorL'), PARTS.indexOf('mirrorR')];
    // Directions are measured in a square car, so the points spread evenly along the sides too.
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 0.25 || y > 0.8 || mirror.includes(info.getX(i))) continue;
      const u = pos.getX(i) / hw, w = pos.getZ(i) / hl;
      const a = Math.atan2(u, w) / (Math.PI * 2);
      const k = Math.round((a + 1) * OUTLINE) % OUTLINE;
      far[k] = Math.max(far[k], Math.max(Math.abs(u), Math.abs(w)));
    }
    const out = new Float32Array(OUTLINE * 2);
    for (let k = 0; k < OUTLINE; k++) {
      const a = (k / OUTLINE) * Math.PI * 2;
      const s = Math.sin(a), c = Math.cos(a), m = Math.max(Math.abs(s), Math.abs(c));
      const f = clamp(far[k] || 1, 0.8, 1.02);
      out[k * 2] = (s / m) * f * hw;
      out[k * 2 + 1] = (c / m) * f * hl;
    }
    return out;
  }

  /** Displacement of a point of the undamaged car. */
  sample(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.touched) return out.set(0, 0, 0);
    const u = clamp((x - this.lo.x) / this.span.x, 0, 1) * (NX - 1), v = clamp((y - this.lo.y) / this.span.y, 0, 1) * (NY - 1), w = clamp((z - this.lo.z) / this.span.z, 0, 1) * (NZ - 1);
    const i = Math.min(NX - 2, Math.floor(u)), j = Math.min(NY - 2, Math.floor(v)), k = Math.min(NZ - 2, Math.floor(w));
    const fu = u - i, fv = v - j, fw = w - k;
    let sx = 0, sy = 0, sz = 0;
    for (let c = 0; c < 8; c++) {
      const g = (c & 1 ? fu : 1 - fu) * (c & 2 ? fv : 1 - fv) * (c & 4 ? fw : 1 - fw);
      const n = at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2)) * 4;
      sx += this.d[n] * g;
      sy += this.d[n + 1] * g;
      sz += this.d[n + 2] * g;
    }
    return out.set(sx, sy, sz);
  }

  /** Where a point of the undamaged car is now. */
  moved(p: THREE.Vector3, out: THREE.Vector3) {
    const { x, y, z } = p;
    return this.sample(x, y, z, out).add(this.t.set(x, y, z));
  }

  /**
   * Call `settle` once all pushes of a step are in.
   * Drive the point `x`, `y`, `z` of the undamaged car a further `depth` along the unit push `nx`, `ny`, `nz`.
   * The bodywork around it follows within `radius`, across the push.
   */
  press(x: number, y: number, z: number, nx: number, ny: number, nz: number, depth: number, radius: number) {
    if (depth < 1e-4) return;
    const { d, rest, give } = this;
    const r2 = radius * radius;
    let left = depth;
    this.touched = this.dirty = true;
    const p = this.sample(x, y, z, new THREE.Vector3());
    const goal = p.x * nx + p.y * ny + p.z * nz + depth;
    for (let pass = 0; pass < 3 && left > 0.002; pass++) {
      for (let n = 0; n < N; n++) {
        const dx = rest[n * 3] - x, dy = rest[n * 3 + 1] - y, dz = rest[n * 3 + 2] - z;
        // Behind the contact the push fades; in front of it everything goes along.
        const s = dx * nx + dy * ny + dz * nz;
        if (s > 0.8) continue;
        const lat = Math.max(0, dx * dx + dy * dy * 0.45 + dz * dz - s * s) / r2;
        if (lat > 6) continue;
        const w = Math.exp(-lat) * (s > 0 ? Math.exp(-(s * s) / 0.09) : 1);
        const m = left * w;
        d[n * 4] += nx * m;
        d[n * 4 + 1] += ny * m;
        d[n * 4 + 2] += nz * m;
      }
      this.sample(x, y, z, p);
      left = goal - (p.x * nx + p.y * ny + p.z * nz);
    }
    // Strain shows as creases and lost paint.
    for (let n = 0; n < N; n++) {
      const dx = rest[n * 3] - x, dy = rest[n * 3 + 1] - y, dz = rest[n * 3 + 2] - z;
      const q = (dx * dx + dy * dy * 0.45 + dz * dz) / (r2 + 0.16);
      if (q < 5) d[n * 4 + 3] = Math.min(1, d[n * 4 + 3] + depth * 2.2 * Math.exp(-q) * (0.4 + 0.6 * give[n]));
    }
  }

  /** Pass the load on: struts that are folded solid push the next ones, and taut sheet drags its neighbours. */
  settle(nx: number, ny: number, nz: number) {
    const { d, rest, give } = this;
    const step = [1, NX, NX * NY];
    // Sweep with the push first, so that the load runs through the structure in one go.
    const flip = nz < -0.5 || nx < -0.5 || ny < -0.5;
    for (let pass = 0; pass < 4; pass++)
      for (let axis = 2; axis >= 0; axis--) {
        const o = step[axis];
        for (let e = 0; e < N; e++) {
          const a = flip !== (pass % 2 === 1) ? N - 1 - e : e;
          const i = axis === 0 ? a % NX : axis === 1 ? Math.floor(a / NX) % NY : Math.floor(a / o);
          if (i === (axis === 0 ? NX : axis === 1 ? NY : NZ) - 1) continue;
          const b = a + o;
          const rx = rest[b * 3] - rest[a * 3], ry = rest[b * 3 + 1] - rest[a * 3 + 1], rz = rest[b * 3 + 2] - rest[a * 3 + 2];
          const L = rx + ry + rz;
          const ex = rx + d[b * 4] - d[a * 4], ey = ry + d[b * 4 + 1] - d[a * 4 + 1], ez = rz + d[b * 4 + 2] - d[a * 4 + 2];
          // Signed along the strut, so nodes can never swap places.
          const along = axis === 0 ? ex : axis === 1 ? ey : ez;
          const len = Math.hypot(ex, ey, ez);
          let mx = 0, my = 0, mz = 0;
          if (along < L * DENSE) {
            const f = L * DENSE - along;
            if (axis === 0) mx = f; else if (axis === 1) my = f; else mz = f;
          } else if (len > L * TAUT) {
            const f = (L * TAUT - len) / len;
            mx = ex * f; my = ey * f; mz = ez * f;
          } else continue;
          const wa = give[a], wb = give[b], w = 1 / (wa + wb);
          d[a * 4] -= mx * wa * w; d[a * 4 + 1] -= my * wa * w; d[a * 4 + 2] -= mz * wa * w;
          d[b * 4] += mx * wb * w; d[b * 4 + 1] += my * wb * w; d[b * 4 + 2] += mz * wb * w;
        }
      }
    // Nothing is driven into the road.
    for (let j = 0; j < 2; j++) for (let k = 0; k < NZ; k++) for (let i = 0; i < NX; i++) {
      const n = at(i, j, k);
      d[n * 4 + 1] = Math.max(d[n * 4 + 1], -0.04);
    }
    this.buckle();
  }

  /** A bonnet or boot lid that is pushed together has to go somewhere: it folds upwards in the middle. */
  private buckle() {
    const { d } = this;
    for (const end of [1, -1])
      for (let i = 0; i < NX; i++) {
        const tip = end > 0 ? NZ - 1 : 0;
        const crush = -end * d[at(i, 2, tip) * 4 + 2];
        const len = end > 0 ? 6 : 4;
        for (let q = 1; q < len; q++)
          for (let j = 2; j < NY; j++) {
            const n = at(i, j, tip - end * q) * 4;
            const lift = clamp(crush, 0, 0.9) * 0.42 * Math.sin((q / len) * Math.PI) * (j === 2 ? 0.6 : 1) * (0.8 + 0.2 * Math.sin(i * 1.9));
            d[n + 1] = Math.max(d[n + 1], lift);
          }
      }
  }

  /** Keep the dents in memory that something else works on too. */
  keepIn(memory: Float32Array) {
    memory.set(this.d);
    this.d = memory;
  }

  /** `d` has been written to from outside. */
  changed() {
    this.touched = this.dirty = true;
    this.buckle();
  }

  /** From now on the panel keeps the shape it has. */
  freeze(part: number) {
    this.slots[part] = part + 1;
    this.write(this.torn, part, COPIES);
  }

  private write(texture: THREE.Data3DTexture, slot: number, slots: number) {
    const texels = texture.image.data as Uint16Array;
    const row = NX * slots * 4;
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) {
      const from = at(0, j, k) * 4, to = (k * NY + j) * row + slot * NX * 4;
      for (let i = 0; i < NX * 4; i++) {
        // Scaled down like this, a number has the bits of a half float 13 places too high. A tenth of a millimetre is
        // nothing: smaller numbers would be slow to work with.
        const v = this.d[from + i];
        single[0] = Math.abs(v) < 1e-4 ? 0 : v * HALF;
        texels[to + i] = ((bits[0] >>> 16) & 0x8000) | (((bits[0] & 0x7fffffff) + 0x1000) >>> 13);
      }
    }
    texture.needsUpdate = true;
  }

  /** Send changes to the graphics card, at most once a frame. */
  upload() {
    if (!this.dirty) return;
    this.dirty = false;
    this.write(this.texture, 0, 1);
  }

  dispose() {
    this.texture.dispose();
    this.torn.dispose();
  }

  repair() {
    this.d.fill(0);
    this.slots.fill(0);
    for (const t of [this.texture, this.torn]) {
      (t.image.data as Uint16Array).fill(0);
      t.needsUpdate = true;
    }
    this.touched = this.dirty = false;
  }
}

/** GLSL: follow the deformation grid, with creases finer than its nodes. */
export const CRUMPLE_GLSL = /* glsl */ `
  uniform sampler3D uCrumple, uTorn;
  uniform vec3 uCrumpleLo, uCrumpleSpan;
  uniform float uSlot[${PARTS.length}];
  uniform float uHurt;
  vec4 crumple(vec3 p, float slot) {
    vec3 g = clamp((p - uCrumpleLo) / uCrumpleSpan, 0.0, 1.0) * vec3(${NX - 1}.0, ${NY - 1}.0, ${NZ - 1}.0) + 0.5;
    const vec3 size = vec3(${NX}.0, ${NY}.0, ${NZ}.0);
    vec4 c = slot < 0.5 ? texture(uCrumple, g / size) : texture(uTorn, vec3(g.x + (slot - 1.0) * size.x, g.yz) / vec3(size.x * ${COPIES}.0, size.yz));
    // Sheet metal folds in ridges that run across the push.
    vec3 q = p + 0.12 * sin(p.yzx * 7.0);
    float fold = abs(fract(dot(q, vec3(2.3, 1.1, 5.3))) * 2.0 - 1.0) + 0.6 * abs(fract(dot(q, vec3(-6.1, 4.7, 7.9))) * 2.0 - 1.0) - 0.8;
    c.xyz += normalize(vec3(p.x, 0.35, p.z * 0.4)) * fold * 0.045 * smoothstep(0.05, 0.7, c.w);
    return c;
  }`;
