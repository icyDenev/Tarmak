import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import { makeFlakeNormal } from '../world/textures';
import { carRayUniforms, RAY_MIRROR_GLSL, rayLights } from '../engine/rays';
import { SURF } from './carBuilder';
import { PARTS, ZONES } from './carFormat';
import { CRUMPLE_GLSL, gridTexture } from './crumple';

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
  /** Wet, dirt, snow, each 0..1, and the speed the wind drives drops back at. */
  uGrime: { value: THREE.Vector4 };
  /** Car space to world space, for bumps that are worked out on the car. */
  uToWorld: { value: THREE.Matrix4 };
  /** Deformation grid, the copies of it that torn-off panels follow, the box it spans, which copy each panel follows, and 1 once anything is bent. */
  uCrumple: { value: THREE.Data3DTexture };
  uTorn: { value: THREE.Data3DTexture };
  uCrumpleLo: { value: THREE.Vector3 };
  uCrumpleSpan: { value: THREE.Vector3 };
  uSlot: { value: Float32Array };
  uHurt: { value: number };
  /** Wheel centres: height, front, rear, and tyre radius. */
  uHubs: { value: THREE.Vector4 };
}

/** Stands in for the deformation grid of a car that cannot be damaged. */
let none: THREE.Data3DTexture | null = null;
function straight() {
  return (none ??= gridTexture(1));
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
    uGrime: { value: new THREE.Vector4() },
    uToWorld: { value: new THREE.Matrix4() },
    uCrumple: { value: straight() },
    uTorn: { value: straight() },
    uCrumpleLo: { value: new THREE.Vector3() },
    uCrumpleSpan: { value: new THREE.Vector3(1, 1, 1) },
    uSlot: { value: new Float32Array(PARTS.length) },
    uHurt: { value: 0 },
    uHubs: { value: new THREE.Vector4(0.36, 1.4, -1.4, 0.36) },
  };
}

const VERT_PARS = /* glsl */ `
  attribute vec4 aInfo;
  uniform mat4 uPart[${PARTS.length}];
  ${CRUMPLE_GLSL}
`;
/** Bend the metal, then swing the panel. Wheels are instanced and keep their shape. */
const BEND = /* glsl */ `
  int part = int(aInfo.x + 0.5);
  mat4 panel = uPart[part];
  vec4 bent = vec4(0.0);
  #ifndef USE_INSTANCING
    if (uHurt > 0.5) bent = crumple(position, uSlot[part]);
  #endif`;
const BEND_NORMAL = /* glsl */ `
  #include <beginnormal_vertex>
  ${BEND}
  #ifndef USE_INSTANCING
    if (dot(bent, bent) > 1e-6) {
      // Two short steps along the surface show how it has turned.
      vec3 t1 = normalize(abs(normal.y) < 0.9 ? cross(normal, vec3(0.0, 1.0, 0.0)) : cross(normal, vec3(1.0, 0.0, 0.0)));
      vec3 t2 = cross(normal, t1);
      vec3 b1 = t1 * 0.02 + crumple(position + t1 * 0.02, uSlot[part]).xyz - bent.xyz;
      vec3 b2 = t2 * 0.02 + crumple(position + t2 * 0.02, uSlot[part]).xyz - bent.xyz;
      vec3 turned = cross(b1, b2);
      objectNormal = dot(turned, turned) > 1e-12 ? normalize(turned) : normal;
      if (dot(objectNormal, normal) < -0.2) objectNormal = -objectNormal;
    }
  #endif
  objectNormal = mat3(panel) * objectNormal;`;
