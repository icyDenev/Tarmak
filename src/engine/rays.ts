import { crowded } from './frameWork';
import * as THREE from 'three';
import { BAY, FLOOR } from '../world/facade/modules';
import { groundAt, groundNormal } from '../world/terrain';
import { cityUniforms, HAZE_GLSL, POLICE_LIGHTS } from './cityMaterial';
import { CROWNS, LAYERS, RAY_REACH, RayField, type RayScene, type RayWatcher, SPAN, TEXEL, TILE, TREE_KINDS } from './rayField';
import { SKY_GLSL, skyUniforms } from './sky';
import { span } from '../util';

/** Other cars that rays can meet: the closest ones. */
const CARS = 6;
const CAR_REACH = 45;
/** Milliseconds per frame for learning the surroundings. */
const BUDGET = 0.8;

export const rayUniforms = {
  ...skyUniforms,
  /** 1 while the car mirrors the city; 0 in the garage. */
  uRayOn: { value: 0 },
  /** 0 while something else than the main picture is drawn, for which the small panorama is good enough. */
  uRaySharp: { value: 1 },
  uRayField: { value: null as THREE.DataArrayTexture | null },
  uRayPano: { value: null as THREE.Texture | null },
  uRayPanoSize: { value: new THREE.Vector2(256, 128) },
  uRayTop: { value: 0 },
  uRayLit: { value: 0.4 },
  /** The road under the car as a plane: normal, and distance as in dot(p, n) + w. */
  uRayGround: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** The player's car seen from above: x, z, sine and cosine of the yaw; and half its length and width. */
  uRaySelf: { value: new THREE.Vector4(0, 0, 0, 1) },
  uRaySelfSize: { value: new THREE.Vector2(2.2, 0.9) },
  uRayCars: { value: 0 },
  uRayCar: { value: Array.from({ length: CARS }, () => new THREE.Vector4()) },
  /** Half length, half width, height, and height of the road under it. */
  uRayCarSize: { value: Array.from({ length: CARS }, () => new THREE.Vector4()) },
  /** Colour, and 1 with the lights on. */
  uRayCarPaint: { value: Array.from({ length: CARS }, () => new THREE.Vector4()) },
};

const f = (n: number) => n.toFixed(4);
const v3 = (a: number[]) => `vec3(${a.map(f).join(', ')})`;

/**
 * GLSL: `rayCity(from, direction, footprint)` is the light that arrives along one ray. It needs the uniforms of
 * the city lighting. `footprint` is the angle in radians that the ray stands for; detail finer than that is averaged out,
 * or curved metal would glitter as the car moves.
 */
