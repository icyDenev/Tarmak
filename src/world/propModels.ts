import { MICRO, MICRO_SIZE } from './micro';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityMaterial } from '../engine/cityMaterial';
import { BREACH_GLSL, breachUniforms } from '../engine/breach';
import { BAND_GLSL, DISSOLVE_GLSL, REACH_GLSL } from '../engine/instancing';
import { movedDepth } from '../engine/sunShadow';
import { makeRng } from '../util';

/** Glow codes stored per vertex. `flood` is stone lit from below at night, `room` a window with people behind it, `stone` cut limestone, `gilt` a golden dome. */
export const GLOW = { none: 0, lamp: 1, red: 2, amber: 3, green: 4, hazard: 5, neon: 6, flood: 7, room: 8, stone: 9, gilt: 10 } as const;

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
 * `onWall` is for things fixed to a wall, which go when a car makes a hole there.
 */
export function makePropMaterial(onWall = false): THREE.MeshStandardMaterial {
  return cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }), {
    key: `prop-${onWall}`,
    uniforms: onWall ? breachUniforms : undefined,
    vertexPars: `attribute vec2 aGlow; attribute float iState, iReach; varying vec3 vGlow; varying float vShine; ${REACH_GLSL}`,
    // Distant lamps and signals brighten where they stand; everything else grows out of the ground.
    vertexMain: 'vGlow = vec3(aGlow, iState); vShine = 1.0; if (iReach < 0.0) vShine = reachFade(); else transformed *= reachFade();',
    fragmentPars: `varying vec3 vGlow; varying float vShine; float pRust; vec3 pTilt = vec3(0.0); ${onWall ? BREACH_GLSL : ''}`,
    // Weathered paint: streaks and scuffs everywhere, rust on bare metal, splashed dirt near the ground.
    color: /* glsl */ `
      ${onWall ? 'if (uHoles > 0 && breached(vCityPos)) discard;' : ''}
      pRust = 0.0;
      if ((vGlow.x < 0.5 || abs(vGlow.x - 7.0) < 0.5) && vGlow.y < 1.5) {
        vec2 around = vec2(dot(vCityPos.xz, vec2(1.9, 1.3)), vCityPos.y);
        vec4 streak = texture2D(uNoise, around * vec2(0.9, 0.13)), spot = texture2D(uNoise, around * 1.1);
        float low = smoothstep(1.1, 0.0, vCityAGL);
        diffuseColor.rgb *= 0.80 + 0.28 * streak.g + 0.10 * spot.b;
        pRust = vGlow.y * smoothstep(0.60, 0.78, spot.r * 0.55 + streak.b * 0.35 + low * 0.22);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.085, 0.035) * (0.6 + 0.8 * spot.g), pRust * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.175, 0.14), low * 0.42 * spot.g);
      } else if (vGlow.x > 8.5 && vGlow.x < 9.5) {
        // Courses of cut limestone, no two blocks quite alike, darkened where rain runs and soot stays.
        vec3 face = normalize(cross(dFdx(vCityPos), dFdy(vCityPos)));
        float along = abs(face.y) > 0.7 ? vCityPos.x : dot(vCityPos.xz, normalize(vec2(-face.z, face.x) + 1e-5));
        float row = floor(vCityPos.y / 0.46), v = fract(vCityPos.y / 0.46);
        float u = along / 0.95 + fract(row * 0.5) + 0.13 * sin(row * 7.1), id = fract(sin(dot(vec2(floor(u), row), vec2(12.99, 78.23))) * 437.5);
        float px = fwidth(vCityPos.y) + fwidth(along), near = clamp(1.0 - px * 9.0, 0.0, 1.0);
        vec2 joint = min(vec2(fract(u), v), 1.0 - vec2(fract(u), v)) * vec2(0.95, 0.46);
        float seam = 1.0 - smoothstep(0.004, 0.02 + px, min(joint.x, joint.y));
        vec4 broad = texture2D(uNoise, vec2(along, vCityPos.y * 0.25) / 7.0), fine = texture2D(uNoise, vec2(along, vCityPos.y) * 0.9);
        diffuseColor.rgb *= mix(1.0, 0.84 + 0.3 * id, 0.35 + 0.65 * near) * (0.74 + 0.4 * broad.g) * (0.9 + 0.2 * fine.a);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.92, 0.86, 0.78), broad.b * 0.6);
        diffuseColor.rgb *= 1.0 - 0.45 * seam * near;
        diffuseColor.rgb *= 1.0 - 0.45 * uWet * 0.6;
        pTilt = (vec3(0.0, 1.0, 0.0) * (v < 0.5 ? -1.0 : 1.0) * step(joint.y, joint.x)) * seam * near * 0.35 + (fine.rgb - 0.5) * 0.12 * near;
      }`,
    // Uneven paint, cast stone and rust; laid on from whichever side the surface faces most.
    normal: /* glsl */ `
      if (vGlow.x > 8.5 && vGlow.x < 9.5) normal = normalize(normal + (viewMatrix * vec4(pTilt, 0.0)).xyz);
      #if BUMPS > 0
      if (vGlow.x < 0.5 && vGlow.y < 1.5) {
        float near = smoothstep(30.0, 8.0, length(vViewPosition));
        vec3 wn = inverseTransformDirection(normal, viewMatrix), f = abs(wn);
        vec2 at = f.y > max(f.x, f.z) ? vCityPos.xz : f.x > f.z ? vCityPos.zy : vCityPos.xy;
        vec4 g = micro(at, mix(${MICRO.concrete}.0, ${MICRO.metal}.0, step(0.2, vGlow.y) * step(pRust, 0.3)), ${MICRO_SIZE.concrete.toFixed(2)});
        vec3 tilt = f.y > max(f.x, f.z) ? vec3(g.x, 0.0, g.y) : f.x > f.z ? vec3(0.0, g.y, g.x) : vec3(g.x, g.y, 0.0);
        normal = normalize((viewMatrix * vec4(normalize(wn + tilt * near), 0.0)).xyz);
      }
      #endif`,
    // A metal value of 2 stands for glass.
    roughness: 'roughnessFactor = mix(mix(roughnessFactor, 0.35, vGlow.y), 0.9, pRust); if (vGlow.x > 8.5) roughnessFactor = vGlow.x > 9.5 ? 0.36 : 0.9; roughnessFactor *= 1.0 - 0.35 * uWet;',
    metalness: 'metalnessFactor = vGlow.x > 9.5 ? 0.88 : vGlow.y > 1.5 ? 0.35 : vGlow.y * 0.8 * (1.0 - pRust);',
    emissive: /* glsl */ `
      if (vGlow.x > 0.5) {
        if (vGlow.x < 1.5) totalEmissiveRadiance += uLampColor * 7.0 * uNight * step(vGlow.z, 2.5);
        else if (vGlow.x < 4.5) {
          float on = step(abs(vGlow.x - 2.0 - vGlow.z), 0.1);
          vec3 c = vGlow.x < 2.5 ? vec3(1.0, 0.05, 0.03) : vGlow.x < 3.5 ? vec3(1.0, 0.5, 0.03) : vec3(0.05, 1.0, 0.45);
          totalEmissiveRadiance += c * on * 5.5;
        } else if (vGlow.x > 8.5) {
          // Floodlights at the foot of the walls.
          totalEmissiveRadiance += diffuseColor.rgb * (vGlow.x > 9.5 ? vec3(0.55, 0.52, 0.34) : vec3(1.0, 0.76, 0.42) * (0.14 + 0.95 * exp(-vCityAGL / 11.0))) * uNight;
        } else if (vGlow.x > 7.5) totalEmissiveRadiance += uLampColor * 0.75 * uNight;
        else if (vGlow.x > 6.5) totalEmissiveRadiance += diffuseColor.rgb * uLampColor * uNight * mix(0.34, 0.15, smoothstep(2.0, 70.0, vCityAGL));
        else if (vGlow.x > 5.5) totalEmissiveRadiance += diffuseColor.rgb * mix(0.5, 3.2, uNight);
        else totalEmissiveRadiance += vec3(1.0, 0.35, 0.04) * (0.4 + 2.6 * step(0.5, fract(uTime * 0.9 + vCityPos.x * 0.03)));
        totalEmissiveRadiance *= vShine;
      }`,
  });
}

