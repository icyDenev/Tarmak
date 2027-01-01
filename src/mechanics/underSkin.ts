import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import type { CarModel } from '../vehicles/carFormat';
import type { CarUniforms } from '../vehicles/carMaterial';
import { CRUMPLE_GLSL } from '../vehicles/crumple';
import type { CarDamage } from '../vehicles/damage';
import { type Anatomy, anatomyOf } from './anatomy';
import { type Bits, type Bone, BONES, makeBits } from './bits';
import type { FittedCar } from './fitting';
import { type Slot, SLOTS } from './parts';

const ID = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<Bone, number>;
const HUBS = ['hubFL', 'hubFR', 'hubRL', 'hubRR'] as const;
/** Where each part goes when the car is taken apart, in metres. */
const APART: Partial<Record<Bone, readonly [number, number, number]>> = {
  engine: [0, 0.62, 0.1], crank: [0, 0.62, 0.32], clutch: [0, 0.5, -0.12], gearbox: [0, 0.42, -0.34], prop: [0, 0.34, -0.1], propF: [0.1, 0.22, 0], diffF: [0.1, 0.12, 0.34], diffR: [0, 0.4, -0.3],
  radiator: [0, 0.12, 0.5], fan: [0, 0.12, 0.36], battery: [0, 0.6, 0.35], rack: [0, 0.3, 0.3], plate: [0, 0, 0.6],
};

/** One material for everything under the skin, so that it is one draw however much of it there is. */
function makeMaterial(own: Uniforms, car: CarUniforms) {
  return cityMaterial(new THREE.MeshStandardMaterial({ envMapIntensity: 1.1 }), {
    key: 'car-insides',
    uniforms: { ...own, uCrumple: car.uCrumple, uTorn: car.uTorn, uCrumpleLo: car.uCrumpleLo, uCrumpleSpan: car.uCrumpleSpan, uSlot: car.uSlot, uHurt: car.uHurt },
    vertexPars: /* glsl */ `
      attribute vec4 aBit, aLook;
      uniform mat4 uBone[${BONES.length}];
      uniform float uWear[${BONES.length}], uLit[${SLOTS.length}];
      varying vec4 vLook; varying vec3 vRest, vPlay;
      ${CRUMPLE_GLSL}`,
    beginNormal: /* glsl */ `
      #include <beginnormal_vertex>
      int boneA = int(aBit.x + 0.5), boneB = int(aBit.y + 0.5);
      float share = aBit.z / 255.0;
      objectNormal = mix(mat3(uBone[boneA]) * objectNormal, mat3(uBone[boneB]) * objectNormal, share);`,
    vertexMain: /* glsl */ `
      vRest = position;
      vec3 from = position;
      // Thin things fold with the metal around them; castings only move.
      if (uHurt > 0.5 && (boneA == ${ID.frame} || boneA == ${ID.radiator})) from += crumple(position, 0.0).xyz * (boneA == ${ID.frame} ? 1.0 : 0.6);
      transformed = mix((uBone[boneA] * vec4(from, 1.0)).xyz, (uBone[boneB] * vec4(position, 1.0)).xyz, share);
      int code = int(aBit.w + 0.5);
      vLook = aLook;
      vPlay = vec3(float(code & 1), uWear[boneA], uLit[code >> 1]);`,
    fragmentPars: 'varying vec4 vLook; varying vec3 vRest, vPlay; uniform float uBay;',
    color: /* glsl */ `
      diffuseColor.rgb = vLook.rgb * vLook.rgb;
      float grease = texture2D(uNoise, vRest.zy * 1.9 + vRest.x * 1.3).g * 0.6 + texture2D(uNoise, vRest.xz * 5.1 + vRest.y * 3.7).a * 0.4;
      // A little oil on everything, and a lot on what has burst.
      float oil = smoothstep(0.62 - vPlay.y * 0.42, 0.8 - vPlay.y * 0.3, grease);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.22, 0.17, 0.12), oil * (0.45 + 0.5 * vPlay.y));`,
    roughness: 'roughnessFactor = mix(vLook.a, 0.3, oil * 0.6);',
    metalness: 'metalnessFactor = vPlay.x * (1.0 - oil * 0.6);',
    snow: '0.0',
    occlusion: 'uBay',
    emissive: 'totalEmissiveRadiance += vec3(1.0, 0.58, 0.08) * vPlay.z * (0.32 + 0.7 * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0));',
  });
}
interface Uniforms {
  [k: string]: THREE.IUniform;
  uBone: { value: THREE.Matrix4[] };
  uWear: { value: Float32Array };
  uLit: { value: Float32Array };
  uBay: { value: number };
}

