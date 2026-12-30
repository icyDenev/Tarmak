import * as THREE from 'three';
import type { CityId, TimeId } from '../config';
import { LEVEL_GLSL, readProbes, spreadProbes } from './lightProbes';

/**
 * Bounced light: how much of the sky a place sees, and what sunlit walls, streets and lamp-lit ground throw
 * back at it. All of it was worked out ahead of time (scripts/light/bake.mjs) for a sky, a sun and lamps of
 * brightness 1, so here it only has to be looked up and multiplied by what the time and the weather give.
 */
export const bounceUniforms = {
  /** 1 while a district with light probes is drawn. */
  uBounceOn: { value: 0 },
  uBounceSky: { value: null as THREE.Data3DTexture | null },
  uBounceSun: { value: null as THREE.Data3DTexture | null },
  uBounceWay: { value: null as THREE.Data3DTexture | null },
  /** Half the side of the district, and levels of probes. */
  uBounceSize: { value: new THREE.Vector2(1000, 5) },
  /** What a stored brightness of 1 stands for: sky, sun, lamps. */
  uBounceScale: { value: new THREE.Vector3(1, 1, 1) },
  /** The sky's mean colour as seen by the ground, and by a wall. */
  uSkyUp: { value: new THREE.Color() },
  uSkySide: { value: new THREE.Color() },
  /** Sunlight and lamplight. */
  uBounceSunLight: { value: new THREE.Color() },
  uBounceLampLight: { value: new THREE.Color() },
};

/** Light arriving at a surface from all around, but not straight from the sun or a lamp. */
export const BOUNCE_GLSL = /* glsl */ `
precision highp sampler3D;
uniform float uBounceOn;
uniform sampler3D uBounceSky, uBounceSun, uBounceWay;
uniform vec2 uBounceSize;
uniform vec3 uBounceScale, uSkyUp, uSkySide, uBounceSunLight, uBounceLampLight;
vec4 bounceSky, bounceSun, bounceWay;
/** How far the probes count here: all the way inside their square, not at all beyond it. */
float bounceShare(vec3 p) { return uBounceOn * smoothstep(0.0, 80.0, uBounceSize.x - max(abs(p.x), abs(p.z))); }
void readBounce(vec3 p, vec3 n, float agl) {
  // From a few metres in front of a wall, or the light of the yard behind it would show through.
  agl += n.y;
  vec3 at = vec3((p.xz + n.xz * 5.0) / (2.0 * uBounceSize.x) + 0.5, (${LEVEL_GLSL} + 0.5) / uBounceSize.y);
  bounceSky = texture(uBounceSky, at);
  bounceSun = texture(uBounceSun, at);
  bounceWay = texture(uBounceWay, at);
  bounceSky.r *= bounceSky.r * uBounceScale.x;
  bounceSun *= bounceSun * uBounceScale.yyyz;
  bounceSky.gba = (bounceSky.gba * 255.0 - 128.0) / 63.5;
  bounceWay = (bounceWay * 255.0 - 128.0) / 63.5;
  // The picture has one fixed exposure. An eye would open up in a deep street, so light is lifted where little sky is seen.
  float lift = pow(max(bounceSky.r * 2.0, 0.03), -0.5);
  bounceSky.r *= lift;
  bounceSun.rgb *= lift;
}
/** Share of the sky that lights a surface facing n: 1 on an open field. */
float skySeen(vec3 n) { return bounceSky.r * max(1.0 + dot(bounceSky.gba, n), 0.0); }
vec3 bounced(vec3 n) {
  return uBounceSunLight * bounceSun.rgb * max(1.0 + dot(bounceWay.rgb, n), 0.0) + uBounceLampLight * bounceSun.a * max(1.0 + bounceWay.a * n.y, 0.0);
}
`;

interface Slot {
  sun: THREE.Data3DTexture;
  way: THREE.Data3DTexture;
}
/** The light of one district on the graphics card. */
export interface BounceLight {
  half: number;
  n: number;
  levels: number;
  scale: [number, number, number];
  sky: THREE.Data3DTexture;
  day: Slot;
  evening: Slot;
}

function volume(data: Uint8Array, n: number, levels: number) {
  const t = new THREE.Data3DTexture(data as Uint8Array<ArrayBuffer>, n, n, levels);
  t.format = THREE.RGBAFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

const files = import.meta.glob<string>('../world/cities/*.light.bin', { query: '?url', import: 'default', eager: true });

/** Fetch and unpack the light of a district. Null where there is none or it cannot be read: the game then looks as it would without. */
export async function loadBounce(id: CityId): Promise<BounceLight | null> {
  const url = files[`../world/cities/${id}.light.bin`];
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(String(res.status));
    const p = readProbes(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const { half, n, levels, scale } = p;
    const s = spreadProbes(p);
    const slot = (d: { sun: Uint8Array; way: Uint8Array }): Slot => ({ sun: volume(d.sun, n, levels), way: volume(d.way, n, levels) });
    return { half, n, levels, scale, sky: volume(s.sky, n, levels), day: slot(s.day), evening: slot(s.evening) };
  } catch (err) {
    console.warn(`No bounced light for ${id}`, err);
    return null;
  }
}

/** Light a district with its probes, or stop doing so. */
export function useBounce(b: BounceLight | null, time: TimeId = 'day') {
  const u = bounceUniforms;
  u.uBounceOn.value = b ? 1 : 0;
  if (!b) return;
  const slot = time === 'golden' ? b.evening : b.day;
  u.uBounceSky.value = b.sky;
  u.uBounceSun.value = slot.sun;
  u.uBounceWay.value = slot.way;
  u.uBounceSize.value.set(b.half, b.levels);
  u.uBounceScale.value.set(...b.scale);
}

export function disposeBounce(b: BounceLight) {
  for (const t of [b.sky, b.day.sun, b.day.way, b.evening.sun, b.evening.way]) t.dispose();
}
