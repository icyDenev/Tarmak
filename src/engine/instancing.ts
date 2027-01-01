import * as THREE from 'three';
import type { LodSet, LodShape } from '../contracts/lodSet';
import { cascadeOf, CASTS, limitCasters, MOVE, SEEN, sendFirst, type View } from './cull';
import { sendProps } from './frameWork';
import { NO_REFLECT } from './reflection';
import { CASCADES } from './sunShadow';
import { span } from '../util';

/** One placed copy of a prop. */
export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  /** Depth, where it differs from the width. */
  sz?: number;
  color?: THREE.Color;
  /** A street lamp of the tall kind. */
  tall?: boolean;
  /** Lies on the ground, or in pieces. */
  down?: boolean;
  /** Radians it has been bent over while still standing. */
  lean?: number;
  /** Value for the shader's per-copy `iState`, where the kind of prop has a fixed one. */
  state?: number;
  /** Collision post that belongs to this copy. */
  post?: number;
  /** Where it lies once it has been knocked over; replaces the placement. */
  pose?: THREE.Matrix4;
}

/** Write the matrix of a copy that stands upright. */
function stand(it: Placement, to: Float32Array, at: number) {
  const c = Math.cos(it.yaw), s = Math.sin(it.yaw), sz = it.sz ?? it.sx;
  to[at] = c * it.sx;
  to[at + 2] = -s * it.sx;
  to[at + 5] = it.sy;
  to[at + 8] = s * sz;
  to[at + 10] = c * sz;
  to[at + 12] = it.x;
  to[at + 13] = it.y;
  to[at + 14] = it.z;
  to[at + 15] = 1;
  to[at + 1] = to[at + 3] = to[at + 4] = to[at + 6] = to[at + 7] = to[at + 9] = to[at + 11] = 0;
}

/** Things start to fade at this share of the distance at which they are gone. */
const FADE = 0.85;
/** How often the list is refreshed, as a share of the radius. */
const STEP = 0.05;

/**
 * GLSL: how much of an instance shows at its distance, 0..1, so that copies come and go gradually and
 * not in batches. Needs `attribute float iReach`, which every InstanceField
 * provides: 0 means always, and a negative reach marks lights, which dim and do not shrink.
 */
export const REACH_GLSL = /* glsl */ `
float reachFade() {
  #ifdef USE_INSTANCING
    float reach = abs(iReach);
    if (reach > 0.0) return 1.0 - smoothstep(reach * ${FADE}, reach, distance((modelMatrix * instanceMatrix[3]).xz, cameraPosition.xz));
  #endif
  return 1.0;
}
`;

/**
 * GLSL: which share of an instance's pixels to draw, as the ends of a range within 0..1. For things so tall that one
 * would see them grow, such as trees: they dissolve instead. Copies between `iFrom` and `iReach` metres away belong to
 * the simple shape, and those closer than `iFrom` to the full one. Both take turns over the same stretch
 * and leave out opposite pixels, so that the swap neither thins nor doubles a tree. Pair it with `DISSOLVE_GLSL`.
 */
export const BAND_GLSL = /* glsl */ `
float bandEnd(float at, float d) { return 1.0 - smoothstep(at * ${FADE}, at, d); }
vec2 reachBand() {
  #ifdef USE_INSTANCING
    float d = distance((modelMatrix * instanceMatrix[3]).xz, cameraPosition.xz);
    return vec2(iFrom > 0.0 ? bandEnd(iFrom, d) : 0.0, iReach > 0.0 ? bandEnd(iReach, d) : 1.0);
  #endif
  return vec2(0.0, 1.0);
}
`;
/** GLSL for the fragment shader: is this pixel among the share `band`? */
export const DISSOLVE_GLSL = /* glsl */ `
bool dissolved(vec2 band) {
  float at = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
  return at < band.x || at >= band.y;
}
`;

const lists = () => ({ late: [] as number[], deep: Array.from({ length: CASCADES }, () => [] as number[]) });

