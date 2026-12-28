import * as THREE from 'three';
import { groundAt } from '../world/terrain';
import { type Hole, MAX_HOLES } from '../world/collision';
import { GOODS_H, GOODS_W } from '../world/facade/goods';
import { pictureOf } from '../world/facade/interiors';
import type { FacadeSet } from '../world/facade/textures';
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
/** Rooms are this deep and high; the furniture stands just beyond where a car gets stuck. */
const ROOM_DEPTH = 3, ROOM_HEIGHT = 3.1, FURNITURE_AT = 2.05;
/** Kinds of face: the broken edge, then the parts of the room. */
const [EDGE, BACK, SIDE, FLOOR, CEILING, FURNITURE, STEP] = [0, 1, 2, 3, 4, 5, 6];
/** Homes have boards on the floor, everything else tiles or concrete. */
const LAST_HOME = pictureOf('bedroom');

/** What shows through the holes: the broken edge of the wall and the room behind it. */
export class Breaches {
  readonly mesh: THREE.InstancedMesh;
  private is: THREE.InstancedBufferAttribute;
  private room: THREE.InstancedBufferAttribute;
  private fit: THREE.InstancedBufferAttribute;

  constructor(tex: FacadeSet) {
    // aHole: x angle around the hole, y 0 at the wall's face and 1 at its back, z the kind of face.
    const v: number[] = [], tag: number[] = [];
    const quad = (p: number[][], t: number[][]) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        v.push(...p[i]);
        tag.push(...t[i]);
      }
    };
    for (let i = 0; i < RING; i++) {
      const a = (i / RING) * Math.PI * 2 - Math.PI, b = ((i + 1) / RING) * Math.PI * 2 - Math.PI;
      quad([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], [[a, 0, EDGE], [b, 0, EDGE], [b, 1, EDGE], [a, 1, EDGE]]);
    }
    // The room: a box open towards the street. x runs from its left side to its right one, y from floor to ceiling.
    const face = (kind: number, p: number[][]) => quad(p, p.map(() => [0, 0, kind]));
    const d = -ROOM_DEPTH, f = -FURNITURE_AT;
    face(BACK, [[0, 0, d], [1, 0, d], [1, 1, d], [0, 1, d]]);
    face(SIDE, [[0, 0, 0], [0, 0, d], [0, 1, d], [0, 1, 0]]);
    face(SIDE, [[1, 0, d], [1, 0, 0], [1, 1, 0], [1, 1, d]]);
    face(FLOOR, [[0, 0, 0], [1, 0, 0], [1, 0, d], [0, 0, d]]);
    face(CEILING, [[0, 1, d], [1, 1, d], [1, 1, 0], [0, 1, 0]]);
    face(FURNITURE, [[0, 0, f], [1, 0, f], [1, 1, f], [0, 1, f]]);
    // The edge of the floor, down to the street.
    face(STEP, [[0, -0.25, -0.02], [1, -0.25, -0.02], [1, 0, -0.02], [0, 0, -0.02]]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.setAttribute('aHole', new THREE.Float32BufferAttribute(tag, 3));
    const per = () => new THREE.InstancedBufferAttribute(new Float32Array(MAX_HOLES * 4), 4);
    g.setAttribute('iHole', (this.is = per()));
    g.setAttribute('iRoom', (this.room = per()));
    g.setAttribute('iFit', (this.fit = per()));
    this.mesh = new THREE.InstancedMesh(g, cityMaterial(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.95 }), {
      key: 'breach', snow: '0.0',
      uniforms: { uGoods: { value: tex.goods }, uRooms: { value: tex.rooms } },
      // iHole: half width, height, seed (negative for shops), height of the floor.
      // iRoom: distance to the left and right side walls, picture, place on the picture at the hole's middle.
      // iFit: metres of picture per metre of wall, light by day, light by night.
      vertexPars: /* glsl */ `
        attribute vec3 aHole; attribute vec4 iHole; attribute vec4 iRoom; attribute vec4 iFit;
        varying vec3 vIn; flat varying float vKind; flat varying vec3 vEye; flat varying vec4 vHole; flat varying vec4 vRoom; flat varying vec4 vFit;
        ${EDGE_GLSL}`,
      vertexMain: /* glsl */ `
        vKind = aHole.z; vHole = iHole; vRoom = iRoom; vFit = iFit;
        vEye = (cameraPosition - instanceMatrix[3].xyz) * mat3(instanceMatrix);
        if (aHole.z < 0.5) {
          float e = holeEdge(aHole.x, iHole.z) * (1.0 + 0.10 * aHole.y * sin(aHole.x * 17.0));
          transformed = vec3(cos(aHole.x) * e * iHole.x, iHole.y * 0.38 + sin(aHole.x) * e * iHole.y * 0.62, -aHole.y * (iHole.z < 0.0 ? 0.05 : 0.30));
        } else transformed = vec3(mix(-iRoom.x, iRoom.y, position.x), position.y * ${ROOM_HEIGHT.toFixed(2)} + iHole.w, position.z - 0.04);
        vIn = transformed;`,
      fragmentPars: /* glsl */ `
        precision highp sampler2DArray;
        uniform sampler2DArray uGoods, uRooms;
        varying vec3 vIn; flat varying float vKind; flat varying vec3 vEye; flat varying vec4 vHole; flat varying vec4 vRoom; flat varying vec4 vFit;
        ${EDGE_GLSL}
        vec4 roomPicture(vec2 at, float front, vec2 gx, vec2 gy) {
          vec2 size = vec2(${GOODS_W.toFixed(1)}, ${GOODS_H.toFixed(1)});
          float n = (vRoom.z < 0.0 ? -1.0 - vRoom.z : vRoom.z) * 2.0 + front;
          return vRoom.z < 0.0 ? textureGrad(uRooms, vec3(at / size, n), gx / size, gy / size) : textureGrad(uGoods, vec3(at / size, n), gx / size, gy / size);
        }
        /** A room may reach further than its building. Only what lies in line with the hole can be seen of it. */
        bool outOfSight() {
          if (vEye.z <= 0.0) return vEye.z < ${(-ROOM_DEPTH).toFixed(1)} || vEye.x < -vRoom.x || vEye.x > vRoom.y || vEye.y > vHole.w + ${ROOM_HEIGHT.toFixed(2)};
          if (vKind < 0.5) return false;
          vec2 p = mix(vEye.xy, vIn.xy, vEye.z / (vEye.z - vIn.z));
          p = (p - vec2(0.0, vHole.y * 0.38)) / vec2(vHole.x, vHole.y * 0.62);
          return length(p) > holeEdge(atan(p.y, p.x), vHole.z) * 1.04;
        }`,
      color: /* glsl */ `
        // Taken before anything is discarded, while neighbouring pixels are still there.
        vec2 at = vec2(vRoom.w + vIn.x * vFit.x, vIn.y - vHole.w);
        vec2 gx = dFdx(at), gy = dFdy(at);
        if (outOfSight()) discard;
        vec4 n = texture2D(uNoise, vIn.xy * 0.4 + vHole.z);
        if (vKind < 0.5) {
          vec2 b = vec2(vIn.x * 4.0 + 0.5 * mod(floor(vIn.y / 0.075), 2.0) + vIn.z * 4.0, vIn.y / 0.075);
          float mortar = max(step(0.93, fract(b.x)), step(0.84, fract(b.y)));
          diffuseColor.rgb = vHole.z < 0.0 ? vec3(0.2, 0.28, 0.27) : mix(vec3(0.32, 0.14, 0.09) * (0.65 + 0.7 * n.g), vec3(0.36, 0.34, 0.31), mortar);
          // Plaster still sticks to the outer lip.
          if (vHole.z > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.59, 0.53), smoothstep(-0.045, -0.02, vIn.z));
        } else {
          float deep = clamp(-vIn.z / ${ROOM_DEPTH.toFixed(1)}, 0.0, 1.0);
          vec3 c;
          if (vKind < 1.5) c = roomPicture(at, 0.0, gx, gy).rgb;
          else if (vKind < 2.5) c = roomPicture(vec2(0.1, 2.9), 0.0, vec2(0.2, 0.0), vec2(0.0, 0.2)).rgb * 0.8;
          else if (vKind < 3.5) {
            vec2 q = vec2(vIn.x, vIn.z);
            c = vRoom.z < 0.0 && vRoom.z > ${(LAST_HOME - 0.5).toFixed(1)} ? vec3(0.27, 0.17, 0.10) * (0.8 + 0.4 * fract(floor(q.x * 8.0) * 0.618)) * (0.75 + 0.25 * step(0.05, fract(q.x * 8.0)))
              : vec3(0.34, 0.31, 0.27) * (0.8 + 0.2 * step(0.03, min(fract(q.x / 0.6), fract(q.y / 0.6))));
          } else if (vKind < 4.5) c = vec3(0.62) + (vRoom.z < 0.0 ? 0.0 : 1.6) * step(abs(fract(vIn.x / 1.6) - 0.5), 0.12) * step(abs(vIn.z + 1.5), 1.0);
          else if (vKind > 5.5) c = vec3(0.22, 0.21, 0.19);
          else {
            vec4 d = roomPicture(at, 1.0, gx, gy);
            if (d.a < 0.5) discard;
            c = d.rgb / d.a;
          }
          // Dust and shadow gather on the floor and in the corners.
          diffuseColor.rgb = c * (0.85 + 0.25 * n.g) * mix(1.0, 0.72, deep) * (0.7 + 0.3 * smoothstep(0.0, 0.5, at.y + step(2.5, vKind) * 0.3));
        }`,
      emissive: /* glsl */ `
        if (vKind > 0.5) {
          totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(1.0), vec3(1.0, 0.86, 0.66), uNight) * mix(vFit.y, vFit.z, uNight);
          diffuseColor.rgb *= 0.35;
        }`,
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
      // The floor lies on the highest ground of the room, so that no slope comes up through it.
      let floor = y;
      for (const out of [0, -1, -2, -3]) for (const o of [-1, 0, 1]) floor = Math.max(floor, groundAt(h.x + h.nx * out + h.nz * h.half * o, h.z + h.nz * out - h.nx * h.half * o));
      const r = h.room ?? { picture: pictureOf('workshop'), left: h.half + 0.2, right: h.half + 0.2, at: 0, scale: 1, closed: false };
      // Open shops have their lights on; in houses somebody is in every other room.
      const lit = h.shop ? (r.closed ? 0.07 : 0.47) : h.seed < 0.5 ? 0.34 : 0.03;
      this.is.setXYZW(i, h.half, h.height, seed, Math.min(floor - y, 0.6) + 0.03);
      this.room.setXYZW(i, r.left, r.right, r.picture, r.at);
      this.fit.setXYZW(i, r.scale, h.shop ? 0.3 : 0.17, lit, 0);
    });
    if (!changed) return;
    this.mesh.count = breachUniforms.uHoles.value = holes.length;
    this.mesh.instanceMatrix.needsUpdate = this.is.needsUpdate = this.room.needsUpdate = this.fit.needsUpdate = true;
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