const RAY_GLSL = /* glsl */ `
#define RAY_PI 3.14159265
precision highp sampler2DArray;
uniform sampler2DArray uRayField;
uniform float uRayTop, uRayLit;
uniform vec4 uRayGround, uRaySelf;
uniform vec2 uRaySelfSize;
uniform int uRayCars;
uniform vec4 uRayCar[${CARS}], uRayCarSize[${CARS}], uRayCarPaint[${CARS}];
${SKY_GLSL}

float rayHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
ivec2 rayTexel(vec2 p) { return ivec2(floor(p / ${f(TEXEL)})) & ${SPAN - 1}; }
/** Light thrown back by a matt surface: sun, sky, and at night the street lamps. */
vec3 rayLit(vec3 albedo, vec3 p, vec3 n, float open) {
  vec3 sky = mix(uHorizon, uTop, 0.5) * (0.6 + 0.4 * n.y) * open + uGlow;
  float lamp = texture2D(uLampMap, p.xz / (2.0 * uMapHalf) + 0.5).r;
  float above = dot(p, uRayGround.xyz) + uRayGround.w;
  lamp *= lamp * 4.6 * (0.45 + 0.55 * max(n.y, 0.0)) * exp(-max(above - 5.0, 0.0) * 0.2);
  return albedo * (uRaySunLight * max(dot(n, uSunDir), 0.0) / RAY_PI + sky + uLampColor * lamp * uNight);
}
/** How bright a small light looks when the ray passes it at some distance. Its spread grows with the footprint, and it dims to match. */
float raySpark(vec3 ro, vec3 rd, vec3 at, float r, float foot, float limit) {
  float t = dot(at - ro, rd);
  if (t < 0.0 || t > limit) return 0.0;
  float d = distance(ro + rd * t, at), w = r + foot * t;
  return exp(-d * d / (w * w)) * r * r / (w * w);
}

vec3 rayCity(vec3 ro, vec3 rd, float foot) {
  vec2 hd = normalize(rd.xz + vec2(1e-5, 0.0));
  float run = max(length(rd.xz), 0.02);
  float slope = rd.y / run;
  // What lies behind everything: sky, and low down the haze over streets too far away to follow.
  vec3 back = mix(uHaze * 0.7, raySky(rd), smoothstep(-0.01, 0.13, rd.y));

  // ---- the road
  float tEnd = 1e5;
  vec3 col = back;
  int hit = 0;
  float fall = dot(rd, uRayGround.xyz);
  if (fall < -0.0005) { tEnd = max(dot(ro, uRayGround.xyz) + uRayGround.w, 0.0) / -fall; hit = 1; }

  // ---- other cars: a body, and a cabin on top of it
  vec3 boxN = vec3(0.0), boxP = vec3(0.0);
  int which = 0;
  float roof = 0.0;
  for (int i = 0; i < uRayCars; i++) {
    vec4 at = uRayCar[i], size = uRayCarSize[i];
    vec2 o = ro.xz - at.xy;
    vec3 a = vec3(o.x * at.w - o.y * at.z, ro.y - size.w, o.x * at.z + o.y * at.w);
    vec3 b = vec3(rd.x * at.w - rd.z * at.z, rd.y, rd.x * at.z + rd.z * at.w);
    b += vec3(lessThan(abs(b), vec3(1e-4))) * 2e-4;
    for (int k = 0; k < 2; k++) {
      vec3 lo = k == 0 ? vec3(-size.y, 0.25, -size.x) : vec3(-size.y * 0.82, size.z * 0.6, -size.x * 0.62);
      vec3 hi = k == 0 ? vec3(size.y, size.z * 0.63, size.x) : vec3(size.y * 0.82, size.z, size.x * 0.4);
      vec3 t0 = (lo - a) / b, t1 = (hi - a) / b, n0 = min(t0, t1), n1 = max(t0, t1);
      float t = max(n0.x, max(n0.y, n0.z));
      if (t > 0.0 && t < min(n1.x, min(n1.y, n1.z)) && t < tEnd) {
        tEnd = t; hit = 2; which = i; roof = float(k); boxP = a + b * t;
        boxN = -sign(b) * vec3(equal(n0, vec3(t)));
      }
    }
  }

  // ---- walls and trees
  float reach = min(${f(RAY_REACH)}, tEnd * run);
  if (slope > 0.0) reach = min(reach, (uRayTop - ro.y) / slope);
  float s = 0.0;
  vec3 front = vec3(0.0);
  float veil = 1.0;
  vec2 met = vec2(1e5), met2 = vec2(1e5);
  float glow = 0.0;
  vec4 wall = vec4(0.0);
  vec2 q = ro.xz;
  for (int i = 0; i < RAY_STEPS && s < reach; i++) {
    q = ro.xz + hd * s;
    vec4 field = textureLod(uRayField, vec3(q / ${f(SPAN * TEXEL)}, 0.0), 0.0);
    if (field.r < 0.05) {
      wall = texelFetch(uRayField, ivec3(rayTexel(q), 1), 0);
      if (ro.y + slope * s < wall.x) { hit = 3; break; }
    }
    if (field.g < 0.8) {
      ivec2 cell = rayTexel(q);
      vec4 tree = texelFetch(uRayField, ivec3(cell, 3), 0);
      vec2 foot2 = (floor(q / ${f(TEXEL)}) + 0.5) * ${f(TEXEL)} + tree.xy;
      if (distance(foot2, met) > 0.4 && distance(foot2, met2) > 0.4) {
        met2 = met; met = foot2;
        float base = texelFetch(uRayField, ivec3(cell, 4), 0).w;
        int kind = int(tree.z / 8.0);
        float wide = tree.z - float(kind) * 8.0;
        vec3 crown = kind == 0 ? ${v3(CROWNS[TREE_KINDS[0]])} : kind == 1 ? ${v3(CROWNS[TREE_KINDS[1]])} : kind == 2 ? ${v3(CROWNS[TREE_KINDS[2]])} : ${v3(CROWNS[TREE_KINDS[3]])};
        vec3 mid = vec3(foot2.x, base + crown.x * tree.w, foot2.y), r = vec3(crown.y * wide, crown.z * tree.w, crown.y * wide);
        // The crown is a ball once everything is measured in its own radii.
        vec3 a = (ro - mid) / r, b = rd / r;
        float bb = dot(b, b), ab = dot(a, b), side = 1.0 - (dot(a, a) - ab * ab / bb);
        float t = -ab / bb;
        if (side > 0.0) t -= sqrt(side / bb);
        t = max(t, 0.0);
        if (t < tEnd && -ab > 0.0) {
          vec3 p = ro + rd * t, n = normalize((p - mid) / (r * r));
          float w = foot * t;
          float lod = max(log2(w * 0.22 * 256.0), 0.0);
          vec2 leaf = textureLod(uNoise, vec2(p.x + p.z, p.y) * 0.22 + foot2 * 0.37, lod).ga;
          // Leaves thin out towards the rim, where the ray only passes a short way through them.
          float thick = sqrt(max(side, 0.0));
          float soft = 0.12 + min(w / r.x, 0.6);
          float cover = smoothstep(-soft, soft, thick - 0.34 + (leaf.x - 0.5) * 0.9 + (leaf.y - 0.5) * 0.5) * step(0.0, side);
          vec3 green = kind == 3 ? vec3(0.035, 0.075, 0.04) : kind == 2 ? vec3(0.09, 0.14, 0.03) : vec3(0.10, 0.17, 0.045);
          green = mix(green, vec3(0.7, 0.75, 0.82), uSnow * smoothstep(0.1, 0.7, n.y + leaf.x - 0.5));
          vec3 lit = rayLit(green * (0.45 + 1.1 * leaf.x), p, normalize(n + vec3(0.0, 0.5, 0.0)), 0.75 + 0.25 * n.y);
          // The trunk below it.
          vec2 to = foot2 - ro.xz;
          float along = dot(to, hd), off = abs(to.x * hd.y - to.y * hd.x);
          float y = ro.y + slope * along;
          float thin = 0.17 * wide;
          float bark = along > 0.0 && along < tEnd * run && y > base - 0.5 && y < mid.y ? smoothstep(thin + foot * along, max(thin - foot * along, 0.0) - 0.001, off) * min(1.0, 2.0 * thin / (thin + foot * along)) : 0.0;
          vec3 wood = rayLit(vec3(0.17, 0.13, 0.1), vec3(foot2.x, y, foot2.y), vec3(-hd.x, 0.0, -hd.y), 0.6);
          float far = smoothstep(${f(RAY_REACH)}, ${f(RAY_REACH * 0.75)}, s);
          lit = mix(wood, lit, cover);
          cover = (cover + bark * (1.0 - cover)) * far;
          front += veil * cover * mix(lit, uHaze, 1.0 - exp(-t * uHazeDensity));
          veil *= 1.0 - cover;
          if (veil < 0.03) break;
        }
      }
    }
    // Trees, walls and lamps each allow a jump of this size.
    float jump = min(abs(field.r), field.g > 0.0 ? field.g : 1.5);
    if (uNight > 0.05) {
      if (field.b < 4.5) {
        ivec2 cell = rayTexel(q);
        vec4 lamp = texelFetch(uRayField, ivec3(cell, 4), 0);
        vec2 head = (floor(q / ${f(TEXEL)}) + 0.5) * ${f(TEXEL)} + lamp.xy;
        glow = max(glow, veil * raySpark(ro, rd, vec3(head.x, lamp.z, head.y), 0.28, foot, tEnd));
      }
      jump = min(jump, max(field.b - 3.0, 2.0));
    }
    s += max(jump, 0.3 + s * 0.012);
  }
  s = min(s, reach);

  // ---- what the ray ended on
  float t = hit == 3 ? s / run : tEnd;
  vec3 p = ro + rd * t;
  if (hit == 1) {
    float green = textureLod(uRayField, vec3(p.xz / ${f(SPAN * TEXEL)}, 0.0), 0.0).a;
    float grain = textureLod(uNoise, p.xz * 0.13, max(log2(foot * t * 33.0), 0.0)).g;
    vec3 albedo = mix(vec3(0.085, 0.084, 0.08) * (1.0 - 0.45 * uWet), vec3(0.09, 0.11, 0.045), green) * (0.7 + 0.6 * grain);
    albedo = mix(albedo, vec3(0.72, 0.77, 0.84), uSnow * 0.85);
    col = rayLit(albedo, p, uRayGround.xyz, 1.0) + uHaze * uWet * 0.22 * (1.0 - green);
    // The car stands in its own shade.
    vec2 o = p.xz - uRaySelf.xy;
    vec2 e = abs(vec2(o.x * uRaySelf.w - o.y * uRaySelf.z, o.x * uRaySelf.z + o.y * uRaySelf.w)) - uRaySelfSize.yx;
    // The panorama is drawn from inside the car, where most of what it covers cannot be mirrored.
    #ifdef RAY_PANORAMA
      const float shade = 0.55;
    #else
      const float shade = 0.12;
    #endif
    col *= mix(shade, 1.0, smoothstep(-0.25, 0.7, length(max(e, 0.0)) + min(max(e.x, e.y), 0.0)));
    if (t * run > ${f(RAY_REACH)}) col = mix(col, uHaze * 0.7, 0.5);
  } else if (hit == 2) {
    vec4 at = uRayCar[which], size = uRayCarSize[which], paint = uRayCarPaint[which];
    vec3 n = vec3(boxN.x * at.w + boxN.z * at.z, boxN.y, -boxN.x * at.z + boxN.z * at.w);
    bool pane = roof > 0.5 && boxN.y < 0.5;
    col = rayLit(pane ? vec3(0.02) : paint.rgb * 0.8, p, n, 0.9);
    col += raySky(vec3(n.x, 0.35, n.z)) * (pane ? 0.3 : 0.06);
    if (abs(boxN.z) > 0.5 && paint.w > 0.5) {
      float lamp = smoothstep(0.5, 0.62, abs(boxP.x) / size.y) * smoothstep(0.16, 0.08, abs(boxP.y / size.z - 0.45));
      col += (boxN.z > 0.0 ? vec3(1.0, 0.95, 0.85) * 5.0 : vec3(1.0, 0.04, 0.02) * 2.0) * lamp * uNight;
    }
    col *= mix(1.0, 0.25, step(boxP.y, 0.3));
  } else if (hit == 3) {
    ivec2 cell = rayTexel(q);
    vec4 skin = texelFetch(uRayField, ivec3(cell, 2), 0);
    vec2 dir = vec2(cos(wall.y), sin(wall.y));
    vec2 out2 = vec2(-dir.y, dir.x);
    if (dot(out2, hd) > 0.0) out2 = -out2;
    vec3 n = vec3(out2.x, 0.0, out2.y);
    // Windows, counted along the wall and down from the roof, and averaged once they get too small to tell apart.
    vec2 g = vec2(wall.z + dot(q - (floor(q / ${f(TEXEL)}) + 0.5) * ${f(TEXEL)}, dir), wall.x - p.y) / vec2(${f(BAY)}, ${f(FLOOR)});
    vec2 id = floor(g), c = abs(g - id - 0.5);
    vec2 w = foot * t / vec2(${f(BAY)}, ${f(FLOOR)}) / vec2(max(-dot(hd, out2), 0.15), 1.0) + 0.02;
    vec2 size = mix(vec2(0.21, 0.24), vec2(0.45, 0.42), skin.a);
    vec2 in2 = mix(smoothstep(size + w, size - w, c), size * 2.0, smoothstep(0.25, 0.6, w));
    float pane = in2.x * in2.y;
    float grain = textureLod(uNoise, vec2(g.x * 0.3, p.y * 0.1), 1.0 + max(log2(foot * t * 25.0), 0.0)).g;
    col = rayLit(skin.rgb * (0.62 + 0.4 * grain), p, n, 0.6);
    vec3 off = reflect(rd, n);
    float fres = 0.08 + 0.6 * pow(1.0 - abs(dot(rd, n)), 4.0) + 0.3 * skin.a;
    vec3 glass = vec3(0.012) + mix(uHaze * 0.35, raySky(normalize(vec3(off.x, abs(off.y) + 0.12, off.z))), 0.7) * fres;
    float r = rayHash(id + floor(wall.x * 8.0));
    float many = smoothstep(0.25, 0.6, max(w.x, w.y));
    float on = mix(step(1.0 - uRayLit, r), uRayLit, many) * uNight;
    glass += mix(vec3(1.0, 0.55, 0.24), vec3(1.0, 0.8, 0.55), rayHash(id.yx + 4.0)) * (0.3 + 0.7 * r * r) * on;
    col = mix(col, glass, pane);
    col *= smoothstep(-2.5, 1.5, dot(p, uRayGround.xyz) + uRayGround.w) * 0.35 + 0.65;
  }
  if (hit > 0) {
    col = mix(col, uHaze + uSunHaze * pow(max(dot(rd, uSunDir), 0.0), 8.0), 1.0 - exp(-t * uHazeDensity));
    // Houses come out of the distance gradually.
    if (hit == 3) col = mix(back, col, smoothstep(${f(RAY_REACH)}, ${f(RAY_REACH * 0.75)}, s));
  }
  col = front + veil * col;
  col += uLampColor * glow * 16.0 * uNight;
  for (int i = 0; i < ${POLICE_LIGHTS}; i++)
    if (uPolice[i].w > 0.0) col += uPoliceColor[i] * uPolice[i].w * 5.0 * raySpark(ro, rd, uPolice[i].xyz, 0.3, foot, hit > 0 ? t + 1.0 : 1e5);
  // One bad number would be spread over the whole picture by the glow.
  return dot(col, col) < 1e8 ? max(col, vec3(0.0)) : vec3(0.0);
}
`;

