import * as THREE from 'three';
import type { CityConfig, TimeId } from '../config';
import { bounceUniforms } from './bounce';
import { cityUniforms } from './cityMaterial';

export interface TimePreset {
  sunDir: THREE.Vector3;
  sun: THREE.Color;
  sunPower: number;
  ambient: number;
  top: THREE.Color;
  horizon: THREE.Color;
  haze: THREE.Color;
  sunHaze: THREE.Color;
  hazeDensity: number;
  night: number;
  wet: number;
  snow: number;
  clouds: number;
  stars: number;
  disc: number;
  exposure: number;
  bloom: number;
}
const C = (hex: string, k = 1) => new THREE.Color(hex).multiplyScalar(k);

export const TIMES: Record<TimeId, TimePreset> = {
  day: {
    sunDir: new THREE.Vector3(0.45, 0.78, 0.35).normalize(), sun: C('#fff1da'), sunPower: 3.1, ambient: 0.9,
    top: C('#2f6fc0', 0.75), horizon: C('#b9d4ea', 0.85), haze: C('#a9c4da', 0.72), sunHaze: C('#fff0d0', 0.12), hazeDensity: 0.00055,
    night: 0, wet: 0, snow: 0, clouds: 0.75, stars: 0, disc: 14, exposure: 1, bloom: 0.45,
  },
  golden: {
    sunDir: new THREE.Vector3(-0.78, 0.2, -0.55).normalize(), sun: C('#ffb27a'), sunPower: 3.1, ambient: 0.8,
    top: C('#4a68a6', 0.6), horizon: C('#f3bd96', 0.8), haze: C('#a58d88', 0.5), sunHaze: C('#ffa866', 0.42), hazeDensity: 0.0008,
    night: 0.35, wet: 0, snow: 0, clouds: 0.8, stars: 0, disc: 16, exposure: 1.05, bloom: 0.7,
  },
  night: {
    sunDir: new THREE.Vector3(0.4, 0.55, -0.6).normalize(), sun: C('#8fb0e6'), sunPower: 0.3, ambient: 0.5,
    top: C('#050a18', 0.55), horizon: C('#2c2f45', 0.42), haze: C('#1c2233', 0.34), sunHaze: C('#7f9cd0', 0.03), hazeDensity: 0.0016,
    night: 1, wet: 0, snow: 0, clouds: 0.55, stars: 1, disc: 2.2, exposure: 1.15, bloom: 1,
  },
};

export const skyUniforms = {
  uTop: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSun: { value: new THREE.Color() },
  uDisc: { value: 1 },
  uClouds: { value: 0 },
  uStars: { value: 0 },
  uGlow: { value: new THREE.Color() },
  uRidge: { value: 0 },
};

