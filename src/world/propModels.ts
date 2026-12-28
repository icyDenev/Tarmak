import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityMaterial } from '../engine/cityMaterial';
import { REACH_GLSL } from '../engine/instancing';
import { makeRng } from '../util';

/** Glow codes stored per vertex. */
export const GLOW = { none: 0, lamp: 1, red: 2, amber: 3, green: 4, hazard: 5 } as const;

/** Give a primitive the attributes every prop shares, so primitives can be merged. */
export function part(g: THREE.BufferGeometry, color: string, glow: number = 0, metal = 0): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const gl = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    gl[i * 2] = glow;
    gl[i * 2 + 1] = metal;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(gl, 2));
  return geo;
}
export const cyl = (r0: number, r1: number, h: number, x: number, y: number, z: number, seg = 8) => new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z);
export const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/**
 * Shared prop material. `aGlow.x` selects lamps and signals, and the per-instance `iState` says which
 * signal lamp is lit (0 red, 1 amber, 2 green).
 */
export function makePropMaterial(): THREE.MeshStandardMaterial {
  return cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }), {
    key: 'prop',
    vertexPars: `attribute vec2 aGlow; attribute float iState, iReach; varying vec3 vGlow; varying float vShine; ${REACH_GLSL}`,
    // Distant lamps and signals brighten where they stand; everything else grows out of the ground.
    vertexMain: 'vGlow = vec3(aGlow, iState); vShine = 1.0; if (iReach < 0.0) vShine = reachFade(); else transformed *= reachFade();',
    fragmentPars: 'varying vec3 vGlow; varying float vShine;',
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.35, vGlow.y); roughnessFactor *= 1.0 - 0.35 * uWet;',
    metalness: 'metalnessFactor = vGlow.y * 0.8;',
    emissive: /* glsl */ `
      if (vGlow.x > 0.5) {
        if (vGlow.x < 1.5) totalEmissiveRadiance += uLampColor * 7.0 * uNight * step(vGlow.z, 2.5);
        else if (vGlow.x < 4.5) {
          float on = step(abs(vGlow.x - 2.0 - vGlow.z), 0.1);
          vec3 c = vGlow.x < 2.5 ? vec3(1.0, 0.05, 0.03) : vGlow.x < 3.5 ? vec3(1.0, 0.5, 0.03) : vec3(0.05, 1.0, 0.45);
          totalEmissiveRadiance += c * on * 5.5;
        } else totalEmissiveRadiance += vec3(1.0, 0.35, 0.04) * (0.4 + 2.6 * step(0.5, fract(uTime * 0.9 + vCityPos.x * 0.03)));
        totalEmissiveRadiance *= vShine;
      }`,
  });
}

/** Height of the light source above the road, and its distance from the pole towards the road (+x). */
export const LAMP_HEAD = { american: { y: 8.1, reach: 2.2 }, european: { y: 6.4, reach: 0.9 } };

export function lampGeometry(american: boolean): THREE.BufferGeometry {
  if (american) {
    const arm = new THREE.CylinderGeometry(0.045, 0.06, 2.3, 6).rotateZ(-Math.PI / 2 + 0.12).translate(1.12, 8.12, 0);
    return mergeGeometries([
      part(cyl(0.2, 0.17, 0.5, 0, 0, 0), '#4b4f52', 0, 1), part(cyl(0.1, 0.065, 8, 0, 0.4, 0), '#6b7074', 0, 1), part(arm, '#6b7074', 0, 1),
      part(box(0.8, 0.13, 0.3, 2.3, 8.22, 0), '#5c6166', 0, 1), part(box(0.55, 0.05, 0.22, 2.32, 8.13, 0), '#fff2dc', GLOW.lamp),
    ]);
  }
  const parts = [part(cyl(0.2, 0.13, 0.9, 0, 0, 0, 10), '#23282a', 0, 1), part(cyl(0.075, 0.055, 5.6, 0, 0.9, 0), '#262b2e', 0, 1), part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 6.6, 0), '#262b2e', 0, 1)];
  for (const s of [1, -1]) {
    parts.push(part(new THREE.CylinderGeometry(0.028, 0.035, 0.95, 5).rotateZ((-Math.PI / 2) * s * 0.86).translate(0.45 * s, 6.42, 0), '#262b2e', 0, 1));
    parts.push(part(new THREE.CylinderGeometry(0.06, 0.2, 0.13, 10).translate(0.9 * s, 6.72, 0), '#1f2426', 0, 1));
    parts.push(part(new THREE.SphereGeometry(0.17, 10, 8).scale(1, 1.15, 1).translate(0.9 * s, 6.5, 0), '#fff0d8', GLOW.lamp));
  }
  return mergeGeometries(parts);
}