/** GLSL for the car's materials. RAY_STEPS is a define of the material; without it there are no rays per pixel, only the panorama. */
export const RAY_MIRROR_GLSL = /* glsl */ `
uniform float uRayOn;
uniform sampler2D uRayPano;
uniform vec2 uRayPanoSize;
#ifdef RAY_STEPS
uniform float uRaySharp;
uniform vec3 uRaySunLight;
${RAY_GLSL}
#endif
vec3 rayPano(vec3 d, float angle) {
  vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
  return textureLod(uRayPano, uv, max(log2(angle * uRayPanoSize.x / 6.2831853), 0.0)).rgb;
}`;

/** Choose how far the rays of a car material go, in steps; 0 for the panorama alone. */
export function setRaySteps(m: THREE.Material, steps: number) {
  m.defines ??= {};
  if ((m.defines.RAY_STEPS ?? 0) === steps) return;
  if (steps) m.defines.RAY_STEPS = steps;
  else delete m.defines.RAY_STEPS;
  m.needsUpdate = true;
}

/** The chunk that looks up the surroundings, with the city in place of the picture of the sky. */
export const rayLights = (chunk: string) => {
  const base = 'radiance += iblRadiance;', coat = 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );';
  const ibl = 'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';
  if (![base, coat, ibl].every((s) => chunk.includes(s))) throw new Error('This version of three.js looks up reflections in another way.');
  return chunk
    .replace(ibl, /* glsl */ `
      vec3 rayDir = inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix);
      // The angle between the rays of neighbouring pixels.
      float rayFoot = clamp(length(fwidth(rayDir)), 0.0, 1.5);
      vec3 iblRadiance, raySharp = vec3(0.0);
      if (uRayOn > 0.5) {
        // Lacquer mirrors 4 % head-on. A screen shows far less contrast than the eye sees, so the street would be lost in dark paint.
        #ifdef USE_CLEARCOAT
          material.clearcoatF0 = vec3(0.11);
        #endif
        vec3 rough = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
        iblRadiance = rayPano(rough, max(2.2 * material.roughness * material.roughness, rayFoot));
        float polish = max(material.clearcoat, step(material.roughness, 0.13));
        if (polish > 0.03) {
          raySharp = rayPano(rayDir, max(rayFoot, 0.02));
          #ifdef RAY_STEPS
          // On tight curves a pixel sees so much of the street at once that the small panorama shows it as well.
          float fine = uRaySharp * smoothstep(0.07, 0.035, rayFoot);
          if (fine > 0.0) raySharp = mix(raySharp, rayCity(vCityPos, rayDir, max(rayFoot, 0.005)), fine);
          #endif
          iblRadiance = mix(iblRadiance, raySharp, smoothstep(0.16, 0.1, material.roughness));
        }
      } else iblRadiance = getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);`)
    .replace(coat, `clearcoatRadiance += uRayOn > 0.5 ? raySharp : getIBLRadiance(geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness);`);
};

