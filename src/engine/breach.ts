import * as THREE from 'three';
import { groundAt } from '../world/terrain';
import { type Hole, MAX_HOLES } from '../world/collision';
import { cityMaterial } from './cityMaterial';

/** Holes in the walls, shared by every material that has to leave them open. */
export const breachUniforms = {
  /** xyz a point at the foot of the hole's middle, w half its width. */
  uHoleAt: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4(0, -999, 0, 1)) },
  /** xy outward normal (x, z), z height, w seed, negative for a shop window. */
  uHoleIs: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4(1, 0, 1, 0)) },
  uHoles: { value: 0 },
};

/** Ragged outline, shared by the hole in the wall and the broken edge around it. */
const EDGE_GLSL = /* glsl */ `
  float holeEdge(float a, float seed) {
    float s = abs(seed) * 6.283;
    // Brickwork breaks in steps, glass in long points.
    float k = seed < 0.0 ? 0.55 : 1.0;
    return 0.84 + k * (0.07 * sin(a * 3.0 + s) + 0.05 * sin(a * 7.0 + s * 2.3) + 0.06 * (step(0.0, sin(a * 11.0 + s * 3.1)) - 0.5));
  }`;
export const BREACH_GLSL = /* glsl */ `
  uniform vec4 uHoleAt[${MAX_HOLES}];
  uniform vec4 uHoleIs[${MAX_HOLES}];
  uniform int uHoles;
  ${EDGE_GLSL}
  /** True inside a hole that a car has made in a wall. */
  bool breached(vec3 p) {
    for (int i = 0; i < ${MAX_HOLES}; i++) {
      if (i >= uHoles) break;
      vec3 d = p - uHoleAt[i].xyz;
      vec4 h = uHoleIs[i];
      if (abs(dot(d.xz, h.xy)) > 0.35) continue;
      vec2 q = vec2(dot(d.xz, vec2(h.y, -h.x)) / uHoleAt[i].w, (d.y - h.z * 0.38) / (h.z * 0.62));
      if (dot(q, q) < 1.2 && length(q) < holeEdge(atan(q.y, q.x), h.w)) return true;
    }
    return false;
  }`;

const RING = 40;
/** What shows through the holes: the broken edge of the wall and the room behind it. */
export class Breaches {
  readonly mesh: THREE.InstancedMesh;
  private is: THREE.InstancedBufferAttribute;