const MOVED = 'transformed = (panel * vec4(transformed + bent.xyz, 1.0)).xyz;';
const FRAG_PARS = /* glsl */ `
  varying vec3 vObj;
  varying float vAo;
  flat varying ivec2 vSurf;
  uniform float uZone[${ZONES.length}];
  uniform vec3 uCrack[${ZONES.length}];
  float hash1(float n) { return fract(sin(n * 91.345) * 47453.545); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.545); }
  uniform vec4 uGrime, uHubs;
  float gMud, gCrust;
  // Dirt sits low on the body, behind the wheels and across the tail, in streaks along the car.
  float grime(vec3 p) {
    float fine = texture2D(uNoise, vec2(p.z * 0.8 + p.x * 0.9, p.y * 1.7)).a;
    float broad = texture2D(uNoise, p.zy * vec2(0.31, 0.55) + p.x * 0.23).g;
    float low = smoothstep(1.0, 0.15, p.y);
    vec2 f = p.zy - vec2(uHubs.y, uHubs.x), r = p.zy - vec2(uHubs.z, uHubs.x);
    float arch = max(exp(-2.6 * max(length(f + vec2(0.25, 0.0)) - uHubs.w, 0.0)), exp(-2.6 * max(length(r + vec2(0.25, 0.0)) - uHubs.w, 0.0))) * smoothstep(0.45, 0.8, abs(p.x));
    float tail = smoothstep(uHubs.z - 0.3, uHubs.z - 0.9, p.z) * 0.55;
    float where = max(max(low * 0.8, arch), tail) + 0.12;
    return smoothstep(0.0, 0.75, uGrime.y * 1.6 * where - 0.3 * (1.0 - uGrime.y * 0.7) + (fine - 0.5) * 0.32 + (broad - 0.5) * 0.3) * smoothstep(0.0, 0.08, uGrime.y);
  }
  // Beads of water, as a tilt of the surface. Finished before they get small enough to shimmer.
  vec2 beads(vec2 p, float scale, float amount, float run) {
    vec2 q = p * scale + vec2(0.0, run);
    float seen = clamp(1.6 - length(fwidth(q)) * 2.2, 0.0, 1.0);
    if (seen <= 0.0) return vec2(0.0);
    vec2 c = floor(q), f = fract(q) - 0.5;
    float h = hash2(c);
    if (h > amount) return vec2(0.0);
    vec2 d = (f - (vec2(fract(h * 71.0), fract(h * 137.0)) - 0.5) * 0.45) / (0.16 + 0.24 * fract(h * 311.0));
    return d * step(dot(d, d), 1.0) * seen;
  }
  uniform mat4 uToWorld;
  varying vec3 vCarN;
  // Snow on what faces up. The warm bonnet stays thinner.
  float settled(vec3 p, vec3 n) {
    float lump = texture2D(uNoise, p.xz * 0.45 + 0.3).g - 0.5 + (texture2D(uNoise, p.xz * 1.9).a - 0.5) * 0.35;
    float thick = uGrime.z * (1.0 - 0.45 * smoothstep(uHubs.y - 0.9, uHubs.y - 0.2, p.z));
    return smoothstep(0.0, 0.16, n.y * (0.35 + thick) - 0.92 + thick * 0.55 + lump * 0.55) * step(0.35, p.y);
  }
  // n is the surface normal in car space, roughly; p the point on the car.
  vec3 wetness(vec3 p, vec3 n) {
    vec3 a = abs(n);
    float w = uGrime.x;
    if (a.y > 0.6) {
      // Wind pushes drops back over the bonnet and roof.
      vec2 b = beads(p.xz, 34.0, 0.75 * w, uTime * uGrime.w * 9.0) + beads(p.xz + 7.3, 62.0, 0.6 * w, 0.0);
      return vec3(b.x, 0.0, b.y) * 0.55;
    }
    // On the sides they run down and drag a trail.
    float side = a.x > a.z ? p.z : p.x;
    vec2 b = beads(vec2(side, p.y), 40.0, 0.6 * w, 0.0) + beads(vec2(side * 1.0, p.y * 0.35) + 3.1, 26.0, 0.35 * w, uTime * 1.4);
    return (a.x > a.z ? vec3(0.0, b.y, b.x) : vec3(b.x, b.y, 0.0)) * 0.5;
  }
`;

const OWN_VERT = 'attribute vec4 aTint, aFinish; attribute vec2 aUv; varying vec2 vSkinUv; flat varying vec4 vTint, vFinish;';
const OWN_FRAG = 'uniform highp sampler2DArray uSkin; varying vec2 vSkinUv; flat varying vec4 vTint, vFinish;';
const OWN_COLOR = /* glsl */ `
  if (is(${SURF.own})) {
    cc = vTint.rgb * vTint.rgb;
    float layer = floor(vTint.a * 255.0 + 0.5) - 1.0;
    vec4 texel = texture(uSkin, vec3(vSkinUv, max(layer, 0.0)));
    if (layer >= 0.0) {
      if (vFinish.w > 0.5 && texel.a < 0.4) discard;
      cc *= texel.rgb;
    }
    cRough = vFinish.x; cMetal = vFinish.y; cCoat = vFinish.z;
  }`;
