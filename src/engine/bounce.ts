import * as THREE from 'three';
import type { CityId, TimeId } from '../config';
import { BounceField } from './bounceField';
import { FIELD_BLOCKS } from './bounceTiles';
import { LEVEL_GLSL, readField, readProbes, spreadProbes } from './lightProbes';

/**
 * Bounced light: how much of the sky a place sees, and what sunlit walls, streets and lamp-lit ground throw
 * back at it. All of it was worked out ahead of time (scripts/light/bake.mjs) for a sky, a sun and lamps of
 * brightness 1, so here it only has to be looked up and multiplied by what the time and the weather give.
 */
export const bounceUniforms = {
  /** 1 while a district with light probes is drawn. */
  uBounceOn: { value: 0 },
  /**
   * Everything the probes know, in blocks on top of each other: sky, then sunlight and its direction for each sun.
   * One texture and not several, because phones allow only 16 in a shader and the ground needs most of them.
   */
  uBounce: { value: null as THREE.Data3DTexture | null },
  /** Half the side of the square that the texture covers, levels of probes, blocks in the texture, and the block of the sun that shines. */
  uBounceSize: { value: new THREE.Vector4(1000, 5, 5, 1) },
  /** Middle of the square where the light is used, and how far it reaches to each side. */
  uBounceAt: { value: new THREE.Vector3(0, 0, 1000) },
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
uniform sampler3D uBounce;
uniform vec4 uBounceSize;
uniform vec3 uBounceAt, uBounceScale, uSkyUp, uSkySide, uBounceSunLight, uBounceLampLight;
vec4 bounceSky, bounceSun, bounceWay;
/** How far the probes count here: all the way inside their square, not at all beyond it. */
float bounceShare(vec3 p) { return uBounceOn * smoothstep(0.0, 80.0, uBounceAt.z - max(abs(p.x - uBounceAt.x), abs(p.z - uBounceAt.y))); }
void readBounce(vec3 p, vec3 n, float agl) {
  // From a few metres in front of a wall, or the light of the yard behind it would show through.
  agl += n.y;
  // Never past the last level, or the next block would shine through.
  vec3 at = vec3((p.xz + n.xz * 5.0) / (2.0 * uBounceSize.x) + 0.5, min(${LEVEL_GLSL} + 0.5, uBounceSize.y - 0.5) / (uBounceSize.y * uBounceSize.z));
  vec3 up = vec3(0.0, 0.0, 1.0 / uBounceSize.z);
  bounceSky = texture(uBounce, at);
  bounceSun = texture(uBounce, at + up * uBounceSize.w);
  bounceWay = texture(uBounce, at + up * (uBounceSize.w + 1.0));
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

/** The light of one district on the graphics card. */
interface DistrictLight {
  half: number;
  levels: number;
  scale: [number, number, number];
  texture: THREE.Data3DTexture;
}
export type BounceLight = DistrictLight | BounceField;

/** Sky, day and its direction, evening and its direction. */
const BLOCKS = 5;

const files = import.meta.glob<string>('../world/cities/*.light.bin', { query: '?url', import: 'default', eager: true });

/** Fetch and unpack the light of a district. Null where there is none or it cannot be read: the game then looks as it would without. */
export async function loadBounce(id: CityId): Promise<BounceLight | null> {
  const url = files[`../world/cities/${id}.light.bin`];
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const bytes = new Uint8Array(await res.arrayBuffer());
    const city = readField(bytes);
    if (city) return new BounceField({ head: city.head, body: bytes.slice(city.start) });
    const p = readProbes(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const { half, n, levels, scale } = p;
    const s = spreadProbes(p);
    const size = n * n * levels * 4;
    const data = new Uint8Array(size * BLOCKS);
    [s.sky, s.day.sun, s.day.way, s.evening.sun, s.evening.way].forEach((b, i) => data.set(b, i * size));
    const texture = new THREE.Data3DTexture(data, n, n, levels * BLOCKS);
    texture.format = THREE.RGBAFormat;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = texture.wrapR = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return { half, levels, scale, texture };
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
  u.uBounce.value = b.texture;
  if (b instanceof BounceField) {
    b.use(time === 'golden');
    u.uBounceAt.value = b.at;
    u.uBounceSize.value.set(b.half, b.levels, FIELD_BLOCKS, 1);
  } else {
    u.uBounceAt.value = new THREE.Vector3(0, 0, b.half);
    u.uBounceSize.value.set(b.half, b.levels, BLOCKS, time === 'golden' ? 3 : 1);
  }
  u.uBounceScale.value.set(...b.scale);
}

export function disposeBounce(b: BounceLight) {
  if (b instanceof BounceField) b.dispose();
  else b.texture.dispose();
}
