import * as THREE from 'three';
import { clamp } from '../util';
import type { Decks } from './decks';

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

/** Grid of heights in metres. Row 0 is the northern edge (lowest z). Cells are split from (0, 0) to (1, 1). */
export class HeightGrid {
  /** Points per row, and number of rows. */
  readonly n: number;
  readonly rows: number;
  readonly v: Float32Array;
  /** The north-western corner. */
  readonly x0: number;
  readonly z0: number;

  /** A square of half-size `half` round the origin, or any other `area`. */
  constructor(readonly half: number, readonly step: number, deltas: number[] | null, area?: { x0: number; z0: number; n: number; rows: number; v?: Float32Array }) {
    this.n = area?.n ?? Math.round((half * 2) / step) + 1;
    this.rows = area?.rows ?? this.n;
    this.x0 = area?.x0 ?? -half;
    this.z0 = area?.z0 ?? -half;
    this.v = area?.v ?? new Float32Array(this.n * this.rows);
    let c = 0;
    if (deltas) for (let i = 0; i < this.v.length; i++) this.v[i] = (c += deltas[i]) / 100;
  }

  /** Height on the same triangles the ground is drawn with, so wheels touch the road exactly. */
  at(x: number, z: number) {
    const u = clamp((x - this.x0) / this.step, 0, this.n - 1);
    const w = clamp((z - this.z0) / this.step, 0, this.rows - 1);
    const i = Math.min(this.n - 2, Math.floor(u));
    const j = Math.min(this.rows - 2, Math.floor(w));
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

  /** Exact slope of the flat triangle under a point. */
  facet(x: number, z: number, out: { x: number; z: number }) {
    const u = clamp((x - this.x0) / this.step, 0, this.n - 1), w = clamp((z - this.z0) / this.step, 0, this.rows - 1);
    const i = Math.min(this.n - 2, Math.floor(u)), j = Math.min(this.rows - 2, Math.floor(w));
    const k = j * this.n + i, a = this.v[k], d = this.v[k + this.n + 1];
    const right = this.v[k + 1], below = this.v[k + this.n], upper = u - i >= w - j;
    out.x = (upper ? right - a : d - below) / this.step;
    out.z = (upper ? d - right : below - a) / this.step;
    return out;
  }

  /** The same land with only every `k`th point. */
  coarser(k: number): HeightGrid {
    const n = (this.n - 1) / k + 1, rows = (this.rows - 1) / k + 1;
    const v = new Float32Array(n * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) v[j * n + i] = this.v[j * k * this.n + i * k];
    return new HeightGrid(this.half, this.step * k, null, { x0: this.x0, z0: this.z0, n, rows, v });
  }
}

export interface Terrain {
  grid: HeightGrid;
  far: HeightGrid;
  /** The grid with only some of its points, for tiles seen from afar. */
  half?: HeightGrid;
  /** True where there is nothing to climb, which allows cheaper drawing. */
  flat: boolean;
  /** Roads above the ground, where a map has any. */
  decks?: Decks;
}

export function parseTerrain(f: TerrainFile): Terrain {
  const grid = new HeightGrid(f.half, f.step, f.heights);
  return { grid, far: new HeightGrid(f.farHalf, f.farStep, f.farHeights), flat: false };
}
export const flatTerrain = (half: number): Terrain => ({ grid: new HeightGrid(half, half, null), far: new HeightGrid(2700, 900, null), flat: true });

/** Shader inputs for the height of the ground under a point. */
export const terrainUniforms = {
  uGround: { value: null as THREE.DataTexture | null },
  /** North-western corner of the grid, and one over its spacing. */
  uGroundAt: { value: new THREE.Vector3(-1000, -1000, 1 / 2000) },
  /** Points per row, and rows. */
  uGroundSize: { value: new THREE.Vector2(2, 2) },
  /** Height of the bridge the player is on; far below everything while they are not on one. */
  uDeck: { value: -1e4 },
};

let current: Terrain = flatTerrain(1000);
/** The height that questions are asked from: the player's, unless something else is being worked out. */
let from = Infinity;

/** Make a district's ground the one that everything stands on. */
export function useTerrain(t: Terrain) {
  current = t;
  const { n, rows, v, x0, z0, step } = t.grid;
  from = Infinity;
  terrainUniforms.uDeck.value = -1e4;
  const half16 = new Uint16Array(n * rows);
  for (let i = 0; i < v.length; i++) half16[i] = THREE.DataUtils.toHalfFloat(v[i]);
  const tex = new THREE.DataTexture(half16, n, rows, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  terrainUniforms.uGround.value?.dispose();
  terrainUniforms.uGround.value = tex;
  terrainUniforms.uGroundSize.value.set(n, rows);
  terrainUniforms.uGroundAt.value.set(x0, z0, 1 / step);
}

/** Ask from this height from now on. Matters only where one road passes over another. */
export function standAt(height: number) {
  from = height;
  const { decks } = current;
  if (decks) terrainUniforms.uDeck.value = -1e4;
}
/** Tell the shaders whether the player at (x, z) is on a bridge. */
export function lightDeck(x: number, z: number) {
  const { decks, grid } = current;
  if (!decks) return;
  const y = decks.floor(x, z, grid.at(x, z), from);
  terrainUniforms.uDeck.value = decks.under ? y : -1e4;
}

/** Height in metres of the ground, or of the bridge that something at height `h` stands on. */
export function groundAt(x: number, z: number, h = from) {
  const y = current.grid.at(x, z);
  return current.decks ? current.decks.floor(x, z, y, h) : y;
}
/** Whether whoever asks stands on a bridge here. */
export function onDeck(x: number, z: number) {
  const { decks, grid } = current;
  if (!decks) return false;
  decks.floor(x, z, grid.at(x, z), from);
  return !!decks.under;
}
/** Height of the land itself, below any bridge. */
export const landAt = (x: number, z: number) => current.grid.at(x, z);

const s = { x: 0, z: 0 };
/** Rise of the ground per metre towards +x and +z. The result is shared: read it at once. */
export function groundSlope(x: number, z: number, h = from) {
  const { decks, grid } = current;
  if (decks) {
    decks.floor(x, z, grid.at(x, z), h);
    const d = decks.under;
    if (d) {
      const k = (d.yb - d.ya) / d.l2;
      s.x = d.dx * k;
      s.z = d.dz * k;
      return s;
    }
  }
  return grid.slope(x, z, s);
}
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
export function groundPose(x: number, z: number, yaw: number, halfLength: number, halfWidth: number, out: THREE.Quaternion, h = from): number {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const front = groundAt(x + sin * halfLength, z + cos * halfLength, h), back = groundAt(x - sin * halfLength, z - cos * halfLength, h);
  const left = groundAt(x + cos * halfWidth, z - sin * halfWidth, h), right = groundAt(x - cos * halfWidth, z + sin * halfWidth, h);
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
uniform vec3 uGroundAt;
uniform float uDeck;
float groundHeight(vec2 p) {
  vec2 g = clamp((p - uGroundAt.xy) * uGroundAt.z, vec2(0.0), uGroundSize - 1.0);
  return texture2D(uGround, (g + 0.5) / uGroundSize).r;
}
/** Height of the ground, or of the bridge or tunnel floor that the player is on, for things right around the car. */
float floorHeight(vec2 p) { return uDeck > -999.0 ? uDeck : groundHeight(p); }
/** Height above the ground, or above the bridge that the player is on, of something at height y that is "land" above the ground. */
float aboveGround(float land, float y) { return uDeck > -999.0 ? min(land, abs(y - uDeck)) : land; }
`;