function signalHead(x: number, y: number, z: number): THREE.BufferGeometry[] {
  const out = [part(box(0.34, 1.0, 0.26, x, y, z), '#1a1b1c'), part(box(0.5, 1.16, 0.03, x, y, z + 0.1), '#111112')];
  [GLOW.red, GLOW.amber, GLOW.green].forEach((g, i) => {
    out.push(part(new THREE.CircleGeometry(0.115, 12).rotateY(Math.PI).translate(x, y + 0.31 - i * 0.31, z - 0.135), '#201c18', g));
    out.push(part(box(0.27, 0.02, 0.2, x, y + 0.44 - i * 0.31, z - 0.22), '#111112'));
  });
  return out;
}
/** Traffic signal at the right-hand kerb. Heads face local -z, towards arriving cars; the arm reaches over the road along +x. */
export function signalGeometry(american: boolean): THREE.BufferGeometry {
  if (american)
    return mergeGeometries([
      part(cyl(0.13, 0.09, 6.2, 0, 0, 0), '#b08a1c', 0, 0.4), part(new THREE.CylinderGeometry(0.05, 0.07, 5.4, 6).rotateZ(Math.PI / 2).translate(2.7, 5.9, 0), '#b08a1c', 0, 0.4),
      ...signalHead(5.0, 5.3, 0), ...signalHead(2.6, 5.3, 0), ...signalHead(0.35, 3.0, 0),
    ]);
  return mergeGeometries([part(cyl(0.09, 0.07, 3.4, 0, 0, 0), '#3b4043', 0, 1), ...signalHead(0, 2.9, -0.2)]);
}

/** Leaf-cluster sprite with an opaque patch in the corner that solid parts (trunks) use. */
function leafTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const rng = makeRng(77);
  for (let i = 0; i < 620; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 104;
    g.save();
    g.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r * 0.92);
    g.rotate(rng() * 6.28);
    const v = 130 + rng() * 125;
    g.fillStyle = `rgb(${v},${v},${v * 0.9})`;
    g.beginPath();
    g.ellipse(0, 0, 12 + rng() * 5, 4.5 + rng() * 2.5, 0, 0, 6.29);
    g.fill();
    g.restore();
  }
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 14, 14);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export function makeLeafMaterial(): THREE.MeshStandardMaterial {
  const mat = cityMaterial(new THREE.MeshStandardMaterial({ map: leafTexture(), vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }), {
    key: 'leaf',
    vertexMain: /* glsl */ `
      #ifdef USE_INSTANCING
        // Trunk thickness of this one tree; higher up it blends into the branches.
        if (length(position.xz) < 0.45) transformed.xz *= mix(iState, 1.0, smoothstep(1.8, 4.5, position.y));
        float sway = sin(uTimeV * 1.3 + instanceMatrix[3].x * 0.7 + position.y) * 0.012 * max(position.y - 2.0, 0.0);
        transformed.xz += sway;
        transformed *= reachFade();
      #endif`,
    vertexPars: `uniform float uTimeV; attribute float iReach, iState; ${REACH_GLSL}`,
    uniforms: leafTime,
    // Leaves scatter light: soften the terminator by pulling the normal upwards.
    normal: 'normal = normalize(normal * (gl_FrontFacing ? 1.0 : -1.0) + (viewMatrix * vec4(0.0, 0.5, 0.0, 0.0)).xyz);',
  });
  return mat;
}
export const leafTime = { uTimeV: { value: 0 } };

