import type * as THREE from 'three';
import { smoothstep } from '../util';

/**
 * Where standing water lies. The ground shader draws puddles from the same formula, so a wheel that
 * looks as if it is in the water is.
 */
export const PUDDLE = { broad: 61, fine: 17, lo: 0.53, hi: 0.68, kerb: 0.16, kerbWidth: 1.6, steep: 0.955, flat: 0.995 };
/** Metres of water in the middle of a full puddle. */
export const PUDDLE_DEPTH = 0.024;

/** One channel of a repeating noise texture, filtered as the GPU does. */
export function sampleNoise(tex: THREE.DataTexture, u: number, v: number, channel: number) {
  const { data, width: n } = tex.image as { data: Uint8Array; width: number };
  const x = u * n - 0.5, y = v * n - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const at = (i: number, j: number) => data[((((j % n) + n) % n) * n + (((i % n) + n) % n)) * 4 + channel] / 255;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}

/** 0..1, how deep the water is. `toKerb` is the distance to the edge of the carriageway, or negative off it; `up` is the height of the ground's normal, 1 where it is flat. */
export function puddleAt(noise: THREE.DataTexture, x: number, z: number, toKerb: number, up = 1) {
  const gutter = toKerb >= 0 ? smoothstep(PUDDLE.kerbWidth, 0, toKerb) * PUDDLE.kerb : 0;
  const level = sampleNoise(noise, x / PUDDLE.broad, z / PUDDLE.broad, 0) * 0.75 + sampleNoise(noise, x / PUDDLE.fine, z / PUDDLE.fine, 1) * 0.25 + gutter;
  return smoothstep(PUDDLE.lo, PUDDLE.hi, level) * smoothstep(PUDDLE.steep, PUDDLE.flat, up);
}