  constructor() {
    // aHole.x angle around the hole; y 0 at the wall's face and 1 at its back; z 0 edge, 1 room.
    const v: number[] = [], tag: number[] = [];
    const quad = (p: number[][], t: number[][]) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        v.push(...p[i]);
        tag.push(...t[i]);
      }
    };
    for (let i = 0; i < RING; i++) {
      const a = (i / RING) * Math.PI * 2 - Math.PI, b = ((i + 1) / RING) * Math.PI * 2 - Math.PI;
      quad([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], [[a, 0, 0], [b, 0, 0], [b, 1, 0], [a, 1, 0]]);
    }
    // The room: five sides of a box, open towards the street.
    const box = (p: number[][]) => quad(p, p.map(() => [0, 0, 1]));
    const [w, h, d] = [1.25, 1.35, 1];
    box([[-w, 0, -d], [w, 0, -d], [w, h, -d], [-w, h, -d]]);
    box([[-w, 0, 0], [-w, 0, -d], [-w, h, -d], [-w, h, 0]]);
    box([[w, 0, -d], [w, 0, 0], [w, h, 0], [w, h, -d]]);
    box([[-w, 0, 0], [w, 0, 0], [w, 0, -d], [-w, 0, -d]]);
    box([[-w, h, -d], [w, h, -d], [w, h, 0], [-w, h, 0]]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.setAttribute('aHole', new THREE.Float32BufferAttribute(tag, 3));
    this.is = new THREE.InstancedBufferAttribute(new Float32Array(MAX_HOLES * 4), 4);
    g.setAttribute('iHole', this.is);
    this.mesh = new THREE.InstancedMesh(g, cityMaterial(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.95 }), {
      key: 'breach', snow: '0.0',
      // iHole: half width, height, seed (negative for shops), depth of the room.
      vertexPars: `attribute vec3 aHole; attribute vec4 iHole; varying vec3 vIn; flat varying vec2 vKind; ${EDGE_GLSL}`,
      vertexMain: /* glsl */ `
        vKind = vec2(aHole.z, iHole.z);
        if (aHole.z < 0.5) {
          float e = holeEdge(aHole.x, iHole.z) * (1.0 + 0.10 * aHole.y * sin(aHole.x * 17.0));
          transformed = vec3(cos(aHole.x) * e * iHole.x, iHole.y * 0.38 + sin(aHole.x) * e * iHole.y * 0.62, -aHole.y * (iHole.z < 0.0 ? 0.05 : 0.30));
        } else transformed = vec3(position.x * iHole.x, position.y * iHole.y + 0.02, position.z * iHole.w - 0.04);
        vIn = transformed;`,
      fragmentPars: 'varying vec3 vIn; flat varying vec2 vKind;',
      color: /* glsl */ `
        vec4 n = texture2D(uNoise, vIn.xy * 0.4 + vKind.y);
        if (vKind.x < 0.5) {
          vec2 b = vec2(vIn.x * 4.0 + 0.5 * mod(floor(vIn.y / 0.075), 2.0) + vIn.z * 4.0, vIn.y / 0.075);
          float mortar = max(step(0.93, fract(b.x)), step(0.84, fract(b.y)));
          diffuseColor.rgb = vKind.y < 0.0 ? vec3(0.2, 0.28, 0.27) : mix(vec3(0.32, 0.14, 0.09) * (0.65 + 0.7 * n.g), vec3(0.36, 0.34, 0.31), mortar);
          // Plaster still sticks to the outer lip.
          if (vKind.y > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.59, 0.53), smoothstep(-0.045, -0.02, vIn.z));
        } else {
          float deep = clamp(-vIn.z / 2.6, 0.0, 1.0);
          vec3 wall = vKind.y < 0.0 ? vec3(0.46, 0.43, 0.38) : vec3(0.34, 0.31, 0.27);
          wall *= 0.75 + 0.4 * n.g;
          if (vIn.y < 0.06) wall = vec3(0.16, 0.12, 0.09) * (0.7 + 0.5 * step(0.08, fract(vIn.x * 6.0)));
          else if (vKind.y < 0.0 && vIn.y < 1.9) {
            // Shelves with goods along the walls of a shop.
            float row = fract(vIn.y / 0.42), at = floor((vIn.x + vIn.z * 0.9) * 7.0);
            float item = fract(sin(at * 12.99 + floor(vIn.y / 0.42) * 78.2) * 43758.5);
            wall = row < 0.09 ? vec3(0.2, 0.14, 0.1) : row < 0.25 + 0.55 * item ? mix(vec3(0.34, 0.31, 0.27), 0.1 + 0.36 * (0.5 + 0.5 * cos(6.283 * (item * 5.0 + vec3(0.0, 0.33, 0.67)))), 0.4) * (0.5 + 0.8 * fract(item * 17.0)) : vec3(0.05);
          }
          diffuseColor.rgb = wall * mix(0.75, 0.22, deep);
        }`,
      // Lights in the shop are still on.
      emissive: 'if (vKind.x > 0.5 && vKind.y < 0.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.66) * (0.35 + 0.5 * uNight);',
      normal: 'normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); if (dot(normal, vViewPosition) < 0.0) normal = -normal;',
    }), MAX_HOLES);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    breachUniforms.uHoles.value = 0;
  }

  update(holes: readonly Hole[]) {
    let changed = false;
    holes.forEach((h, i) => {
      if (!h.fresh) return;
      h.fresh = false;
      changed = true;
      const y = groundAt(h.x + h.nx * 0.2, h.z + h.nz * 0.2);
      const seed = (0.05 + h.seed * 0.95) * (h.shop ? -1 : 1);
      breachUniforms.uHoleAt.value[i].set(h.x, y, h.z, h.half);
      breachUniforms.uHoleIs.value[i].set(h.nx, h.nz, h.height, seed);
      this.mesh.setMatrixAt(i, M.makeRotationY(Math.atan2(h.nx, h.nz)).setPosition(h.x, y, h.z));
      this.is.setXYZW(i, h.half, h.height, seed, h.limit + 0.5);
    });
    if (!changed) return;
    this.mesh.count = breachUniforms.uHoles.value = holes.length;
    this.mesh.instanceMatrix.needsUpdate = this.is.needsUpdate = true;
  }

  dispose() {
    breachUniforms.uHoles.value = 0;
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
const M = new THREE.Matrix4();