/** Height of the light source above the road, and its distance from the pole towards the road (+x). */
export const LAMP_HEAD = { american: { y: 8.1, reach: 2.2 }, european: { y: 6.4, reach: 0.9 }, mast: { y: 9.15, reach: 2 } };

export function lampGeometry(american: boolean): THREE.BufferGeometry {
  if (american) {
    const arm = new THREE.CylinderGeometry(0.045, 0.06, 2.3, 6).rotateZ(-Math.PI / 2 + 0.12).translate(1.12, 8.12, 0);
    return mergeGeometries([
      part(cyl(0.2, 0.17, 0.5, 0, 0, 0), '#4b4f52', 0, 1), part(cyl(0.1, 0.065, 8, 0, 0.4, 0), '#6b7074', 0, 1), part(arm, '#6b7074', 0, 1),
      part(box(0.8, 0.13, 0.3, 2.3, 8.22, 0), '#5c6166', 0, 1), part(box(0.55, 0.05, 0.22, 2.32, 8.13, 0), '#fff2dc', GLOW.lamp),
    ]);
  }
  const parts = [part(cyl(0.27, 0.25, 0.07, 0, 0, 0, 12), '#4a4d4e', 0, 1), part(cyl(0.155, 0.12, 0.05, 0, 0.9, 0, 10), '#2d3335', 0, 1), part(cyl(0.085, 0.085, 0.05, 0, 3.4, 0, 10), '#2d3335', 0, 1),
    // Door to the wiring, and what people stick to a lamp post.
    part(box(0.13, 0.34, 0.03, 0, 0.5, 0.155), '#31383a', 0, 1), part(cyl(0.077, 0.075, 0.28, 0, 1.45, 0, 10), '#d9d5c8'), part(cyl(0.078, 0.077, 0.16, 0, 1.78, 0, 10), '#c9b13e'), part(cyl(0.073, 0.073, 0.2, 0, 2.05, 0, 10), '#e6e4dd'),
    part(cyl(0.2, 0.13, 0.9, 0, 0, 0, 10), '#23282a', 0, 1), part(cyl(0.075, 0.055, 5.6, 0, 0.9, 0), '#262b2e', 0, 1), part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 6.6, 0), '#262b2e', 0, 1)];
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

