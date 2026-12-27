import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import { makeFlakeNormal } from '../world/textures';
import { SURF } from './carBuilder';
import { PARTS, ZONES } from './carFormat';

let flakes: THREE.Texture | null = null;

export interface CarUniforms {
  [k: string]: THREE.IUniform;
  /** Pose of every panel, relative to the body. */
  uPart: { value: THREE.Matrix4[] };
  uPaint: { value: THREE.Color };
  uAccent: { value: THREE.Color };
  uZone: { value: Float32Array };
  uCrack: { value: THREE.Vector3[] };
  /** x headlights, y tail lights. */
  uLamps: { value: THREE.Vector2 };
  /** 0..1, how much of the shell is missing, letting daylight into what was hidden. */
  uOpen: { value: number };
  /** 1 when there is no cabin to look into, so the windows are kept dark. */
  uDark: { value: number };
}

export function carUniforms(): CarUniforms {
  return {
    uPart: { value: PARTS.map(() => new THREE.Matrix4()) },
    uPaint: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
    uZone: { value: new Float32Array(ZONES.length) },
    uCrack: { value: ZONES.map(() => new THREE.Vector3()) },
    uLamps: { value: new THREE.Vector2() },
    uOpen: { value: 0 },
    uDark: { value: 0 },
  };
}

const VERT_PARS = /* glsl */ `
  attribute vec4 aInfo;
  uniform mat4 uPart[${PARTS.length}];
`;
const MOVE = /* glsl */ `mat4 panel = uPart[int(aInfo.x + 0.5)];`;
const FRAG_PARS = /* glsl */ `
  varying vec3 vObj;
  varying float vAo;
  flat varying ivec2 vSurf;
  uniform float uZone[${ZONES.length}];
  uniform vec3 uCrack[${ZONES.length}];
  float hash1(float n) { return fract(sin(n * 91.345) * 47453.545); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.545); }
`;

/**
 * One material for everything solid on a car. The surface code picks colour and finish, which keeps
 * the car to a single draw call however many panels are hanging off it.
 */
