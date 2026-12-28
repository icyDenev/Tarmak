import * as THREE from 'three';
import { groundAt } from '../world/terrain';
import { GROUND_LIFT, GROUND_OFFSET } from '../world/ground';
import { makeSoftDot } from '../world/textures';
import { cityUniforms, HAZE_GLSL } from './cityMaterial';
import type { Vehicle } from '../vehicles/physics';

const MARKS = 700;

/** Dark rubber streaks behind sliding rear wheels, and ruts in snow, in one ring-buffered mesh. */
export class TyreMarks {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(MARKS * 4 * 3);
  private alpha = new Float32Array(MARKS * 4);
  private head = 0;
  private last: ([number, number] | null)[] = [null, null];

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aA', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < MARKS; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: GROUND_OFFSET, polygonOffsetUnits: -4,
      vertexShader: `attribute float aA; varying float vA; void main() { vA = aA; vec4 v = modelViewMatrix * vec4(position, 1.0); v.xyz *= ${GROUND_LIFT}; gl_Position = projectionMatrix * v; }`,
      fragmentShader: 'varying float vA; void main() { gl_FragColor = vec4(vec3(0.006), vA); }',
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -6;
  }

  update(v: Vehicle, track: number, rear: number, snow = 0) {
    // On snow the tyres always leave a trail.
    const on = snow > 0 ? v.speed > 0.5 : v.skid > 0.28 && v.speed > 2.5;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    for (const k of [0, 1]) {
      const o = k ? -track : track;
      const x = v.x - s * rear + c * o, z = v.z - c * rear - s * o;
      const l = this.last[k];
      if (!on) {
        this.last[k] = null;
        continue;
      }
      if (!l) {
        this.last[k] = [x, z];
        continue;
      }
      const dx = x - l[0], dz = z - l[1];
      const d = Math.hypot(dx, dz);
      if (d < (snow && v.skid < 0.2 ? 0.9 : 0.35)) continue;
      if (d < 6) {
        const w = 0.11;
        const nx = (-dz / d) * w, nz = (dx / d) * w;
        const i = this.head;
        this.head = (this.head + 1) % MARKS;
        [[l[0] - nx, l[1] - nz], [l[0] + nx, l[1] + nz], [x - nx, z - nz], [x + nx, z + nz]].forEach(([px, pz], k) =>
          this.pos.set([px, groundAt(px, pz) + 0.012, pz], i * 12 + k * 3));
        this.alpha.fill(snow ? 0.34 + 0.2 * v.skid : 0.25 + 0.5 * v.skid, i * 4, i * 4 + 4);
        this.mesh.geometry.getAttribute('position').needsUpdate = true;
        this.mesh.geometry.getAttribute('aA').needsUpdate = true;
      }
      this.last[k] = [x, z];
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}

const PUFFS = 90;
/** Tyre smoke on dry roads, spray on wet ones, and sparks from hard impacts. */
export class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(PUFFS * 3);
  private info = new Float32Array(PUFFS * 4); // size, alpha, brightness, warm
  private vel = new Float32Array(PUFFS * 3);
  private life = new Float32Array(PUFFS);
  private span = new Float32Array(PUFFS).fill(1);
  private kind = new Uint8Array(PUFFS);
  private head = 0;
  private debt = 0;
  private map = makeSoftDot();

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aInfo', new THREE.BufferAttribute(this.info, 4).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uMap: { value: this.map }, uScale: { value: 400 }, uNight: cityUniforms.uNight, uHaze: cityUniforms.uHaze, uHazeDensity: cityUniforms.uHazeDensity, uSunDir: cityUniforms.uSunDir, uSunHaze: cityUniforms.uSunHaze },
      vertexShader: 'attribute vec4 aInfo; varying vec4 vInfo; varying vec3 vW; uniform float uScale; void main() { vInfo = aInfo; vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(300.0, aInfo.x * uScale / max(0.5, -mv.z)); gl_Position = projectionMatrix * mv; }',
      fragmentShader: `varying vec4 vInfo; varying vec3 vW; uniform sampler2D uMap; uniform float uNight; ${HAZE_GLSL}
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vInfo.y;
          vec3 c = vInfo.w > 0.5 ? vec3(9.0, 4.2, 1.2) : applyHaze(vec3(vInfo.z) * mix(1.0, 0.2, uNight), vW);
          gl_FragColor = vec4(c, a);
        }`,
    }));
    this.points.frustumCulled = false;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, kind: number) {
    const i = this.head;
    this.head = (this.head + 1) % PUFFS;
    this.pos.set([x, groundAt(x, z) + y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = this.span[i] = life;
    this.kind[i] = kind;
  }

  sparks(x: number, z: number, strength: number) {
    for (let i = 0; i < Math.min(16, strength * 1.6); i++)
      this.spawn(x, 0.5, z, (Math.random() - 0.5) * 9, 1.5 + Math.random() * 4, (Math.random() - 0.5) * 9, 0.25 + Math.random() * 0.3, 1);
  }

  /** Pale cloud from a broken wall. */
  dust(x: number, z: number, strength: number) {
    for (let i = 0; i < Math.min(12, strength); i++)
      this.spawn(x + (Math.random() - 0.5), 0.4 + Math.random(), z + (Math.random() - 0.5), (Math.random() - 0.5) * 3, 0.4 + Math.random(), (Math.random() - 0.5) * 3, 1.2 + Math.random(), 2);
  }

  update(dt: number, v: Vehicle, track: number, rear: number, wet: number, scale: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    const rate = Math.max(v.skid > 0.3 && v.speed > 3 ? v.skid * 34 * (1 - wet * 0.6) : 0, wet * Math.max(0, v.speed - 9) * 0.9);
    this.debt = Math.min(6, this.debt + rate * dt);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    while (this.debt >= 1) {
      this.debt--;
      const o = Math.random() < 0.5 ? track : -track;
      this.spawn(v.x - s * rear + c * o, 0.15, v.z - c * rear - s * o, v.vx * 0.35 + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * (0.7 + wet), v.vz * 0.35 + (Math.random() - 0.5) * 1.6, wet > 0.5 ? 0.45 : 0.9 + Math.random() * 0.5, 0);
    }
    for (let i = 0; i < PUFFS; i++) {
      if (this.life[i] <= 0) {
        this.info[i * 4 + 1] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = 1 - this.life[i] / this.span[i];
      const spark = this.kind[i] === 1;
      if (spark) this.vel[i * 3 + 1] -= 11 * dt;
      for (let a = 0; a < 3; a++) this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt;
      this.pos[i * 3 + 1] = Math.max(groundAt(this.pos[i * 3], this.pos[i * 3 + 2]) + 0.03, this.pos[i * 3 + 1]);
      this.info.set(this.kind[i] === 2 ? [0.7 + k * 2.6, (1 - k) * 0.4, 0.8, 0] : spark ? [0.07, 1 - k, 1, 1] : [0.5 + k * (wet > 0.5 ? 1.3 : 2.4), (1 - k) * (wet > 0.5 ? 0.13 : 0.3), wet > 0.5 ? 0.6 : 0.75, 0], i * 4);
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('aInfo').needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.map.dispose();
    this.points.removeFromParent();
  }
}

/** Light drizzle around the camera. The drops are animated in the vertex shader. */
export function makeRain(count: number): THREE.LineSegments {
  const seed = new Float32Array(count * 2 * 4);
  for (let i = 0; i < count; i++) {
    const s = [Math.random(), Math.random(), Math.random()];
    seed.set([...s, 0, ...s, 1], i * 8);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 2 * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.LineSegments(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: cityUniforms.uTime, uLampMap: cityUniforms.uLampMap, uMapHalf: cityUniforms.uMapHalf, uLampColor: cityUniforms.uLampColor },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uMapHalf;
      uniform sampler2D uLampMap;
      uniform vec3 uLampColor;
      varying vec3 vC;
      void main() {
        vec3 box = vec3(26.0, 14.0, 26.0);
        vec3 p = aSeed.xyz * box;
        p.y -= uTime * (11.0 + aSeed.x * 4.0);
        p.x += uTime * 1.2;
        vec3 o = cameraPosition - box * 0.5;
        p = o + mod(p - o, box);
        p.y += aSeed.w * 0.34;
        float lamp = texture2D(uLampMap, p.xz / (2.0 * uMapHalf) + 0.5).r;
        vC = (uLampColor * lamp * lamp * 1.1 + vec3(0.03, 0.035, 0.05)) * (0.3 + 0.7 * aSeed.w) * smoothstep(0.5, 3.0, distance(p, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: 'varying vec3 vC; void main() { gl_FragColor = vec4(vC * 0.55, 1.0); }',
  }));
  m.frustumCulled = false;
  return m;
}
