import * as THREE from 'three';
import { clamp } from '../util';

/** A district's baked height grid, as stored in cities/<id>.terrain.json. Heights are in centimetres, each as the difference from the one before. */
export interface TerrainFile {
  attribution: string;
  datum: number;
  half: number;
  step: number;
  heights: number[];
  farHalf: number;
  farStep: number;
  farHeights: number[];
}

/** Square grid of heights in metres. Row 0 is the northern edge (lowest z). Cells are split from (0, 0) to (1, 1). */
export class HeightGrid {
  readonly n: number;
  readonly v: Float32Array;

  constructor(readonly half: number, readonly step: number, deltas: number[] | null) {
    this.n = Math.round((half * 2) / step) + 1;
    this.v = new Float32Array(this.n * this.n);
    let c = 0;
    if (deltas) for (let i = 0; i < this.v.length; i++) this.v[i] = (c += deltas[i]) / 100;
  }

  /** Height on the same triangles the ground is drawn with, so wheels touch the road exactly. */
  at(x: number, z: number) {
    const u = clamp((x + this.half) / this.step, 0, this.n - 1);
    const w = clamp((z + this.half) / this.step, 0, this.n - 1);
    const i = Math.min(this.n - 2, Math.floor(u));
    const j = Math.min(this.n - 2, Math.floor(w));
    const fx = u - i, fz = w - j;
    const k = j * this.n + i;
    const a = this.v[k], d = this.v[k + this.n + 1];
    return fx >= fz ? a + (this.v[k + 1] - a) * fx + (d - this.v[k + 1]) * fz : a + (this.v[k + this.n] - a) * fz + (d - this.v[k + this.n]) * fx;
  }

  /** Smooth slope: rise per metre towards +x and +z. */
  slope(x: number, z: number, out: { x: number; z: number }) {
    const e = this.step * 0.5;
    out.x = (this.at(x + e, z) - this.at(x - e, z)) / (2 * e);
    out.z = (this.at(x, z + e) - this.at(x, z - e)) / (2 * e);
    return out;
  }
}

export interface Terrain {
  grid: HeightGrid;
  far: HeightGrid;
  /** True where there is nothing to climb, which allows cheaper drawing. */
  flat: boolean;
}

export function parseTerrain(f: TerrainFile): Terrain {
  const grid = new HeightGrid(f.half, f.step, f.heights);
  return { grid, far: new HeightGrid(f.farHalf, f.farStep, f.farHeights), flat: false };
}
export const flatTerrain = (half: number): Terrain => ({ grid: new HeightGrid(half, half, null), far: new HeightGrid(2700, 900, null), flat: true });

/** Shader inputs for the height of the ground under a point. */
export const terrainUniforms = {
  uGround: { value: null as THREE.DataTexture | null },
  /** Half-size of the grid and its number of points per side. */
  uGroundSize: { value: new THREE.Vector2(1000, 2) },
};

let current: Terrain = flatTerrain(1000);

/** Make a district's ground the one that everything stands on. */
export function useTerrain(t: Terrain) {
  current = t;
  const { n, v, half } = t.grid;
  const half16 = new Uint16Array(n * n);
  for (let i = 0; i < v.length; i++) half16[i] = THREE.DataUtils.toHalfFloat(v[i]);
  const tex = new THREE.DataTexture(half16, n, n, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  terrainUniforms.uGround.value?.dispose();
  terrainUniforms.uGround.value = tex;
  terrainUniforms.uGroundSize.value.set(half, n);
}

/** Height of the ground in metres at a point of the current district. */
export const groundAt = (x: number, z: number) => current.grid.at(x, z);

const s = { x: 0, z: 0 };
/** Rise of the ground per metre towards +x and +z. The result is shared: read it at once. */
export const groundSlope = (x: number, z: number) => current.grid.slope(x, z, s);
const n = new THREE.Vector3();
const f = new THREE.Vector3();
const r = new THREE.Vector3();
const m = new THREE.Matrix4();
/** Unit vector pointing straight out of the ground. */
export const groundNormal = (x: number, z: number, out: THREE.Vector3) => {
  groundSlope(x, z);
  return out.set(-s.x, 1, -s.z).normalize();
};

/**
 * Stand something on the ground: samples the height under its front, back and sides, so a car
 * tips over the brow of a hill as its axles cross it. Returns the height of its centre.
 */
export function groundPose(x: number, z: number, yaw: number, halfLength: number, halfWidth: number, out: THREE.Quaternion): number {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const front = groundAt(x + sin * halfLength, z + cos * halfLength), back = groundAt(x - sin * halfLength, z - cos * halfLength);
  const left = groundAt(x + cos * halfWidth, z - sin * halfWidth), right = groundAt(x - cos * halfWidth, z + sin * halfWidth);
  f.set(sin * 2 * halfLength, front - back, cos * 2 * halfLength).normalize();
  r.set(cos * 2 * halfWidth, left - right, -sin * 2 * halfWidth);
  n.crossVectors(f, r).normalize();
  r.crossVectors(n, f);
  out.setFromRotationMatrix(m.makeBasis(r, n, f));
  return (front + back) / 2;
}

/** GLSL: height of the ground under a point in the district. */
export const GROUND_GLSL = /* glsl */ `
uniform sampler2D uGround;
uniform vec2 uGroundSize;
float groundHeight(vec2 p) {
  vec2 g = (clamp(p, -uGroundSize.x, uGroundSize.x) + uGroundSize.x) / (2.0 * uGroundSize.x) * (uGroundSize.y - 1.0);
  return texture2D(uGround, (g + 0.5) / uGroundSize.y).r;
}
`;
