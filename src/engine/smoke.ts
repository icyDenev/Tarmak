import * as THREE from 'three';
import { makeSoftDot } from '../world/textures';
import { cityUniforms, HAZE_GLSL } from './cityMaterial';

const COUNT = 90;

/** Steam from a burst radiator, smoke from a dying engine, and dust from broken walls. */
export class Smoke {
  readonly points: THREE.Points;
  private pos = new Float32Array(COUNT * 3);
  private look = new Float32Array(COUNT * 3); // size, alpha, brightness
  private vel = new Float32Array(COUNT * 3);
  private born = new Float32Array(COUNT * 4); // life left, span, final size, alpha
  private head = 0;
  private map = makeSoftDot();

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLook', new THREE.BufferAttribute(this.look, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uMap: { value: this.map }, uScale: { value: 400 }, uNight: cityUniforms.uNight, uHaze: cityUniforms.uHaze, uHazeDensity: cityUniforms.uHazeDensity, uSunDir: cityUniforms.uSunDir, uSunHaze: cityUniforms.uSunHaze },
      vertexShader: 'attribute vec3 aLook; varying vec3 vLook; varying vec3 vW; uniform float uScale; void main() { vLook = aLook; vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(420.0, aLook.x * uScale / max(0.5, -mv.z)); gl_Position = projectionMatrix * mv; }',
      fragmentShader: `varying vec3 vLook; varying vec3 vW; uniform sampler2D uMap; uniform float uNight; ${HAZE_GLSL}
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vLook.y;
          if (a < 0.004) discard;
          gl_FragColor = vec4(applyHaze(vec3(vLook.z) * mix(1.0, 0.16, uNight), vW), a);
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, alpha: number, bright: number) {
    const i = this.head;
    this.head = (this.head + 1) % COUNT;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.born.set([life, life, size, alpha], i * 4);
    this.look[i * 3 + 2] = bright;
    this.points.visible = true;
  }

  update(dt: number, scale: number) {
    if (!this.points.visible) return;
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
    let alive = false;
    for (let i = 0; i < COUNT; i++) {
      const b = i * 4, k = i * 3;
      if (this.born[b] <= 0) {
        this.look[k + 1] = 0;
        continue;
      }
      alive = true;
      this.born[b] -= dt;
      const t = 1 - Math.max(0, this.born[b]) / this.born[b + 1];
      const drag = Math.exp(-1.6 * dt);
      this.vel[k] *= drag;
      this.vel[k + 2] *= drag;
      this.vel[k + 1] += (0.7 - this.vel[k + 1]) * (1 - drag);
      for (let a = 0; a < 3; a++) this.pos[k + a] += this.vel[k + a] * dt;
      this.look[k] = this.born[b + 2] * (0.25 + 0.75 * Math.sqrt(t));
      this.look[k + 1] = this.born[b + 3] * Math.min(1, t * 8) * (1 - t);
    }
    this.points.visible = alive;
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('aLook').needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.map.dispose();
    this.points.removeFromParent();
  }
}
