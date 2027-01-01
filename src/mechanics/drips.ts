import * as THREE from 'three';
import { HAZE_GLSL, cityUniforms } from '../engine/cityMaterial';
import { GROUND_LIFT, GROUND_OFFSET } from '../world/ground';

const MAX = 96;

/** Drops of coolant and oil on the road under a damaged car. The oldest make room for new ones. */
export class Drips {
  readonly mesh: THREE.InstancedMesh;
  /** What it is (0 coolant, 1 oil), when it fell, how large it gets. */
  private readonly kind = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private readonly clock = { value: 0 };
  private next = 0;
  private readonly m = new THREE.Matrix4();

  constructor() {
    const { uNight, uWet, uHaze, uHazeDensity, uSunDir, uSunHaze, uSunLight } = cityUniforms;
    const disc = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
    disc.setAttribute('aKind', this.kind);
    this.mesh = new THREE.InstancedMesh(disc, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: GROUND_OFFSET, polygonOffsetUnits: -4,
      uniforms: { uClock: this.clock, uNight, uWet, uHaze, uHazeDensity, uSunDir, uSunHaze, uSunLight },
      vertexShader: /* glsl */ `
        attribute vec3 aKind;
        uniform float uClock;
        varying vec3 vPos, vKind;
        varying vec2 vAt;
        void main() {
          float age = uClock - aKind.y;
          // It spreads quickly at first and then hardly at all.
          float grown = aKind.z * (0.35 + 0.65 * (1.0 - exp(-age * 0.7)));
          vec4 w = instanceMatrix * vec4(position * grown, 1.0);
          vPos = w.xyz;
          vAt = position.xz;
          vKind = vec3(aKind.x, 1.0 - smoothstep(50.0, 70.0, age), fract(aKind.y * 7.13) * 6.28);
          vec4 v = viewMatrix * w;
          v.xyz *= ${GROUND_LIFT};
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vPos, vKind;
        varying vec2 vAt;
        uniform float uNight, uWet;
        uniform vec3 uSunLight;
        ${HAZE_GLSL}
        void main() {
          float a = atan(vAt.y, vAt.x) + vKind.z;
          float edge = 0.78 + 0.13 * sin(a * 3.0) + 0.08 * sin(a * 5.0 + vKind.z);
          float cover = smoothstep(edge, edge - 0.18, length(vAt));
          vec3 v = normalize(cameraPosition - vPos);
          float mirror = 0.04 + 0.6 * pow(1.0 - max(v.y, 0.0), 4.0);
          vec3 body = mix(vec3(0.05, 0.16, 0.07), vec3(0.008, 0.007, 0.006), vKind.x) * mix(1.0, 0.25, uNight);
          float glint = pow(max(dot(reflect(-v, vec3(0.0, 1.0, 0.0)), uSunDir), 0.0), 220.0);
          vec3 c = body + uHaze * mirror * 1.2 + uSunLight * glint * 0.4;
          float alpha = cover * vKind.y * mix(0.62, 0.86, vKind.x) * (1.0 - 0.4 * uWet);
          gl_FragColor = vec4(applyHaze(c, vPos), alpha);
        }`,
    }), MAX);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    this.mesh.userData.share = 'effects';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.kind.setUsage(THREE.DynamicDrawUsage);
  }

  /** `speed` of the car: drops from a moving car stay small, and a puddle gathers under one that stands. */
  add(x: number, y: number, z: number, oil: boolean, speed: number) {
    const k = this.next++ % MAX;
    this.mesh.setMatrixAt(k, this.m.makeTranslation(x, y, z));
    this.kind.setXYZ(k, oil ? 1 : 0, this.clock.value, 0.06 + Math.random() * 0.07 + 0.12 / (1 + speed));
    this.mesh.count = Math.min(MAX, this.next);
    this.mesh.visible = true;
    this.mesh.instanceMatrix.needsUpdate = this.kind.needsUpdate = true;
  }

  update(dt: number) {
    this.clock.value += dt;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