export function makeCarMaterial(u: CarUniforms): THREE.MeshPhysicalMaterial {
  flakes ??= makeFlakeNormal();
  return cityMaterial(new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.25 }), {
    key: 'car-solid',
    uniforms: { ...u, uFlakes: { value: flakes } },
    vertexPars: `${VERT_PARS} attribute float aWear; varying vec3 vObj; varying float vAo; varying float vWear; flat varying ivec2 vSurf;`,
    beginNormal: `#include <beginnormal_vertex>\n${MOVE}\nobjectNormal = mat3(panel) * objectNormal;`,
    vertexMain: `vObj = position; vAo = aInfo.w / 255.0; vWear = aWear / 255.0; vSurf = ivec2(aInfo.yz + 0.5); transformed = (panel * vec4(transformed, 1.0)).xyz;`,
    fragmentPars: /* glsl */ `
      ${FRAG_PARS}
      varying float vWear;
      uniform sampler2D uFlakes;
      uniform vec3 uPaint, uAccent;
      uniform vec2 uLamps;
      uniform float uOpen;
      float cRough, cMetal, cCoat, cAo, cFlake;
      bool is(int k) { return vSurf.x == k; }`,
    color: /* glsl */ `
      cRough = 0.5; cMetal = 0.0; cCoat = 0.0; cAo = mix(vAo, max(vAo, 0.55), uOpen); cFlake = 0.0;
      vec3 cc = mix(vec3(0.012), vec3(0.03), uOpen);
      bool painted = is(${SURF.paint}) || is(${SURF.paint2});
      if (painted) { cc = is(${SURF.paint}) ? uPaint : vec3(0.03); cRough = 0.34; cMetal = 0.55; cCoat = 1.0; cFlake = 1.0; }
      else if (is(${SURF.carbon})) {
        // Twill weave, faded out before it can shimmer.
        vec2 w = (abs(vObj.x) > 0.95 ? vObj.zy : vObj.xz) * 130.0;
        float twill = step(0.5, fract((floor(w.x) + floor(w.y)) * 0.25)) ;
        float show = clamp(1.0 - length(fwidth(w)) * 1.2, 0.0, 1.0);
        cc = vec3(0.016) * mix(1.0, 0.45 + 1.1 * twill, show); cRough = 0.4; cMetal = 0.2; cCoat = 1.0;
      }
      else if (is(${SURF.dark})) { cc = mix(vec3(0.018), vec3(0.05, 0.052, 0.055), uOpen); cRough = 0.7; cMetal = 0.4; }
      else if (is(${SURF.cabin})) { cc = vec3(0.02, 0.02, 0.022); cRough = 0.55; }
      else if (is(${SURF.accent})) { cc = uAccent; cRough = 0.5; }
      else if (is(${SURF.metal})) { cc = vec3(0.62, 0.64, 0.66); cRough = 0.2; cMetal = 1.0; }
      else if (is(${SURF.rim})) { cc = vec3(0.09, 0.095, 0.1); cRough = 0.26; cMetal = 0.85; cCoat = 0.6; }
      else if (is(${SURF.disc})) {
        float r = length(vObj.yz);
        cc = vec3(0.42) * (0.82 + 0.18 * sin(r * 900.0)); cRough = 0.36; cMetal = 0.95;
        float a = atan(vObj.y, vObj.z) * 24.0 / 6.2832 + r * 9.0;
        cc *= 1.0 - 0.8 * smoothstep(0.24, 0.16, length(vec2((fract(a) - 0.5) * r * 0.26 / 0.02, fract(r * 34.0) - 0.5) * vec2(0.5, 1.0))) * step(0.1, r);
      }
      else if (is(${SURF.caliper})) { cc = vec3(0.52, 0.012, 0.016); cRough = 0.35; cCoat = 0.7; }
      else if (is(${SURF.mirror})) { cc = vec3(0.85); cRough = 0.02; cMetal = 1.0; }
      else if (is(${SURF.white})) { cc = vec3(0.68, 0.68, 0.65); }
      else if (is(${SURF.head})) { cc = vec3(0.75, 0.8, 0.85); cRough = 0.08; cMetal = 0.2; cCoat = 1.0; }
      else if (is(${SURF.tail})) { cc = vec3(0.2, 0.004, 0.006); cRough = 0.12; cCoat = 1.0; }
      else if (is(${SURF.signal})) { cc = vec3(0.45, 0.1, 0.008); cRough = 0.12; cCoat = 1.0; }
      else if (is(${SURF.tyre})) {
        cc = vec3(0.011); cRough = 0.88;
        float r = length(vObj.yz), a = atan(vObj.y, vObj.z);
        // Tread blocks across the running surface, moulded rings on the wall.
        float groove = step(0.8, fract(abs(vObj.x) * 26.0)) + step(0.72, fract(a * 11.5 + abs(vObj.x) * 7.0)) * step(0.045, abs(vObj.x));
        float run = smoothstep(0.93, 0.96, r / 0.39) * step(abs(vObj.x), 0.125);
        cc *= 1.0 - 0.75 * clamp(groove, 0.0, 1.0) * run;
        cc *= 1.0 + 0.5 * (1.0 - run) * step(0.8, fract(r * 70.0));
      }
      if (!gl_FrontFacing && (painted || is(${SURF.carbon}))) { cc = uPaint * 0.12 + 0.035; cRough = 0.65; cMetal = 0.2; cCoat = 0.0; cFlake = 0.0; }
      // Dead lamps show a dark, jagged hole.
      if ((is(${SURF.head}) || is(${SURF.tail})) && uZone[vSurf.y] > 0.5) { cc *= 0.12 + 0.5 * step(0.62, hash2(floor(vObj.xy * 45.0))); cRough = 0.7; cCoat = 0.0; }
      if ((painted || is(${SURF.carbon})) && vWear > 0.02) {
        // Paint flakes off along the creases: primer first, then bare metal, with scratches around.
        float grain = texture2D(uNoise, vObj.zy * 7.7 + vObj.x * 3.1).g * 0.45 + texture2D(uNoise, vObj.xz * 21.0 + vObj.y * 15.0).g * 0.55;
        float lost = vWear * 0.6 + grain - 0.55;
        float scratch = step(0.86, texture2D(uNoise, vec2(vObj.y * 7.0 + vObj.x * 0.4, vObj.z * 0.22)).b + vWear * 0.28);
        float primer = smoothstep(0.44, 0.47, lost), bare = smoothstep(0.62, 0.66, lost);
        cc = mix(cc, vec3(0.2, 0.19, 0.18), max(primer, scratch * 0.6));
        cc = mix(cc, vec3(0.42, 0.41, 0.4), bare);
        cMetal = mix(cMetal, bare, max(primer, bare)); cRough = mix(cRough, 0.5, primer);
        cCoat *= 1.0 - max(primer, scratch * 0.7);
        cFlake *= 1.0 - primer;
      }
      diffuseColor.rgb = cc;`,
    roughness: 'roughnessFactor = cRough;',
    metalness: 'metalnessFactor = cMetal;',
    // Flakes tilt only the base coat; the clearcoat above stays mirror-smooth.
    normal: 'if (cFlake > 0.0) normal = normalize(normal + (texture2D(uFlakes, vObj.xz * 9.0 + vObj.y * 7.0).xyz * 2.0 - 1.0) * vec3(0.10, 0.10, 0.0) * cFlake * clamp(6.0 / length(vViewPosition), 0.0, 1.0));',
    physical: 'material.clearcoat *= cCoat;',
    occlusion: 'cAo',
    emissive: /* glsl */ `
      float whole = 1.0 - step(0.5, uZone[vSurf.y]);
      if (is(${SURF.head})) totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * uLamps.x * whole;
      else if (is(${SURF.tail})) totalEmissiveRadiance += vec3(1.0, 0.012, 0.006) * uLamps.y * whole;
      else if (vSurf.y == ${ZONES.indexOf('screen')} && uNight > 0.2) totalEmissiveRadiance += vec3(0.05, 0.16, 0.24) * step(0.55, hash2(floor(vObj.xy * vec2(60.0, 90.0))));`,
  });
}