/** The outline of the bodywork while one looks through it. Only used in the garage. */
function makeGhost(body: THREE.BufferGeometry) {
  return new THREE.Mesh(body, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uShow: { value: 1 } },
    vertexShader: 'varying vec3 vN, vV; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying vec3 vN, vV; uniform float uShow; void main() { float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(vec3(0.3, 0.55, 0.8) * (0.012 + 0.3 * f * f * f) * uShow, 1.0); }',
  }));
}

/** The mechanical parts of the player's car: seen once a panel is off, and in the garage with the bodywork faded out. */
export class UnderSkin {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Uniforms = {
    uBone: { value: BONES.map(() => new THREE.Matrix4()) }, uWear: { value: new Float32Array(BONES.length) }, uLit: { value: new Float32Array(SLOTS.length) }, uBay: { value: 0.75 },
  };
  private anatomy!: Anatomy;
  private bits!: Bits;
  private ghost: THREE.Mesh | null = null;
  private fitted = '';
  private turned = 0;
  private rolled = 0;
  /** 0..1, how far the parts are pulled apart, now and where that is going. */
  private apart = 0;
  explode = 0;
  /** The kind of part that is pointed out. */
  lit: Slot | null = null;
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly t = new THREE.Matrix4();
  private readonly inv = new THREE.Matrix4();
  private readonly e = new THREE.Euler();
  private readonly q = new THREE.Quaternion();

  constructor(private readonly model: CarModel, private readonly hl: number, car: CarUniforms, fitted: FittedCar, private round = 1) {
    this.mesh = new THREE.Mesh(undefined, makeMaterial(this.uniforms, car));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.userData.share = 'player';
    this.fit(fitted);
  }

  /** Show other parts, or the same ones with a smaller share `round` of the sides on their curves. */
  fit(car: FittedCar, round = this.round) {
    this.round = round;
    const key = JSON.stringify([car.mech.parts, round]);
    if (this.bits && key === this.fitted) return;
    this.fitted = key;
    this.bits?.geometry.dispose();
    this.anatomy = anatomyOf(car.mech.layout, this.model.hubs, this.hl);
    this.bits = makeBits(car, this.anatomy, this.model.hubs, car.mech.parts, round);
    this.mesh.geometry = this.bits.geometry;
    this.pose(null, null, 0, 0);
  }

  /** Look through the bodywork, which is a child of `body`. */
  xray(on: boolean, body: THREE.Group) {
    if (on && !this.ghost) body.add((this.ghost = makeGhost(this.model.body)));
    if (this.ghost) this.ghost.visible = on;
    this.mesh.visible = on;
    this.uniforms.uBay.value = on ? 1 : 0.75;
  }

  /** Whether there is a gap through which they can be seen. */
  static bared(d: CarDamage, over: boolean) {
    if (over) return true;
    for (const w of d.wheels) if (w.gone) return true;
    for (const p of d.panels) if (p.state === 'gone' ? p.id !== 'mirrorL' && p.id !== 'mirrorR' : p.state === 'loose' && p.hinge === 'up' && p.angle > 0.12) return true;
    return false;
  }

