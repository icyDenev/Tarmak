import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import { DISSOLVE_GLSL } from '../engine/instancing';
import type { CityMap } from './osmLoader';
import { paint } from './surfaces';

/** The tops of a wood as one surface, for trees that are too far away to be drawn one by one. */
export interface CanopyArrays {
  position: Float32Array;
  normal: Float32Array;
  /** Height above the ground, and 1 for conifers. */
  aTop: Float32Array;
  index: Uint32Array;
}

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export function buildCanopy(map: CityMap, step: number): CanopyArrays | null {
  const { woods } = map.scenery!;
  if (!woods.length) return null;
  const [x0, z0, x1] = map.box;
  // One point beyond the tile on every side, so that neighbours meet.
  const n = Math.round((x1 - x0) / step) + 1;
  const kind = new Uint8Array(n * n);
  for (const w of woods) paint(w.rings, x0, z0, step, n, n, (k) => (kind[k] = 1 + w.kind));
  const grid = map.terrain.grid;
  const top = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = x0 + i * step, z = z0 + j * step;
      if (!kind[k]) continue;
      if (map.graph.clearance(x, z, 9) < 5 || map.terrain.decks?.covers(x, z, 4)) kind[k] = 0;
      else top[k] = 5.2 + 3.4 * hash(Math.round(x), Math.round(z)) + (kind[k] > 1 ? 1.5 : 0);
    }
  const position: number[] = [], aTop: number[] = [], index: number[] = [];
  const ids = new Int32Array(n * n).fill(-1);
  const at = (i: number, j: number) => {
    const k = j * n + i;
    if (ids[k] < 0) {
      ids[k] = position.length / 3;
      const inner = i > 0 && j > 0 && i < n - 1 && j < n - 1 ? step * 0.35 : 0;
      const x = x0 + i * step, z = z0 + j * step;
      const px = x + (hash(x, z + 7) - 0.5) * inner, pz = z + (hash(x + 3, z) - 0.5) * inner;
      position.push(px, grid.at(px, pz) + top[k] - (top[k] ? 0 : 0.6), pz);
      aTop.push(top[k], kind[k] > 1 ? 1 : 0);
    }
    return ids[k];
  };
  for (let j = 0; j + 1 < n; j++)
    for (let i = 0; i + 1 < n; i++) {
      const k = j * n + i;
      if (!kind[k] && !kind[k + 1] && !kind[k + n] && !kind[k + n + 1]) continue;
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
      index.push(a, c, d, a, d, b);
    }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return { position: g.getAttribute('position').array as Float32Array, normal: g.getAttribute('normal').array as Float32Array, aTop: new Float32Array(aTop), index: new Uint32Array(index) };
}

/** Between these distances from the camera the single trees give way to the surface. */
export const canopyUniforms = { uWood: { value: new THREE.Vector2(70, 100) } };

export const canopyMaterial = () => cityMaterial(new THREE.MeshStandardMaterial({ roughness: 0.95 }), {
  key: 'canopy',
  uniforms: canopyUniforms,
  vertexPars: 'attribute vec2 aTop; uniform vec2 uWood; varying vec2 vTop;',
  // Out of the way below the ground where nothing of it shows, and in its place well before anything does.
  vertexMain: /* glsl */ `
    if (distance(position.xz, cameraPosition.xz) < uWood.x * 0.5) transformed.y -= aTop.x + 1.0;
    vTop = aTop;`,
  fragmentPars: `uniform vec2 uWood; varying vec2 vTop; vec4 crowns; ${DISSOLVE_GLSL}`,
  color: /* glsl */ `
    if (dissolved(vec2(0.0, smoothstep(uWood.x, uWood.y, distance(vCityPos.xz, cameraPosition.xz))))) discard;
    crowns = texture2D(uNoise, vCityPos.xz / 31.0);
    vec4 leaves = texture2D(uNoise, vCityPos.xz / 9.0 + vCityPos.y * 0.05);
    vec3 green = mix(mix(vec3(0.070, 0.098, 0.034), vec3(0.125, 0.150, 0.055), crowns.g), vec3(0.032, 0.058, 0.030), vTop.y);
    diffuseColor.rgb = green * (0.45 + 1.1 * leaves.a) * (0.45 + 0.55 * smoothstep(0.0, 5.0, vTop.x));`,
  normal: /* glsl */ `
    vec2 lump = (vec2(crowns.a, texture2D(uNoise, vCityPos.zx / 23.0).a) - 0.5) * 1.5 + (vec2(leaves.g, leaves.b) - 0.5) * 0.8;
    normal = normalize(normal + (viewMatrix * vec4(lump.x, 0.35, lump.y, 0.0)).xyz);`,
});

export function canopyMesh(a: CanopyArrays, material: THREE.Material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 3));
  g.setAttribute('aTop', new THREE.BufferAttribute(a.aTop, 2));
  g.setIndex(new THREE.BufferAttribute(a.index, 1));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, material);
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  return m;
}