/** Where the pictures lie in the foliage texture: leaves, bark, needles. Shares of its width. */
const LEAF_U = [0, 0.5], BARK_U = [0.5, 0.75], NEEDLE_U = [0.75, 1];

/** A spray of leaves, a wrap of bark that joins up round the trunk, and a bough of needles. */
function leafTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d')!;
  const rng = makeRng(77);
  const leaf = (x: number, y: number, a: number, l: number, v: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    // Broad, pointed blade with a pale midrib and one half in shade.
    const warm = rng() < 0.12 ? 1.25 : 1;
    for (const [s, k] of [[-1, 1], [1, 0.8]]) {
      g.fillStyle = `rgb(${Math.min(255, v * k * warm)},${v * k},${v * k * 0.86})`;
      g.beginPath();
      g.moveTo(0, 0);
      g.bezierCurveTo(l * 0.15, s * l * 0.48, l * 0.7, s * l * 0.42, l, 0);
      g.fill();
    }
    g.strokeStyle = `rgba(255,255,225,0.35)`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(-l * 0.2, 0);
    g.lineTo(l * 0.92, 0);
    g.stroke();
    g.restore();
  };
  // Twigs fan out from the foot of the picture; leaves sit along them, the shaded ones first.
  const twigs = Array.from({ length: 15 }, (_, i) => ({ a: -Math.PI / 2 + ((i - 7) / 7) * 1.35 + (rng() - 0.5) * 0.15, l: 330 + rng() * 120 - Math.abs(i - 7) * 14 }));
  for (const pass of [0, 1, 2])
    for (const t of twigs) {
      const at = (k: number): [number, number] => [256 + Math.cos(t.a) * t.l * k, 492 + Math.sin(t.a) * t.l * k - 26 * Math.sin(k * 3)];
      if (!pass) {
        g.strokeStyle = '#6b6050';
        g.lineWidth = 5;
        g.beginPath();
        for (let k = 0; k <= 1; k += 0.1) g.lineTo(...at(k));
        g.stroke();
      }
      for (let k = 0.16; k < 1.02; k += 0.075) {
        const [x, y] = at(k + rng() * 0.05);
        const s = rng() < 0.5 ? -1 : 1;
        if (x > 26 && x < 486 && y > 26) leaf(x, y, t.a + s * (0.5 + rng() * 0.9), 34 + rng() * 20, [105, 160, 215][pass] + rng() * 35);
      }
    }
  // Bark: long furrows between ridges, wrapping from side to side.
  const [bx, bw] = [1024 * BARK_U[0], 1024 * (BARK_U[1] - BARK_U[0])];
  g.save();
  g.beginPath();
  g.rect(bx, 0, bw, 512);
  g.clip();
  g.fillStyle = '#a89c8a';
  g.fillRect(bx, 0, bw, 512);
  for (let i = 0; i < 420; i++) {
    const x = rng() * bw, y = rng() * 512 - 40, l = 30 + rng() * 90, w = 2 + rng() * 6;
    const dark = i % 3 > 0;
    g.strokeStyle = dark ? `rgba(38,30,24,${0.35 + rng() * 0.4})` : `rgba(226,214,194,${0.2 + rng() * 0.25})`;
    g.lineWidth = w;
    for (const o of [-bw, 0, bw]) {
      g.beginPath();
      g.moveTo(bx + x + o, y);
      g.bezierCurveTo(bx + x + o + 9, y + l * 0.3, bx + x + o - 9, y + l * 0.7, bx + x + o + 3, y + l);
      g.stroke();
    }
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${120 + rng() * 40},${135 + rng() * 30},96,0.22)`; // lichen
    g.beginPath();
    g.ellipse(bx + rng() * bw, rng() * 512, 6 + rng() * 16, 5 + rng() * 12, 0, 0, 7);
    g.fill();
  }
  g.restore();
  // Needles along a drooping bough, with side shoots.
  const nx = 1024 * NEEDLE_U[0] + 128;
  const shoot = (x: number, y: number, a: number, l: number, v: number) => {
    for (let k = 0; k < l; k += 2.5)
      for (const s of [-1, 1]) {
        const q = v + rng() * 60;
        g.strokeStyle = `rgb(${q * 0.95},${q},${q * 0.92})`;
        g.lineWidth = 2;
        const [px, py] = [x + Math.cos(a) * k, y + Math.sin(a) * k], b = a + s * (0.75 + rng() * 0.3), n = 15 * (1 - (k / l) * 0.5);
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(b) * n, py + Math.sin(b) * n);
        g.stroke();
      }
  };
  for (let k = 0; k < 13; k++) for (const s of [-1, 1]) shoot(nx, 496 - k * 34, -Math.PI / 2 + s * 0.95, 112 * (1 - k / 15), 110 + rng() * 50);
  shoot(nx, 505, -Math.PI / 2, 480, 150);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** GLSL that gives a tree the shape it has at this moment, for the tree and for its shadow. */
const GROWTH = /* glsl */ `
        // Trunk thickness of this one tree; higher up it blends into the branches.
        if (length(position.xz) < 0.45) transformed.xz *= mix(iState, 1.0, smoothstep(1.8, 4.5, position.y));
        float sway = sin(uTimeV * 1.3 + instanceMatrix[3].x * 0.7 + position.y) * 0.012 * max(position.y - 2.0, 0.0);
        transformed.xz += sway;`;

/** Its shadow is thrown by `userData.depth`, which every mesh made of it needs as `customDepthMaterial`. */
export function makeLeafMaterial(): THREE.MeshStandardMaterial {
  const mat = cityMaterial(new THREE.MeshStandardMaterial({ map: leafTexture(), vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.85 }), {
    key: 'leaf',
    vertexMain: /* glsl */ `
      #ifdef USE_INSTANCING
        ${GROWTH}
        vBand = reachBand();
        if (vBand.x >= vBand.y) transformed *= 0.0;
      #endif`,
    vertexPars: `uniform float uTimeV; attribute float iReach, iFrom, iState; varying vec2 vBand; ${BAND_GLSL}`,
    fragmentPars: `varying vec2 vBand; ${DISSOLVE_GLSL}`,
    color: `
      #ifdef USE_INSTANCING
        if (dissolved(vBand)) discard;
      #endif`,
    uniforms: leafTime,
    // Leaves scatter light: soften the terminator by pulling the normal upwards.
    normal: /* glsl */ `
      normal = normalize(normal * (gl_FrontFacing ? 1.0 : -1.0) + (viewMatrix * vec4(0.0, 0.5, 0.0, 0.0)).xyz);
      #if BUMPS > 0
      if (vMapUv.x > ${BARK_U[0].toFixed(4)} && vMapUv.x < ${BARK_U[1].toFixed(4)}) {
        // Furrows in the bark are the dark parts of its picture.
        float near = smoothstep(35.0, 10.0, length(vViewPosition));
        vec2 e = vec2(1.5 / 1024.0, 1.5 / 512.0);
        float h = textureLod(map, vMapUv, 0.0).g;
        vec2 g = vec2(textureLod(map, vMapUv + vec2(e.x, 0.0), 0.0).g - h, textureLod(map, vMapUv + vec2(0.0, e.y), 0.0).g - h) * near;
        vec3 round_ = normalize(cross((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, normal) + 0.0001);
        normal = normalize(normal - round_ * g.x * 0.8 - (viewMatrix * vec4(0.0, g.y, 0.0, 0.0)).xyz * 0.4);
      }
      #endif`,
  });
  const depth = movedDepth({ key: 'leaf', uniforms: leafTime, pars: 'uniform float uTimeV; attribute float iState;', main: `#ifdef USE_INSTANCING\n${GROWTH}\n#endif` }, { map: mat.map, alphaTest: mat.alphaTest, side: THREE.DoubleSide });
  mat.userData.depth = depth;
  mat.addEventListener('dispose', () => depth.dispose());
  return mat;
}
export const leafTime = { uTimeV: { value: 0 } };

