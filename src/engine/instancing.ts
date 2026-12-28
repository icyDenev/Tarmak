import * as THREE from 'three';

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
 * A prop type drawn with one InstancedMesh. Only copies within `radius` of the camera are uploaded;
 * the list is refreshed when the camera has moved far enough to matter.
 */
export class InstanceField {
  readonly mesh: THREE.InstancedMesh;
  /** Placement index held by each live instance. */
  readonly live: number[] = [];
  private lastX = Infinity;
  private lastZ = Infinity;
  /** Everything closer than this is certain to be in the list until the next refresh. */
  reach = 0;
  private shown: THREE.InstancedBufferAttribute;
  private grid = new Map<number, number[]>();
  private readonly cell = 80;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly items: Placement[], public radius: number, capacity: number, private lights = false) {
    this.mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, Math.min(capacity, items.length)));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.shown = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1);
    geometry.setAttribute('iReach', this.shown);
    if (items.some((i) => i.color)) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3).fill(1), 3);
    items.forEach((it, i) => {
      const k = this.key(it.x, it.z);
      const list = this.grid.get(k);
      if (list) list.push(i);
      else this.grid.set(k, [i]);
    });
  }

  private get capacity() {
    return this.mesh.instanceMatrix.count;
  }
  private key(x: number, z: number) {
    return Math.floor(x / this.cell) * 8192 + Math.floor(z / this.cell);
  }

  /** Upload a copy again after its pose changed. */
  refresh(index: number) {
    const k = this.live.indexOf(index);
    const pose = this.items[index].pose;
    if (k < 0 || !pose) return;
    this.mesh.setMatrixAt(k, pose);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Returns true when the set of live instances changed. */
  update(x: number, z: number, force = false): boolean {
    if (!force && Math.hypot(x - this.lastX, z - this.lastZ) < this.radius * STEP) return false;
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
    const state = this.items[0]?.state === undefined ? null : (this.mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute | undefined);
    this.reach = (full ? found[n - 1][0] : r) - r * STEP;
    this.shown.array.fill(this.lights ? -this.reach : this.reach);
    this.shown.needsUpdate = true;
    this.live.length = n;
    for (let k = 0; k < n; k++) {
      const i = found[k][1];
      const it = this.items[i];
      this.live[k] = i;
      this.mesh.setMatrixAt(k, it.pose ?? m.compose(p.set(it.x, it.y, it.z), q.setFromAxisAngle(UP, it.yaw), s.set(it.sx, it.sy, it.sz ?? it.sx)));
      if (it.color) this.mesh.setColorAt(k, it.color);
      state?.setX(k, it.state ?? 1);
    }
    if (state) state.needsUpdate = true;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    return true;
  }
}
