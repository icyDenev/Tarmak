import * as THREE from 'three';
import type { LodSet, LodShape } from '../contracts/lodSet';
import type { StreetCar } from '../contracts/streetCar';
import type { ContactPatches, Rest } from '../engine/contactPatches';
import { cascadeOf, CASTS, SEEN, sendFirst, type View } from '../engine/cull';
import { CASCADES } from '../engine/sunShadow';
import { groundAt, groundPose } from '../world/terrain';
import { type CarBody, carById } from '../config';
import type { StreetModels } from './streetFormat';
import { packStreet, SHAPES, type StreetKind, type StreetShapes } from './carBuilder';
import { makeStreetDepth, makeStreetMaterial } from './streetMaterial';
import { span } from '../util';

export type ModelId = 'hatch' | 'classic' | 'coupe' | 'muscle' | 'suv' | 'camper' | 'taxi' | 'police' | 'policeSuv';
const [norda, bulwark, pip, massif] = ['norda', 'bulwark', 'pip', 'massif'].map((id) => carById(id).body);
export const MODEL_BODY: Record<ModelId, CarBody> = {
  hatch: pip, coupe: norda, muscle: bulwark, suv: massif, taxi: massif, police: bulwark, policeSuv: massif,
  classic: { length: 4.48, width: 1.7, height: 1.37, wheelbase: 2.63, wheelRadius: 0.326, cowl: { z: 0.75, y: 0.95 }, roof: -0.3 },
  camper: { length: 6.13, width: 2.0, height: 2.1, wheelbase: 3.1, wheelRadius: 0.29, cowl: { z: 2.4, y: 1.1 }, roof: 0 },
};
const MODEL: Record<ModelId, [keyof StreetModels, StreetKind['plates'], StreetKind['extra']?]> = {
  hatch: ['pip', [0.33, 0.62]], classic: ['classic', [0.36, 0.6]], coupe: ['norda', [0.36, 0.55]], muscle: ['bulwark', [0.36, 0.62]], suv: ['massif', [0.47, 0.8]],
  camper: ['camper', [0.5, 0.56]], taxi: ['massif', [0.47, 0.8], 'taxi'], police: ['bulwark', [0.36, 0.62], 'police'], policeSuv: ['massif', [0.47, 0.8], 'police'],
};
export const KINDS = Object.keys(MODEL) as ModelId[];

/** What other people drive. Campers do not fit the parking bays. */
export function randomModel(r: number, parked = false): ModelId {
  return r < 0.3 ? 'hatch' : r < 0.44 ? 'classic' : r < 0.59 ? 'coupe' : r < 0.69 ? 'muscle' : r < 0.95 || parked ? 'suv' : 'camper';
}

/** How much is spent on other cars: triangles in view, and metres at which the second and the third shape have taken over. */
export interface FleetDetail {
  triangles: number;
  from: [number, number];
}
/** The next shape begins to show at this share of the distance at which it has taken over. */
const FADE = 0.86;
/** Most cars in one list. */
const CAP = 180;

/** Share of its pixels that a shape gives up to the next one, 0 up close and 1 from `at` metres on. */
const given = (at: number, d: number) => (at <= 0 ? 1 : Math.min(1, Math.max(0, (d / at - FADE) / (1 - FADE))));

/** One list of copies, drawn with one call. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  private attributes: THREE.InstancedBufferAttribute[];
  private kind = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  private info = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  private hurt = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material) {
    const mesh = (this.mesh = new THREE.InstancedMesh(geometry, material, CAP));
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(1), 3);
    geometry.setAttribute('iKind', this.kind);
    geometry.setAttribute('iCar', this.info);
    geometry.setAttribute('iHurt', this.hurt);
    this.attributes = [mesh.instanceMatrix, mesh.instanceColor, this.kind, this.info, this.hurt];
    for (const a of this.attributes) a.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
  }
  /** Draw the pixels from `lo` to `hi` of a car, both 0..1. */
  add(c: Seen, first: number, lo: number, hi: number) {
    const { mesh } = this, i = mesh.count;
    if (i >= CAP || lo >= hi) return;
    mesh.count++;
    c.matrix.toArray(mesh.instanceMatrix.array, i * 16);
    c.paint.toArray(mesh.instanceColor!.array, i * 3);
    this.kind.setXYZW(i, first, c.kind, lo, hi);
    this.info.setXYZW(i, c.brake, c.lamps, c.spin, c.phase);
    this.hurt.setXYZW(i, c.dents[0], c.dents[1], c.dents[2], c.dents[3]);
  }
  /** `count` copies are on show, where that is not all of them. */
  end(count = this.mesh.count) {
    this.mesh.visible = this.mesh.count > 0;
    if (this.mesh.visible) for (const a of this.attributes) sendFirst(a, this.mesh.count);
    this.mesh.count = count;
  }
}

