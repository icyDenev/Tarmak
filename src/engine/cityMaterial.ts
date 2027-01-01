import * as THREE from 'three';
import { BOUNCE_GLSL, bounceUniforms } from './bounce';
import { GROUND_GLSL, terrainUniforms } from '../world/terrain';
import { shadowDetail, shadowUniforms, SUN_SHADOW_GLSL } from './sunShadow';

/**
 * Lighting shared by every material in the city. Hundreds of street lamps are baked in one
 * top-down light map, and the few moving lights (headlights, police strobes, the helicopter's
 * searchlight) are evaluated here, so the cost per pixel stays the same however many lamps there are.
 */
export const POLICE_LIGHTS = 4;

export const cityUniforms = {
  uTime: { value: 0 },
  uNight: { value: 1 },
  uWet: { value: 1 },
  /** Lying snow, 0..1. */
  uSnow: { value: 0 },
  uLampMap: { value: null as THREE.Texture | null },
  uMapHalf: { value: 1000 },
  /** The light map holds only what lies this close to the camera. */
  uLampReach: { value: 1e6 },
  uLampColor: { value: new THREE.Color('#ffc890') },
  uHeadPos: { value: new THREE.Vector3() },
  uHeadDir: { value: new THREE.Vector3(0, 0, 1) },
  uHeadPower: { value: 0 },
  uPolice: { value: Array.from({ length: POLICE_LIGHTS }, () => new THREE.Vector4(0, -99, 0, 0)) },
  uPoliceColor: { value: Array.from({ length: POLICE_LIGHTS }, () => new THREE.Color()) },
  /** xyz where the helicopter's beam meets the ground, w brightness. */
  uSpot: { value: new THREE.Vector4(0, 0, 0, 0) },
  uHaze: { value: new THREE.Color() },
  uHazeDensity: { value: 0.001 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunHaze: { value: new THREE.Color() },
  /** Direct sunlight, for what floats in the air. */
  uSunLight: { value: new THREE.Color() },
  /** The player's tail lamps: position and brightness. */
  uTail: { value: new THREE.Vector4(0, -99, 0, 0) },
  uNoise: { value: null as THREE.Texture | null },
  /** Fine grain of surfaces; see world/micro.ts. */
  uMicro: { value: null as THREE.DataArrayTexture | null },
  ...terrainUniforms,
  ...bounceUniforms,
  ...shadowUniforms,
};

/**
 * How much is made of bumps and shine: 0 the grain of the ground only, 1 also grain on walls and props and the
 * highlights of lamps, 2 also paving stones that hide and shade each other. Built into the shaders rather than
 * asked for in every pixel, so that weak phones do not carry the code; a change shows from the next drive on.
 */
export const surfaceDetail = { bumps: 0 };

const VERT_PARS = /* glsl */ `
varying vec3 vCityPos;
/** Height above the ground. */
varying float vCityAGL;
/** Height above the land, also on a bridge: light probes stand on the land. */
varying float vCityLand;
${GROUND_GLSL}
`;
const VERT_MAIN = /* glsl */ `
#include <project_vertex>
vec4 cityPos = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  cityPos = instanceMatrix * cityPos;
#endif
vCityPos = (modelMatrix * cityPos).xyz;
vCityLand = vCityPos.y - groundHeight(vCityPos.xz);
vCityAGL = aboveGround(vCityLand, vCityPos.y);
`;
export const HAZE_GLSL = /* glsl */ `
uniform vec3 uHaze;
uniform float uHazeDensity;
uniform vec3 uSunDir;
uniform vec3 uSunHaze;
/** rgb: colour of the haze; a: how much of what lies behind it still comes through. */
vec4 hazeAt(vec3 pos) {
  vec3 ray = pos - cameraPosition;
  float dist = length(ray);
  // Haze thins with height, so towers rise out of it.
  float lift = exp(-max(pos.y, 0.0) * 0.006);
  float toward = pow(max(dot(ray / max(dist, 0.001), uSunDir), 0.0), 8.0);
  return vec4(uHaze + uSunHaze * toward, exp(-dist * uHazeDensity * mix(0.45, 1.0, lift)));
}
vec3 applyHaze(vec3 color, vec3 pos) {
  vec4 haze = hazeAt(pos);
  return mix(haze.rgb, color, haze.a);
}
`;
const FRAG_PARS = /* glsl */ `
precision highp sampler2DArray;
varying vec3 vCityPos;
varying float vCityAGL;
varying float vCityLand;
uniform float uTime;
uniform float uNight;
uniform float uWet;
uniform float uSnow;
uniform sampler2D uLampMap;
uniform sampler2D uNoise;
uniform sampler2DArray uMicro;
uniform float uMapHalf;
uniform float uLampReach;
/** Lamplight that is taken for granted further away. */
float farLamp = 0.1;
float lampNear(vec3 p) { return 1.0 - smoothstep(uLampReach * 0.85, uLampReach, distance(p.xz, cameraPosition.xz)); }
uniform vec3 uLampColor;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform float uHeadPower;
uniform vec4 uPolice[${POLICE_LIGHTS}];
uniform vec3 uPoliceColor[${POLICE_LIGHTS}];
uniform vec4 uSpot;
${HAZE_GLSL}
${BOUNCE_GLSL}
/** Grain of a surface, at \`p\` metres along it: slope in xy (0 where flat), height in z and tone in w, both 0..1. */
vec4 micro(vec2 p, float layer, float size) {
  vec4 m = texture(uMicro, vec3(p / size, layer));
  return vec4((m.xy - 0.5) * 2.0, m.zw);
}
// The highlights of the lights below, gathered by cityLight: for the surface itself and for a coat of varnish on top.
vec3 cityGloss, cityCoat;
#if BUMPS > 0
// Highlight of one light, on the same scale as its diffuse part. \`a2\` is the roughness to the fourth power.
float glint(vec3 n, vec3 l, vec3 v, float a2) {
  vec3 h = normalize(l + v);
  float nh = max(dot(n, h), 0.0), lh = max(dot(l, h), 0.0);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  // Capped, or single pixels would flare up and set off the bloom.
  return min(a2 / (d * d * max(lh * lh, 0.1) * (sqrt(a2) * 4.0 + 2.0)), 14.0) * smoothstep(0.0, 0.2, dot(n, l));
}
void shine(vec3 light, vec3 n, vec3 nCoat, vec3 l, vec3 v, vec2 a2) {
  cityGloss += light * glint(n, l, v, a2.x);
  #ifdef USE_CLEARCOAT
    cityCoat += light * glint(nCoat, l, v, a2.y);
  #endif
}
#else
#define shine(light, n, nCoat, l, v, a2)
#endif
/** Light of the lamps around, which comes from many sides, so that nearby things block a part of it. */
vec3 lampLight = vec3(0.0);
vec3 cityLight(vec3 p, vec3 n, vec3 nCoat, vec2 rough) {
  cityGloss = cityCoat = vec3(0.0);
  vec3 v = normalize(cameraPosition - p);
  // Lamps are not points, so nothing shows them sharper than this.
  vec2 a2 = max(rough, vec2(0.12));
  a2 *= a2; a2 *= a2;
  vec2 uv = (p.xz + n.xz * 2.0) / (2.0 * uMapHalf) + 0.5;
  float lamp = mix(farLamp, texture2D(uLampMap, uv).r, lampNear(p));
  float facing = 0.45 + 0.55 * max(n.y, 0.0);
  float glow = lamp * lamp * 4.6 * exp(-max(vCityAGL - 5.0, 0.0) * 0.2) * uNight;
  vec3 sum = vec3(0.0);
  #if BUMPS > 0
  if (glow > 0.004) {
    // The map gets brighter towards the lamp, and how bright it is tells how far away that is.
    float e = 1.6 / (2.0 * uMapHalf);
    vec2 grad = vec2(texture2D(uLampMap, uv + vec2(e, 0.0)).r - texture2D(uLampMap, uv - vec2(e, 0.0)).r, texture2D(uLampMap, uv + vec2(0.0, e)).r - texture2D(uLampMap, uv - vec2(0.0, e)).r);
    float steep = length(grad);
    float away = 17.0 * (1.0 - sqrt(clamp(lamp / 0.72, 0.0, 1.0))) * smoothstep(0.0, 0.03, steep);
    vec3 l = normalize(vec3(grad.x / max(steep, 0.0001) * away, max(7.0 - vCityAGL, 1.0), grad.y / max(steep, 0.0001) * away));
    // Level ground gets what the map says; bumps and walls more or less than that, depending on how they face the lamp.
    facing = 0.42 + 0.58 * min(max(dot(n, l), 0.0) / max(l.y, 0.4), 1.5);
    shine(uLampColor * glow * 1.1, n, nCoat, l, v, a2);
  }
  #endif
  lampLight = uLampColor * glow * facing;
  sum += lampLight;
  if (uHeadPower > 0.0) {
    vec3 d = p - uHeadPos;
    float r = length(d);
    vec3 l = d / max(r, 0.01);
    float cone = smoothstep(0.78, 0.985, dot(l, uHeadDir));
    float ndl = max(dot(n, -l), 0.0);
    // Capped so a wall straight ahead does not burn out. Real beams are aimed low; lift grazing light on the road so it reads from the chase camera.
    sum += vec3(1.0, 0.95, 0.86) * uHeadPower * cone * (min(ndl, 0.32) + 0.10 * max(n.y, 0.0)) * 9.0 / (1.0 + 0.012 * r * r);
    shine(vec3(1.0, 0.95, 0.86) * uHeadPower * cone * 2.5 / (1.0 + 0.012 * r * r), n, nCoat, -l, v, a2);
  }
  for (int i = 0; i < ${POLICE_LIGHTS}; i++) {
    if (uPolice[i].w <= 0.0) continue;
    vec3 d = uPolice[i].xyz - p;
    float r2 = dot(d, d);
    sum += uPoliceColor[i] * uPolice[i].w * (max(dot(n, d) / sqrt(r2 + 0.01), 0.0) * 0.8 + 0.2) / (1.0 + 0.05 * r2);
    shine(uPoliceColor[i] * uPolice[i].w / (1.0 + 0.05 * r2), n, nCoat, d / sqrt(r2 + 0.01), v, a2);
  }
  if (uSpot.w > 0.0) sum += vec3(0.85, 0.93, 1.0) * uSpot.w * smoothstep(8.0, 5.0, distance(p.xz, uSpot.xz)) * max(n.y, 0.15);
  return sum;
}
`;

/** Light from all around comes from the probes where there are any, and from the blurred sky elsewhere. */
const AROUND = THREE.ShaderChunk.lights_fragment_maps
  .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', `
    float probed = bounceShare(vCityPos);
    if (probed < 1.0) iblIrradiance += getIBLIrradiance(geometryNormal) * (1.0 - probed);
    if (probed > 0.0) {
      vec3 n = inverseTransformDirection(geometryNormal, viewMatrix);
      readBounce(vCityPos, n, vCityLand);
      iblIrradiance += (PI * mix(uSkySide, uSkyUp, n.y * 0.5 + 0.5) * envMapIntensity * skySeen(n) + bounced(n)) * probed;
    }`)
  // A narrow street mirrors its own walls where an open one mirrors the sky. Car paint keeps the full picture.
  .replace('radiance += iblRadiance;', `
    #ifndef USE_CLEARCOAT
    if (probed > 0.0) {
      vec3 to = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
      iblRadiance = mix(iblRadiance, iblRadiance * clamp(0.15 + skySeen(to), 0.0, 1.0) + bounced(to) * RECIPROCAL_PI, probed);
    }
    #endif
    radiance += iblRadiance;`);

const OCCLUSION = /* glsl */ `
  float bakedAo = AO;
  reflectedLight.indirectDiffuse *= bakedAo;
  reflectedLight.indirectSpecular *= bakedAo * bakedAo;
  #ifdef USE_CLEARCOAT
    clearcoatSpecularIndirect *= bakedAo;
  #endif`;

/** Settled snow. Runs once the normal is known, before any light is added. */
const SNOW = (cover: string) => /* glsl */ `
  if (uSnow > 0.0) {
    float snowUp = inverseTransformDirection(normal, viewMatrix).y;
    float snowCover = uSnow * (${cover});
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.79, 0.86), snowCover);
    roughnessFactor = mix(roughnessFactor, 0.85, snowCover);
    metalnessFactor *= 1.0 - snowCover;
  }`;
const SNOW_LIES = 'smoothstep(0.35, 0.72, snowUp + (texture2D(uNoise, vCityPos.xz * 0.31 + vCityPos.y * 0.17).g - 0.5) * 0.7)';

/** The sun uses its own cascades. A surface that faces away from it is dark anyway and needs no look at the map. */
const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(/getShadow\( directionalShadowMap\[ i \].*?vDirectionalShadowCoord\[ i \] \)/, (plain) => `( uCascadeOn < 0.5 ? ${plain}
    : dot(geometryNormal, directLight.direction) <= 0.0 ? 0.0 : sunShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize.x, vCityPos, inverseTransformDirection(nonPerturbedNormal, viewMatrix) ) )`);

/**
 * Alpha of solid things tells the occlusion pass which share of the picture's light it must leave alone (see
 * src/engine/occlusion.ts): nearby walls and wheels block the light of the sky and the lamps, but not that of the
 * sun, of headlights or of haze. Whatever else is drawn over it, such as smoke, raises alpha towards 1 by itself.
 */
const HAZE_AND_OPENNESS = /* glsl */ `
  vec4 haze = hazeAt(vCityPos);
  #ifdef OPAQUE
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    float around = dot(reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular * 0.6 + material.diffuseColor * lampLight * 0.6, LUMA) * haze.a;
    gl_FragColor.rgb = mix(haze.rgb, gl_FragColor.rgb, haze.a);
    gl_FragColor.a = 1.0 - clamp(around / max(dot(gl_FragColor.rgb, LUMA), 0.0001), 0.0, 1.0);
  #else
    gl_FragColor.rgb = mix(haze.rgb, gl_FragColor.rgb, haze.a);
  #endif`;

/**
 * Bumps smaller than a pixel turn into roughness instead (after Kaplanyan 2016); otherwise their highlights
 * would jump from pixel to pixel as the car moves.
 */
const STEADY = /* glsl */ `
  #if BUMPS > 0
  {
    vec3 across = dFdx(normal), along = dFdy(normal);
    float spread = min(0.25 * (dot(across, across) + dot(along, along)), 0.18);
    roughnessFactor = sqrt(sqrt(clamp(pow4(roughnessFactor) + spread, 0.0, 1.0)));
  }
  #endif`;

export interface PatchOptions {
  vertexPars?: string;
  /** Runs before the position is projected; may change `transformed`. */
  vertexMain?: string;
  /** Runs after `gl_Position` is known. */
  project?: string;
  fragmentPars?: string;
  /** Replaces the base colour step; `diffuseColor` is in scope. */
  color?: string;
  roughness?: string;
  metalness?: string;
  /** Runs after the view-space `normal` is known. */
  normal?: string;
  emissive?: string;
  /** GLSL expression for how much snow lies here, before `uSnow`. The default covers whatever faces up. */
  snow?: string;
  /** Runs once the physical `material` is set up, e.g. to vary the clearcoat. */
  physical?: string;
  /** GLSL expression for baked ambient occlusion, 0..1. */
  occlusion?: string;
  /** GLSL expression for how much of the direct sun gets past the surface's own bumps, 0..1. */
  sunlit?: string;
  /** Runs on `outgoingLight` before haze. */
  output?: string;
  beginNormal?: string;
  /** Changes the step that looks up the light and the mirror image of the surroundings. */
  surroundings?: (chunk: string) => string;
  uniforms?: Record<string, THREE.IUniform>;
  key: string;
}

/** Add the shared city lighting and haze, plus optional extra steps, to a standard material. */
export function cityMaterial<T extends THREE.MeshStandardMaterial>(mat: T, o: PatchOptions): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, cityUniforms, o.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}\n${o.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexMain ?? ''}`)
      .replace('#include <project_vertex>', `${VERT_MAIN}\n${o.project ?? ''}`);
    if (o.beginNormal) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', o.beginNormal);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n#define BUMPS ${surfaceDetail.bumps}\n#define SUN_CASCADES ${shadowDetail.cascades}\n${FRAG_PARS}\n${o.fragmentPars ?? ''}`)
      .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${SUN_SHADOW_GLSL}`)
      .replace('#include <lights_fragment_begin>', LIGHTS)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${o.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.roughness ?? ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${o.metalness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal ?? ''}\n${SNOW(o.snow ?? SNOW_LIES)}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive ?? ''}`)
      .replace('#include <lights_fragment_maps>', o.surroundings ? o.surroundings(AROUND) : AROUND)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${o.sunlit ? `reflectedLight.directDiffuse *= ${o.sunlit}; reflectedLight.directSpecular *= ${o.sunlit};` : ''}
        {
          vec3 lampN = inverseTransformDirection(normal, viewMatrix);
          #ifdef USE_CLEARCOAT
            vec3 lampD = cityLight(vCityPos, lampN, inverseTransformDirection(clearcoatNormal, viewMatrix), vec2(material.roughness, material.clearcoatRoughness));
            clearcoatSpecularDirect += cityCoat * material.clearcoatF0;
          #else
            vec3 lampD = cityLight(vCityPos, lampN, lampN, vec2(material.roughness));
          #endif
          reflectedLight.directDiffuse += ${o.occlusion ? 'material.diffuseColor' : 'diffuseColor.rgb'} * lampD${o.occlusion ? ` * (${o.occlusion})` : ''};
          reflectedLight.directSpecular += cityGloss * material.specularColorBlended${o.occlusion ? ` * (${o.occlusion})` : ''};
        }`)
      .replace('#include <lights_physical_fragment>', `${STEADY}\n#include <lights_physical_fragment>\n${o.physical ?? ''}`)
      .replace('#include <aomap_fragment>', o.occlusion ? OCCLUSION.replace('AO', o.occlusion) : '#include <aomap_fragment>')
      .replace('#include <opaque_fragment>', `${o.output ?? ''}\n#include <opaque_fragment>`)
      .replace('#include <fog_fragment>', HAZE_AND_OPENNESS);
  };
  mat.customProgramCacheKey = () => `${o.key}/${surfaceDetail.bumps}/${shadowDetail.cascades}`;
  return mat;
}
