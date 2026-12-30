import * as THREE from 'three';
import type { ShadowBox } from './cull';

/** The sun's shadow map is four maps in one: each reaches about three times as far as the one before it. */
export const CASCADES = 4;
/** Where each cascade ends, as a share of the distance up to which there are shadows. */
const SPLITS = [0.07, 0.2, 0.5, 1];
/** Half the side of a cascade, and how far ahead of the camera it lies, as shares of where it ends. */
const HALF = 0.65, AHEAD = 0.5;
/** Metres towards the sun in which something can throw a shadow, and away from it in which one can land. */
const ABOVE = 600, BELOW = 350;

export const shadowUniforms = {
  /** World to light space: across, up, towards the sun. */
  uSunAxes: { value: new THREE.Matrix3() },
  /** Centre of each cascade in light space, and half its side. */
  uCascade: { value: Array.from({ length: CASCADES }, () => new THREE.Vector4(0, 0, 0, 1)) },
  /** Distances from the camera at which shadows start to fade and are gone. */
  uShadowFade: { value: new THREE.Vector2(1, 2) },
  /** 1 for the city's sun. The garage has a plain lamp and shares the shaders. */
  uCascadeOn: { value: 0 },
  /** 1 smooths over five texels instead of three. */
  uShadowSoft: { value: 0 },
};

/**
 * GLSL: light that arrives from the sun, 0..1. Taking the finest cascade that holds the point, and not the
 * one for its distance, makes the most of the map. Neighbours blend, so that no line shows between them. The taps
 * are weighted so that the edge is smooth without noise, which would crawl over the road while driving.
 */
export const SUN_SHADOW_GLSL = /* glsl */ `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
uniform mat3 uSunAxes;
uniform highp vec4 uCascade[${CASCADES}];
uniform vec2 uShadowFade;
uniform float uCascadeOn, uShadowSoft;
float cascadeTap(sampler2DShadow map, float size, int i, vec3 q) {
  highp vec2 uv = (q.xy * 0.5 + 0.5) * size;
  highp vec2 base = floor(uv + 0.5);
  vec2 s = uv + 0.5 - base;
  base -= 0.5;
  vec2 tile = vec2(float(i & 1), float(i >> 1));
  #define TAP(x, y) textureLod(map, vec3((tile + (base + vec2(x, y)) / size) * 0.5, q.z), 0.0)
  if (uShadowSoft < 0.5) {
    vec2 w0 = 3.0 - 2.0 * s, w1 = 1.0 + 2.0 * s;
    vec2 o0 = (2.0 - s) / w0 - 1.0, o1 = s / w1 + 1.0;
    return (w0.x * w0.y * TAP(o0.x, o0.y) + w1.x * w0.y * TAP(o1.x, o0.y) + w0.x * w1.y * TAP(o0.x, o1.y) + w1.x * w1.y * TAP(o1.x, o1.y)) / 16.0;
  }
  vec2 w0 = 4.0 - 3.0 * s, w2 = 1.0 + 3.0 * s;
  vec2 o0 = (3.0 - 2.0 * s) / w0 - 2.0, o1 = (3.0 + s) / 7.0, o2 = s / w2 + 2.0;
  return (w0.y * (w0.x * TAP(o0.x, o0.y) + 7.0 * TAP(o1.x, o0.y) + w2.x * TAP(o2.x, o0.y))
    + 7.0 * (w0.x * TAP(o0.x, o1.y) + 7.0 * TAP(o1.x, o1.y) + w2.x * TAP(o2.x, o1.y))
    + w2.y * (w0.x * TAP(o0.x, o2.y) + 7.0 * TAP(o1.x, o2.y) + w2.x * TAP(o2.x, o2.y))) / 144.0;
  #undef TAP
}
/** The point in the map of cascade i. It is moved out of its surface just far enough for the taps to clear it. */
vec3 inCascade(int i, highp vec3 p, vec3 n, float size) {
  highp vec4 c = uCascade[i];
  float texel = 2.0 * c.w / size;
  highp vec3 q = p + n * (texel * mix(1.6, 2.6, uShadowSoft) * sqrt(max(1.0 - n.z * n.z, 0.0))) - c.xyz;
  return vec3(q.xy / c.w, (${ABOVE.toFixed(1)} - q.z - texel * 0.5 - 0.01) / ${(ABOVE + BELOW).toFixed(1)});
}
/** pos and n in world space; n is the normal of the mesh itself. */
float sunShadow(sampler2DShadow map, float size, highp vec3 pos, vec3 n) {
  float gone = smoothstep(uShadowFade.x, uShadowFade.y, distance(pos, cameraPosition));
  if (gone >= 1.0) return 1.0;
  highp vec3 p = uSunAxes * pos;
  vec3 m = uSunAxes * n;
  for (int i = 0; i < ${CASCADES}; i++) {
    vec3 q = inCascade(i, p, m, size);
    float rim = max(abs(q.x), abs(q.y));
    if (rim >= 0.97) continue;
    float lit = cascadeTap(map, size, i, q);
    float over = smoothstep(0.82, 0.97, rim);
    if (over > 0.0) {
      vec3 r = i < ${CASCADES - 1} ? inCascade(i + 1, p, m, size) : vec3(2.0);
      lit = mix(lit, max(abs(r.x), abs(r.y)) < 0.97 ? cascadeTap(map, size, i + 1, r) : 1.0, over);
    }
    return mix(lit, 1.0, gone);
  }
  return 1.0;
}
#endif
`;