/**
 * A prop type drawn with one InstancedMesh, or two if there is a simple shape for copies far away. Copies within `radius` of the camera are kept at hand; the list
 * is refreshed when the camera has moved far enough to matter. Of those, only the ones in view are drawn.
 */
export class InstanceField {
  readonly mesh: THREE.InstancedMesh;
  /** The simple shape. */
  readonly far: THREE.InstancedMesh | null = null;
  /** Placement indices of the copies within reach. */
  readonly near: number[] = [];
  /** Placement index held by each instance that is drawn, those that throw a shadow into view first, by cascade. */
  readonly live: number[] = [];
  /** Called when `live` has changed, to bring attributes that this class does not know up to date. */
  onList: (() => void) | null = null;
  /** Where the copies of `near` stand. */
  private placed: Float32Array;
  private readonly simple: LodShape | null;
  /** How many copies of the full shape there may be, where there is a simple one. */
  private readonly some: number;
  /** How many copies can be kept at hand. */
  private readonly capacity: number;
  /** Distance at which the simple shape takes over now, and what it was when `live` was chosen. */
  private swap = 0;
  private swapSeen = 0;
  /** Where `reach` and `swap` are heading, and what they may not go beyond. */
  private aim = { reach: 0, swap: 0, most: 0, mostFull: 0 };
  private farCasters: number[] = new Array(CASCADES).fill(0);
  /** How many copies at the front of the list each shadow cascade draws. */
  private casters: number[] = new Array(CASCADES).fill(0);
  /** The view that `live` was chosen for. */
  private seen = -1;
  /** Furthest that any vertex is from the origin of the prop. */
  private readonly size: number;
  private lastX = Infinity;
  private lastZ = Infinity;
  /** Everything closer than this is certain to be in the list until the next refresh. */
  reach = 0;
  private shown: THREE.InstancedBufferAttribute;
  private grid = new Map<number, number[]>();
  private readonly cell = 80;

  /** Rows of `items` whose copy was taken away. */
  private spare: number[] = [];