/** GLSL: the sky without sun disc and stars. Needs uSunDir, uNoise and uTime. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uTop, uHorizon, uSun, uGlow;
uniform float uClouds;
vec3 raySky(vec3 d) {
  float h = max(d.y, 0.0), s = max(dot(d, uSunDir), 0.0);
  vec3 c = mix(uHorizon, uTop, 1.0 - pow(1.0 - h, 3.2)) + uGlow * exp(-h * 7.0) + uSun * (pow(s, 6.0) * 0.10 + pow(s, 60.0) * 0.25);
  if (d.y > 0.01) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.09 + uTime * vec2(0.0006, 0.0003);
    float n = textureLod(uNoise, uv, 0.0).b * 0.62 + textureLod(uNoise, uv * 3.1 + 0.3, 1.0).g * 0.38;
    float cov = smoothstep(0.50, 0.78, n) * uClouds * smoothstep(0.01, 0.18, d.y);
    c = mix(c, uHorizon * 0.9 + uSun * (0.16 + 0.5 * pow(s, 4.0)) + uGlow * 0.8, cov);
  }
  return c;
}
`;

/** Sky dome: gradient, sun or moon, drifting cloud layer, stars and the city's own light pollution. */
export function makeSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true,
    uniforms: { ...skyUniforms, uTime: cityUniforms.uTime, uSunDir: cityUniforms.uSunDir, uSnow: cityUniforms.uSnow, uNoise: cityUniforms.uNoise },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform vec3 uTop, uHorizon, uSun, uSunDir, uGlow;
      uniform float uDisc, uClouds, uStars, uTime, uRidge, uSnow;
      uniform sampler2D uNoise;
      float hash(vec3 p) { p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(uHorizon, uTop, 1.0 - pow(1.0 - h, 3.2));
        c += uGlow * exp(-h * 7.0);
        float s = max(dot(d, uSunDir), 0.0);
        c += uSun * (pow(s, 6.0) * 0.10 + pow(s, 60.0) * 0.25);
        float disc = smoothstep(0.99955, 0.99975, s);
        if (uStars > 0.0) {
          vec3 g = floor(d * 190.0);
          float r = hash(g);
          vec3 f = fract(d * 190.0) - 0.5;
          c += uStars * step(0.9965, r) * smoothstep(0.32, 0.0, length(f)) * (0.35 + 0.65 * hash(g + 3.0)) * smoothstep(0.03, 0.3, h);
        }
        if (d.y > 0.01) {
          vec2 uv = d.xz / (d.y + 0.12) * 0.09 + uTime * vec2(0.0006, 0.0003);
          float n = texture2D(uNoise, uv).b * 0.62 + texture2D(uNoise, uv * 3.1 + 0.3).g * 0.38;
          float cov = smoothstep(0.50, 0.78, n) * uClouds * smoothstep(0.01, 0.18, d.y);
          vec3 lit = uHorizon * 0.9 + uSun * (0.16 + 0.5 * pow(s, 4.0)) + uGlow * 0.8;
          c = mix(c, lit, cov);
          disc *= 1.0 - cov;
        }
        if (uRidge > 0.0 && d.y < 0.2) {
          // The mountains round Sofia: Vitosha broad and high in the south, the Balkan range low in the north.
          float az = atan(d.x, d.z), back = 3.14159 - abs(az);
          vec2 way = normalize(d.xz);
          float rough = texture2D(uNoise, way * 0.31).g - 0.5, fine = texture2D(uNoise, way * 1.7).b - 0.5;
          float ridge = 0.142 * exp(-pow(abs(az + 0.33) / 0.62, 2.6));
          ridge = max(ridge, 0.040 * exp(-pow((az - 0.95) / 0.40, 2.0)));
          ridge = max(ridge, 0.040 * exp(-pow((az + 1.30) / 0.32, 2.0)));
          ridge = max(ridge, 0.040 * exp(-pow(back / 1.05, 4.0)));
          ridge = ridge * (1.0 + 0.34 * rough) + 0.007 * fine;
          float height = d.y / max(ridge, 0.001);
          float solid = 1.0 - smoothstep(-0.0012, 0.0012, d.y - ridge);
          // Dark woods below, meadows and scree above, all of it blue with distance.
          float folds = texture2D(uNoise, vec2(az * 1.9 + height * 0.25, d.y * 5.0)).r;
          vec3 land = uHorizon * mix(vec3(0.27, 0.37, 0.46), vec3(0.44, 0.52, 0.60), smoothstep(0.55, 1.0, height + (folds - 0.5) * 0.5));
          land = mix(land, uHorizon * vec3(0.98, 1.0, 1.04), uSnow * smoothstep(0.25, 0.7, height + (folds - 0.5) * 0.6));
          land *= 0.86 + 0.28 * folds;
          land = mix(uHorizon * 0.92, land, 0.55 + 0.42 * smoothstep(0.0, 0.5, height));
          c = mix(c, land + uGlow * 0.5, solid);
          disc *= 1.0 - solid;
        }
        c += uSun * disc * uDisc;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5; // after opaque geometry, so hidden sky pixels are skipped
  return mesh;
}

/**
 * Bounced light is made stronger than it was worked out. The rays stop after two bounces, and with
 * these a street is on average about as bright as it was without probes.
 */
const BOUNCE_GAIN = { sky: 1.15, sun: 2, lamp: 2.5 };

/** Mean colour of the sky dome as the ground sees it, and as a wall does. Follows the shader above, with an even veil for the clouds. */
function skyLight(t: TimePreset, glow: THREE.Color, up: THREE.Color, side: THREE.Color) {
  up.setRGB(0, 0, 0);
  side.setRGB(0, 0, 0);
  const c = new THREE.Color(), lit = new THREE.Color(), d = new THREE.Vector3();
  const ROWS = 16, COLS = 16;
  for (let j = 0; j < ROWS; j++)
    for (let i = 0; i < COLS; i++) {
      const y = (j + 0.5) / ROWS, a = ((i + 0.5) / COLS) * Math.PI * 2, r = Math.sqrt(1 - y * y);
      d.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const s = Math.max(d.dot(t.sunDir), 0);
      c.copy(t.horizon).lerp(t.top, 1 - (1 - y) ** 3.2);
      const add = (k: THREE.Color, f: number) => c.setRGB(c.r + k.r * f, c.g + k.g * f, c.b + k.b * f);
      add(glow, Math.exp(-y * 7));
      add(t.sun, s ** 6 * 0.1 + s ** 60 * 0.25);
      lit.copy(t.horizon).multiplyScalar(0.9).add(new THREE.Color(t.sun).multiplyScalar(0.16 + 0.5 * s ** 4));
      c.lerp(lit, Math.min(1, t.clouds * 0.45));
      const n = ROWS * COLS;
      // Weights of a level and an upright surface; each set sums to one.
      up.add(lit.copy(c).multiplyScalar((2 * y) / n));
      side.add(c.multiplyScalar((r * 4) / Math.PI / n));
    }
}