/** Windows. Toughened side glass falls out in crumbs; the laminated windscreen turns into a white web. */
export function makeGlassMaterial(u: CarUniforms): THREE.MeshPhysicalMaterial {
  return cityMaterial(new THREE.MeshPhysicalMaterial({ color: '#04070a', roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, envMapIntensity: 1.5 }), {
    key: 'car-glass',
    uniforms: u,
    vertexPars: `${VERT_PARS} varying vec3 vObj; varying float vAo; flat varying ivec2 vSurf;`,
    beginNormal: `#include <beginnormal_vertex>\n${MOVE}\nobjectNormal = mat3(panel) * objectNormal;`,
    vertexMain: `vObj = position; vAo = aInfo.w / 255.0; vSurf = ivec2(aInfo.yz + 0.5); transformed = (panel * vec4(transformed, 1.0)).xyz;`,
    fragmentPars: /* glsl */ `
      ${FRAG_PARS}
      uniform float uDark;
      float gWeb;
      // Cracks run out from the blow and are joined by rings.
      float web(vec3 p, vec3 c) {
        vec3 o = p - c;
        // Screens slope back, so height and length together measure the distance along the glass.
        vec2 d = vSurf.y == 1 ? vec2(o.x, (o.z - o.y) * 0.85) : vSurf.y == 6 ? vec2(o.x, (o.z + o.y) * 0.85) : vec2(o.z, o.y);
        float r = length(d), a = atan(d.y, d.x) / 6.2832 + 0.5;
        float n = r > 0.32 ? 26.0 : 13.0;
        float k = a * n + (hash1(floor(a * n)) - 0.5) * 0.5 * sin(r * 21.0);
        float px = fwidth(r) + 0.0015;
        float spoke = smoothstep(px * 1.6, 0.0, abs(fract(k) - 0.5) * 6.2832 * r / n);
        float ringR = r * 13.0 + hash1(floor(a * n) + 7.0) * 0.8;
        float ring = smoothstep(px * 18.0, 0.0, abs(fract(ringR) - 0.5)) * step(hash2(vec2(floor(a * n), floor(ringR))), 0.62);
        return clamp((spoke + ring * 0.8) * smoothstep(0.95, 0.15, r) + smoothstep(0.1, 0.02, r) * 0.8, 0.0, 1.0);
      }`,
    color: /* glsl */ `
      float state = uZone[vSurf.y];
      if (state > 1.5) discard;
      gWeb = state > 0.5 ? web(vObj, uCrack[vSurf.y]) : 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.68, 0.7), gWeb);
      float facing = abs(dot(normalize(vViewPosition), normalize(vNormal)));
      diffuseColor.a = max(mix(mix(0.88, 0.42, uDark < 0.5 ? 1.0 : 0.0), 0.96, pow(1.0 - facing, 3.0)), gWeb * 0.9);`,
    roughness: 'roughnessFactor = mix(0.03, 0.6, gWeb);',
    physical: 'material.clearcoat *= 1.0 - gWeb;',
  });
}

/** Shadow of a car whose panels have moved. */
export function makeCarDepth(u: CarUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uPart = u.uPart;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${MOVE}\ntransformed = (panel * vec4(transformed, 1.0)).xyz;`);
  };
  m.customProgramCacheKey = () => 'car-depth';
  return m;
}