/** Lamps glow in the colour of the lens. */
const OWN_LIGHT = /* glsl */ `
  else if (is(${SURF.own}) && vSurf.y >= ${ZONES.indexOf('headL')} && vSurf.y <= ${ZONES.indexOf('headR')}) totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * (0.08 + 0.92 * dot(diffuseColor.rgb, vec3(0.333))) * uLamps.x * 0.4 * whole;
  else if (is(${SURF.own}) && vSurf.y >= ${ZONES.indexOf('tailL')} && vSurf.y <= ${ZONES.indexOf('tailR')}) totalEmissiveRadiance += vec3(1.0, 0.02, 0.01) * (0.1 + 0.9 * max(diffuseColor.r - 0.3 * diffuseColor.g, 0.0)) * uLamps.y * whole;`;

/**
 * One material for everything solid on a car. The surface code picks colour and finish, which keeps
 * the car to a single draw call however many panels are hanging off it.
 */
export function makeCarMaterial(u: CarUniforms, skin?: THREE.DataArrayTexture): THREE.MeshPhysicalMaterial {
  flakes ??= makeFlakeNormal();
  // A player's own car brings colours, finish and pictures along with its vertices.
  const own = !!skin;
  return cityMaterial(new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.25 }), {
    key: own ? 'car-own' : 'car-solid',
    surroundings: rayLights(),
    uniforms: { ...carRayUniforms, ...u, uFlakes: { value: flakes }, ...(own && { uSkin: { value: skin } }) },
    vertexPars: `${VERT_PARS} ${own ? OWN_VERT : ''} varying vec3 vObj, vCarN; varying float vAo; varying float vWear; flat varying ivec2 vSurf;`,
    beginNormal: BEND_NORMAL,
    vertexMain: `vObj = position; vCarN = normal; vAo = aInfo.w / 255.0; vWear = bent.w; vSurf = ivec2(aInfo.yz + 0.5); ${own ? 'vTint = aTint; vFinish = aFinish; vSkinUv = aUv;' : ''} ${MOVED}`,
    fragmentPars: /* glsl */ `
      ${FRAG_PARS}
      ${RAY_MIRROR_GLSL}
      ${own ? OWN_FRAG : ''}
      varying float vWear;
      uniform sampler2D uFlakes;
      uniform vec3 uPaint, uAccent;
      uniform vec2 uLamps;
      uniform float uOpen;
      float cRough, cMetal, cCoat, cAo, cFlake;
      bool skin;
      vec3 cTilt; // slope of weave and tread, in the car's own axes
      bool is(int k) { return vSurf.x == k; }
      // Light guides behind the red lenses, blurred out with distance.
      float ribs(float y) { return mix(1.0, 0.25 + 1.5 * smoothstep(0.25, 0.4, abs(fract(y * 42.0) - 0.5)), clamp(1.4 - fwidth(y) * 90.0, 0.0, 1.0)); }`,
    color: /* glsl */ `
      cRough = 0.5; cMetal = 0.0; cCoat = 0.0; cAo = mix(vAo, max(vAo, 0.55), uOpen); cFlake = 0.0; cTilt = vec3(0.0);
      vec3 cc = mix(vec3(0.012), vec3(0.03), uOpen);
      bool painted = is(${SURF.paint}) || is(${SURF.paint2});
      if (painted) { cc = is(${SURF.paint}) ? uPaint : vec3(0.03); cRough = 0.34; cMetal = 0.55; cCoat = 1.0; cFlake = 1.0; }
      else if (is(${SURF.carbon})) {
        // Twill weave, faded out before it can shimmer.
        vec2 w = (abs(vObj.x) > 0.95 ? vObj.zy : vObj.xz) * 130.0;
        float twill = step(0.5, fract((floor(w.x) + floor(w.y)) * 0.25)) ;
        float show = clamp(1.0 - length(fwidth(w)) * 1.2, 0.0, 1.0);
        cc = vec3(0.016) * mix(1.0, 0.45 + 1.1 * twill, show); cRough = 0.4; cMetal = 0.2; cCoat = 1.0;
        // Threads curve over and under each other, along one way and then the other.
        vec2 t = (fract(w) - 0.5) * 0.7 * show * (twill > 0.5 ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
        cTilt = abs(vObj.x) > 0.95 ? vec3(0.0, t.y, t.x) : vec3(t.x, 0.0, t.y);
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
      else if (is(${SURF.tail})) { cc = vec3(0.2, 0.004, 0.006) * ribs(vObj.y); cRough = 0.12; cCoat = 1.0; }
      else if (is(${SURF.signal})) { cc = vec3(0.45, 0.1, 0.008); cRough = 0.12; cCoat = 1.0; }
      else if (is(${SURF.tyre})) {
        cc = vec3(0.011); cRough = 0.88;
        float r = length(vObj.yz), a = atan(vObj.y, vObj.z);
        // Tread blocks across the running surface, moulded rings on the wall.
        float groove = step(0.8, fract(abs(vObj.x) * 26.0)) + step(0.72, fract(a * 11.5 + abs(vObj.x) * 7.0)) * step(0.045, abs(vObj.x));
        float run = smoothstep(0.93, 0.96, r / uHubs.w) * step(abs(vObj.x), 0.125);
        cc *= 1.0 - 0.75 * clamp(groove, 0.0, 1.0) * run;
        cc *= 1.0 + 0.5 * (1.0 - run) * step(0.8, fract(r * 70.0));
        // The rings stand proud of the wall and catch the light on one flank.
        float wave = (fract(r * 70.0) - 0.9) * 10.0, keep = clamp(1.5 - fwidth(r) * 220.0, 0.0, 1.0);
        cTilt.yz = vObj.yz / max(r, 0.01) * wave * step(0.0, wave + 1.0) * 0.5 * (1.0 - run) * keep;
        cRough = mix(0.72, 0.9, run);
      }
      ${own ? OWN_COLOR : ''}
      if (${own ? 'false' : '!gl_FrontFacing'} && (painted || is(${SURF.carbon}))) { cc = uPaint * 0.12 + 0.035; cRough = 0.65; cMetal = 0.2; cCoat = 0.0; cFlake = 0.0; }
      // Dead lamps show a dark, jagged hole.
      if ((is(${SURF.head}) || is(${SURF.tail})${own ? ` || (is(${SURF.own}) && vSurf.y > 0)` : ''}) && uZone[vSurf.y] > 0.5) { cc *= 0.12 + 0.5 * step(0.62, hash2(floor(vObj.xy * 45.0))); cRough = 0.7; cCoat = 0.0; }
      skin = painted || is(${SURF.carbon})${own ? ' || (vFinish.z > 0.5 && is(' + SURF.own + '))' : ''};
      if (skin && vWear > 0.02) {
        // Paint flakes off along the creases: primer first, then bare metal, with scratches around.
        float grain = texture2D(uNoise, vObj.zy * 7.7 + vObj.x * 3.1).g * 0.45 + texture2D(uNoise, vObj.xz * 21.0 + vObj.y * 15.0).g * 0.55;
        float lost = vWear * 0.6 + grain - 0.55;
        float scratch = step(0.86, texture2D(uNoise, vec2(vObj.y * 7.0 + vObj.x * 0.4, vObj.z * 0.22)).b + vWear * 0.28) * smoothstep(0.12, 0.45, vWear);
        float primer = smoothstep(0.44, 0.47, lost), bare = smoothstep(0.62, 0.66, lost);
        cc = mix(cc, vec3(0.2, 0.19, 0.18), max(primer, scratch * 0.6));
        cc = mix(cc, vec3(0.42, 0.41, 0.4), bare);
        cMetal = mix(cMetal, bare, max(primer, bare)); cRough = mix(cRough, 0.5, primer);
        cCoat *= 1.0 - max(primer, scratch * 0.7);
        cFlake *= 1.0 - primer;
      }
      gMud = 0.0; gCrust = 0.0;
      if (uGrime.y > 0.01 && !is(${SURF.cabin}) && !is(${SURF.accent}) && !is(${SURF.disc})) {
        vec3 at = is(${SURF.tyre}) || is(${SURF.rim}) || is(${SURF.caliper}) ? vec3(0.8, 0.1 + 0.25 * hash1(float(vSurf.x)), uHubs.y) : vObj;
        gMud = is(${SURF.tyre}) || is(${SURF.rim}) || is(${SURF.caliper}) ? smoothstep(0.1, 0.8, uGrime.y + (texture2D(uNoise, vObj.zy * 1.7).g - 0.5) * 0.5) * 0.85 : grime(at);
        if (is(${SURF.head}) || is(${SURF.tail}) || is(${SURF.signal})) gMud *= 0.55;
        // Wet mud is dark, dry mud pale.
        vec3 mud = mix(vec3(0.21, 0.17, 0.125), vec3(0.115, 0.092, 0.068), uGrime.x) * (0.75 + 0.5 * texture2D(uNoise, vObj.zy * 3.0 + vObj.x).a);
        cc = mix(cc, mud, gMud * 0.93);
        cRough = mix(cRough, mix(0.92, 0.45, uGrime.x), gMud); cMetal *= 1.0 - gMud; cCoat *= 1.0 - gMud * (1.0 - 0.35 * uGrime.x); cFlake *= 1.0 - gMud;
      }
      if (!skin && !is(${SURF.cabin}) && !is(${SURF.accent})) cRough = mix(cRough, cRough * 0.45, uGrime.x * 0.8);
      diffuseColor.rgb = cc;`,
    roughness: 'roughnessFactor = cRough;',
    metalness: 'metalnessFactor = cMetal;',
    // Flakes tilt only the base coat; the clearcoat above stays mirror-smooth.
    // Folds too fine for the mesh.
    normal: 'if (dot(cTilt, cTilt) > 0.0) normal = normalize(normal + (viewMatrix * uToWorld * vec4(cTilt, 0.0)).xyz);\nif (vWear > 0.04 && skin) normal = normalize(normal + (texture2D(uNoise, vObj.zy * 0.62 + vObj.x * 0.7).agb - 0.5) * min(vWear, 0.6) * 1.5 + (texture2D(uNoise, vObj.xz * 2.3 + vObj.y).agb - 0.5) * min(vWear, 0.6) * 0.5);\nif (cFlake > 0.0) normal = normalize(normal + (texture2D(uFlakes, vObj.xz * 9.0 + vObj.y * 7.0).xyz * 2.0 - 1.0) * vec3(0.10, 0.10, 0.0) * cFlake * clamp(6.0 / length(vViewPosition), 0.0, 1.0));',
    snow: '0.0',
    physical: 'material.clearcoat *= cCoat * (1.0 - gCrust);',
    occlusion: 'cAo',
    emissive: /* glsl */ `
      vec3 carN = normalize(vCarN);
      bool shell = !is(${SURF.cabin}) && !is(${SURF.accent}) && !is(${SURF.disc}) && !is(${SURF.tyre}) && !is(${SURF.rim}) && !is(${SURF.caliper});
      if (uGrime.x > 0.02 && shell && gl_FrontFacing) {
        vec3 tilt = (viewMatrix * uToWorld * vec4(wetness(vObj, carN) * (1.0 - gMud * 0.7), 0.0)).xyz;
        clearcoatNormal = normalize(clearcoatNormal + tilt);
        normal = normalize(normal + tilt * 0.4);
      }
      if (uGrime.z > 0.01 && shell && gl_FrontFacing) {
        gCrust = settled(vObj, carN);
        // A crust with a soft, lumpy top.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.81, 0.88), gCrust);
        roughnessFactor = mix(roughnessFactor, 0.85, gCrust); metalnessFactor *= 1.0 - gCrust;
        normal = normalize(mix(normal, normalize((viewMatrix * uToWorld * vec4(carN + (texture2D(uNoise, vObj.xz * 1.3).rgb - 0.5) * 0.5, 0.0)).xyz), gCrust));
      }
      float whole = 1.0 - step(0.5, uZone[vSurf.y]);
      if (is(${SURF.head})) totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * uLamps.x * whole;
      else if (is(${SURF.tail})) totalEmissiveRadiance += vec3(1.0, 0.012, 0.006) * uLamps.y * whole * ribs(vObj.y);
      ${own ? OWN_LIGHT : ''}
      else if (vSurf.y == ${ZONES.indexOf('screen')} && uNight > 0.2) totalEmissiveRadiance += vec3(0.05, 0.16, 0.24) * step(0.55, hash2(floor(vObj.xy * vec2(60.0, 90.0))));`,
  });
}

