import * as THREE from 'three';
import { WEATHER, type Grade, type WeatherId } from '../config';
import { cityUniforms } from './cityMaterial';
import type { TimePreset } from './sky';

/** The time of day as it looks under this weather. Clouds take the sun and most of the colour with them. */
export function withWeather(t: TimePreset, id: WeatherId): TimePreset {
  const w = WEATHER[id];
  if (!w.overcast) return { ...t, wet: w.wet, snow: w.snow };
  const k = w.overcast;
  // Night rain keeps its dark, contrasty sky; by day the whole dome turns grey.
  const day = 1 - t.night;
  const grey = (c: THREE.Color, lift: number) => {
    const l = (c.r * 0.3 + c.g * 0.55 + c.b * 0.15) * lift;
    return c.clone().lerp(new THREE.Color(l * 0.95, l, l * 1.06), k * (0.35 + 0.6 * day));
  };
  return {
    ...t, wet: w.wet, snow: w.snow,
    sun: grey(t.sun, 1), sunPower: t.sunPower * (1 - 0.82 * k * day), sunHaze: t.sunHaze.clone().multiplyScalar(1 - 0.9 * k * day),
    top: grey(t.top, 1 + 0.35 * day), horizon: grey(t.horizon, 0.8), haze: grey(t.haze, 0.85 + w.snow * 0.3),
    hazeDensity: t.hazeDensity * (1 + w.haze * (0.35 + 0.65 * day)),
    clouds: t.clouds + (1.35 - t.clouds) * k * day, stars: t.stars * (1 - k * w.snow), disc: t.disc * (1 - k * day),
    ambient: t.ambient * (1 + 0.12 * day),
  };
}

/** Cloud light is neutral, so a city's own colour cast fades with it. */
export function overcastGrade(g: Grade, k: number): Grade {
  const mix = (v: [number, number, number]) => {
    const m = (v[0] + v[1] + v[2]) / 3;
    return v.map((x) => x + (m - x) * k) as [number, number, number];
  };
  return { ...g, lift: mix(g.lift), gamma: mix(g.gamma), gain: mix(g.gain) };
}

/** Flakes around the camera, animated in the vertex shader. */
export function makeSnowfall(count: number): THREE.Points {
  const seed = new Float32Array(count * 4).map(() => Math.random());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: cityUniforms.uTime, uLampMap: cityUniforms.uLampMap, uMapHalf: cityUniforms.uMapHalf, uLampColor: cityUniforms.uLampColor, uHaze: cityUniforms.uHaze, uScale: { value: 400 } },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uMapHalf, uScale;
      uniform sampler2D uLampMap;
      uniform vec3 uLampColor, uHaze;
      varying vec4 vC;
      void main() {
        vec3 box = vec3(24.0, 12.0, 24.0);
        vec3 p = aSeed.xyz * box;
        p.y -= uTime * (1.1 + aSeed.w * 0.9);
        p.xz += vec2(sin(uTime * 0.7 + aSeed.x * 40.0), cos(uTime * 0.6 + aSeed.z * 40.0)) * 0.5 + uTime * vec2(0.5, 0.2);
        vec3 o = cameraPosition - box * 0.5;
        p = o + mod(p - o, box);
        float d = distance(p, cameraPosition);
        float lamp = texture2D(uLampMap, p.xz / (2.0 * uMapHalf) + 0.5).r;
        vC = vec4(uHaze * 1.5 + 0.04 + uLampColor * lamp * lamp * 0.7, 0.85 * smoothstep(0.6, 2.5, d) * smoothstep(12.0, 9.0, d));
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp((0.026 + 0.03 * aSeed.w) * uScale / max(0.5, -mv.z), 1.5, 14.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: 'varying vec4 vC; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC.rgb, vC.a * smoothstep(1.0, 0.3, r)); }',
  }));
  m.frustumCulled = false;
  return m;
}