/** One car of this frame, kept from frame to frame. */
interface Seen {
  matrix: THREE.Matrix4;
  kind: number;
  paint: THREE.Color;
  brake: number;
  lamps: number;
  spin: number;
  phase: number;
  dents: StreetCar['dents'];
  size: number;
  /** Metres from the camera. */
  away: number;
  sees: number;
}

/**
 * Draws every car that is not the player's: one call for all that are close by, one for those further off and one for the
 * rest, whatever kind they are (see `packStreet`). Shadows are thrown by the two simpler shapes.
 */
export class Fleet {
  readonly group = new THREE.Group();
  readonly shapes: LodSet;
  private parts: StreetShapes;
  private views: Batch[];
  private shadows: Batch[];
  /** How many cars at the front of each shadow list a cascade draws. */
  private casters = [new Array<number>(CASCADES).fill(0), new Array<number>(CASCADES).fill(0)];
  private view: View | null = null;
  private eye = { x: 0, z: 0 };
  private cars: Seen[] = [];
  private order: Seen[] = [];
  private count = 0;
  /** Distances at which the second and the third shape have taken over now. */
  private swap: [number, number];
  private material: THREE.MeshPhysicalMaterial;
  private depth: THREE.MeshDepthMaterial;
  private q = new THREE.Quaternion();
  private tip = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();

