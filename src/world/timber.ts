import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityMaterial } from '../engine/cityMaterial';
import type { Placement } from '../engine/instancing';
import { makeRng } from '../util';
import type { PostRule } from './collision';
import { PLAIN_UV } from './propModels';

/** Height at which a trunk breaks, in the tree model's own units: where a bumper hits it. */
export const SNAP_AT = 0.46;
/** Diameter in metres of an average trunk model at bumper height. */
export const TRUNK = 0.35;
const WOOD = 850;

/**
 * How a trunk of this diameter behaves. Bending breaks it when the push at bumper height reaches
 * F = sigma * pi * d^3 / (32 h), with the strength of green wood hit suddenly; thick ones never do.
 */
export function treeRule(d: number, height: number): PostRule {
  const strength = (62e6 * Math.PI * d ** 3) / (32 * SNAP_AT);
  return { strength: d > 0.36 ? Infinity : strength, mass: WOOD * (Math.PI / 4) * d * d * height * 0.55 + 12 * height, radius: d / 2 };
}

/** Trunk thickness of a tree compared with the model: young street trees are thin, park trees are old. */
export const girth = (rng: () => number, old = false) => (old ? 0.75 + rng() * 0.75 : 0.36 + rng() ** 1.3 * 0.95);

const jag = (x: number, z: number) => {
  const a = Math.atan2(z, x);
  return SNAP_AT + 0.09 * Math.sin(a * 2 + 0.6) + 0.06 * Math.sin(a * 5 + 1.9);
};

/** Cut any tree model at the break into what stays in the ground and what falls. The top keeps the tree's origin. */
export function cutTree(src: THREE.BufferGeometry): { stump: THREE.BufferGeometry; top: THREE.BufferGeometry } {
  const g = src.index ? src.toNonIndexed() : src;
  const names = Object.keys(g.attributes).filter((k) => k !== 'iState' && !(g.attributes[k] as THREE.InstancedBufferAttribute).isInstancedBufferAttribute);
  const attrs = names.map((k) => g.getAttribute(k) as THREE.BufferAttribute);
  const pi = names.indexOf('position');
  type V = number[][];
  const read = (i: number): V => attrs.map((a) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)));
  const side = (v: V) => v[pi][1] - jag(v[pi][0], v[pi][2]);
  const mix = (a: V, b: V, t: number): V => a.map((x, k) => x.map((n, c) => n + (b[k][c] - n) * t));
  const parts: [V[], V[]] = [[], []];
  const n = attrs[pi].count;
  for (let i = 0; i < n; i += 3) {
    const tri = [read(i), read(i + 1), read(i + 2)];
    const f = tri.map(side);
    for (const [part, sign] of [[0, -1], [1, 1]] as const) {
      const poly: V[] = [];
      for (let k = 0; k < 3; k++) {
        const m = (k + 1) % 3;
        if (f[k] * sign >= 0) poly.push(tri[k]);
        if (f[k] * f[m] < 0) poly.push(mix(tri[k], tri[m], f[k] / (f[k] - f[m])));
      }
      for (let k = 2; k < poly.length; k++) parts[part].push(poly[0], poly[k - 1], poly[k]);
    }
  }
  // Where the trunk stands at the break, and how thick it is there.
  let r = 0, cx = 0, cz = 0, count = 0;
  for (const v of parts[0]) if (Math.abs(side(v)) < 0.02) {
    cx += v[pi][0];
    cz += v[pi][2];
    count++;
  }
  cx /= count || 1;
  cz /= count || 1;
  for (const v of parts[0]) if (Math.abs(side(v)) < 0.02) r = Math.max(r, Math.hypot(v[pi][0] - cx, v[pi][2] - cz));
  r ||= TRUNK / 2;

  const build = (list: V[], up: number) => {
    const out = new THREE.BufferGeometry();
    names.forEach((k, a) => out.setAttribute(k, new THREE.BufferAttribute(new Float32Array(list.flatMap((v) => v[a])), attrs[a].itemSize)));
    // Pale splinters stand out of the break, pointing towards the other half.
    const rng = makeRng(up > 0 ? 5 : 9);
    const spikes: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4, q = Math.sqrt((i + 0.5) / 11) * r * 0.85;
      const h = 0.1 + rng() * 0.2;
      const s = new THREE.ConeGeometry(r * (0.18 + rng() * 0.16), h, 4, 1).rotateX((rng() - 0.5) * 0.5).rotateZ((rng() - 0.5) * 0.5).translate(0, h / 2 - 0.03, 0);
      if (up < 0) s.rotateX(Math.PI);
      s.translate(cx + Math.cos(a) * q, SNAP_AT - up * 0.02, cz + Math.sin(a) * q);
      spikes.push(dress(s, names, attrs, rng() < 0.5 ? '#d9bd8b' : '#c3a06b'));
    }
    const lid = new THREE.CircleGeometry(r * 0.97, 9).rotateX((up * -Math.PI) / 2).translate(cx, SNAP_AT - up * 0.03, cz);
    return mergeGeometries([out, ...spikes, dress(lid, names, attrs, '#b8955f')]);
  };
  return { stump: build(parts[0], 1), top: build(parts[1], -1) };
}