  /**
   * Put every part where it belongs. `hubs` are the poses of the wheels without their spin, relative to the car's root, and
   * `body` the pose of the bodywork there; both null for a car that stands still. `rpm` and `rolling` turn what turns.
   */
  pose(body: THREE.Matrix4 | null, hubs: readonly THREE.Matrix4[] | null, rpm: number, rolling: number, dt = 0, damage?: CarDamage) {
    const { uBone, uWear, uLit } = this.uniforms, { bits: { rest, axes }, anatomy: { layout } } = this;
    this.apart += (this.explode - this.apart) * Math.min(1, dt * 5);
    // Faster than this, a picture 60 times a second would show it standing still or turning backwards.
    this.turned = (this.turned + Math.min(rpm / 9.55, 24) * dt) % (Math.PI * 2);
    this.rolled = (this.rolled + Math.max(-24, Math.min(24, rolling)) * dt) % (Math.PI * 2);
    if (body) this.inv.copy(body).invert();
    for (let i = 0; i < BONES.length; i++) {
      const bone = BONES[i], to = uBone.value[i].identity(), at = rest[bone], hub = HUBS.indexOf(bone as (typeof HUBS)[number]);
      if (hub >= 0) {
        if (body && hubs) to.multiplyMatrices(this.inv, hubs[hub]).multiply(this.t.makeTranslation(-at.x, -at.y, -at.z));
      } else if (i !== ID.frame && i !== ID.radiator && damage?.crumple.touched) {
        // A turning piece moves with what it sits on.
        const seat = bone === 'crank' || bone === 'clutch' ? rest.engine : bone === 'fan' ? rest.radiator : at;
        damage.crumple.sample(seat.x, seat.y, seat.z, this.p);
        to.makeTranslation(this.p.x, this.p.y, this.p.z);
      }
      if (damage) this.fail(bone, to, at, damage);
      const turn = bone === 'crank' ? this.turned : bone === 'fan' ? this.turned * 0.7 : bone === 'prop' || bone === 'propF' ? this.rolled : 0;
      if (turn) {
        const axis = bone === 'prop' || bone === 'propF' ? axes[bone] : this.s.set(bone === 'crank' && layout.across ? 1 : 0, 0, bone === 'crank' && layout.across ? 0 : 1);
        to.multiply(this.t.makeTranslation(at.x, at.y, at.z)).multiply(this.m.makeRotationAxis(axis, turn)).multiply(this.t.makeTranslation(-at.x, -at.y, -at.z));
      }
      const away = APART[bone];
      // An engine behind the seats comes out with its gearbox behind it, so the same way up suits both.
      if (away && this.apart > 0.001) to.premultiply(this.t.makeTranslation(away[0] * this.apart, away[1] * this.apart, away[2] * this.apart * (bone === 'crank' && layout.across ? 0.4 : 1)));
    }
    for (let k = 0; k < SLOTS.length; k++) uLit.value[k] += ((SLOTS[k] === this.lit ? 1 : 0) - uLit.value[k]) * Math.min(1, dt * 8);
    uWear.value.fill(0);
    if (damage) {
      uWear.value[ID.engine] = uWear.value[ID.crank] = 1 - damage.engine;
      uWear.value[ID.gearbox] = uWear.value[ID.clutch] = 1 - damage.gearbox;
      uWear.value[ID.radiator] = (1 - damage.radiator) * 0.5;
      uWear.value[ID.battery] = 1 - damage.battery;
    }
  }

  /** What has broken hangs from its last bolts. */
  private fail(bone: Bone, to: THREE.Matrix4, at: THREE.Vector3, d: CarDamage) {
    let drop = 0, nod = 0, lean = 0;
    if (bone === 'engine' || bone === 'crank') {
      const k = 1 - d.engine;
      drop = k * 0.05;
      nod = k * 0.09;
      lean = k * 0.07;
    } else if (bone === 'gearbox' || bone === 'clutch') drop = (1 - d.gearbox) * 0.07;
    else if (bone === 'radiator' || bone === 'fan') nod = (1 - d.radiator) * -0.28;
    else if (bone === 'battery' && d.battery <= 0) lean = 0.5;
    else if (bone === 'rack') lean = d.bent * 0.12;
    else if (bone === 'prop' && d.gearbox < 0.6) drop = 0.05;
    if (!drop && !nod && !lean) return;
    const c = bone === 'crank' ? this.bits.rest.engine : bone === 'fan' ? this.bits.rest.radiator : at;
    to.multiply(this.t.makeTranslation(c.x, c.y - drop, c.z)).multiply(this.m.makeRotationFromQuaternion(this.q.setFromEuler(this.e.set(nod, 0, lean)))).multiply(this.t.makeTranslation(-c.x, -c.y, -c.z));
  }

  dispose() {
    this.bits.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    (this.ghost?.material as THREE.Material | undefined)?.dispose();
    this.mesh.removeFromParent();
    this.ghost?.removeFromParent();
  }
}
