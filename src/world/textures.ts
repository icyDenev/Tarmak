import * as THREE from 'three';
import { clamp, makeRng, type Rng } from '../util';
import { FACADE } from '../config';

/**
 * Every texture in the game is drawn here at start-up, so nothing has to be downloaded.
 * Surfaces are packed in two texture arrays: `albedo` (rgb colour, a mask) and
 * `detail` (rg normal, b roughness, a metalness).
 */
export interface SurfaceSet {
  albedo: THREE.DataArrayTexture;
  detail: THREE.DataArrayTexture;
}

/** Ground layers. */
export const GROUND = { asphalt: 0, sidewalk: 1, cobble: 2, grass: 3, sand: 4, concrete: 5, water: 6 } as const;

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
  metal: Float32Array;
  mask: Float32Array;
  bump: number;
}

const newLayer = (size: number, bump: number): Layer => ({
  size, bump,
  color: new Uint8ClampedArray(size * size * 3),
  height: new Float32Array(size * size),
  rough: new Float32Array(size * size).fill(0.9),
  metal: new Float32Array(size * size),
  mask: new Float32Array(size * size),
});

function packLayers(layers: Layer[]): SurfaceSet {
  const n = layers[0].size;
  const a = new Uint8Array(n * n * 4 * layers.length);
  const d = new Uint8Array(n * n * 4 * layers.length);
  layers.forEach((l, li) => {
    const base = li * n * n * 4;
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
        d[o + 3] = clamp(l.metal[i], 0, 1) * 255;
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

  const asphalt = newLayer(n, 3.2);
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
      cracks[Math.floor(y) * n + Math.floor(x)] = 0.6;
    }
  }
  each(asphalt, (i) => {
    const speck = fine[i];
    asphalt.height[i] = speck * 0.9 - cracks[i] * 0.6;
    asphalt.rough[i] = 0.82 + speck * 0.16;
    asphalt.mask[i] = mid[i];
    const v = 66 + speck * 40 + (soft[i] - 0.5) * 26 - cracks[i] * 26;
    return [v, v, v * 1.03];
  });

  const sidewalk = newLayer(n, 4);
  const slabs = 4;
  const tone = new Float32Array(slabs * slabs).map(() => rng());
  each(sidewalk, (i, x, y) => {
    const u = (x / n) * slabs;
    const v = (y / n) * slabs;
    const e = Math.min(u % 1, 1 - (u % 1), v % 1, 1 - (v % 1));
    const joint = e < 0.018 ? 1 : 0;
    sidewalk.height[i] = joint ? 0 : 0.7 + fine[i] * 0.25;
    sidewalk.rough[i] = 0.86;
    sidewalk.mask[i] = mid[i];
    const c = 132 + tone[Math.floor(v) * slabs + Math.floor(u)] * 18 + (mid[i] - 0.5) * 40 + fine[i] * 14 - joint * 60;
    return [c, c * 0.985, c * 0.955];
  });

  const cobble = newLayer(n, 5);
  const rows = 16;
  const stones = new Float32Array(rows * rows).map(() => rng());
  each(cobble, (i, x, y) => {
    const v = (y / n) * rows;
    const row = Math.floor(v);
    const u = ((x / n) * rows + (row % 2) * 0.5) % rows;
    const fx = (u % 1) - 0.5;
    const fy = (v % 1) - 0.5;
    const dome = clamp(1 - (Math.abs(fx * 2.15) ** 5 + Math.abs(fy * 2.15) ** 5), 0, 1);
    cobble.height[i] = Math.sqrt(dome) * 1.4 + fine[i] * 0.2;
    cobble.rough[i] = 0.7 + (1 - dome) * 0.3;
    cobble.mask[i] = mid[i];
    const c = (dome > 0.05 ? 108 + stones[row * rows + Math.floor(u)] * 54 : 58) + fine[i] * 16;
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
  return packLayers([asphalt, sidewalk, cobble, grass, sand, concrete, water]);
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

// ---- facades ------------------------------------------------------------------------------------

/** A facade tile covers this many window bays and floors. */
export const FACADE_BAYS = 4;
export const BAY = 3.2;
export const FLOOR = 3.3;

/** Rasteriser that writes to every channel of a layer at once. Coordinates are 0..1, y up. */
class Painter {
  constructor(readonly l: Layer, private noise: Float32Array) {}
  rect(x0: number, y0: number, x1: number, y1: number, c: [number, number, number], h: number, rough = 0.85, metal = 0, mask = 0, grain = 16) {
    const n = this.l.size;
    for (let y = Math.max(0, Math.round(y0 * n)); y < Math.min(n, Math.round(y1 * n)); y++)
      for (let x = Math.max(0, Math.round(x0 * n)); x < Math.min(n, Math.round(x1 * n)); x++) {
        const i = y * n + x;
        const g = (this.noise[i] - 0.5) * grain;
        this.l.color[i * 3] = c[0] + g;
        this.l.color[i * 3 + 1] = c[1] + g;
        this.l.color[i * 3 + 2] = c[2] + g;
        this.l.height[i] = h;
        this.l.rough[i] = rough;
        this.l.metal[i] = metal;
        this.l.mask[i] = mask;
      }
  }
}

const GLASS: [number, number, number] = [26, 34, 42];

export function makeFacadeTextures(size: number): SurfaceSet {
  const rng = makeRng(99);
  const noise = tileNoise(size, 16, 5, rng, 0.6);
  const layers: Layer[] = [];
  const make = (index: number, bump: number, fn: (p: Painter) => void) => {
    const l = newLayer(size, bump);
    fn(new Painter(l, noise));
    layers[index] = l;
  };
  /** Run once per window: (left, bottom, bay size, column, row). */
  const bays = (fn: (x: number, y: number, s: number, i: number, j: number) => void) => {
    const s = 1 / FACADE_BAYS;
    for (let j = 0; j < FACADE_BAYS; j++) for (let i = 0; i < FACADE_BAYS; i++) fn(i * s, j * s, s, i, j);
  };
  /** A framed window with glazing bars. */
  const window = (p: Painter, x0: number, y0: number, x1: number, y1: number, frame: [number, number, number], cols: number, transom: boolean) => {
    const f = 0.0065;
    p.rect(x0, y0, x1, y1, frame, 0.35, 0.5);
    p.rect(x0 + f, y0 + f, x1 - f, y1 - f, GLASS, 0.1, 0.07, 0.1, 1, 4);
    for (let c = 1; c < cols; c++) {
      const x = x0 + ((x1 - x0) * c) / cols;
      p.rect(x - f / 2, y0, x + f / 2, y1, frame, 0.3, 0.5);
    }
    if (transom) p.rect(x0, y0 + (y1 - y0) * 0.72, x1, y0 + (y1 - y0) * 0.72 + f, frame, 0.3, 0.5);
  };

  make(FACADE.glass, 5, (p) => {
    p.rect(0, 0, 1, 1, [58, 64, 70], 0.6, 0.35, 0.8);
    bays((x, y, s) => {
      // Spandrel panel at the floor line, then a tall pane split by a mullion.
      p.rect(x, y, x + s, y + s * 0.2, [46, 58, 68], 0.4, 0.18, 0.4, 0, 6);
      for (const h of [0, 0.5]) p.rect(x + s * (h + 0.022), y + s * 0.22, x + s * (h + 0.478), y + s * 0.985, [30, 44, 56], 0.3, 0.05, 0.25, 1, 5);
    });
  });
  make(FACADE.grid, 5, (p) => {
    p.rect(0, 0, 1, 1, [196, 194, 188], 0.95, 0.7, 0, 0, 14);
    bays((x, y, s) => {
      p.rect(x + s * 0.13, y + s * 0.16, x + s * 0.87, y + s * 0.88, [92, 92, 90], 0.5, 0.7);
      window(p, x + s * 0.17, y + s * 0.18, x + s * 0.83, y + s * 0.86, [40, 42, 46], 2, false);
    });
  });
  make(FACADE.brick, 4, (p) => {
    const n = p.l.size;
    const across = 48;
    const down = 88;
    const tint = new Float32Array(across * down).map(() => rng());
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = (y / n) * down;
        const row = Math.floor(v);
        const u = ((x / n) * across + (row % 2) * 0.5) % across;
        const mortar = v % 1 < 0.16 || u % 1 < 0.09;
        const t = tint[row * across + Math.floor(u)];
        const i = y * n + x;
        const k = 0.82 + t * 0.34 + (noise[i] - 0.5) * 0.25;
        p.l.color[i * 3] = mortar ? 142 : 142 * k;
        p.l.color[i * 3 + 1] = mortar ? 132 : 78 * k;
        p.l.color[i * 3 + 2] = mortar ? 122 : 60 * k;
        p.l.height[i] = mortar ? 0.72 : 0.86;
        p.l.rough[i] = 0.92;
      }
    bays((x, y, s) => {
      p.rect(x + s * 0.24, y + s * 0.8, x + s * 0.76, y + s * 0.875, [186, 176, 160], 1.05, 0.85);
      p.rect(x + s * 0.24, y + s * 0.2, x + s * 0.76, y + s * 0.235, [186, 176, 160], 1.15, 0.85);
      window(p, x + s * 0.29, y + s * 0.235, x + s * 0.71, y + s * 0.8, [214, 208, 196], 1, false);
      p.rect(x + s * 0.29, y + s * 0.51, x + s * 0.71, y + s * 0.53, [214, 208, 196], 0.45, 0.6);
    });
  });
  make(FACADE.plaster, 4.5, (p) => {
    p.rect(0, 0, 1, 1, [214, 208, 196], 0.8, 0.93, 0, 0, 30);
    bays((x, y, s, i, j) => {
      p.rect(x, y, x + s, y + s * 0.035, [226, 220, 208], 1.1, 0.9); // string course
      p.rect(x + s * 0.23, y + s * 0.16, x + s * 0.77, y + s * 0.86, [232, 227, 216], 0.98, 0.9); // surround
      p.rect(x + s * 0.2, y + s * 0.86, x + s * 0.8, y + s * 0.905, [236, 231, 220], 1.25, 0.9); // cornice
      window(p, x + s * 0.29, y + s * 0.17, x + s * 0.71, y + s * 0.83, [228, 222, 210], 2, true);
      if ((i + j * 2) % 4 === 1) {
        // Balcony: slab and iron railing.
        p.rect(x + s * 0.12, y + s * 0.09, x + s * 0.88, y + s * 0.14, [188, 182, 170], 1.6, 0.9);
        for (let k = 0; k <= 12; k++) p.rect(x + s * (0.13 + k * 0.061), y + s * 0.14, x + s * (0.143 + k * 0.061), y + s * 0.36, [34, 34, 36], 1.5, 0.5, 0.5, 0, 2);
        p.rect(x + s * 0.12, y + s * 0.355, x + s * 0.88, y + s * 0.38, [34, 34, 36], 1.6, 0.5, 0.5, 0, 2);
      }
    });
  });
  make(FACADE.stone, 4.5, (p) => {
    p.rect(0, 0, 1, 1, [198, 190, 174], 0.8, 0.86, 0, 0, 34);
    for (let r = 0; r < 16; r++) {
      p.rect(0, r / 16, 1, r / 16 + 0.004, [150, 143, 130], 0.55, 0.9);
      for (let c = 0; c < 8; c++) p.rect((c + (r % 2) * 0.5) / 8, r / 16, (c + (r % 2) * 0.5) / 8 + 0.004, (r + 1) / 16, [150, 143, 130], 0.55, 0.9);
    }
    bays((x, y, s) => {
      p.rect(x + s * 0.0, y, x + s * 0.08, y + s, [210, 202, 186], 1.2, 0.85); // pilaster
      p.rect(x + s * 0.26, y + s * 0.14, x + s * 0.8, y + s * 0.18, [214, 206, 190], 1.3, 0.85);
      window(p, x + s * 0.3, y + s * 0.18, x + s * 0.76, y + s * 0.87, [70, 62, 52], 2, true);
    });
  });
  make(FACADE.deco, 4, (p) => {
    p.rect(0, 0, 1, 1, [236, 232, 224], 0.8, 0.9, 0, 0, 14);
    bays((x, y, s, i) => {
      p.rect(x, y + s * 0.84, x + s, y + s * 0.9, [252, 248, 240], 1.5, 0.85); // eyebrow ledge
      p.rect(x, y + s * 0.3, x + s, y + s * 0.325, [206, 196, 186], 0.95, 0.9);
      if (i === 0) for (let k = 0; k < 3; k++) p.rect(x + s * (0.03 + k * 0.05), y, x + s * (0.055 + k * 0.05), y + s, [250, 246, 238], 1.25, 0.85);
      window(p, x + s * 0.26, y + s * 0.34, x + s * 0.9, y + s * 0.82, [244, 244, 242], 3, false);
    });
  });
  make(FACADE.panel, 4, (p) => {
    p.rect(0, 0, 1, 1, [186, 184, 178], 0.8, 0.92, 0, 0, 36);
    bays((x, y, s, i) => {
      p.rect(x, y, x + s, y + s * 0.02, [120, 118, 114], 0.4, 0.95);
      p.rect(x, y, x + s * 0.014, y + s, [120, 118, 114], 0.4, 0.95);
      if (i % 2) {
        // Glazed loggia behind a parapet.
        p.rect(x + s * 0.08, y + s * 0.02, x + s * 0.94, y + s * 0.36, [206, 202, 192], 1.7, 0.88);
        window(p, x + s * 0.1, y + s * 0.37, x + s * 0.92, y + s * 0.9, [206, 204, 198], 3, false);
      } else window(p, x + s * 0.24, y + s * 0.3, x + s * 0.78, y + s * 0.84, [216, 214, 208], 2, false);
    });
  });
  make(FACADE.shop, 5, (p) => {
    // The shop layer is one storey tall and four shopfronts wide.
    p.rect(0, 0, 1, 1, [92, 88, 82], 0.8, 0.8);
    const awnings: [number, number, number][] = [[150, 40, 38], [34, 84, 70], [206, 200, 188], [38, 60, 104]];
    for (let i = 0; i < 4; i++) {
      const x = i / 4;
      p.rect(x, 0, x + 0.25, 0.12, [66, 64, 62], 0.95, 0.75);
      p.rect(x + 0.015, 0.12, x + 0.235, 0.7, [40, 40, 42], 0.6, 0.4, 0.5);
      p.rect(x + 0.022, 0.13, x + 0.15, 0.69, GLASS, 0.2, 0.06, 0.1, 1, 4);
      p.rect(x + 0.16, 0.02, x + 0.228, 0.69, GLASS, 0.2, 0.06, 0.1, 1, 4);
      p.rect(x + 0.005, 0.7, x + 0.245, 0.84, awnings[i], 1.7, 0.85, 0, 0, 10);
      p.rect(x, 0.9, x + 0.25, 1, [198, 192, 180], 1.3, 0.85);
    }
  });
  return packLayers(layers);
}

// ---- signs, sprites, paint ----------------------------------------------------------------------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

/** Neon signs for one city, stacked in rows. Row i holds signs[i] in colors[i % n]. */
export function makeSignTexture(signs: string[], colors: string[]): THREE.CanvasTexture {
  const { c, g } = canvas(512, 128 * signs.length);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  signs.forEach((text, i) => {
    const y = i * 128;
    const color = colors[i % colors.length];
    g.fillStyle = '#08080c';
    g.fillRect(0, y, 512, 128);
    g.strokeStyle = colors[(i + 1) % colors.length];
    g.lineWidth = 7;
    g.beginPath();
    g.roundRect(12, y + 12, 488, 104, 26);
    g.stroke();
    g.font = '800 78px "Overpass Variable", "Arial Narrow", sans-serif';
    g.fillStyle = color;
    g.fillText(text, 256, y + 72, 440);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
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