  constructor(models: StreetModels, private patches: ContactPatches, private detail: FleetDetail, american: boolean) {
    const kinds = KINDS.map((id): StreetKind => ({ body: MODEL_BODY[id], model: models[MODEL[id][0]], plates: MODEL[id][1], extra: MODEL[id][2] }));
    this.parts = packStreet(kinds, american);
    const { texture, corners } = this.parts;
    const measures = kinds.map(({ body, model: { hubs } }) => {
      const z = [...new Set(hubs.map((h) => h.z))];
      return { body, hubs: [hubs[0].y, z[0], z[1], z[z.length - 1]] as [number, number, number, number] };
    });
    this.material = makeStreetMaterial(texture, measures, american);
    this.depth = makeStreetDepth(texture, measures, american);
    // Nothing but a number for every corner; the rest is in the texture.
    const numbers = new THREE.BufferAttribute(Float32Array.from({ length: Math.max(...corners) }, (_, i) => i), 1);
    const shape = (i: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', numbers);
      // The shader fetches the real normals, but three.js shades flat what has none.
      g.setAttribute('normal', numbers);
      g.setDrawRange(0, corners[i]);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3.5);
      return g;
    };
    this.swap = [...detail.from];
    this.shapes = Array.from({ length: SHAPES }, (_, i): LodShape => ({ geometry: shape(i), from: i ? detail.from[i - 1] : 0, cap: CAP })) as [LodShape, ...LodShape[]];
    this.views = this.shapes.map(({ geometry }) => new Batch(geometry, this.material));
    for (const { mesh } of this.views) mesh.receiveShadow = true;
    // The two finer cascades get the second shape, the coarser ones the third.
    this.shadows = [1, 2].map((i) => new Batch(shape(i), this.material));
    this.shadows.forEach(({ mesh }, k) => {
      mesh.castShadow = true;
      // A shader that differed from that of the cars on show would have to be built as well.
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = this.depth;
      mesh.onBeforeShadow = (_r, _s, _c, shadowCamera) => { mesh.count = this.casters[k][shadowCamera.userData.cascade ?? 0]; };
      mesh.onAfterShadow = () => { mesh.count = 0; };
    });
    this.group.add(...[...this.views, ...this.shadows].map((b) => b.mesh), patches.mesh);
    this.begin(null, 0, 0);
  }

  /** Triangles of a car in each shape. */
  get triangles() {
    return this.parts.corners.map((c) => c / 3);
  }

  /** Start a new list of cars, seen from (x, z). Those that `view` cannot see are left out. */
  begin(view: View | null, x: number, z: number) {
    this.view = view;
    this.eye.x = x;
    this.eye.z = z;
    this.count = 0;
    this.patches.begin();
  }

  /** `rest` belongs to a car that does not move, and remembers how it stands. */
  add(car: StreetCar, rest?: Rest) {
    const { model: id, x, z, h, yaw, size } = car;
    const b = MODEL_BODY[id];
    const sees = this.view ? this.view.sees(x, rest && rest.y === rest.y ? rest.y : groundAt(x, z, h), z, b.length * 0.6 + 1, true, true) : SEEN | CASTS;
    if (!sees || this.count >= CAP) return;
    const c = (this.cars[this.count++] ??= { matrix: new THREE.Matrix4(), kind: 0, paint: car.paint, brake: 0, lamps: 0, spin: 0, phase: 0, dents: car.dents, size: 1, away: 0, sees: 0 });
    if (rest && rest.y === rest.y) c.matrix.copy(rest.matrix);
    else {
      const y = groundPose(x, z, yaw, b.wheelbase / 2, b.width / 2, this.q, h);
      c.matrix.compose(this.p.set(x, y, z), this.q.multiply(this.tip.setFromEuler(this.e.set(car.pitch, 0, car.roll, 'YXZ'))), ONE);
      if (rest) {
        rest.matrix.copy(c.matrix);
        rest.y = y;
      }
    }
    c.kind = KINDS.indexOf(id);
    c.paint = car.paint;
    c.brake = car.brake;
    c.lamps = car.lamps;
    c.spin = car.spin;
    c.phase = car.phase;
    c.dents = car.dents;
    c.size = size;
    c.away = span(x - this.eye.x, z - this.eye.z);
    c.sees = sees;
    this.patches.add(x, z, yaw, b.length * size, b.width * size, h, rest);
  }

  /**
   * Where the shapes may change so that this frame stays within its triangles. The closest cars are served first: a part of
   * what is left over goes into the finest shape, the rest into the second.
   */
  private most: [number, number] = [Infinity, Infinity];
  private limits() {
    const [fine, middle, plain] = this.triangles, { order } = this;
    let seen = 0;
    for (const c of order) if (c.sees & SEEN) seen++;
    // Cars that are changing are drawn in both shapes.
    let room = this.detail.triangles * 0.93 - seen * plain, forFine = room * 0.5;
    const out = this.most;
    out[0] = out[1] = Infinity;
    for (const c of order) {
      if (!(c.sees & SEEN)) continue;
      const near = c.away * FADE;
      if (near < this.detail.from[0] && out[0] === Infinity) {
        forFine -= fine - plain;
        if (forFine < 0) out[0] = c.away;
        else {
          room -= fine - plain;
          continue;
        }
      }
      if (near >= this.detail.from[1]) break;
      room -= middle - plain;
      if (room < 0) {
        out[1] = c.away;
        break;
      }
    }
    return out;
  }

  end() {
    const { cars, order, swap, count, views, shadows, parts } = this;
    order.length = count;
    for (let i = 0; i < count; i++) order[i] = cars[i];
    order.sort(closest);
    // Limits hold at once; whatever is gained comes back slowly, so that no car changes back and forth.
    const most = this.limits();
    for (const i of [0, 1] as const) swap[i] = Math.min(most[i], swap[i] + (Math.min(this.detail.from[i], most[i] * 0.95) - swap[i]) * 0.04);
    swap[0] = Math.min(swap[0], swap[1]);

    for (const b of views) b.mesh.count = 0;
    for (const b of shadows) b.mesh.count = 0;
    for (const c of order) {
      if (!(c.sees & SEEN)) continue;
      const a = given(swap[0], c.away), b = given(swap[1], c.away);
      views[0].add(c, parts.first[0][c.kind], a * c.size, c.size);
      views[1].add(c, parts.first[1][c.kind], b * c.size, a * c.size);
      views[2].add(c, parts.first[2][c.kind], 0, b * c.size);
    }
    for (const b of views) b.end();
    // Those in the finest cascade come first, and each cascade draws everything up to its own.
    for (let level = 0; level < CASCADES; level++) {
      for (const c of order) if (c.sees & CASTS && cascadeOf(c.sees) === level && c.size > 0.5) for (const [k, b] of shadows.entries()) if (k || level < 2) b.add(c, parts.first[k + 1][c.kind], 0, 1);
      this.casters[0][level] = level < 2 ? shadows[0].mesh.count : 0;
      this.casters[1][level] = level < 2 ? 0 : shadows[1].mesh.count;
    }
    for (const b of shadows) {
      b.end(0);
      b.mesh.visible = true;
    }
    this.patches.end();
  }

  dispose() {
    for (const { mesh } of [...this.views, ...this.shadows]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.parts.texture.dispose();
    this.patches.dispose();
    this.material.dispose();
    this.depth.dispose();
    this.group.removeFromParent();
  }
}
const ONE = new THREE.Vector3(1, 1, 1);
const closest = (a: Seen, b: Seen) => a.away - b.away;