function solid(g: THREE.BufferGeometry, color: string) {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.getAttribute('position').count;
  // The texture is flipped vertically on upload, so the canvas's top-left patch sits at v = 1.
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).map((_, i) => (i % 2 ? 0.98 : 0.02)), 2));
  const c = new THREE.Color(color);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
  return geo;
}

export function treeGeometry(kind: 'palm' | 'boulevard' | 'street' | 'conifer'): THREE.BufferGeometry {
  const rng = makeRng(kind.length);
  if (kind === 'palm') {
    const parts: THREE.BufferGeometry[] = [];
    let px = 0;
    for (let i = 0; i < 6; i++) {
      const x = 0.5 * ((i + 1) / 6) ** 2;
      parts.push(solid(new THREE.CylinderGeometry(0.15 - i * 0.008, 0.175 - i * 0.008, 1.42, 7, 1, true).rotateZ(-(x - px) / 1.4).translate((x + px) / 2, 0.7 + i * 1.4, 0), i % 2 ? '#8d7a62' : '#7c6a55'));
      px = x;
    }
    const verts: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    for (let f = 0; f < 17; f++) {
      const a = (f / 17) * Math.PI * 2 * 3 + rng() * 0.3;
      const lift = 0.95 - (f / 17) * 1.35;
      const len = 2.7 + rng() * 0.6;
      const at = (t: number, side: number) => {
        const out = Math.cos(lift * (1 - t * 0.5)) * len * t;
        const y = 8.45 + Math.sin(lift) * len * t - 1.9 * t * t;
        const w = Math.sin(Math.min(1, t * 1.15 + 0.12) * Math.PI) * 0.46 * side;
        return [0.5 + Math.cos(a) * out - Math.sin(a) * w, y - Math.abs(w) * 0.75, Math.sin(a) * out + Math.cos(a) * w];
      };
      const shade = new THREE.Color('#55792e').lerp(new THREE.Color('#8a8a3c'), f > 13 ? 0.7 : rng() * 0.3);
      for (let s = 0; s < 5; s++)
        for (const side of [1, -1]) {
          const [A, B, C, D] = [at(s / 5, 0), at((s + 1) / 5, 0), at((s + 1) / 5, side), at(s / 5, side)];
          verts.push(...A, ...B, ...C, ...A, ...C, ...D);
          for (let k = 0; k < 6; k++) {
            nor.push(Math.cos(a) * 0.3, 0.9, Math.sin(a) * 0.3);
            const e = k === 2 || k === 4 || k === 5 ? 0.75 : 1.1;
            col.push(shade.r * e, shade.g * e, shade.b * e);
          }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(verts.flatMap((_, i) => (i % 3 === 0 ? [0.02, 0.98] : [])), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return mergeGeometries([...parts, g]);
  }
  if (kind === 'conifer') {
    // Overlapping skirts of needles, narrowing upwards.
    const parts = [solid(new THREE.CylinderGeometry(0.08, 0.2, 2.2, 6, 1, true).translate(0, 1.1, 0), '#54473b')];
    const dark = new THREE.Color('#2f4a30');
    for (let i = 0; i < 6; i++) {
      const g = new THREE.ConeGeometry(2.1 - i * 0.31, 2.7, 9, 1, true).translate(0, 2.6 + i * 1.25, 0).toNonIndexed();
      const n = g.getAttribute('position').count;
      const pos = g.getAttribute('position');
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => dark.toArray()[k % 3] * (0.75 + ((pos.getY(Math.floor(k / 3)) - 2) / 9) * 0.7)), 3));
      parts.push(g);
    }
    return mergeGeometries(parts);
  }
  const tall = kind === 'boulevard';
  const parts = [solid(new THREE.CylinderGeometry(0.11, 0.19, tall ? 3.6 : 2.8, 7, 1, true).translate(0, tall ? 1.8 : 1.4, 0), '#5d5044')];
  const cy = tall ? 5.8 : 4.3;
  const [rx, ry] = tall ? [2.5, 2.7] : [1.9, 1.9];
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1;
    parts.push(solid(new THREE.CylinderGeometry(0.04, 0.09, 2.2, 5, 1, true).rotateZ(0.6).rotateY(a).translate(Math.cos(a) * -0.6, cy - ry * 0.55, Math.sin(a) * 0.6), '#5d5044'));
  }
  const cards = tall ? 26 : 18;
  const green = new THREE.Color(tall ? '#4d6b2c' : '#597a34');
  for (let i = 0; i < cards; i++) {
    // Even spread over a sphere, jittered.
    const y = 1 - (i / (cards - 1)) * 1.75;
    const a = i * 2.39996;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const d = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    const k = 0.62 + rng() * 0.25;
    const size = (tall ? 2.9 : 2.3) * (0.85 + rng() * 0.3);
    const g = new THREE.PlaneGeometry(size, size).toNonIndexed();
    g.rotateZ(rng() * 6.28).rotateX((rng() - 0.5) * 1.6).rotateY(rng() * 6.28);
    g.translate(d.x * rx * k, cy + d.y * ry * k, d.z * rx * k);
    const nrm = g.getAttribute('normal');
    const pos = g.getAttribute('position');
    const col: number[] = [];
    for (let v = 0; v < nrm.count; v++) {
      const n = new THREE.Vector3(pos.getX(v), (pos.getY(v) - cy) * 0.9, pos.getZ(v)).normalize();
      nrm.setXYZ(v, n.x, n.y, n.z);
      const s = 0.62 + 0.5 * (d.y * 0.5 + 0.5) + rng() * 0.1;
      col.push(green.r * s, green.g * s, green.b * s);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(g);
  }
  return mergeGeometries(parts);
}

