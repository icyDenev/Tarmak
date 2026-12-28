import * as THREE from 'three';
import type { WallHit } from '../world/collision';
import { BREACH_GLSL, breachUniforms } from './breach';
import { cityMaterial } from './cityMaterial';

const COUNT = 60;

/** Broken plaster, or smashed shop windows, left on walls that were driven into. */
export class WallScars {
  readonly mesh: THREE.InstancedMesh;
  private head = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private c = new THREE.Color();

  constructor() {
    const mat = cityMaterial(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 }), {
      key: 'scar',
      uniforms: breachUniforms,
      snow: '0.0',
      vertexPars: 'varying vec4 vScar;',
      // The instance colour carries a seed and whether it is a shop window.
      vertexMain: 'vScar = vec4(uv * 2.0 - 1.0, instanceColor.rg); vColor.rgb = vec3(1.0);',
      fragmentPars: `varying vec4 vScar; float sDeep; ${BREACH_GLSL}`,
      color: /* glsl */ `
        if (uHoles > 0 && breached(vCityPos)) discard;
        vec2 p = vScar.xy;
        float r = length(p), a = atan(p.y, p.x);
        vec4 n = texture2D(uNoise, p * 0.23 + vScar.z);
        vec4 f = texture2D(uNoise, p * 0.9 + vScar.z * 3.0);
        float edge = r + (n.g - 0.5) * 0.9 + (f.r - 0.5) * 0.25;
        float hole = smoothstep(0.42, 0.36, edge);
        sDeep = smoothstep(0.30, 0.12, edge);
        // Courses of brick show where the render has come away.
        vec2 b = vec2(p.x * 5.0 + 0.5 * mod(floor(p.y * 11.0), 2.0), p.y * 11.0);
        float mortar = max(step(0.88, fract(b.x)), step(0.8, fract(b.y)));
        vec3 brick = mix(vec3(0.30, 0.13, 0.085) * (0.7 + 0.6 * f.g), vec3(0.33, 0.31, 0.28), mortar);
        vec3 c = mix(vec3(0.36, 0.34, 0.31), brick, smoothstep(0.36, 0.28, edge)) * mix(1.0, 0.3, sDeep);
        float ray = abs(fract(a * 1.75 + sin(r * 9.0 + vScar.z * 40.0) * 0.12) - 0.5) * r;
        float crack = smoothstep(0.02, 0.006, ray) * smoothstep(1.0, 0.45, r + (n.r - 0.5) * 0.5);
        if (vScar.w > 0.5) {
          // Safety glass: pale rays and rings around a jagged hole.
          float web = max(crack, smoothstep(0.03, 0.008, abs(fract(r * 4.5 + n.g * 0.6) - 0.5) * 0.2) * smoothstep(0.95, 0.3, r));
          hole = smoothstep(0.33, 0.31, r + (abs(fract(a * 1.75 + vScar.z) - 0.5) - 0.25) * 0.34);
          diffuseColor = vec4(mix(vec3(0.62, 0.68, 0.68), vec3(0.012), hole), max(hole * 0.94, web * 0.55 + smoothstep(0.75, 0.2, r) * 0.12));
        } else diffuseColor = vec4(mix(vec3(0.03), c, hole), max(hole, crack * 0.8));
        if (diffuseColor.a < 0.02) discard;`,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, COUNT);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  add(x: number, y: number, z: number, { nx, nz, left, right, shop }: WallHit, speed: number) {
    // Keep the whole mark on this wall, away from its corners.
    const room = Math.min(3.4, 0.9 + speed * 0.13, left + right);
    if (room < 0.5) return;
    const i = this.head;
    this.head = (this.head + 1) % COUNT;
    const s = room;
    const slide = Math.max(0, s / 2 - left) - Math.max(0, s / 2 - right);
    x += nz * slide;
    z -= nx * slide;
    this.m.compose(new THREE.Vector3(x + nx * 0.03, y + Math.min(1.0, s * 0.36), z + nz * 0.03), this.q.setFromAxisAngle(UP, Math.atan2(nx, nz)), new THREE.Vector3(s, s * 0.8, 1));
    this.mesh.setMatrixAt(i, this.m);
    this.mesh.setColorAt(i, this.c.setRGB(Math.random(), shop ? 1 : 0, 0));
    this.mesh.count = Math.max(this.mesh.count, i + 1);
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
const UP = new THREE.Vector3(0, 1, 0);