/** Direct sunlight at full strength, as the lamp of the scene has it. */
const sunLight = { value: new THREE.Color() };
export const carRayUniforms = { ...rayUniforms, uRaySunLight: sunLight };

/** Follows the player's car: keeps the map for the rays up to date, and draws the panorama that rough and curved surfaces mirror. */
export class CarRays implements RayWatcher {
  private field: RayField;
  private target: THREE.WebGLRenderTarget;
  /** Carries a finished tile to the texture. three.js only hands over the pixels of this kind of texture. */
  private patch: THREE.Data3DTexture;
  private scene = new THREE.Scene();
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private at = new THREE.Vector3();
  private n = new THREE.Vector3();
  private cars: { d: number; x: number; z: number; yaw: number; hl: number; hw: number; h: number; y: number; r: number; g: number; b: number; on: number }[] = [];
  private eye = { value: new THREE.Vector3() };

  constructor(lit: number, hdr: boolean) {
    this.field = new RayField();
    this.patch = new THREE.Data3DTexture(this.field.data, TILE, TILE, LAYERS);
    this.patch.type = THREE.HalfFloatType;
    this.target = new THREE.WebGLRenderTarget(256, 128, { type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
    rayUniforms.uRayField.value = this.field.texture;
    rayUniforms.uRayPano.value = this.target.texture;
    rayUniforms.uRayLit.value = lit;
    const { uRayPano: _, ...uniforms } = carRayUniforms;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, defines: { RAY_STEPS: 40, RAY_PANORAMA: 1 },
      uniforms: { ...cityUniforms, ...uniforms, uEye: this.eye },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform vec3 uEye, uLampColor, uRaySunLight;
        uniform vec2 uRayPanoSize;
        uniform sampler2D uLampMap, uNoise;
        uniform float uTime, uNight, uWet, uSnow, uMapHalf;
        uniform vec4 uPolice[${POLICE_LIGHTS}];
        uniform vec3 uPoliceColor[${POLICE_LIGHTS}];
        ${HAZE_GLSL}
        ${RAY_GLSL}
        void main() {
          float a = (vUv.x - 0.5) * 6.2831853, e = (vUv.y - 0.5) * RAY_PI;
          vec3 d = vec3(cos(a) * cos(e), sin(e), sin(a) * cos(e));
          gl_FragColor = vec4(min(rayCity(uEye, d, 6.2831853 / uRayPanoSize.x), vec3(60.0)), 1.0);
        }`,
    }));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** `width` of the panorama in texels. */
  setSize(width: number) {
    this.target.setSize(width, width / 2);
    rayUniforms.uRayPanoSize.value.set(width, width / 2);
  }

  /** Learn all of the surroundings at once, while the game loads. */
  fill(renderer: THREE.WebGLRenderer, x: number, z: number) {
    this.learn(renderer, x, z, Infinity);
  }

  private learn(renderer: THREE.WebGLRenderer, x: number, z: number, budget: number) {
    const driving = budget !== Infinity;
    if (driving && crowded()) return;
    const end = performance.now() + budget;
    do {
      const done = this.field.step(x, z, this.at);
      if (done === null) return;
      if (!done) continue;
      renderer.copyTextureToTexture(this.patch, this.field.texture, null, this.at);
      rayUniforms.uRayTop.value = this.field.top;
      // One piece per frame is enough.
      if (driving) return;
    } while (performance.now() < end);
  }

  put(scene: RayScene) {
    this.field.put(scene);
  }
  out(scene: RayScene) {
    this.field.out(scene);
  }

  /** A tree or a lamp has fallen here. */
  spoil(x: number, z: number) {
    this.field.spoil(x, z);
  }

  /** Start a new list of the cars around. */
  begin() {
    this.cars.length = 0;
  }
  add(x: number, z: number, yaw: number, body: { length: number; width: number; height: number }, color: THREE.Color, on: boolean, h?: number) {
    const p = rayUniforms.uRaySelf.value;
    const d = span(x - p.x, z - p.y);
    if (d < CAR_REACH) this.cars.push({ d, x, z, yaw, hl: body.length / 2, hw: body.width / 2, h: body.height, y: groundAt(x, z, h), r: color.r, g: color.g, b: color.b, on: on ? 1 : 0 });
  }

  /** Call `begin`, `add` for every other car, and then this, before the picture is drawn. */
  render(renderer: THREE.WebGLRenderer, car: { x: number; z: number; yaw: number; hl: number; hw: number }, sun: THREE.DirectionalLight, visible: boolean) {
    this.learn(renderer, car.x, car.z, BUDGET);
    rayUniforms.uRayOn.value = 1;
    if (!visible) return;
    const u = rayUniforms;
    sunLight.value.copy(sun.color).multiplyScalar(sun.intensity);
    const y = groundAt(car.x, car.z);
    const n = groundNormal(car.x, car.z, this.n);
    u.uRayGround.value.set(n.x, n.y, n.z, -(car.x * n.x + y * n.y + car.z * n.z));
    u.uRaySelf.value.set(car.x, car.z, Math.sin(car.yaw), Math.cos(car.yaw));
    u.uRaySelfSize.value.set(car.hl, car.hw);
    this.eye.value.set(car.x, y + 0.9, car.z);
    this.cars.sort((a, b) => a.d - b.d);
    const count = (u.uRayCars.value = Math.min(CARS, this.cars.length));
    // The last in reach shrinks away, so that none vanishes at once.
    const edge = this.cars.length > CARS ? this.cars[CARS].d : CAR_REACH;
    for (let i = 0; i < count; i++) {
      const c = this.cars[i];
      const k = Math.min(1, (edge - c.d) / (edge * 0.15));
      u.uRayCar.value[i].set(c.x, c.z, Math.sin(c.yaw), Math.cos(c.yaw));
      u.uRayCarSize.value[i].set(c.hl * k, c.hw * k, c.h * k, c.y);
      u.uRayCarPaint.value[i].set(c.r, c.g, c.b, c.on);
    }
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(old);
  }

  dispose() {
    rayUniforms.uRayOn.value = 0;
    rayUniforms.uRayField.value = rayUniforms.uRayPano.value = null;
    this.field.dispose();
    this.patch.dispose();
    this.target.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
  }
}