/** An opaque spot of the foliage texture, for parts that need no picture. */
export const PLAIN_UV = [0.6, 0.5];
/** Round timber with bark: radii at the foot and the top, length, and its place. */
function timber(r0: number, r1: number, len: number, color: string, seg = 8, rows = 1) {
  const geo = new THREE.CylinderGeometry(r1, r0, len, seg, rows, true).translate(0, len / 2, 0).toNonIndexed();
  const uv = geo.getAttribute('uv');
  const span = BARK_U[1] - BARK_U[0];
  for (let i = 0; i < uv.count; i++) uv.setXY(i, BARK_U[0] + 0.003 + uv.getX(i) * (span - 0.006), uv.getY(i) * Math.min(1, len / 3.2));
  const c = new THREE.Color(color);
  const n = uv.count;
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
  return geo;
}
/** Picture on a card, its foot at the origin and its tip up; `shade` gives the brightness of each corner. */
function card(w: number, h: number, u: number[], color: THREE.Color) {
  const g = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0).toNonIndexed();
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, u[0] + 0.004 + uv.getX(i) * (u[1] - u[0] - 0.008));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(uv.count * 3).map((_, i) => color.toArray()[i % 3]), 3));
  return g;
}
const UP = new THREE.Vector3(0, 1, 0);
const aim = (g: THREE.BufferGeometry, d: THREE.Vector3, from: THREE.Vector3, spin = 0) => g.rotateY(spin).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize())).translate(from.x, from.y, from.z);

