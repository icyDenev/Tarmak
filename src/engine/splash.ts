import * as THREE from 'three';
import { floorAt } from '../world/floor';
import { cityUniforms, HAZE_GLSL } from './cityMaterial';

export type SplashKind = 'water' | 'snow' | 'mud';
const KIND: Record<SplashKind, number> = { water: 0, snow: 1, mud: 2 };

/**
 * Sheets of water, snow and mud thrown up by wheels. Each one is a clump that flies on a ballistic arc
 * and breaks into drops as it goes. All motion happens in the vertex shader, so a splash costs the
 * processor nothing after the frame that starts it.
 */
export class Splashes {
  readonly mesh: THREE.InstancedMesh;
  private start: THREE.InstancedBufferAttribute;
  private vel: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;
  private head = 0;
  private until = -1;

  constructor(private count: number) {
    const g = new THREE.PlaneGeometry(1, 1);
    const attr = (name: string) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.start = attr('aStart'); // position, time of birth
    this.vel = attr('aVel'); // velocity, life
    this.look = attr('aLook'); // size, seed, kind, ground height
    (this.start.array as Float32Array).fill(-1e4);
    const u = cityUniforms;
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: u.uTime, uNight: u.uNight, uNoise: u.uNoise, uLampMap: u.uLampMap, uMapHalf: u.uMapHalf, uLampColor: u.uLampColor, uHaze: u.uHaze, uHazeDensity: u.uHazeDensity, uSunDir: u.uSunDir, uSunHaze: u.uSunHaze },
      vertexShader: /* glsl */ `
        attribute vec4 aStart, aVel, aLook;
        uniform float uTime, uMapHalf, uNight;
        uniform sampler2D uLampMap;
        uniform vec3 uLampColor, uHaze;
        varying vec2 vP;
        varying vec3 vW, vLight;
        varying vec4 vS; // age, seed, kind
        void main() {
          float t = uTime - aStart.w;
          float age = t / max(aVel.w, 0.01);
          if (t < 0.0 || age >= 1.0) { gl_Position = vec4(0.0, 0.0, -9.0, 1.0); return; }
          // Air drag takes the speed out, gravity does the rest.
          float k = 1.6;
          vec3 v = aVel.xyz * exp(-k * t) - vec3(0.0, 9.0 * t, 0.0);
          vec3 p = aStart.xyz + aVel.xyz * (1.0 - exp(-k * t)) / k - vec3(0.0, 4.5 * t * t, 0.0);
          p.y = max(p.y, aLook.w + 0.03);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          vec2 dir = (mat3(viewMatrix) * v).xy;
          float fast = length(dir);
          dir = fast > 0.05 ? dir / fast : vec2(0.0, 1.0);
          float size = aLook.x * (0.45 + 1.5 * age);
          vP = position.xy * 2.0;
          mv.xy += (dir * position.y * (1.0 + min(fast * 0.09, 0.9)) + vec2(dir.y, -dir.x) * position.x) * size;
          vW = p; vS = vec4(age, aLook.yz, 0.0);
          float lamp = texture2D(uLampMap, p.xz / (2.0 * uMapHalf) + 0.5).r;
          vLight = uHaze * mix(1.35, 0.9, uNight) + 0.012 + (vec3(0.055, 0.06, 0.07) + mix(uLampColor, vec3(0.8), 0.5) * lamp * lamp * 1.1) * uNight;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP;
        varying vec3 vW, vLight;
        varying vec4 vS;
        uniform sampler2D uNoise;
        ${HAZE_GLSL}
        void main() {
          float r = dot(vP, vP);
          if (r > 1.0) discard;
          vec4 a = texture2D(uNoise, vP * vec2(0.34, 0.15) + vS.y * 7.0);
          vec4 b = texture2D(uNoise, vP * vec2(1.5, 0.6) + vS.y * 3.0);
          // The clump thins from the outside and tears into droplets.
          float body = (1.0 - r) * 0.7 + (a.a - 0.5) * 0.7 + (b.a - 0.5) * 1.1;
          float cut = mix(0.22, 0.72, vS.x);
          float cover = smoothstep(cut, cut + 0.3, body);
          float mist = (1.0 - r) * (1.0 - r) * (1.0 - vS.x);
          vec3 c = vLight;
          float alpha;
          if (vS.z < 0.5) {
            // Water: bright where a drop bends the sky towards the eye, clear elsewhere.
            float glint = smoothstep(0.6, 1.0, b.g + a.a * 0.35);
            c *= 0.5 + 0.75 * glint;
            alpha = cover * (0.1 + 0.3 * glint) + mist * 0.1;
          } else if (vS.z < 1.5) { c *= 0.95 + 0.25 * b.g; alpha = cover * 0.45 + mist * 0.3; }
          else { c *= vec3(0.26, 0.18, 0.11) * (0.6 + 0.8 * b.g); alpha = cover * 0.9 + mist * 0.12; }
          alpha *= smoothstep(1.0, 0.7, vS.x);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(applyHaze(c, vW), alpha);
        }`,
    }), count);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 6;
  }

  add(kind: SplashKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number) {
    const i = this.head;
    this.head = (this.head + 1) % this.count;
    const now = cityUniforms.uTime.value;
    this.start.setXYZW(i, x, y, z, now);
    this.vel.setXYZW(i, vx, vy, vz, life);
    this.look.setXYZW(i, size, Math.random(), KIND[kind], floorAt(x, z));
    this.until = Math.max(this.until, now + life);
    this.mesh.visible = true;
    for (const a of [this.start, this.vel, this.look]) {
      a.addUpdateRange(i * 4, 4);
      a.needsUpdate = true;
    }
  }

  update() {
    if (cityUniforms.uTime.value > this.until) this.mesh.visible = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
