import * as THREE from 'three';
import { REACH_GLSL } from '../engine/instancing';
import { cityMaterial } from '../engine/cityMaterial';
import type { Building, CityMap, Shop } from './osmLoader';
import { pointInArea } from './osmLoader';

/** A shop sign fixed to a wall. */
export interface Board {
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  height: number;
  shop: Shop;
}
/** The businesses of each building, by building index. A shop just outside a wall belongs to the nearest one. */
export function findTenants(map: CityMap): Map<number, Shop[]> {
  const CELL = 40;
  const cells = new Map<string, number[]>();
  map.buildings.forEach((b, i) => {
    if (b.base > 1) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const r = b.rings[0];
    for (let k = 0; k < r.length; k += 2) {
      x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]);
      z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]);
    }
    const pad = 9;
    for (let x = Math.floor((x0 - pad) / CELL); x <= Math.floor((x1 + pad) / CELL); x++)
      for (let z = Math.floor((z0 - pad) / CELL); z <= Math.floor((z1 + pad) / CELL); z++) {
        const k = `${x},${z}`;
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
  });
  const out = new Map<number, Shop[]>();
  for (const s of map.details.shops) {
    let best = -1, reach = 9;
    for (const i of cells.get(`${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`) ?? []) {
      const d = pointInArea(s.x, s.z, map.buildings[i]) ? 0 : edgeDistance(s.x, s.z, map.buildings[i]);
      if (d < reach) [best, reach] = [i, d];
    }
    if (best < 0) continue;
    const list = out.get(best);
    if (list) list.push(s);
    else out.set(best, [s]);
  }
  return out;
}
function edgeDistance(x: number, z: number, b: Building) {
  const r = b.rings[0];
  let d = Infinity;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    d = Math.min(d, Math.hypot(...offset(x, z, r[i], r[i + 1], r[j], r[j + 1])));
  }
  return d;
}
/** From the closest point of a segment to (x, z). */
function offset(x: number, z: number, ax: number, az: number, bx: number, bz: number): [number, number] {
  const dx = bx - ax, dz = bz - az;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return [x - ax - dx * t, z - az - dz * t];
}

const CELL_W = 512, CELL_H = 64, COLS = 3;
const FONTS = ['800 46px "Overpass Variable", "Arial Narrow", sans-serif', '700 44px Georgia, "Times New Roman", serif', '900 44px "Trebuchet MS", Verdana, sans-serif', 'italic 700 46px Georgia, serif'];

/** Every sign text of a city as white lettering in one single-channel texture. Colours are added per sign. */
export class SignAtlas {
  readonly texture: THREE.DataTexture;
  readonly rows: number;
  private cells = new Map<string, { i: number; w: number }>();
  get names() {
    return [...this.cells.keys()];
  }

  constructor(names: string[]) {
    const unique = [...new Set(names)];
    this.rows = Math.max(1, Math.ceil(unique.length / COLS));
    const w = CELL_W * COLS, h = CELL_H * this.rows;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    unique.forEach((text, i) => {
      let hash = 0;
      for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      g.font = FONTS[hash % FONTS.length];
      const wide = Math.min(CELL_W - 36, g.measureText(text).width);
      g.fillText(text, (i % COLS) * CELL_W + 18, Math.floor(i / COLS) * CELL_H + CELL_H / 2 + 3, wide);
      this.cells.set(text, { i, w: (wide + 36) / CELL_W });
    });
    const src = g.getImageData(0, 0, w, h).data;
    const red = new Uint8Array(w * h);
    for (let i = 0; i < red.length; i++) red[i] = src[i * 4 + 3];
    this.texture = new THREE.DataTexture(red, w, h, THREE.RedFormat);
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = 4;
    this.texture.needsUpdate = true;
  }
  /** Width of a sign divided by its height. */
  aspect(name: string) {
    return (this.cells.get(name)!.w * CELL_W) / CELL_H;
  }
  /** u, v of the top left corner, then width and height in the texture. */
  rect(name: string): [number, number, number, number] {
    const { i, w } = this.cells.get(name)!;
    return [(i % COLS) / COLS, Math.floor(i / COLS) / this.rows, w / COLS, 1 / this.rows];
  }
}

export function signMaterial(atlas: SignAtlas) {
  return cityMaterial(new THREE.MeshStandardMaterial({ roughness: 0.45 }), {
    key: 'shop-sign',
    uniforms: { uSigns: { value: atlas.texture } },
    vertexPars: `attribute float iReach; ${REACH_GLSL} attribute vec4 iRect; attribute vec3 iBack; attribute vec3 iInk; varying vec3 vSign; varying vec3 vBack; varying vec3 vInk; varying vec2 vEdge;`,
    // Both faces read from left to right. A negative height marks a sign that has fallen and gone dark.
    vertexMain: 'vSign = vec3(iRect.xy + vec2(uv.x, 1.0 - uv.y) * vec2(iRect.z, abs(iRect.w)), abs(normal.z) * (iRect.w < 0.0 ? 0.8 : 1.0)); vBack = iBack; vInk = iInk; vEdge = uv; transformed *= reachFade();',
    fragmentPars: 'varying vec3 vSign; varying vec3 vBack; varying vec3 vInk; varying vec2 vEdge; uniform sampler2D uSigns; float ink;',
    color: 'ink = vSign.z > 0.5 ? smoothstep(0.25, 0.75, texture2D(uSigns, vSign.xy).r) : 0.0; diffuseColor.rgb = mix(vBack, vInk, ink);',
    // Letters are lit from behind at night and the panel glows a little.
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uNight * mix(0.35, 2.6, ink) * step(0.9, vSign.z);',
  });
}