/** The player's car, as far as the shadow map is concerned. It is so detailed that every cascade it can stay out of counts. */
export interface Hero {
  meshes: THREE.Object3D[];
  /** Middle and radius of a ball around it. */
  at: THREE.Vector3;
  radius: number;
  /** Parts of it lie elsewhere on the road, outside that ball. */
  scattered: boolean;
}

/** Shadow of the city's sun. Near cascades are drawn in every picture and the two far ones in turn. */
export class SunShadow extends THREE.LightShadow<THREE.OrthographicCamera> {
  private box: ShadowBox = { sun: new THREE.Vector3(0, 1, 0), cascades: SPLITS.map(() => ({ target: new THREE.Vector3(), range: 1, split: 1, texel: 1 })) };
  private cams = SPLITS.map(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0, ABOVE + BELOW));
  private frusta = SPLITS.map(() => new THREE.Frustum());
  private rects = SPLITS.map(() => new THREE.Vector4());
  private tiles = SPLITS.map((_, i) => new THREE.Vector4(i & 1, i >> 1, 1, 1));
  private due: number[] = [];
  private frame = 0;
  /** How many pictures in a row still have to draw every cascade. */
  private all = 2;
  private drawn: unknown = null;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private v = new THREE.Vector3();
  private m = new THREE.Matrix4();

  /** The last cascade that needs the player's car. */
  private heroEnd = 1;

  constructor(private renderer: THREE.WebGLRenderer, private hero: Hero) {
    super(new THREE.OrthographicCamera());
    this.camera = this.cams[0];
    (this as unknown as { _frameExtents: THREE.Vector2 })._frameExtents.set(2, 2);
    this.cams.forEach((c, i) => {
      c.userData.cascade = i;
      c.matrixAutoUpdate = false;
    });
  }

  /** The light has changed: nothing in the map is any good. */
  invalidate() {
    this.all = 2;
  }

  /** Lay the cascades out ahead of the camera, over the ground at height `y`, with shadows up to `reach` metres away. */
  aim(camera: THREE.PerspectiveCamera, y: number, sun: THREE.Vector3, reach: number): ShadowBox {
    const { box, v } = this;
    box.sun.copy(sun);
    camera.getWorldDirection(v).setY(0).normalize();
    SPLITS.forEach((share, i) => {
      const c = box.cascades[i], split = share * reach;
      c.split = split;
      c.range = split * HALF;
      c.texel = (2 * c.range) / this.mapSize.x;
      c.target.set(camera.position.x, y, camera.position.z).addScaledVector(v, split * AHEAD);
    });
    shadowUniforms.uShadowFade.value.set(reach * 0.8, reach);
    return box;
  }

  /** Choose what to draw in this picture. Only now do the shaders learn where the cascades lie. */
  private plan() {
    const { box, right, up, v, cams, frusta, due } = this;
    if (this.drawn !== this.map) this.all = 2;
    this.drawn = this.map;
    const { sun } = box;
    right.set(0, 1, 0).cross(sun).normalize();
    up.crossVectors(sun, right);
    shadowUniforms.uSunAxes.value.set(right.x, right.y, right.z, up.x, up.y, up.z, sun.x, sun.y, sun.z);
    const turn = 2 + (this.frame++ % 2);
    due.length = 0;
    box.cascades.forEach(({ target, range, texel }, i) => {
      const at = shadowUniforms.uCascade.value[i];
      // Whole texels only, or the edges would crawl as the car moves.
      const x = Math.round(target.dot(right) / texel) * texel, y = Math.round(target.dot(up) / texel) * texel;
      const left = Math.max(Math.abs(x - at.x), Math.abs(y - at.y)) > range * 0.12;
      if (i > 1 && i !== turn && !left && !this.all) return;
      due.push(i);
      at.set(x, y, target.dot(sun), range);
      const c = cams[i];
      c.left = c.bottom = -range;
      c.right = c.top = range;
      c.updateProjectionMatrix();
      v.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(sun, at.z + ABOVE);
      c.matrix.makeBasis(right, up, sun).setPosition(v);
      c.updateMatrixWorld(true);
      frusta[i].setFromProjectionMatrix(this.m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
      // For whatever else wants to know where the sun shines: `map.depthTexture` with `matrix`, by way of the widest cascade.
      if (i === CASCADES - 1) this.matrix.makeScale(0.25, 0.25, 0.5).setPosition(0.75, 0.75, 0.5).multiply(this.m);
      this.rects[i].set((i & 1) * this.mapSize.x, (i >> 1) * this.mapSize.y, this.mapSize.x, this.mapSize.y);
    });
    if (this.all) this.all--;
    // Seen from the sun, a thing and its whole shadow are in the same place. A cascade that holds the car thus holds all of its shadow, and the coarser ones are never asked about it.
    const hx = this.hero.at.dot(right), hy = this.hero.at.dot(up);
    const holds = shadowUniforms.uCascade.value.findIndex((c) => Math.max(Math.abs(hx - c.x), Math.abs(hy - c.y)) + this.hero.radius < c.w * 0.8);
    this.heroEnd = Math.max(holds < 0 ? CASCADES : holds, this.hero.scattered ? 1 : 0);
    // The renderer wipes the map before the first cascade. The others wipe their own part, so that what is not due stays.
    this.map!.scissorTest = true;
    this.map!.scissor.copy(this.rects[due[0]]);
  }
  /** The renderer asks this first and once per picture, when the map exists. */
  override getViewportCount() {
    this.plan();
    return this.due.length;
  }
  override updateMatrices() {}
  override getViewport(k: number) {
    const i = this.due[k];
    if (k) {
      this.renderer.state.scissor(this.rects[i]);
      this.renderer.clear();
    }
    for (const o of this.hero.meshes) o.castShadow = i <= this.heroEnd;
    return this.tiles[i];
  }
  override getCamera(k: number) {
    return this.cams[this.due[k]];
  }
  override getFrustum(k = 0) {
    return this.frusta[this.due[k]];
  }
}

/** Depth material for things whose shader moves their vertices, so that their shadow has the same shape. */
export function movedDepth(o: { key: string; pars: string; main: string; uniforms?: Record<string, THREE.IUniform> }, like: THREE.MeshDepthMaterialParameters = {}): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial(like);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, o.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${o.pars}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.main}`);
  };
  m.customProgramCacheKey = () => `depth-${o.key}`;
  return m;
}
