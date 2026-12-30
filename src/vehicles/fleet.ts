import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import { cascadeOf, CASTS, limitCasters, sendFirst, type View } from '../engine/cull';
import { CASCADES, movedDepth } from '../engine/sunShadow';
import { groundAt, groundPose } from '../world/terrain';
import { GROUND_LIFT, GROUND_OFFSET } from '../world/ground';
import { type CarBody, carById } from '../config';
import type { StreetModels } from './carFormat';
import { fleetGeometry, SURF } from './carBuilder';
import { type Bruises, unhurt } from './bruises';

const NONE = unhurt();
export type ModelId = 'hatch' | 'classic' | 'coupe' | 'muscle' | 'suv' | 'camper' | 'taxi' | 'police' | 'policeSuv';
const [norda, bulwark, pip, massif] = ['norda', 'bulwark', 'pip', 'massif'].map((id) => carById(id).body);
export const MODEL_BODY: Record<ModelId, CarBody> = {
  hatch: pip, coupe: norda, muscle: bulwark, suv: massif, taxi: massif, police: bulwark, policeSuv: massif,
  classic: { length: 4.48, width: 1.7, height: 1.37, wheelbase: 2.63, wheelRadius: 0.326, cowl: { z: 0.75, y: 0.95 }, roof: -0.3 },
  camper: { length: 6.13, width: 2.0, height: 2.1, wheelbase: 3.1, wheelRadius: 0.29, cowl: { z: 2.4, y: 1.1 }, roof: 0 },
};
const CAPACITY: Record<ModelId, number> = { hatch: 75, classic: 40, coupe: 45, muscle: 30, suv: 70, camper: 8, taxi: 40, police: 14, policeSuv: 8 };
const MODEL: Record<ModelId, keyof StreetModels> = { hatch: 'pip', classic: 'classic', coupe: 'norda', muscle: 'bulwark', suv: 'massif', camper: 'camper', taxi: 'massif', police: 'bulwark', policeSuv: 'massif' };

/** What other people drive. Campers do not fit the parking bays. */
export function randomModel(r: number, parked = false): ModelId {
  return r < 0.3 ? 'hatch' : r < 0.44 ? 'classic' : r < 0.59 ? 'coupe' : r < 0.69 ? 'muscle' : r < 0.95 || parked ? 'suv' : 'camper';
}

const FOLD_PARS = 'varying float vDent;';
/** GLSL that folds in the sides that were struck, for the car and for its shadow. */
const FOLD = /* glsl */ `
  // Struck sides fold in: most at the very end, with a buckle in the metal behind it.
  vDent = 0.0;
  if (!isWheel && dot(iHurt, vec4(1.0)) > 0.0) {
    float lump = 0.72 + 0.28 * sin(position.x * 7.3 + position.y * 5.1 + iCar.w * 9.0) * cos(position.z * 6.1 + position.y * 3.0);
    vec4 near = smoothstep(vec4(0.5, 0.5, 0.35, 0.35), vec4(1.0), vec4(aEnds.x, -aEnds.x, aEnds.y, -aEnds.y));
    // Crumpling gets weaker towards the stiff cabin roof, and along the doors away from the middle.
    vec4 push = iHurt * near * lump * vec4(vec2(1.0 - 0.45 * smoothstep(0.7, 1.3, position.y)), vec2((1.0 - aEnds.x * aEnds.x * 0.8) * (1.0 - 0.7 * smoothstep(0.9, 1.4, position.y))));
    transformed.z += (push.y - push.x) * 0.62;
    transformed.x += (push.w - push.z) * 0.34;
    transformed.y += (push.x + push.y) * (1.0 - max(near.x, near.y)) * 0.9 * step(0.55, position.y) - (push.x + push.y) * 0.05;
    vDent = clamp(dot(iHurt, near), 0.0, 1.0);
  }`;