export const smallProps = {
  /** Folding bistro chair. */
  chair: () => mergeGeometries([part(box(0.42, 0.04, 0.4, 0, 0.45, 0), '#2f6b45'), part(box(0.42, 0.2, 0.03, 0, 0.8, -0.2), '#2f6b45'), ...[-0.19, 0.19].flatMap((x) => [part(box(0.03, 0.92, 0.03, x, 0.46, -0.2), '#27583a', 0, 0.6), part(box(0.03, 0.45, 0.03, x, 0.22, 0.18), '#27583a', 0, 0.6)])]),
  /** Bowl fountain with falling water. */
  fountain: () => mergeGeometries([part(cyl(0.9, 0.6, 0.5, 0, 0, 0, 12), '#a08f86'), part(cyl(0.35, 0.25, 1.6, 0, 0.4, 0, 10), '#a08f86'), part(cyl(0.5, 1.7, 0.45, 0, 1.8, 0, 16), '#b09f95'), part(cyl(1.5, 1.5, 0.03, 0, 2.24, 0, 16), '#cfe4ea'), part(cyl(0.05, 0.14, 1.5, 0, 2.2, 0, 7), '#e6f2f5'), ...Array.from({ length: 10 }, (_, i) => part(new THREE.CylinderGeometry(0.05, 0.09, 1.9, 4).translate(Math.cos(i * 0.6283) * 1.72, 1.25, Math.sin(i * 0.6283) * 1.72), '#dbeaee'))]),
  /** A standing figure on a plinth. Deliberately nobody in particular. */
  statue: () => mergeGeometries([part(box(1.3, 0.3, 1.3, 0, 0.15, 0), '#8d8880'), part(box(0.95, 1.7, 0.95, 0, 1.1, 0), '#a39d93'), part(box(1.15, 0.16, 1.15, 0, 2.0, 0), '#8d8880'), part(cyl(0.3, 0.2, 0.95, 0, 2.05, 0, 8), '#3f4a3d', 0, 0.6), part(cyl(0.22, 0.27, 0.6, 0, 2.95, 0, 8), '#465243', 0, 0.6), part(new THREE.SphereGeometry(0.15, 8, 6).translate(0, 3.72, 0), '#465243', 0, 0.6), part(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6).rotateZ(0.5).translate(0.38, 3.2, 0), '#3f4a3d', 0, 0.6), part(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6).rotateZ(-0.25).translate(-0.33, 3.15, 0.05), '#3f4a3d', 0, 0.6)]),
  bollard: () => mergeGeometries([part(cyl(0.09, 0.08, 0.85, 0, 0, 0, 8), '#33383b', 0, 0.8), part(new THREE.SphereGeometry(0.095, 8, 6).translate(0, 0.87, 0), '#33383b', 0, 0.8), part(cyl(0.085, 0.085, 0.09, 0, 0.66, 0, 8), '#e9e6da')]),
  bin: () => mergeGeometries([part(cyl(0.24, 0.29, 0.86, 0, 0.06, 0, 10), '#2f4a3c'), part(cyl(0.31, 0.27, 0.1, 0, 0.92, 0, 10), '#1e2a24'), part(cyl(0.31, 0.31, 0.05, 0, 0.5, 0, 10), '#a9b0a8', 0, 1)]),
  hydrant: () => mergeGeometries([part(cyl(0.16, 0.14, 0.62, 0, 0, 0, 8), '#b3271e'), part(new THREE.SphereGeometry(0.15, 8, 5).translate(0, 0.64, 0), '#c9c4b8', 0, 0.8), part(new THREE.CylinderGeometry(0.06, 0.06, 0.46, 6).rotateZ(Math.PI / 2).translate(0, 0.44, 0), '#c9c4b8', 0, 0.8)]),
  bench: () => mergeGeometries([...[-0.16, 0, 0.16].map((z) => part(box(1.7, 0.05, 0.13, 0, 0.45, z), '#7d5636')), ...[0.62, 0.8].map((y) => part(box(1.7, 0.12, 0.045, 0, y, 0.27), '#7d5636')), part(box(0.07, 0.86, 0.5, 0.7, 0.43, 0.04), '#24282a', 0, 1), part(box(0.07, 0.86, 0.5, -0.7, 0.43, 0.04), '#24282a', 0, 1)]),
  barrier: () => mergeGeometries([part(box(3.2, 0.36, 0.62, 0, 0.18, 0), '#b9b6ae'), part(box(3.2, 0.62, 0.26, 0, 0.62, 0), '#c7c4bc'), ...[-1.2, -0.4, 0.4, 1.2].map((x) => part(box(0.38, 0.26, 0.28, x, 0.66, 0), '#d8571c')), part(box(0.18, 0.2, 0.18, -1.3, 1.04, 0), '#ffab3d', GLOW.hazard), part(box(0.18, 0.2, 0.18, 1.3, 1.04, 0), '#ffab3d', GLOW.hazard)]),
  railing: () => mergeGeometries([part(box(3.04, 0.2, 0.34, 0, 0.1, 0), '#a5a196'), part(box(3.04, 0.07, 0.08, 0, 1.02, 0), '#8f979b', 0, 1), part(box(3.04, 0.05, 0.05, 0, 0.62, 0), '#8f979b', 0, 1), ...[-1.5, 0].map((x) => part(box(0.07, 0.85, 0.07, x, 0.6, 0), '#8f979b', 0, 1))]),
  aircon: () => mergeGeometries([part(box(2.4, 1.3, 1.6, 0, 0.75, 0), '#a7aaab', 0, 0.3), part(cyl(0.55, 0.55, 0.12, -0.55, 1.4, 0, 12), '#3d4042'), part(cyl(0.55, 0.55, 0.12, 0.6, 1.4, 0, 12), '#3d4042'), part(box(0.5, 0.5, 3.0, 1.6, 0.35, 0.6), '#8f9293', 0, 0.3)]),
  tank: () => mergeGeometries([part(cyl(1.55, 1.5, 3.1, 0, 2.6, 0, 14), '#5d4433'), part(new THREE.ConeGeometry(1.75, 1.2, 14).translate(0, 6.3, 0), '#3f3730'), ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => part(box(0.16, 2.7, 0.16, x, 1.35, z), '#3a3632', 0, 0.4))]),
};
