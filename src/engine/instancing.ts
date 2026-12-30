import * as THREE from 'three';
import { cascadeOf, CASTS, limitCasters, SEEN, sendFirst, type View } from './cull';
import { NO_REFLECT } from './reflection';
import { CASCADES } from './sunShadow';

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

const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const p = new THREE.Vector3();
const s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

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
    if (reach > 0.0) return 1.0 - smoothstep(reach * 0.85, reach, distance((modelMatrix * instanceMatrix[3]).xz, cameraPosition.xz));
  #endif
  return 1.0;
}
`;

/**
 * A prop type drawn with one InstancedMesh. Copies within `radius` of the camera are kept at hand; the list
 * is refreshed when the camera has moved far enough to matter. Of those, only the ones in view are drawn.
 */
export class InstanceField {
  readonly mesh: THREE.InstancedMesh;
  /** Placement indices of the copies within reach. */
  readonly near: number[] = [];
  /** Placement index held by each instance that is drawn, those that throw a shadow into view first, by cascade. */
  readonly live: number[] = [];
  /** Called when `live` has changed, to bring attributes that this class does not know up to date. */
  onList: (() => void) | null = null;
  /** Where the copies of `near` stand. */
  private placed: Float32Array;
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
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly items: Placement[], public radius: number, capacity: number, private lights = false, open?: { coloured: boolean }) {
    this.mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, open ? capacity : Math.min(capacity, items.length)));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    limitCasters(this.mesh, (c) => this.casters[c]);
    this.placed = new Float32Array(this.capacity * 16);
    geometry.computeBoundingSphere();
    this.size = geometry.boundingSphere!.center.length() + geometry.boundingSphere!.radius;
    this.shown = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1);
    geometry.setAttribute('iReach', this.shown);
    if (open ? open.coloured : items.some((i) => i.color)) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3).fill(1), 3);
    for (const a of [this.mesh.instanceMatrix, this.mesh.instanceColor]) a?.setUsage(THREE.DynamicDrawUsage);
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

  private get capacity() {
    return this.mesh.instanceMatrix.count;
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
    if (this.lastX !== Infinity && Math.hypot(x - this.lastX, z - this.lastZ) < this.radius * STEP) return;
    this.lastX = x;
    this.lastZ = z;
    const found: [number, number][] = [];
    const r = this.radius;
    for (let cx = Math.floor((x - r) / this.cell); cx <= Math.floor((x + r) / this.cell); cx++)
      for (let cz = Math.floor((z - r) / this.cell); cz <= Math.floor((z + r) / this.cell); cz++)
        for (const i of this.grid.get(cx * 8192 + cz) ?? []) {
          const d = Math.hypot(this.items[i].x - x, this.items[i].z - z);
          if (d < r) found.push([d, i]);
        }
    const full = found.length > this.capacity;
    if (full) found.sort((a, b) => a[0] - b[0]);
    const n = Math.min(found.length, this.capacity);
    this.reach = (full ? found[n - 1][0] : r) - r * STEP;
    this.shown.array.fill(this.lights ? -this.reach : this.reach);
    this.shown.needsUpdate = true;
    this.near.length = n;
    for (let k = 0; k < n; k++) {
      const i = (this.near[k] = found[k][1]);
      const it = this.items[i];
      (it.pose ?? m.compose(p.set(it.x, it.y, it.z), q.setFromAxisAngle(UP, it.yaw), s.set(it.sx, it.sy, it.sz ?? it.sx))).toArray(this.placed, k * 16);
    }
    this.seen = -1;
  }

  /** Choose the copies to draw. Costs nothing while the view has hardly moved. */
  cull(view: View) {
    if (this.seen === view.version) return;
    this.seen = view.version;
    const { mesh, near, live, items, placed, size } = this;
    const mirrored = !mesh.layers.isEnabled(NO_REFLECT);
    const matrices = mesh.instanceMatrix.array as Float32Array;
    const late: number[] = [];
    const deep: number[][] = Array.from({ length: CASCADES }, () => []);
    const last = mesh.castShadow ? view.lastCascade(size, this.radius) : -1;
    let n = 0;
    const show = (k: number) => {
      const it = items[near[k]];
      for (let e = 0; e < 16; e++) matrices[n * 16 + e] = placed[k * 16 + e];
      if (it.color) mesh.setColorAt(n, it.color);
      live[n++] = near[k];
    };
    live.length = near.length;
    for (let k = 0; k < near.length; k++) {
      const it = items[near[k]];
      const sees = view.sees(placed[k * 16 + 12], placed[k * 16 + 13], placed[k * 16 + 14], size * Math.max(it.sx, it.sy, it.sz ?? 0), mirrored, last >= 0);
      if (sees & CASTS && cascadeOf(sees) <= last) deep[cascadeOf(sees)].push(k);
      else if (sees & SEEN) late.push(k);
    }
    deep.forEach((list, c) => {
      list.forEach(show);
      this.casters[c] = c <= last ? n : 0;
    });
    late.forEach(show);
    live.length = mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    sendFirst(mesh.instanceMatrix, n);
    if (mesh.instanceColor) sendFirst(mesh.instanceColor, n);
    if (items[live[0]].state !== undefined) {
      const state = mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute;
      for (let k = 0; k < n; k++) state.setX(k, items[live[k]].state ?? 1);
      sendFirst(state, n);
    }
    this.onList?.();
  }
}