/** Draws every car that is not the player's: one InstancedMesh per body shape. */
export class Fleet {
  readonly group = new THREE.Group();
  private meshes = {} as Record<ModelId, THREE.InstancedMesh>;
  private info = {} as Record<ModelId, THREE.InstancedBufferAttribute>;
  private hurt = {} as Record<ModelId, THREE.InstancedBufferAttribute>;
  /** How many cars of each kind, at the front of the list, each shadow cascade draws. */
  private casters = {} as Record<ModelId, number[]>;
  private view: View | null = null;
  private shadow: THREE.InstancedMesh;
  private material: THREE.MeshStandardMaterial;
  private depth = movedDepth({ key: 'fleet', pars: `attribute vec3 aSurf; attribute vec4 iCar; attribute vec4 iHurt; attribute vec2 aEnds; ${FOLD_PARS}`, main: `bool isWheel = aSurf.x > 99.0; ${FOLD}` });
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private tip = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor(models: StreetModels) {
    this.material = cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.1 }), {
      key: 'fleet',
      vertexPars: 'attribute vec3 aSurf; attribute vec4 iCar; attribute vec4 iHurt; attribute vec2 aEnds; varying float vDent; flat varying vec2 vLampOut; flat varying float vSurf; varying vec4 vCar; varying vec3 vBody;',
      beginNormal: /* glsl */ `
        #include <beginnormal_vertex>
        float spinS = sin(iCar.z), spinC = cos(iCar.z);
        bool isWheel = aSurf.x > 99.0;
        if (isWheel) objectNormal.yz = vec2(objectNormal.y * spinC - objectNormal.z * spinS, objectNormal.y * spinS + objectNormal.z * spinC);`,
      vertexMain: /* glsl */ `
        vSurf = mod(aSurf.x, 100.0); vCar = iCar; vBody = position;
        if (isWheel) {
          vec2 r = transformed.yz - aSurf.yz;
          transformed.yz = aSurf.yz + vec2(r.x * spinC - r.y * spinS, r.x * spinS + r.y * spinC);
        }
        vLampOut = iHurt.xy;
        ${FOLD}
        #ifdef USE_INSTANCING_COLOR
          // Only the paintwork takes the instance colour.
          if (vSurf > 0.5) vColor.rgb = color;
        #endif`,
      // iCar: x brake lights, y 0 parked / 1 lights on / 2 police, z wheel angle, w strobe phase.
      fragmentPars: 'flat varying float vSurf; varying vec4 vCar; varying vec3 vBody; varying float vDent; flat varying vec2 vLampOut;',
      color: /* glsl */ `
        // Black-and-white livery: dark bonnet and boot, white doors and roof.
        if (vCar.y > 1.5 && vSurf < 0.5) diffuseColor.rgb = abs(vBody.z + 0.25) < 0.95 ? vec3(0.78) : vec3(0.012, 0.014, 0.02);
        if (vDent > 0.03 && vSurf < 0.5) {
          // Paint comes off in thin scrapes along the car where it was struck, not in patches all over.
          vec4 g = texture2D(uNoise, vec2(vBody.z * 0.6 + vCar.w, vBody.y * 9.0 + vBody.x * 4.0));
          vec4 f = texture2D(uNoise, vBody.zy * 6.3 + vBody.x * 4.1);
          float lost = vDent * vDent * 0.5 + (g.a - 0.5) * 0.8 + (f.g - 0.5) * 0.5;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.155, 0.15), smoothstep(0.52, 0.72, lost) * 0.65);
        }
        // Crazed glass.
        if (abs(vSurf - 2.0) < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.46, 0.47), smoothstep(0.25, 0.5, vDent) * smoothstep(0.35, 0.7, texture2D(uNoise, vBody.xy * 2.7 + vBody.z).a) * 0.8);
        // Road film on the sills and around the wheels, thicker on wet days and different on every car.
        float film = smoothstep(0.75, 0.2, vBody.y + (texture2D(uNoise, vBody.zy * 0.7 + vCar.w).g - 0.5) * 0.5) * (0.25 + 0.5 * max(uWet, uSnow)) * step(vSurf, 1.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.105, 0.085), film);`,
      // Parked cars collect snow; moving ones keep a little on the roof.
      snow: 'smoothstep(0.55, 0.85, snowUp + (texture2D(uNoise, vBody.xz * 0.4 + vCar.w).g - 0.5) * 0.4) * (vCar.y < 0.5 ? 1.0 : 0.75 * smoothstep(1.2, 1.35, vBody.y))',
      roughness: 'roughnessFactor = vSurf < 0.5 ? 0.28 - 0.14 * uWet : abs(vSurf - 2.0) < 0.5 ? 0.05 : abs(vSurf - 7.0) < 0.5 ? 0.3 : 0.7;',
      metalness: 'metalnessFactor = vSurf < 0.5 ? 0.35 : abs(vSurf - 7.0) < 0.5 ? 0.9 : 0.0;',
      // Creases too fine for the mesh.
      normal: 'if (vDent > 0.03) normal = normalize(normal + (texture2D(uNoise, vBody.zy * 0.55 + vBody.x * 0.6).agb - 0.5) * vDent * 2.6);',
      emissive: /* glsl */ `
        int surf = int(vSurf + 0.5);
        float on = step(0.5, vCar.y) * step(0.2, uNight);
        if (surf == ${SURF.head}) totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * on * 7.0 * step(vLampOut.x, 0.45);
        else if (surf == ${SURF.tail}) totalEmissiveRadiance += vec3(1.0, 0.05, 0.03) * (on * 1.3 + vCar.x * 6.0) * step(vLampOut.y, 0.45);
        else if (surf == ${SURF.white} && vCar.y < 1.5) totalEmissiveRadiance += vec3(1.0, 0.85, 0.5) * on * 1.6;
        else if (vCar.y > 1.5 && (surf == ${SURF.red} || surf == ${SURF.blue})) {
          float t = fract(uTime * 2.1 + vCar.w);
          float quick = step(0.35, fract(t * 6.0));
          float side = surf == ${SURF.red} ? step(t, 0.5) : step(0.5, t);
          totalEmissiveRadiance += (surf == ${SURF.red} ? vec3(1.0, 0.03, 0.03) : vec3(0.05, 0.18, 1.0)) * (0.5 + side * quick * 16.0);
        }`,
    });
    for (const id of Object.keys(CAPACITY) as ModelId[]) {
      const geo = fleetGeometry(MODEL_BODY[id], id === 'police' || id === 'policeSuv', id === 'taxi', models[MODEL[id]]);
      const n = CAPACITY[id];
      const mesh = new THREE.InstancedMesh(geo, this.material, n);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      this.info[id] = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      geo.setAttribute('iCar', this.info[id]);
      this.hurt[id] = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      geo.setAttribute('iHurt', this.hurt[id]);
      // Where a vertex sits between the ends (x) and the sides (y) of its car, -1..1.
      const p = geo.getAttribute('position');
      const ends = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) ends.set([(p.getZ(i) * 2) / MODEL_BODY[id].length, (p.getX(i) * 2) / MODEL_BODY[id].width], i * 2);
      geo.setAttribute('aEnds', new THREE.BufferAttribute(ends, 2));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.customDepthMaterial = this.depth;
      limitCasters(mesh, (c) => this.casters[id][c]);
      this.meshes[id] = mesh;
      this.group.add(mesh);
    }
    // Soft contact shadow under every car, for the times when no sun casts one.
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shadow = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: GROUND_OFFSET * 1.3, polygonOffsetUnits: -8,
      vertexShader: `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; vec4 v = viewMatrix * instanceMatrix * vec4(position, 1.0); v.xyz *= ${GROUND_LIFT}; gl_Position = projectionMatrix * v; }`,
      fragmentShader: 'varying vec2 vUv; void main() { vec2 a = smoothstep(vec2(1.0), vec2(0.45), abs(vUv)); gl_FragColor = vec4(0.0, 0.0, 0.0, 0.82 * a.x * a.y); }',
    }), 170);
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = -5;
    this.group.add(this.shadow);
    this.begin(null);
  }

  /** Start a new list of cars. Those that `view` cannot see are left out. */
  begin(view: View | null) {
    this.view = view;
    for (const id of Object.keys(this.meshes) as ModelId[]) {
      this.meshes[id].count = 0;
      this.casters[id] = new Array(CASCADES).fill(0);
    }
    this.shadow.count = 0;
  }

  /** `h` is the height it was last seen at, which tells a bridge from what lies below. */
  addShadow(x: number, z: number, yaw: number, length: number, width: number, h: number) {
    const i = this.shadow.count;
    if (i >= this.shadow.instanceMatrix.count) return;
    this.shadow.count++;
    this.m.compose(this.p.set(x, groundPose(x, z, yaw, length * 0.3, width * 0.5, this.q, h) + 0.025, z), this.q, this.s.set(width * 1.35, 1, length * 1.16));
    this.shadow.setMatrixAt(i, this.m);
  }

  add(id: ModelId, x: number, z: number, yaw: number, color: THREE.Color, brake: number, lights: 0 | 1 | 2, spin: number, phase: number, pitch = 0, roll = 0, hurt: Bruises = NONE, size = 1, h = -1e4) {
    const mesh = this.meshes[id];
    let i = mesh.count;
    if (i >= CAPACITY[id]) return;
    const b = MODEL_BODY[id];
    const sees = this.view ? this.view.sees(x, groundAt(x, z, h), z, b.length * 0.6 + 1, true, true) : CASTS;
    if (!sees) return;
    mesh.count++;
    if (sees & CASTS) {
      // Make room at the end of its own cascade: the first car of every later group moves to the end of that group.
      const ends = this.casters[id];
      for (let c = CASCADES - 1; c >= cascadeOf(sees); c--) {
        const first = ends[c]++;
        if (first < i) for (const a of [mesh.instanceMatrix, mesh.instanceColor!, this.info[id], this.hurt[id]]) a.copyAt(i, a, first);
        i = first;
      }
    }
    const y = groundPose(x, z, yaw, b.wheelbase / 2, b.width / 2, this.q, h);
    this.m.compose(this.p.set(x, y, z), this.q.multiply(this.tip.setFromEuler(this.e.set(pitch, 0, roll, 'YXZ'))), this.s.setScalar(size));
    mesh.setMatrixAt(i, this.m);
    mesh.setColorAt(i, color);
    this.info[id].setXYZW(i, brake, lights, spin, phase);
    this.hurt[id].setXYZW(i, ...hurt);
    this.addShadow(x, z, yaw, b.length * size, b.width * size, h);
  }

  end() {
    for (const id of Object.keys(this.meshes) as ModelId[]) {
      const m = this.meshes[id];
      m.visible = m.count > 0;
      if (!m.count) continue;
      for (const a of [m.instanceMatrix, m.instanceColor!, this.info[id], this.hurt[id]]) sendFirst(a, m.count);
    }
    sendFirst(this.shadow.instanceMatrix, this.shadow.count);
  }

  dispose() {
    for (const id of Object.keys(this.meshes) as ModelId[]) {
      this.meshes[id].geometry.dispose();
      this.meshes[id].dispose();
    }
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
    this.shadow.dispose();
    this.material.dispose();
    this.depth.dispose();
    this.group.removeFromParent();
  }
}
