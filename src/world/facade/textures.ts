import * as THREE from 'three';
import { clamp, makeRng } from '../../util';
import { tileNoise } from '../textures';
import { drawScenes, SHOP_SCENES, TRADES } from './goods';
import type { CityId } from '../../config';
import { BAY, FLOOR, layerOf, ModulePainter, modulesOf, MODULES } from './modules';
import { motifs } from './motifs';
import { ROOM_SCENES, ROOMS } from './rooms';

export interface FacadeSet {
  /** Colour, and in alpha what the surface does: 0 takes the wall's tint, 0.5 keeps its own, 1 is glass. */
  albedo: THREE.DataArrayTexture;
  /** Normal x and y, roughness. */
  detail: THREE.DataArrayTexture;
  /** Two texels per module: the recessed opening (x, y, w, h as shares); its depth, the number of alternatives, its layer in the pictures, and half of how coarse its plaster is, plus 1 for offices. Then two texels per row of modules: how many, and their numbers. */
  meta: THREE.DataTexture;
  /** Shop interiors: back wall and window display of every trade. */
  goods: THREE.DataArrayTexture;
  /** Rooms without a shop window, seen only through a broken wall, so at half the detail. */
  rooms: THREE.DataArrayTexture;
  dispose(): void;
}

function arrayTexture(data: Uint8Array<ArrayBuffer>, w: number, h: number, layers: number, srgb: boolean, repeat = false) {
  const t = new THREE.DataArrayTexture(data, w, h, layers);
  t.format = THREE.RGBAFormat;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Draw the modules that a city uses at `n` pixels per side. */
export function makeFacadeSet(n: number, city: CityId): FacadeSet {
  const noise = tileNoise(n, 16, 5, makeRng(99), 0.7);
  const used = modulesOf(city), count = used.length;
  const albedo = new Uint8Array(n * n * 4 * count);
  const detail = new Uint8Array(n * n * 4 * count);
  const rows = motifs(), tall = Math.max(MODULES.length, rows.length);
  const meta = new Float32Array(tall * 4 * 4);
  rows.forEach((row, i) => meta.set([row.length, ...row.map(layerOf)], i * 16 + 8));
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    return c.getContext('2d', { willReadFrequently: true })!;
  };
  const g = make(), d = make();
  const z = new Float32Array(n * n);
  used.forEach((id, li) => {
    const m = MODULES[id];
    const high = m.high ?? FLOOR;
    const p = new ModulePainter(g, d, n, id, high);
    m.draw(p);
    const [x, y, w, h] = p.recess;
    meta.set([x / BAY, y / high, w / BAY, h / high, p.depth, m.alts ?? 1, li, clamp(p.grain * 7, 0.2, 1) * 0.499 + (m.office ? 1 : 0)], id * 16);
    const c = g.getImageData(0, 0, n, n).data, e = d.getImageData(0, 0, n, n).data;
    // Canvas rows run downwards, texture rows upwards.
    for (let v = 0; v < n; v++)
      for (let u = 0; u < n; u++) {
        const from = ((n - 1 - v) * n + u) * 4, i = v * n + u, o = (li * n * n + i) * 4;
        const wall = clamp(1 - e[from + 2] / 64, 0, 1);
        const speck = 1 + (noise[i] - 0.5) * 2 * (0.03 + p.grain * wall);
        albedo[o] = clamp(c[from] * speck, 0, 255);
        albedo[o + 1] = clamp(c[from + 1] * speck, 0, 255);
        albedo[o + 2] = clamp(c[from + 2] * speck, 0, 255);
        albedo[o + 3] = e[from + 2];
        z[i] = (e[from] - 128) / 420 + noise[i] * p.grain * 0.12 * wall;
        detail[o + 2] = e[from + 1];
      }
    const px = (2 * BAY) / n;
    for (let v = 0; v < n; v++)
      for (let u = 0; u < n; u++) {
        const i = v * n + u, o = (li * n * n + i) * 4;
        const nx = -(z[v * n + Math.min(n - 1, u + 1)] - z[v * n + Math.max(0, u - 1)]) / px;
        const ny = -(z[Math.min(n - 1, v + 1) * n + u] - z[Math.max(0, v - 1) * n + u]) / px;
        const k = 1 / Math.hypot(nx, ny, 1);
        detail[o] = (nx * k * 0.5 + 0.5) * 255;
        detail[o + 1] = (ny * k * 0.5 + 0.5) * 255;
      }
  });
  const info = new THREE.DataTexture(meta, 4, tall, THREE.RGBAFormat, THREE.FloatType);
  info.needsUpdate = true;
  const half = Math.max(128, n / 2);
  const set = {
    albedo: arrayTexture(albedo, n, n, count, true), detail: arrayTexture(detail, n, n, count, false), meta: info,
    goods: arrayTexture(drawScenes(TRADES.map((t) => SHOP_SCENES[t]), n), n * 2, n, TRADES.length * 2, true, true),
    rooms: arrayTexture(drawScenes(ROOMS.map((r) => ROOM_SCENES[r]), half), half * 2, half, ROOMS.length * 2, true, true),
  };
  return { ...set, dispose: () => Object.values(set).forEach((t) => t.dispose()) };
}