export function applyTime(t: TimePreset, city: CityConfig | null) {
  skyUniforms.uTop.value.copy(t.top);
  skyUniforms.uHorizon.value.copy(t.horizon);
  skyUniforms.uSun.value.copy(t.sun);
  skyUniforms.uDisc.value = t.disc;
  skyUniforms.uClouds.value = t.clouds;
  skyUniforms.uStars.value = t.stars;
  skyUniforms.uRidge.value = city?.mountains ? 1 : 0;
  const lamp = new THREE.Color(city?.lamp ?? '#ffc890');
  skyUniforms.uGlow.value.copy(lamp).multiplyScalar(0.09 * t.night);
  const b = bounceUniforms;
  skyLight(t, skyUniforms.uGlow.value, b.uSkyUp.value, b.uSkySide.value);
  b.uSkyUp.value.multiplyScalar(BOUNCE_GAIN.sky);
  b.uSkySide.value.multiplyScalar(BOUNCE_GAIN.sky);
  // Snow on roofs and streets throws back far more than the bare ground the light was worked out for.
  b.uBounceSunLight.value.copy(t.sun).multiplyScalar(t.night > 0.9 ? 0 : BOUNCE_GAIN.sun * t.sunPower * (1 + 1.2 * t.snow));
  b.uBounceLampLight.value.copy(lamp).multiplyScalar(BOUNCE_GAIN.lamp * Math.PI * t.night * (1 + 1.2 * t.snow));
  cityUniforms.uNight.value = t.night;
  cityUniforms.uWet.value = t.wet;
  cityUniforms.uSnow.value = t.snow;
  cityUniforms.uLampColor.value.copy(lamp);
  cityUniforms.uHaze.value.copy(t.haze).add(skyUniforms.uGlow.value.clone().multiplyScalar(0.6));
  cityUniforms.uSunHaze.value.copy(t.sunHaze);
  cityUniforms.uSunLight.value.copy(t.sun).multiplyScalar(t.sunPower * (1 - t.night));
  cityUniforms.uHazeDensity.value = t.hazeDensity;
  cityUniforms.uSunDir.value.copy(t.sunDir);
}

/** Blurred environment map made from the sky, so paint and glass always have something to reflect. */
export class EnvironmentMaker {
  private pmrem: THREE.PMREMGenerator;
  private target: THREE.WebGLRenderTarget | null = null;
  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** `lamps` adds warm light boxes near the horizon, standing in for the surrounding street at night. */
  make(night: number, lampColor: THREE.Color): THREE.Texture {
    const scene = new THREE.Scene();
    const sky = makeSky();
    // The generator renders with its own cameras; keep the dome around them.
    (sky.material as THREE.ShaderMaterial).depthTest = false;
    sky.renderOrder = -1;
    scene.add(sky);
    const geo = new THREE.BoxGeometry();
    const add = (color: THREE.Color, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color }));
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      scene.add(m);
    };
    const ground = new THREE.Color(0.05, 0.05, 0.055).lerp(new THREE.Color(0.2, 0.19, 0.18), 1 - night);
    add(ground, 0, -4, 0, 60, 0.5, 60);
    // Dark building masses on both sides give the reflections a horizon line.
    const mass = new THREE.Color(0.025, 0.028, 0.035).lerp(new THREE.Color(0.24, 0.24, 0.25), 1 - night);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const h = 5 + ((i * 7) % 5) * 2;
      add(mass, Math.sin(a) * 20, h / 2 - 3, Math.cos(a) * 20, 6, h, 6);
      if (night > 0.2) add(lampColor.clone().multiplyScalar(5 * night), Math.sin(a + 0.2) * 12, 2.4, Math.cos(a + 0.2) * 12, 0.7, 0.25, 0.7);
    }
    const next = this.pmrem.fromScene(scene, 0.01, 0.1, 100);
    this.target?.dispose();
    this.target = next;
    geo.dispose();
    sky.geometry.dispose();
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
    });
    return next.texture;
  }

  dispose() {
    this.target?.dispose();
    this.pmrem.dispose();
  }
}
