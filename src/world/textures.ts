import * as THREE from 'three';
import { clamp, makeRng, type Rng } from '../util';

/**
 * Every texture in the game is drawn here at start-up, so nothing has to be downloaded.
 * Surfaces are packed in two texture arrays: `albedo` (rgb colour, a mask) and
 * `detail` (rg normal, b roughness, a height).
 */
export interface SurfaceSet {
  albedo: THREE.DataArrayTexture;
  detail: THREE.DataArrayTexture;
}

/** Ground layers. */
export const GROUND = { asphalt: 0, sidewalk: 1, cobble: 2, grass: 3, sand: 4, concrete: 5, water: 6, pavers: 7 } as const;

// ---- noise --------------------------------------------------------------------------------------

/** Tileable value noise with several octaves, 0..1. */
export function tileNoise(size: number, cells: number, octaves: number, rng: Rng, gain = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    if (n > size) break;
    const grid = new Float32Array(n * n).map(() => rng());
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * n;
      const y0 = Math.floor(fy);
      const ty = (fy - y0) ** 2 * (3 - 2 * (fy - y0));
      const r0 = y0 * n;
      const r1 = ((y0 + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n;
        const x0 = Math.floor(fx);
        const tx = (fx - x0) ** 2 * (3 - 2 * (fx - x0));
        const x1 = (x0 + 1) % n;
        const a = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * tx;
        const b = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * tx;
        out[y * size + x] += (a + (b - a) * ty) * amp;
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// ---- layer assembly -----------------------------------------------------------------------------

interface Layer {
  size: number;
  /** rgb 0..255 */
  color: Uint8ClampedArray;
  height: Float32Array;
  rough: Float32Array;
  mask: Float32Array;
  bump: number;
}

const newLayer = (size: number, bump: number): Layer => ({
  size, bump,
  color: new Uint8ClampedArray(size * size * 3),
  height: new Float32Array(size * size),
  rough: new Float32Array(size * size).fill(0.9),
  mask: new Float32Array(size * size),
});

function packLayers(layers: Layer[]): SurfaceSet {
  const n = layers[0].size;
  const a = new Uint8Array(n * n * 4 * layers.length);
  const d = new Uint8Array(n * n * 4 * layers.length);
  layers.forEach((l, li) => {
    const base = li * n * n * 4;
    let top = 0.001;
    for (const h of l.height) top = Math.max(top, h);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const o = base + i * 4;
        a[o] = l.color[i * 3];
        a[o + 1] = l.color[i * 3 + 1];
        a[o + 2] = l.color[i * 3 + 2];
        a[o + 3] = clamp(l.mask[i], 0, 1) * 255;
        const hx = l.height[y * n + ((x + 1) % n)] - l.height[y * n + ((x + n - 1) % n)];
        const hy = l.height[((y + 1) % n) * n + x] - l.height[((y + n - 1) % n) * n + x];
        const nx = -hx * l.bump;
        const ny = -hy * l.bump;
        const k = 1 / Math.hypot(nx, ny, 1);
        d[o] = (nx * k * 0.5 + 0.5) * 255;
        d[o + 1] = (ny * k * 0.5 + 0.5) * 255;
        d[o + 2] = clamp(l.rough[i], 0, 1) * 255;
        d[o + 3] = clamp(l.height[i] / top, 0, 1) * 255;
      }
  });
  const make = (data: Uint8Array<ArrayBuffer>, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(data, n, n, layers.length);
    t.format = THREE.RGBAFormat;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { albedo: make(a, true), detail: make(d, false) };
}

// ---- ground -------------------------------------------------------------------------------------

export function makeGroundTextures(size: number): SurfaceSet {
  const rng = makeRng(7);
  const n = size;
  const fine = tileNoise(n, 64, 3, rng, 0.7);
  const mid = tileNoise(n, 8, 4, rng);
  const soft = tileNoise(n, 3, 3, rng);
  const each = (l: Layer, fn: (i: number, x: number, y: number) => [number, number, number]) => {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const c = fn(i, x, y);
        l.color[i * 3] = c[0];
        l.color[i * 3 + 1] = c[1];
        l.color[i * 3 + 2] = c[2];
      }
    return l;
  };

  const asphalt = newLayer(n, 2);
  // Cracks: a few random walks that wrap around the tile.
  const cracks = new Float32Array(n * n);
  for (let k = 0; k < 7; k++) {
    let x = rng() * n;
    let y = rng() * n;
    let dir = rng() * Math.PI * 2;
    for (let s = 0; s < n * 0.6; s++) {
      dir += (rng() - 0.5) * 0.7;
      x = (x + Math.cos(dir) + n) % n;
      y = (y + Math.sin(dir) + n) % n;
      // They open and close along the way.
      cracks[Math.floor(y) * n + Math.floor(x)] = 0.6 * clamp(Math.sin(s * 0.045 + k) + 0.5, 0, 1);
    }
  }
  // The stones themselves are too small for this picture; see micro.ts.
  const speckle = new Float32Array(n * n).map(() => rng());
  each(asphalt, (i) => {
    asphalt.height[i] = 0.7 + soft[i] * 0.2 + fine[i] * 0.1 - cracks[i] * 0.35;
    asphalt.rough[i] = 0.8 + fine[i] * 0.12;
    asphalt.mask[i] = mid[i];
    const v = 74 + speckle[i] * 14 + fine[i] * 10 + (soft[i] - 0.5) * 26 - cracks[i] * 60;
    return [v, v, v * 1.03];
  });

  /** Height of a block with rounded edges, 0 in the joint; `e` is the distance to its edge in metres. */
  const block = (e: number, joint: number, round: number) => {
    const t = clamp((e - joint) / round, 0, 1);
    return Math.sqrt(t * (2 - t));
  };
  const sidewalk = newLayer(n, 4);
  const slabs = 4;
  const tone = new Float32Array(slabs * slabs).map(() => rng());
  // No slab lies quite level with its neighbours.
  const tip = new Float32Array(slabs * slabs * 2).map(() => rng() - 0.5);
  each(sidewalk, (i, x, y) => {
    const u = (x / n) * slabs, v = (y / n) * slabs;
    const k = Math.floor(v) * slabs + Math.floor(u);
    const e = Math.min(u % 1, 1 - (u % 1), v % 1, 1 - (v % 1)) * 1.2;
    const up = block(e, 0.012, 0.022);
    sidewalk.height[i] = up * (0.8 + ((u % 1) - 0.5) * tip[k * 2] * 0.5 + ((v % 1) - 0.5) * tip[k * 2 + 1] * 0.5 + (fine[i] - 0.5) * 0.08);
    sidewalk.rough[i] = 0.92 - up * 0.12;
    sidewalk.mask[i] = mid[i];
    const c = 132 + tone[k] * 18 + (mid[i] - 0.5) * 40 + fine[i] * 14 - (1 - up) * 62;
    return [c, c * 0.985, c * 0.955];
  });

  const cobble = newLayer(n, 5);
  const rows = 16;
  const stones = new Float32Array(rows * rows).map(() => rng());
  each(cobble, (i, x, y) => {
    const v = (y / n) * rows;
    const row = Math.floor(v);
    const u = ((x / n) * rows + (row % 2) * 0.5) % rows;
    const stone = stones[row * rows + Math.floor(u)];
    const fx = (u % 1) - 0.5 + (fine[i] - 0.5) * 0.05;
    const fy = (v % 1) - 0.5 + (mid[i] - 0.5) * 0.08;
    const dome = clamp(1 - (Math.abs(fx * 2.15) ** 5 + Math.abs(fy * 2.15) ** 5), 0, 1);
    cobble.height[i] = Math.sqrt(dome) * (1.15 + stone * 0.25) + fine[i] * 0.12;
    // Feet and tyres polish the crowns.
    cobble.rough[i] = 0.95 - Math.sqrt(dome) * (0.32 + stone * 0.12);
    cobble.mask[i] = mid[i];
    const c = (dome > 0.05 ? 108 + stone * 54 : 58) + fine[i] * 16;
    return [c * 1.02, c * 0.95, c * 0.82];
  });

  const grass = newLayer(n, 3);
  each(grass, (i) => {
    grass.height[i] = fine[i];
    grass.rough[i] = 0.97;
    grass.mask[i] = mid[i];
    const c = 0.55 + fine[i] * 0.6 + (mid[i] - 0.5) * 0.6;
    return [62 * c, 88 * c, 38 * c];
  });

  const sand = newLayer(n, 1.6);
  each(sand, (i, _x, y) => {
    const ripple = Math.sin((y / n) * Math.PI * 2 * 18 + mid[i] * 9) * 0.5 + 0.5;
    sand.height[i] = ripple * 0.5 + fine[i] * 0.5;
    sand.rough[i] = 0.95;
    sand.mask[i] = mid[i];
    const c = 0.84 + fine[i] * 0.16 + (soft[i] - 0.5) * 0.2;
    return [226 * c, 204 * c, 160 * c];
  });

  const concrete = newLayer(n, 2);
  each(concrete, (i) => {
    concrete.height[i] = fine[i] * 0.6;
    concrete.rough[i] = 0.9;
    concrete.mask[i] = mid[i];
    const c = 84 + (mid[i] - 0.5) * 44 + fine[i] * 22 + (soft[i] - 0.5) * 26;
    return [c, c * 0.98, c * 0.94];
  });

  const water = newLayer(n, 5);
  const waves = tileNoise(n, 6, 4, rng, 0.55);
  each(water, (i) => {
    water.height[i] = waves[i] * 3;
    water.rough[i] = 0.06;
    return [10, 34, 44];
  });
  // Flat rectangular stones in a running bond; the shader gives them their colour.
  const pavers = newLayer(n, 4);
  const across = 8, courses = 16;
  const shade = new Float32Array(across * courses).map(() => rng());
  each(pavers, (i, x, y) => {
    const v = (y / n) * courses, row = Math.floor(v);
    const u = ((x / n) * across + (row % 2) * 0.5) % across;
    const stone = shade[row * across + Math.floor(u)];
    // 2.6 m to a tile, so the stones are 33 by 16 cm.
    const up = block(Math.min(Math.min(u % 1, 1 - (u % 1)) * 0.325, Math.min(v % 1, 1 - (v % 1)) * 0.1625), 0.004, 0.012);
    pavers.height[i] = up * (0.7 + stone * 0.25 + (fine[i] - 0.5) * 0.06);
    pavers.rough[i] = 0.92 - up * (0.12 + stone * 0.1);
    pavers.mask[i] = mid[i];
    const c = 88 + up * (38 + stone * 30) + (mid[i] - 0.5) * 34 + fine[i] * 14;
    return [c, c, c];
  });
  return packLayers([asphalt, sidewalk, cobble, grass, sand, concrete, water, pavers]);
}

/** Low-frequency noise used for puddles, clouds and dirt. Four independent channels. */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  [[4, 5], [8, 4], [3, 6], [16, 3]].forEach(([cells, oct], c) => {
    const f = tileNoise(size, cells, oct, makeRng(31 + c));
    for (let i = 0; i < f.length; i++) data[i * 4 + c] = clamp((f[i] - 0.5) * 1.7 + 0.5, 0, 1) * 255;
  });
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ---- signs, sprites, paint ----------------------------------------------------------------------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Fine metallic flake normals for car paint. */
export function makeFlakeNormal(): THREE.DataTexture {
  const n = 128;
  const rng = makeRng(5);
  const d = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    d[i * 4] = 128 + (rng() - 0.5) * 90;
    d[i * 4 + 1] = 128 + (rng() - 0.5) * 90;
    d[i * 4 + 2] = 255;
    d[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function makeSoftDot(): THREE.CanvasTexture {
  const { c, g } = canvas(64, 64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