  /** `open` fields take in and lose copies later on; `coloured` says whether those have a colour each. */
  constructor(shapes: LodSet, material: THREE.Material, readonly items: Placement[], public radius: number, private lights = false, open?: { coloured: boolean }) {
    const [{ geometry, cap: full }] = shapes, last = shapes[shapes.length - 1], capacity = last.cap;
    const simple = (this.simple = shapes.length > 1 ? last : null);
    this.some = full;
    this.capacity = Math.max(1, open ? capacity : Math.min(capacity, items.length));
    this.mesh = new THREE.InstancedMesh(geometry, material, Math.min(this.capacity, full));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    limitCasters(this.mesh, (c) => this.casters[c]);
    this.placed = new Float32Array(this.capacity * 16);
    geometry.computeBoundingSphere();
    this.size = geometry.boundingSphere!.center.length() + geometry.boundingSphere!.radius;
    this.shown = new THREE.InstancedBufferAttribute(new Float32Array(this.mesh.instanceMatrix.count), 1);
    geometry.setAttribute('iReach', this.shown);
    if (simple) {
      this.far = new THREE.InstancedMesh(simple.geometry, material, this.capacity);
      this.far.count = 0;
      this.far.frustumCulled = false;
      limitCasters(this.far, (c) => this.farCasters[c]);
      simple.geometry.setAttribute('iReach', new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1));
      simple.geometry.setAttribute('iFrom', new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1));
    }
    const coloured = open ? open.coloured : items.some((i) => i.color);
    for (const mesh of this.meshes) {
      const n = mesh.instanceMatrix.count;
      if (coloured) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      for (const a of [mesh.instanceMatrix, mesh.instanceColor]) a?.setUsage(THREE.DynamicDrawUsage);
    }
    items.forEach((it, i) => this.file(it, i));
  }

  private file(it: Placement, i: number) {
    const k = this.key(it.x, it.z);
    const list = this.grid.get(k);
    if (list) list.push(i);
    else this.grid.set(k, [i]);
  }

  /** Take in more copies. Returns their indices. */
  add(more: Placement[]): number[] {
    this.lastX = Infinity;
    return more.map((it) => {
      const i = this.spare.pop() ?? this.items.length;
      this.items[i] = it;
      this.file(it, i);
      return i;
    });
  }
  /** Let go of copies. `near` and `live` may still name them until the next `update`. */
  remove(indices: number[]) {
    if (!indices.length) return;
    this.lastX = Infinity;
    const gone = new Set(indices);
    for (const k of new Set(indices.map((i) => this.key(this.items[i].x, this.items[i].z)))) {
      const list = this.grid.get(k)?.filter((i) => !gone.has(i));
      if (list?.length) this.grid.set(k, list);
      else this.grid.delete(k);
    }
    this.spare.push(...indices);
  }

  /** The full shape, and the simple one where there is one. */
  get meshes() {
    return this.far ? [this.mesh, this.far] : [this.mesh];
  }
  private key(x: number, z: number) {
    return Math.floor(x / this.cell) * 8192 + Math.floor(z / this.cell);
  }

  /** Show a copy where it is now, after its pose changed. */
  refresh(index: number) {
    const k = this.near.indexOf(index);
    const pose = this.items[index].pose;
    if (k < 0 || !pose) return;
    pose.toArray(this.placed, k * 16);
    // It may have come into view, or left it.
    this.seen = -1;
  }

  /** Find the copies within reach of the camera. */
  update(x: number, z: number) {
    const moved = span(x - this.lastX, z - this.lastZ);
    if (this.lastX !== Infinity && moved < this.radius * STEP) return this.ease(0.03);
    const jump = !this.reach || (moved > this.radius && this.lastX !== Infinity);
    this.lastX = x;
    this.lastZ = z;
    const found: number[] = [];
    const away = (i: number) => span(this.items[i].x - x, this.items[i].z - z);
    const r = this.radius;
    for (let cx = Math.floor((x - r) / this.cell); cx <= Math.floor((x + r) / this.cell); cx++)
      for (let cz = Math.floor((z - r) / this.cell); cz <= Math.floor((z + r) / this.cell); cz++)
        for (const i of this.grid.get(cx * 8192 + cz) ?? []) if (away(i) < r) found.push(i);
    const full = found.length > this.capacity;
    const byDistance = (list: number[]) => list.map((i) => [away(i), i]).sort((a, b) => a[0] - b[0]);
    const sorted = full ? byDistance(found) : null;
    sorted?.forEach(([, i], k) => (found[k] = i));
    const n = Math.min(found.length, this.capacity);
    const reach = (sorted ? sorted[n - 1][0] : r) - r * STEP;
    if (this.simple) {
      // How many trees fit in changes from street to street, and each of them would show that. So the distances follow slowly.
      const { from } = this.simple, some = this.some;
      const margin = r * STEP + MOVE + 1;
      const close = found.filter((i) => away(i) < from + margin);
      const mostFull = close.length > some ? Math.min(from, byDistance(close)[some - 1][0] - margin) : from;
      Object.assign(this.aim, { most: reach, reach: full ? reach * 0.93 : reach, mostFull, swap: mostFull < from ? mostFull * 0.93 : from });
      this.ease(jump ? 1 : 0.03);
    } else {
      this.reach = reach;
      this.shown.array.fill(this.lights ? -reach : reach);
      this.shown.needsUpdate = true;
    }
    this.near.length = n;
    for (let k = 0; k < n; k++) {
      const it = this.items[(this.near[k] = found[k])];
      if (it.pose) it.pose.toArray(this.placed, k * 16);
      else stand(it, this.placed, k * 16);
    }
    this.seen = -1;
  }

  /** Bring the distances at which copies change and go a step closer to where they should be. */
  private ease(k: number) {
    const { simple, far, aim, shown } = this;
    if (!simple) return;
    const near = (now: number, to: number, most: number) => Math.min(most, Math.abs(to - now) < 0.2 ? to : now + (to - now) * k);
    const reach = near(this.reach, aim.reach, aim.most), swap = near(this.swap, Math.min(aim.swap, reach), aim.mostFull);
    if (reach === this.reach && swap === this.swap) return;
    this.reach = reach;
    this.swap = swap;
    const [end, start] = ['iReach', 'iFrom'].map((name) => far!.geometry.getAttribute(name) as THREE.InstancedBufferAttribute);
    end.array.fill(reach);
    start.array.fill(swap);
    shown.array.fill(swap);
    end.needsUpdate = start.needsUpdate = shown.needsUpdate = true;
    if (Math.abs(swap - this.swapSeen) > 1) this.seen = -1;
  }

  /** Lists for `cull`, used again each time. */
  private full = lists();
  private plain = lists();

  /** Choose the copies to draw. Costs nothing while the view has hardly moved. */
  cull(view: View) {
    if (this.seen === view.version) return;
    this.seen = view.version;
    const { mesh, far, near, live, items, placed, size, swap } = this;
    const mirrored = !mesh.layers.isEnabled(NO_REFLECT);
    const last = mesh.castShadow ? view.lastCascade(size, this.radius) : -1;
    // Coarse cascades, which reach beyond the full shape, have the simple one throw all shadows.
    const fine = far ? Math.min(last, view.lastCascade(size, swap)) : last;
    const { full, plain } = this;
    for (const l of [full, plain]) {
      l.late.length = 0;
      for (const d of l.deep) d.length = 0;
    }
    this.swapSeen = swap;
    const from = swap * FADE - MOVE - 1, to = swap + MOVE + 1;
    let room = mesh.instanceMatrix.count;
    if (far) for (let k = 0; k < near.length; k++) if (view.away(placed[k * 16 + 12], placed[k * 16 + 14]) < to) room--;
    for (let k = 0; k < near.length; k++) {
      const it = items[near[k]];
      const x = placed[k * 16 + 12], z = placed[k * 16 + 14];
      const sees = view.sees(x, placed[k * 16 + 13], z, size * Math.max(it.sx, it.sy, it.sz ?? 0), mirrored, last >= 0);
      if (!sees) continue;
      const cascade = sees & CASTS ? cascadeOf(sees) : CASCADES;
      const d = far ? view.away(x, z) : 0;
      // A low sun throws the shadow of a distant copy to where the full shape is needed.
      if (cascade <= fine && (!far || d < to || room-- > 0)) full.deep[cascade].push(k);
      else if (sees & SEEN && (!far || d < to)) full.late.push(k);
      if (!far) continue;
      if (cascade <= last && last > fine) plain.deep[cascade].push(k);
      else if (sees & SEEN && d > from) plain.late.push(k);
    }
    live.length = this.write(mesh, full, live, this.casters, 0, fine);
    if (far) this.write(far, plain, null, this.farCasters, fine + 1, last);
    if (live.length) this.onList?.();
  }

  /** Fill a mesh with copies, given as rows of `near`. Those that throw a shadow come first; cascades `first` to `last` draw them. */
  private write(mesh: THREE.InstancedMesh, { late, deep }: { late: number[]; deep: number[][] }, live: number[] | null, casters: number[], first: number, last: number) {
    const { near, items, placed } = this;
    const matrices = mesh.instanceMatrix.array as Float32Array;
    const state = near.length && items[near[0]].state !== undefined ? (mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute) : null;
    const most = mesh.instanceMatrix.count;
    let n = 0;
    const show = (k: number) => {
      if (n >= most) return;
      const it = items[near[k]];
      for (let e = 0; e < 16; e++) matrices[n * 16 + e] = placed[k * 16 + e];
      if (it.color) mesh.setColorAt(n, it.color);
      state?.setX(n, it.state ?? 1);
      if (live) live[n] = near[k];
      n++;
    };
    deep.forEach((list, c) => {
      list.forEach(show);
      casters[c] = c >= first && c <= last ? n : 0;
    });
    late.forEach(show);
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return 0;
    sendFirst(mesh.instanceMatrix, n);
    sendProps(n * (64 + (mesh.instanceColor ? 12 : 0)));
    if (mesh.instanceColor) sendFirst(mesh.instanceColor, n);
    if (state) sendFirst(state, n);
    return n;
  }
}
