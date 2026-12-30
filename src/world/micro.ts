import * as THREE from 'three';
import { clamp, makeRng, type Rng } from '../util';
import { tileNoise } from './textures';

/**
 * The fine grain of surfaces: stones in the asphalt, pores, plaster, brush marks. Seen from a car these are
 * a few millimetres high, so they are shared, small tiles laid over the coarser pictures, and fade with distance.
 * Every layer holds the slope (rg), the height (b) and a tone for each stone or grain (a).
 */
export const MICRO = { asphalt: 0, concrete: 1, plaster: 2, metal: 3, grass: 4, sand: 5 } as const;
export type MicroId = keyof typeof MICRO;
/** Side of one tile in metres. */
export const MICRO_SIZE: Record<MicroId, number> = { asphalt: 0.62, concrete: 0.7, plaster: 0.6, metal: 0.5, grass: 0.8, sand: 0.4 };

export interface Relief {
  /** Millimetres. */
  height: Float32Array;
  tone: Float32Array;
}

/** Rounded stones packed side by side, wrapping at the edges. `gap` is how much of the space between them is binder. */
function stones(n: number, cells: number, rng: Rng, gap: number, high: number): Relief {
  const cx = new Float32Array(cells * cells).map(() => 0.12 + rng() * 0.76);
  const cy = new Float32Array(cells * cells).map(() => 0.12 + rng() * 0.76);
  const level = new Float32Array(cells * cells).map(() => 0.45 + rng() * 0.55);
  const shade = new Float32Array(cells * cells).map(() => rng());
  const height = new Float32Array(n * n), tone = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x / n) * cells, v = (y / n) * cells;
      let a = 9, b = 9, best = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const gx = Math.floor(u) + i, gy = Math.floor(v) + j;
          const k = ((gy + cells) % cells) * cells + ((gx + cells) % cells);
          const d = Math.hypot(gx + cx[k] - u, gy + cy[k] - v);
          if (d < a) {
            b = a;
            a = d;
            best = k;
          } else if (d < b) b = d;
        }
      // Flat on top, falling away quickly at the edge.
      const edge = clamp((b - a - gap) / 0.34, 0, 1);
      height[y * n + x] = high * level[best] * Math.sqrt(edge * (2 - edge));
      tone[y * n + x] = edge > 0 ? 0.2 + shade[best] * 0.8 : 0;
    }
  return { height, tone };
}

/** All layers as heights in millimetres; `n` texels a side. */
export function microReliefs(n: number): Record<MicroId, Relief> {
  const rng = makeRng(404);
  const map = (fn: (i: number, x: number, y: number) => [number, number]): Relief => {
    const height = new Float32Array(n * n), tone = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) [height[y * n + x], tone[y * n + x]] = fn(y * n + x, x, y);
    return { height, tone };
  };
  const fine = tileNoise(n, 64, 2, rng, 0.7), mid = tileNoise(n, 16, 4, rng, 0.62), soft = tileNoise(n, 5, 4, rng);

  const asphalt = stones(n, 52, rng, 0.05, 1.7);
  for (let i = 0; i < n * n; i++) asphalt.height[i] += fine[i] * 0.5 + mid[i] * 0.6;

  // Cast concrete: nearly flat, sanded, with small round pores.
  const pores = stones(n, 30, rng, 0.4, 1);
  const concrete = map((i) => {
    const pore = pores.tone[i] > 0.86 ? pores.height[i] : 0;
    return [fine[i] * 0.55 + mid[i] * 0.5 - pore * 1.3, clamp(0.35 + mid[i] * 0.5 - pore * 0.5, 0, 1)];
  });
  // Rendered walls: grains of sand dragged about by the float.
  const plaster = map((i) => {
    const lump = Math.abs(mid[i] - 0.5) * 2;
    return [fine[i] * 1.0 + (1 - lump) * 1.1 + soft[i] * 0.8, clamp(0.3 + (1 - lump) * 0.35 + (fine[i] - 0.5) * 0.7, 0, 1)];
  });
  // Paint over metal: a soft orange peel.
  const metal = map((i) => [soft[i] * 1.0 + mid[i] * 0.35, soft[i]]);
  const sand = map((i) => [fine[i] * 0.9 + mid[i] * 1.2, fine[i]]);

  // Turf: short blades lying every which way, the later ones on top.
  const grass: Relief = { height: new Float32Array(n * n), tone: new Float32Array(n * n) };
  for (let k = 0; k < n * 14; k++) {
    let x = rng() * n, y = rng() * n, a = rng() * Math.PI * 2;
    const long = n * (0.03 + rng() * 0.06), shade = rng(), top = (k / (n * 14)) * 3.5;
    for (let s = 0; s < long; s++) {
      a += (rng() - 0.5) * 0.12;
      x = (x + Math.cos(a) + n) % n;
      y = (y + Math.sin(a) + n) % n;
      const i = (Math.floor(y) % n) * n + (Math.floor(x) % n);
      grass.height[i] = top + (s / long) * 2.5;
      grass.tone[i] = 0.25 + shade * 0.5 + (s / long) * 0.25;
    }
  }
  return { asphalt, concrete, plaster, metal, grass, sand };
}

export function makeMicroTexture(anisotropy = 2, n = 256): THREE.DataArrayTexture {
  const reliefs = microReliefs(n);
  const ids = Object.keys(MICRO) as MicroId[];
  const data = new Uint8Array(n * n * 4 * ids.length);
  for (const id of ids) {
    const { height: h, tone } = reliefs[id];
    let lo = Infinity, hi = -Infinity;
    for (const v of h) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const mm = (2000 * MICRO_SIZE[id]) / n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x, o = (MICRO[id] * n * n + i) * 4;
        const nx = (h[y * n + ((x + n - 1) % n)] - h[y * n + ((x + 1) % n)]) / mm;
        const ny = (h[((y + n - 1) % n) * n + x] - h[((y + 1) % n) * n + x]) / mm;
        const k = 1 / Math.hypot(nx, ny, 1);
        data[o] = Math.round((nx * k * 0.5 + 0.5) * 255);
        data[o + 1] = Math.round((ny * k * 0.5 + 0.5) * 255);
        data[o + 2] = ((h[i] - lo) / (hi - lo)) * 255;
        data[o + 3] = clamp(tone[i], 0, 1) * 255;
      }
  }
  const t = new THREE.DataArrayTexture(data, n, n, ids.length);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