/** Give a primitive whatever attributes the tree has, in one flat colour. */
function dress(g: THREE.BufferGeometry, names: string[], like: THREE.BufferAttribute[], color: string) {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.getAttribute('position').count;
  const c = new THREE.Color(color);
  names.forEach((k, a) => {
    if (k === 'position' || k === 'normal') return;
    const size = like[a].itemSize;
    const v = k === 'color' ? [c.r, c.g, c.b, 1] : k === 'uv' ? PLAIN_UV : Array.from({ length: size }, (_, i) => like[a].getComponent(0, i));
    geo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * size).map((_, i) => v[i % size]), size));
  });
  for (const k of Object.keys(geo.attributes)) if (!names.includes(k)) geo.deleteAttribute(k);
  return geo;
}

const KEEP = 14;
/** Stumps and fallen tops of one kind of tree. */
export class BrokenTrees {
  readonly group = new THREE.Group();
  readonly crown: { y: number; r: number; h: number };
  private stumps: THREE.InstancedMesh;
  private tops: THREE.InstancedMesh;
  private head = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();

  constructor(src: THREE.BufferGeometry, mat: THREE.Material) {
    const { stump, top } = cutTree(src);
    // The crown is whatever sticks out further than any trunk does.
    const p = src.getAttribute('position');
    let lo = Infinity, hi = 0, r = 0;
    for (let i = 0; i < p.count; i++) {
      const d = Math.hypot(p.getX(i), p.getZ(i));
      if (d < 0.9) continue;
      r = Math.max(r, d);
      lo = Math.min(lo, p.getY(i));
      hi = Math.max(hi, p.getY(i));
    }
    this.crown = { y: (lo + hi) / 2, r, h: (hi - lo) / 2 };
    const make = (g: THREE.BufferGeometry) => {
      g.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(KEEP).fill(1), 1));
      const im = new THREE.InstancedMesh(g, mat, KEEP);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(KEEP * 3).fill(1), 3);
      im.count = 0;
      im.castShadow = im.receiveShadow = true;
      im.customDepthMaterial = mat.userData.depth;
      im.frustumCulled = false;
      this.group.add(im);
      return im;
    };
    this.stumps = make(stump);
    this.tops = make(top);
  }

  /** Returns the slot of the new pair. */
  add(it: Placement): number {
    const i = this.head;
    this.head = (this.head + 1) % KEEP;
    this.m.compose(new THREE.Vector3(it.x, it.y, it.z), this.q.setFromAxisAngle(UP, it.yaw), new THREE.Vector3(it.sx, it.sy, it.sx));
    for (const im of [this.stumps, this.tops]) {
      im.count = Math.max(im.count, i + 1);
      im.setMatrixAt(i, this.m);
      im.setColorAt(i, it.color ?? WHITE);
      (im.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute).setX(i, it.state ?? 1).needsUpdate = true;
      im.instanceMatrix.needsUpdate = im.instanceColor!.needsUpdate = true;
    }
    return i;
  }
  move(i: number, pose: THREE.Matrix4) {
    this.tops.setMatrixAt(i, pose);
    this.tops.instanceMatrix.needsUpdate = true;
  }
  hide(i: number) {
    for (const im of [this.stumps, this.tops]) {
      im.setMatrixAt(i, NOWHERE);
      im.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() {
    for (const im of [this.stumps, this.tops]) {
      im.geometry.dispose();
      im.dispose();
    }
    this.group.removeFromParent();
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(1, 1, 1);
const NOWHERE = new THREE.Matrix4().makeScale(0, 0, 0);

const LEAVES = 340;
/** Leaves that flutter down, settle, and are blown up again by passing cars. */
export class Leaves {
  readonly mesh: THREE.InstancedMesh;
  private pos = new Float32Array(LEAVES * 3);
  private vel = new Float32Array(LEAVES * 3);
  /** Phase, swing speed, size, and seconds left. */
  private info = new Float32Array(LEAVES * 4);
  private down = new Uint8Array(LEAVES);
  private head = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(private floor: (x: number, z: number) => number) {
    // A pointed leaf, folded along its middle rib.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -1, 0.42, 0.12, -0.1, 0, 0, 1, 0, 0, -1, 0, 0, 1, -0.42, 0.12, -0.1], 3));
    g.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(g, cityMaterial(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), { key: 'leaf-loose', snow: '0.0' }), LEAVES);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(LEAVES * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < LEAVES; i++) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
  }

  /** Shake `count` leaves out of a ball of foliage. */
  burst(x: number, y: number, z: number, r: number, count: number, vx: number, vz: number, tint?: THREE.Color) {
    for (let n = 0; n < count; n++) {
      const i = this.head;
      this.head = (this.head + 1) % LEAVES;
      const a = Math.random() * 6.283, u = Math.random() * 2 - 1, d = r * Math.cbrt(Math.random()), h = Math.sqrt(1 - u * u);
      this.pos.set([x + Math.cos(a) * h * d, y + u * d * 0.8, z + Math.sin(a) * h * d], i * 3);
      this.vel.set([vx * Math.random() + Math.cos(a) * 1.5, Math.random() * 1.5 - 0.5, vz * Math.random() + Math.sin(a) * 1.5], i * 3);
      this.info.set([Math.random() * 6.283, 2.5 + Math.random() * 3, 0.025 + Math.random() * 0.028, 45 + Math.random() * 25], i * 4);
      this.down[i] = 0;
      this.c.setHSL(0.21 + Math.random() * 0.08, 0.35 + Math.random() * 0.25, 0.16 + Math.random() * 0.14);
      if (Math.random() < 0.12) this.c.setHSL(0.11, 0.5, 0.25);
      if (tint) this.c.multiply(tint);
      this.mesh.setColorAt(i, this.c);
    }
    this.mesh.instanceColor!.needsUpdate = true;
    this.mesh.visible = true;
  }

  update(dt: number, car: { x: number; z: number; vx: number; vz: number }) {
    if (!this.mesh.visible || dt <= 0) return;
    const speed = Math.hypot(car.vx, car.vz);
    let alive = false, moved = false;
    for (let i = 0; i < LEAVES; i++) {
      const a = i * 4, k = i * 3;
      if (this.info[a + 3] <= 0) continue;
      alive = true;
      this.info[a + 3] -= dt;
      const { pos, vel } = this;
      const dx = pos[k] - car.x, dz = pos[k + 2] - car.z;
      const near = dx * dx + dz * dz;
      // The wake of a car lifts what lies on the road and drags it along.
      const wind = speed > 5 && near < 9 && pos[k + 1] < this.floor(pos[k], pos[k + 2]) + 1.6 ? (1 - near / 9) * speed : 0;
      if (this.down[i]) {
        if (wind > 3 && Math.random() < dt * 8) {
          this.down[i] = 0;
          vel[k + 1] = 1 + wind * 0.12;
        } else if (this.info[a + 3] > 0) continue;
      }
      moved = true;
      // Leaves fall at about a metre a second, sliding from side to side.
      const phase = (this.info[a] += this.info[a + 1] * dt);
      const drag = 1 - Math.exp(-3.2 * dt);
      vel[k] += (Math.sin(phase) * 0.9 + car.vx * (wind / (speed + 1)) * 0.5 - vel[k]) * drag;
      vel[k + 1] += (-1.15 + Math.cos(phase * 2) * 0.45 - vel[k + 1]) * drag;
      vel[k + 2] += (Math.cos(phase * 0.8) * 0.9 + car.vz * (wind / (speed + 1)) * 0.5 - vel[k + 2]) * drag;
      for (let j = 0; j < 3; j++) pos[k + j] += vel[k + j] * dt;
      const ground = this.floor(pos[k], pos[k + 2]) + 0.02;
      if (pos[k + 1] < ground) {
        pos[k + 1] = ground;
        this.down[i] = 1;
      }
      const flat = this.down[i] ? 0.12 : 1;
      const size = this.info[a + 3] > 0 ? this.info[a + 2] : 0;
      this.q.setFromEuler(this.e.set(Math.sin(phase) * 1.1 * flat, phase * 0.4, Math.cos(phase * 1.3) * 1.1 * flat, 'YXZ'));
      this.mesh.setMatrixAt(i, this.m.compose(this.p.set(pos[k], pos[k + 1], pos[k + 2]), this.q, this.s.setScalar(size)));
    }
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = alive;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