/** On a player's car the lens itself lights up, because the bulb behind it may not have been found. */
const LENS_LIGHT = /* glsl */ `
  if (vSurf.y >= ${ZONES.indexOf('headL')} && uZone[vSurf.y] < 0.5) {
    bool ahead = vSurf.y <= ${ZONES.indexOf('headR')};
    float shine = ahead ? uLamps.x : uLamps.y;
    totalEmissiveRadiance += (ahead ? vec3(1.0, 0.95, 0.86) : vec3(1.0, 0.02, 0.01)) * shine * 0.22;
    diffuseColor.a = max(diffuseColor.a, 0.35 * smoothstep(0.3, 4.0, shine));
  }`;

/** Windows. Toughened side glass falls out in crumbs; the laminated windscreen turns into a white web. */
export function makeGlassMaterial(u: CarUniforms, own = false): THREE.MeshPhysicalMaterial {
  return cityMaterial(new THREE.MeshPhysicalMaterial({ color: '#04070a', roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, envMapIntensity: 1.5 }), {
    key: own ? 'car-own-glass' : 'car-glass',
    surroundings: rayLights(),
    uniforms: { ...carRayUniforms, ...u },
    vertexPars: `${VERT_PARS} varying vec3 vObj, vCarN; varying float vAo; flat varying ivec2 vSurf;`,
    beginNormal: BEND_NORMAL,
    vertexMain: `vObj = position; vCarN = normal; vAo = aInfo.w / 255.0; vSurf = ivec2(aInfo.yz + 0.5); ${MOVED}`,
    fragmentPars: /* glsl */ `
      ${FRAG_PARS}
      ${RAY_MIRROR_GLSL}
      uniform vec2 uLamps;
      float gWeb, gWet;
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
      diffuseColor.a = max(mix(vSurf.y == ${ZONES.indexOf('headL')} || vSurf.y == ${ZONES.indexOf('headR')} ? 0.06 : 0.42, 0.96, pow(1.0 - facing, 3.0)), gWeb * 0.9);
      // Dirt film and snow on the panes; the wipers keep two arcs of the windscreen clear.
      float swept = 0.0;
      if (vSurf.y == 1) {
        vec2 s = vec2(abs(vObj.x + 0.12) - 0.36, vObj.y - 0.72);
        swept = smoothstep(0.62, 0.58, length(s * vec2(1.0, 1.35))) * step(0.01, max(uGrime.x, uGrime.z));
      }
      gMud = uGrime.y > 0.01 ? grime(vec3(vObj.x, vObj.y * 0.75, vObj.z)) * 0.75 * (1.0 - swept) : 0.0;
      gCrust = uGrime.z > 0.01 ? settled(vObj, normalize(vCarN)) * (1.0 - swept) : 0.0;
      diffuseColor = mix(diffuseColor, vec4(mix(vec3(0.2, 0.165, 0.125), vec3(0.08, 0.065, 0.05), uGrime.x), 1.0), gMud * 0.8);
      diffuseColor = mix(diffuseColor, vec4(0.76, 0.81, 0.88, 1.0), gCrust);
      gWet = uGrime.x * (1.0 - swept) * (1.0 - gCrust);`,
    roughness: 'roughnessFactor = mix(mix(0.03, 0.6, gWeb), 0.85, max(gMud, gCrust));',
    snow: '0.0',
    emissive: /* glsl */ `
      if (gWet > 0.02) {
        vec3 drops = wetness(vObj, normalize(vCarN)) * gWet;
        clearcoatNormal = normalize(clearcoatNormal + (viewMatrix * uToWorld * vec4(drops, 0.0)).xyz);
        diffuseColor.a = max(diffuseColor.a, min(1.0, length(drops)) * 0.75);
      }
      ${own ? LENS_LIGHT : ''}`,
    physical: 'material.clearcoat *= (1.0 - gWeb) * (1.0 - max(gMud, gCrust));',
  });
}

/** Shadow of a car whose panels have moved. */
export function makeCarDepth(u: CarUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    for (const k of ['uPart', 'uCrumple', 'uTorn', 'uCrumpleLo', 'uCrumpleSpan', 'uSlot', 'uHurt']) s.uniforms[k] = u[k];
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${BEND}\n${MOVED}`);
  };
  m.customProgramCacheKey = () => 'car-depth';
  return m;
}