/** Trees stand upright on the y axis, one geometry per kind, so that they can be cut through when hit. */
export function treeGeometry(kind: 'palm' | 'boulevard' | 'street' | 'conifer' | 'bush'): THREE.BufferGeometry {
  const rng = makeRng(kind.length);
  if (kind === 'bush') return bushGeometry(rng);
  if (kind === 'palm') return palmGeometry();
  if (kind === 'conifer') {
    // Whorls of drooping boughs, shorter towards the top.
    const parts = [timber(0.21, 0.05, 9, '#8f7d6b', 8)];
    const tiers = 9;
    for (let i = 0; i < tiers; i++) {
      const y = 1.7 + i * 0.92, len = 2.5 * (1 - i / (tiers + 1.2)), n = i > 6 ? 5 : 7;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + i * 0.7 + rng() * 0.3, droop = -0.12 - 0.3 * (1 - i / tiers) + (i > 6 ? 0.5 : 0);
        const col = new THREE.Color('#3f6141').multiplyScalar(0.62 + (i / tiers) * 0.5 + rng() * 0.15);
        const d = new THREE.Vector3(Math.cos(a), droop, Math.sin(a));
        parts.push(aim(card(len * 0.8, len, NEEDLE_U, col), d, new THREE.Vector3(0, y, 0), a + Math.PI / 2));
      }
    }
    for (const s of [0, Math.PI / 2]) parts.push(card(0.9, 1.5, NEEDLE_U, new THREE.Color('#52794f')).rotateY(s).translate(0, 8.9, 0));
    return mergeGeometries(parts.map(upright));
  }
  const tall = kind === 'boulevard';
  const bark = tall ? '#a0917e' : '#94836f';
  const bole = tall ? 2.7 : 2.1;
  // The foot flares into the roots; the stem carries on into the crown.
  const parts = [timber(0.3, 0.19, 0.45, bark, 9), timber(0.19, 0.145, bole, bark, 9).translate(0, 0.4, 0), timber(0.145, 0.05, tall ? 3.2 : 2.1, bark, 7).translate(0, bole + 0.36, 0)];
  const cy = tall ? 5.9 : 4.3;
  const [rx, ry] = tall ? [2.6, 2.7] : [1.95, 1.9];
  const green = new THREE.Color(tall ? '#5d8034' : '#6c8f3f');
  const mid = new THREE.Vector3(0, cy, 0);
  const sprays = (from: THREE.Vector3, d: THREE.Vector3, size: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const dir = d.clone().add(new THREE.Vector3(rng() - 0.5, rng() - 0.35, rng() - 0.5).multiplyScalar(0.9)).normalize();
      // Light reaches the top and the outside of the crown; the inside is dim.
      const tip = from.clone().addScaledVector(dir, size * 0.7).sub(mid);
      const out = Math.min(1, Math.hypot(tip.x / rx, tip.y / ry, tip.z / rx));
      const col = green.clone().multiplyScalar((0.34 + 0.6 * out) * (0.86 + 0.24 * (tip.y / ry)) * (0.88 + rng() * 0.24));
      parts.push(aim(card(size, size, LEAF_U, col), dir, from, rng() * 6.28));
    }
  };
  const limbs = tall ? 7 : 6;
  for (let i = 0; i < limbs; i++) {
    const a = i * 2.39996, steep = 0.45 + (i / limbs) * 0.9;
    const d = new THREE.Vector3(Math.cos(a), steep, Math.sin(a)).normalize();
    const foot = new THREE.Vector3(0, bole + (i / limbs) * (tall ? 1.9 : 1.2), 0);
    const len = (tall ? 2.3 : 1.7) * (1 - (i / limbs) * 0.25);
    parts.push(aim(timber(0.085, 0.03, len, bark, 5), d, foot));
    for (const t of [0.45, 0.75, 1]) sprays(foot.clone().addScaledVector(d, len * t), d, tall ? 1.9 : 1.5, 2);
  }
  // Fill the rest of the crown evenly.
  const fill = tall ? 20 : 16;
  for (let i = 0; i < fill; i++) {
    const y = 1 - (i / (fill - 1)) * 1.7, a = i * 2.39996 + 0.5, r = Math.sqrt(Math.max(0, 1 - y * y));
    const d = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    sprays(new THREE.Vector3(d.x * rx * 0.45, cy + d.y * ry * 0.45, d.z * rx * 0.45), d, tall ? 1.8 : 1.4, 1);
  }
  const merged = mergeGeometries(parts.map(upright));
  // Leaves are lit as one rounded crown, not card by card.
  const [pos, nor, uv] = ['position', 'normal', 'uv'].map((n) => merged.getAttribute(n));
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    if (uv.getX(i) > LEAF_U[1]) continue;
    v.set(pos.getX(i), (pos.getY(i) - cy) * 0.9, pos.getZ(i)).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  return merged;
}
/** `far` gives it straighter leaves and a trunk of fewer pieces. */
function palmGeometry(far = false): THREE.BufferGeometry {
  const rng = makeRng('palm'.length), joints = far ? 2 : 6, steps = far ? 2 : 5;
  // The last fifth of a leaf has no width and is left out far away.
  const step = far ? 0.39 : 1 / steps;
  const parts: THREE.BufferGeometry[] = [];
  let px = 0;
  for (let i = 0; i < joints; i++) {
    const x = 0.5 * ((i + 1) / joints) ** 2, h = 8.4 / joints;
    parts.push(timber(0.175 - (i * 0.048) / joints, 0.15 - (i * 0.048) / joints, h + 0.02, i % 2 ? '#b3a48c' : '#a39179', far ? 3 : 8).translate(0, -h / 2 - 0.01, 0).rotateZ(-(x - px) / h).translate((x + px) / 2, h * (i + 0.5), 0));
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
    for (let s = 0; s < steps; s++)
      for (const side of [1, -1]) {
        const [A, B, C, D] = [at(s * step, 0), at((s + 1) * step, 0), at((s + 1) * step, side), at(s * step, side)];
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
  g.setAttribute('uv', new THREE.Float32BufferAttribute(verts.flatMap((_, i) => (i % 3 === 0 ? PLAIN_UV : [])), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return mergeGeometries([...parts.map(upright), g]);
}
/** Cards of leaves that a tree has far away: one for so many of the full shape, and how much wider and longer each is. */
const THIN = { street: [3, 1.42, 1.42], boulevard: [3, 1.42, 1.42], conifer: [2, 1.9, 1.02] } as const;
/**
 * The same tree with a fifth to a half of the triangles, for places so far away that no single spray of leaves can be told apart.
 * Made from the full shape, so that the crown keeps its outline, light and colours when one takes over from the other.
 */
export function simpleTree(kind: 'palm' | 'boulevard' | 'street' | 'conifer'): THREE.BufferGeometry {
  if (kind === 'palm') return palmGeometry(true);
  const full = treeGeometry(kind);
  const [every, wide, long] = THIN[kind];
  const names = ['position', 'normal', 'uv', 'color'];
  const old = names.map((k) => full.getAttribute(k));
  const [pos, , uv] = old;
  const isBark = (i: number) => uv.getX(i) >= BARK_U[0] && uv.getX(i) <= BARK_U[1];
  const tops: number[] = [];
  for (let i = 0; i < pos.count; ) {
    if (isBark(i)) i += 3;
    else {
      tops.push(i);
      i += 6;
    }
  }
  const height = kind === 'conifer' ? 9 : kind === 'boulevard' ? 6.2 : 4.5;
  const stem = timber(kind === 'conifer' ? 0.21 : 0.22, kind === 'conifer' ? 0.05 : 0.08, height, kind === 'conifer' ? '#8f7d6b' : kind === 'boulevard' ? '#a0917e' : '#94836f', 3);
  const picked = tops.filter((_, n) => n % every === 0);
  const crown = new THREE.BufferGeometry();
  const v = [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector3()), mid = new THREE.Vector3(), across = new THREE.Vector3(), along = new THREE.Vector3();
  names.forEach((name, a) => {
    const from = old[a], size = from.itemSize;
    const to = new Float32Array(picked.length * 6 * size);
    picked.forEach((first, n) => {
      for (let i = 0; i < 6 * size; i++) to[n * 6 * size + i] = from.array[first * size + i];
      if (name !== 'position') return;
      // Corners of a card in the order of PlaneGeometry: top left, bottom left, top right, bottom left, bottom right, top right.
      v.forEach((p, i) => p.fromBufferAttribute(from as THREE.BufferAttribute, first + i));
      across.subVectors(v[4], v[1]).multiplyScalar((wide - 1) / 2);
      along.subVectors(v[0], v[1]).multiplyScalar((long - 1) / 2);
      // A larger card moves in towards the trunk, so that the crown gets no wider.
      mid.addVectors(v[1], v[2]).multiplyScalar(0.5);
      const cy = kind === 'boulevard' ? 5.9 : 4.3, pull = kind === 'conifer' ? 0 : kind === 'boulevard' ? 0.1 : 0.03;
      mid.set(-mid.x * pull, (cy - mid.y) * pull, -mid.z * pull);
      v.forEach((p, i) => {
        p.addScaledVector(across, i === 2 || i > 3 ? 1 : -1).addScaledVector(along, i === 0 || i === 2 || i === 5 ? 1 : -1).add(mid);
        p.toArray(to, (n * 6 + i) * 3);
      });
    });
    crown.setAttribute(name, new THREE.BufferAttribute(to, size));
  });
  return mergeGeometries([stem, crown]);
}
/** A shrub as wide as it is high, about 1.2 m: sprays of leaves that start near the ground. */
function bushGeometry(rng: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [], green = new THREE.Color('#55753a');
  for (let i = 0; i < 15; i++) {
    const a = i * 2.39996, out = Math.sqrt((i + 0.5) / 15);
    const d = new THREE.Vector3(Math.cos(a) * out * 1.25, 0.35 + (1 - out) * 1.1, Math.sin(a) * out * 1.25).normalize();
    const c = green.clone().multiplyScalar(0.62 + 0.3 * d.y + rng() * 0.2);
    parts.push(aim(card(0.95, 0.95 + rng() * 0.2, LEAF_U, c), d, new THREE.Vector3(Math.cos(a) * out * 0.35, 0.02, Math.sin(a) * out * 0.35), rng() * 6.28));
  }
  const g = mergeGeometries(parts.map(upright)), p = g.getAttribute('position'), n = g.getAttribute('normal'), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i) * 0.9, p.getZ(i)).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}
const upright = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);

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
