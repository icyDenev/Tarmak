import * as THREE from 'three';
import { FACADE, type CityConfig } from '../config';
import { BREACH_GLSL, breachUniforms } from '../engine/breach';
import { cityMaterial } from '../engine/cityMaterial';
import { makeRng, pick, type Rng } from '../util';
import type { CollisionWorld } from './collision';
import { flatArea, triangulate } from './ground';
import { groundAt } from './terrain';
import { pointInArea, type Building, type CityMap, type Shop } from './osmLoader';
import { findTenants, hangSigns, SignAtlas, type Board, type Front } from './shops';
import { BAY, FACADE_BAYS, FLOOR, type SurfaceSet } from './textures';

const CHUNK = 500;
const SHOP_HEIGHT = 4;
/** Roof codes share the facade-layer attribute. */
const ROOF_FLAT = 20;
const ROOF_TILE = 21;
const ROOF_METAL = 22;

class ChunkBuilder {
  /** Height added to everything: the ground floor of the building being added. */
  y0 = 0;
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  /** layer, seed, shop flag, share of lit windows */
  fac: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  vert(x: number, y: number, z: number, n: number[], u: number, v: number, f: number[], c: THREE.Color) {
    this.pos.push(x, y + this.y0, z);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.fac.push(...f);
    this.col.push(c.r, c.g, c.b);
    return this.pos.length / 3 - 1;
  }
  /** Flat polygon from world points, wound so that it faces `up`. */
  face(p: number[][], f: number[], c: THREE.Color) {
    const a = new THREE.Vector3(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]);
    const b = new THREE.Vector3(p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]);
    const n = a.cross(b).normalize();
    if (n.y < 0) {
      n.negate();
      p = p.slice().reverse();
    }
    // Tile rows run across the slope.
    const l = Math.hypot(n.x, n.z);
    const ids = p.map((q) => this.vert(q[0], q[1], q[2], [n.x, n.y, n.z],
      l > 0.05 ? (q[0] * n.z - q[2] * n.x) / l : q[0], l > 0.05 ? q[1] / Math.max(l, 0.3) : q[2], f, c));
    for (let i = 1; i < ids.length - 1; i++) this.idx.push(ids[0], ids[i], ids[i + 1]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aFac', new THREE.Float32BufferAttribute(this.fac, 4));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Smallest box around a ring that is aligned with one of its edges. */
function orientedBox(r: number[]) {
  let best = { area: Infinity, x: 0, z: 0, ux: 1, uz: 0, hl: 0, hw: 0 };
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    let ux = r[j] - r[i];
    let uz = r[j + 1] - r[i + 1];
    const l = Math.hypot(ux, uz);
    if (l < 1) continue;
    ux /= l; uz /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < r.length; k += 2) {
      const a = r[k] * ux + r[k + 1] * uz;
      const b = -r[k] * uz + r[k + 1] * ux;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (area < best.area) {
      const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
      best = { area, x: ca * ux - cb * uz, z: ca * uz + cb * ux, ux, uz, hl: (a1 - a0) / 2, hw: (b1 - b0) / 2 };
    }
  }
  if (best.hl < best.hw) best = { ...best, ux: -best.uz, uz: best.ux, hl: best.hw, hw: best.hl };
  return best;
}

/** Move every corner inwards by d. Null when the shape is too thin for it. */
function insetRing(r: number[], d: number): number[] | null {
  const n = r.length / 2;
  const out: number[] = [];
  const sign = flatArea(r) > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    let ax = r[i * 2] - r[p * 2], az = r[i * 2 + 1] - r[p * 2 + 1];
    let bx = r[q * 2] - r[i * 2], bz = r[q * 2 + 1] - r[i * 2 + 1];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < d * 1.2 || lb < d * 1.2) return null;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    let nx = -(az + bz) * sign, nz = (ax + bx) * sign;
    const l = Math.hypot(nx, nz);
    if (l < 0.6) return null;
    nx /= l; nz /= l;
    const cos = Math.max(0.5, (-az * nx + ax * nz) * sign);
    out.push(r[i * 2] + (nx * d) / cos, r[i * 2 + 1] + (nz * d) / cos);
  }
  return flatArea(out) * sign > Math.abs(flatArea(r)) * 0.3 ? out : null;
}

export interface RoofSpot {
  x: number;
  z: number;
  y: number;
  yaw: number;
  area: number;
}
export interface BuiltBuildings {
  meshes: THREE.Mesh[];
  material: THREE.Material;
  signs: Board[];
  atlas: SignAtlas;
  roofs: RoofSpot[];
}

export function buildingMaterial(tex: SurfaceSet, interiors: boolean): THREE.MeshStandardMaterial {
  return cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true }), {
    key: `building-${interiors}`,
    uniforms: { uFA: { value: tex.albedo }, uFD: { value: tex.detail }, ...breachUniforms },
    vertexPars: 'attribute vec2 aUv; attribute vec4 aFac; varying vec2 vFUv; flat varying vec4 vFac;',
    vertexMain: 'vFUv = aUv; vFac = aFac;',
    fragmentPars: /* glsl */ `
      precision highp sampler2DArray;
      ${BREACH_GLSL}
      uniform sampler2DArray uFA, uFD;
      varying vec2 vFUv;
      flat varying vec4 vFac;
      vec4 fDetail;
      vec3 fGlow;
      float fMask;
      float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`,
    color: /* glsl */ `
      if (uHoles > 0 && breached(vCityPos)) discard;
      fGlow = vec3(0.0); fMask = 0.0;
      if (vFac.x > 19.0) {
        vec3 rn = texture2D(uNoise, vCityPos.xz / 23.0).rgb;
        if (vFac.x > 21.5) { fDetail = vec4(0.5, 0.5, 0.28, 1.0); diffuseColor.rgb *= 0.9 + 0.2 * rn.r; }
        else if (vFac.x > 20.5) {
          float row = fract(vFUv.y / 0.34), colm = fract(vFUv.x / 0.24);
          float shade = 0.78 + 0.22 * smoothstep(0.0, 0.35, row);
          fDetail = vec4(0.5 + (colm - 0.5) * 0.5, 0.5 + 0.12 * (1.0 - row), 0.82, 0.0);
          diffuseColor.rgb *= shade * (0.75 + 0.5 * h12(floor(vFUv / vec2(0.24, 0.34)))) * (0.75 + 0.45 * rn.g);
        } else { fDetail = vec4(0.5, 0.5, 0.9, 0.0); diffuseColor.rgb *= 0.55 + 0.7 * rn.g; }
      } else {
        bool shop = vFac.z > 0.5 && vFUv.y < 0.0;
        vec2 cellUv = shop ? vec2(vFUv.x, vFUv.y * ${(FLOOR / SHOP_HEIGHT).toFixed(4)} + 1.0) : vFUv;
        vec3 uvw = shop ? vec3(vFUv.x / ${FACADE_BAYS}.0 + vFac.y * 0.25, cellUv.y, ${FACADE.shop}.0) : vec3(vFUv / ${FACADE_BAYS}.0, vFac.x);
        vec4 a = texture(uFA, uvw);
        fDetail = texture(uFD, uvw);
        fMask = a.a;
        vec3 tint = shop ? vec3(1.0) : mix(diffuseColor.rgb, vec3(1.0), a.a);
        vec3 grime = texture2D(uNoise, vec2(vFUv.x * 0.09 + vFac.y, vCityPos.y / 31.0)).rgb;
        diffuseColor.rgb = a.rgb * tint * (0.78 + 0.34 * grime.g) * (0.62 + 0.38 * smoothstep(0.0, 3.5, vCityAGL));
        vec2 cell = floor(cellUv) + vec2(vFac.y * 91.0, shop ? 57.0 : 0.0);
        float r = h12(cell), r2 = h12(cell + 17.3);
        float lit = step(1.0 - (shop ? 0.55 : vFac.w), r) * uNight;
        if (a.a > 0.05 && lit > 0.0) {
          vec3 warm = mix(vec3(1.0, 0.50, 0.20), vec3(1.0, 0.78, 0.52), r2);
          if (r2 > 0.88) warm = vec3(0.42, 0.68, 1.0);
          float bright = shop ? 0.45 + 0.8 * r2 : 0.28 + 1.0 * r2 * r2;
          if (shop) {
            // Goods on shelves, and a different colour scheme for every shop.
            // The goods stand half a metre behind the glass, so they shift as you drive past.
            vec3 gd = normalize(vCityPos - cameraPosition);
            vec3 gn = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
            vec2 g = vec2(vFUv.x * ${BAY}, cellUv.y * ${SHOP_HEIGHT}.0) + vec2(dot(gd, vec3(gn.z, 0.0, -gn.x)), gd.y) * 0.5 / max(-dot(gd, gn), 0.2);
            float row = floor(g.y / 0.42);
            vec3 stock = texture2D(uNoise, vec2(g.x * 0.42 + cell.x * 0.17, row * 0.137 + cell.x * 0.31)).rgb;
            float item = stock.g;
            float top = 0.18 + 0.7 * smoothstep(0.3, 0.7, stock.b);
            float shelf = smoothstep(top + 0.06, top, fract(g.y / 0.42)) ;
            float show = mix(1.0, mix(0.75, 0.1 + 0.5 * item, shelf), smoothstep(0.62, 0.5, cellUv.y));
            warm = mix(warm, 0.5 + 0.5 * cos(6.283 * (item + vec3(0.0, 0.33, 0.67))), 0.16 * smoothstep(0.62, 0.5, cellUv.y));
            bright *= show * (0.55 + 0.8 * smoothstep(0.1, 0.65, cellUv.y));
          }
          float room = 1.0;
          ${interiors ? /* glsl */ `
          // A box-shaped room behind the glass, traced once per pixel.
          vec3 wn = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
          vec3 vd = normalize(vCityPos - cameraPosition);
          vec3 wt = vec3(wn.z, 0.0, -wn.x);
          vec3 rd = vec3(dot(vd, wt), vd.y, max(-dot(vd, wn), 0.02));
          // Keep level rays off zero without changing their side; the wrong side gives a blinding streak at eye height.
          rd.xy = mix(vec2(-1.0), vec2(1.0), step(0.0, rd.xy)) * max(abs(rd.xy), 0.001);
          vec2 st = fract(cellUv);
          vec3 lim = vec3(((rd.x > 0.0 ? 1.0 : 0.0) - st.x) * ${BAY} / rd.x, ((rd.y > 0.0 ? 1.0 : 0.0) - st.y) * ${FLOOR} / rd.y, 4.5 / rd.z);
          float t = min(lim.x, min(lim.y, lim.z));
          float depth = t * rd.z / 4.5;
          room = t == lim.y ? (rd.y > 0.0 ? 1.5 : 0.35) : t == lim.x ? 0.62 : 0.85;
          room *= 1.15 - 0.6 * depth;
          room *= 0.55 + 0.45 * smoothstep(0.0, 0.2, abs(st.x - 0.5) - 0.1 + r * 0.25);` : ''}
          fGlow = warm * bright * room * lit * a.a;
        }
      }`,
    roughness: 'roughnessFactor = mix(fDetail.b, fDetail.b * 0.6, uWet * (1.0 - fMask) * 0.6);',
    metalness: 'metalnessFactor = fDetail.a;',
    normal: /* glsl */ `
      {
        vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix));
        vec3 wt = normalize(vec3(wn.z, 0.0, -wn.x) + vec3(0.0001, 0.0, 0.0));
        vec3 wb = cross(wn, wt);
        vec2 nb = (fDetail.rg - 0.5) * 2.0 * clamp(90.0 / length(vViewPosition), 0.0, 1.0);
        normal = normalize((viewMatrix * vec4(normalize(wn + wt * nb.x + wb * nb.y), 0.0)).xyz);
      }`,
    emissive: 'totalEmissiveRadiance += fGlow;',
    // Panes mirror the daytime sky. Each hangs a little out of true, so no two show quite the same patch.
    output: /* glsl */ `
      if (fMask > 0.5 && uNight < 0.99) {
        vec3 gn = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
        vec2 pane = floor(vFUv * vec2(2.0, 1.0));
        gn = normalize(gn + (vec3(h12(pane), h12(pane + 7.1), h12(pane + 3.7)) - 0.5) * 0.05);
        vec3 gv = normalize(vCityPos - cameraPosition);
        vec3 gr = reflect(gv, gn);
        float up = gr.y + (texture2D(uNoise, gr.xz * 0.35 + gr.y * 0.2).r - 0.5) * 0.5;
        vec3 sky = mix(uHaze * 0.35, uHaze * vec3(0.72, 0.92, 1.15), smoothstep(-0.12, 0.22, up));
        float fres = 0.10 + 0.9 * pow(1.0 - max(dot(-gv, gn), 0.0), 4.0);
        outgoingLight += sky * (vFac.x < 0.5 ? 0.22 + 0.6 * fres : 0.6 * fres) * (1.0 - uNight);
      }`,
  });
}

export function buildBuildings(map: CityMap, city: CityConfig, tex: SurfaceSet, interiors: boolean, world: CollisionWorld): BuiltBuildings {
  const chunks = new Map<string, ChunkBuilder>();
  const signs: Board[] = [];
  const tenants = findTenants(map);
  const atlas = new SignAtlas(map.details.shops.map((s) => s.name));
  const roofs: RoofSpot[] = [];
  const chunkAt = (x: number, z: number) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = new ChunkBuilder()));
    return c;
  };
  map.buildings.forEach((b, i) => {
    const shops = tenants.get(i) ?? [];
    const fronts: Front[] = [];
    addBuilding(chunkAt(b.rings[0][0], b.rings[0][1]), b, city, makeRng(i * 7919 + 13), map, world, shops, fronts, roofs);
    if (shops.length) hangSigns(shops, fronts, map.graph, atlas, signs, b.landmark === 'festival');
  });
  const backdrop = new ChunkBuilder();
  addBackdrop(backdrop, map, city);
  const material = buildingMaterial(tex, interiors);
  const meshes = [...chunks.values()].filter((c) => c.idx.length).map((c) => {
    const m = new THREE.Mesh(c.geometry(), material);
    m.castShadow = m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    return m;
  });
  if (backdrop.idx.length) {
    const m = new THREE.Mesh(backdrop.geometry(), material);
    m.matrixAutoUpdate = false;
    meshes.push(m);
  }
  return { meshes, material, signs, atlas, roofs };
}

function addBuilding(c: ChunkBuilder, b: Building, city: CityConfig, rng: Rng, map: CityMap, world: CollisionWorld, shops: Shop[], fronts: Front[], roofs: RoofSpot[]) {
  const rings = b.rings.map((r, i) => {
    // Outer rings run so that (-dz, dx) points out of the building; holes the other way round.
    if (flatArea(r) > 0 !== i > 0) {
      const o: number[] = [];
      for (let k = r.length - 2; k >= 0; k -= 2) o.push(r[k], r[k + 1]);
      return o;
    }
    return r;
  });
  const outer = rings[0];
  const area = Math.abs(flatArea(outer));
  const [x0, z0] = outer;
  c.y0 = b.y;
  let cx = 0, cz = 0;
  for (let i = 0; i < outer.length; i += 2) {
    cx += outer[i];
    cz += outer[i + 1];
  }
  cx /= outer.length / 2;
  cz /= outer.length / 2;

  const total = b.height;
  const cls = total > 55 ? 'tower' : total > 21 ? 'mid' : 'low';
  const usual = pick(rng, city.facades[cls]);
  const layer = b.landmark === 'festival' ? FACADE.glass : b.landmark === 'nypl' ? FACADE.stone : b.kind ? { c: FACADE.stone, k: FACADE.plaster, g: FACADE.glass, b: FACADE.brick, s: FACADE.stone, p: FACADE.panel }[b.kind] : usual;
  const tint = new THREE.Color(b.color ?? (b.landmark ? '#f6f1e6' : layer === FACADE.glass ? pick(rng, ['#ffffff', '#cfe3ee', '#dfe8e2', '#b9cfe0']) : pick(rng, city.wallTints)));
  const seed = Math.floor(rng() * 64);
  const roofColor = new THREE.Color(pick(rng, city.roofTints));
  const domed = b.roof === 'd' || b.roof === 'y';
  const radius = Math.sqrt(area / Math.PI);
  const roofH = domed ? Math.min(b.roofHeight ?? radius * (b.roof === 'd' ? 1 : 0.9), total - b.base - 0.5) : 0;
  const wallTop = total - Math.max(0, roofH);
  // Real shops decide which buildings have shopfronts; a few more fill in for gaps in the map.
  const shop = b.base < 1 && total > 4.6 && b.kind !== 'c' && b.kind !== 'k' && !b.landmark?.startsWith('n') && (shops.length > 0 || (total > 6 && area > 70 && rng() < 0.22)) ? 1 : 0;
  const fac = [layer, seed, shop, city.litWindows * (0.45 + rng() * 1.0)];
  const solid = b.base < 3.5;
  const above = shop ? SHOP_HEIGHT : 0;
  const floors = Math.max(1, Math.round((wallTop - b.base - above) / FLOOR));
  const yTop = floors;
  const yBottom = shop ? -SHOP_HEIGHT / FLOOR : 0;
  const near = Math.abs(cx) < map.half && Math.abs(cz) < map.half;
  for (const r of rings) {
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ax, az, bx, bz] = [r[i * 2], r[i * 2 + 1], r[j * 2], r[j * 2 + 1]];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const nx = -(bz - az) / len;
      const nz = (bx - ax) / len;
      // Whole bays only, so windows are never cut; slivers stay blank.
      const u = len < 2 ? 0.08 : Math.max(1, Math.round(len / BAY));
      const f = len < 2 ? [fac[0], fac[1], 0, 0] : fac;
      const k = [nx, 0, nz];
      // On a slope, a blank plinth reaches from the ground floor down to the pavement.
      const drop = b.base < 1 ? Math.min(groundAt(ax, az), groundAt(bx, bz), groundAt((ax + bx) / 2, (az + bz) / 2)) - b.y : 0;
      if (drop < -0.02) {
        const blank = [fac[0], fac[1], 0, 0];
        const p0 = c.vert(ax, drop - 0.3, az, k, 0, 0, blank, tint);
        c.vert(bx, drop - 0.3, bz, k, 0.08, 0, blank, tint);
        c.vert(bx, b.base, bz, k, 0.08, 0.05, blank, tint);
        c.vert(ax, b.base, az, k, 0, 0.05, blank, tint);
        c.idx.push(p0, p0 + 1, p0 + 2, p0, p0 + 2, p0 + 3);
      }
      const v0 = c.vert(ax, b.base, az, k, 0, yBottom, f, tint);
      c.vert(bx, b.base, bz, k, u, yBottom, f, tint);
      if (shop) {
        c.vert(bx, SHOP_HEIGHT, bz, k, u, 0, f, tint);
        c.vert(ax, SHOP_HEIGHT, az, k, 0, 0, f, tint);
        c.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
        const w0 = c.vert(ax, SHOP_HEIGHT, az, k, 0, 0, f, tint);
        c.vert(bx, SHOP_HEIGHT, bz, k, u, 0, f, tint);
        c.vert(bx, wallTop, bz, k, u, yTop, f, tint);
        c.vert(ax, wallTop, az, k, 0, yTop, f, tint);
        c.idx.push(w0, w0 + 1, w0 + 2, w0, w0 + 2, w0 + 3);
      } else {
        c.vert(bx, wallTop, bz, k, u, yTop, f, tint);
        c.vert(ax, wallTop, az, k, 0, yTop, f, tint);
        c.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
      }
      if (solid && near) {
        world.tag = f[2] ? -2 : -1;
        world.addSegment(ax, az, bx, bz);
      }
      if (shops.length && len > 2 && near && b.base < 1) fronts.push({ x0: ax, z0: az, x1: bx, z1: bz, nx, nz, y: b.y, top: wallTop });
    }
  }

  if (b.roof === 'd') {
    const gold = new THREE.Color(b.color ?? '#c9992e');
    const metal = b.color ? gold : area < 500 ? gold : new THREE.Color('#5d8f7d');
    dome(c, cx, cz, wallTop, Math.min(radius, 26), Math.max(roofH, 1), [ROOF_METAL, seed, 0, 0], metal);
    capRoof(c, rings, wallTop, [ROOF_FLAT, seed, 0, 0], roofColor);
    return;
  }
  if (b.roof === 'y') {
    const f = [city.hipRoofs ? ROOF_METAL : ROOF_FLAT, seed, 0, 0];
    const col = new THREE.Color(city.hipRoofs ? '#7d8f7f' : '#8d8a84');
    for (let i = 0; i < outer.length; i += 2) {
      const j = (i + 2) % outer.length;
      c.face([[outer[i], wallTop, outer[i + 1]], [outer[j], wallTop, outer[j + 1]], [cx, total, cz]], f, col);
    }
    return;
  }
  if ((city.hipRoofs || b.roof === 'h') && b.landmark !== 'festival' && total < 30 && b.base < 1 && area > 40) {
    const f = [ROOF_TILE, seed, 0, 0];
    const box = rings.length === 1 ? orientedBox(outer) : null;
    if (box && area / box.area > 0.86 && box.hw < 9) {
      const e = 0.45;
      const [hl, hw] = [box.hl + e, box.hw + e];
      const rise = Math.min(4.2, hw * 0.55);
      const p = (a: number, w: number, y: number) => [box.x + box.ux * a - box.uz * w, y, box.z + box.uz * a + box.ux * w];
      const ridge = Math.max(0.01, hl - hw * 0.9);
      const y = wallTop - 0.1;
      const [A, B, C2, D] = [p(-hl, -hw, y), p(hl, -hw, y), p(hl, hw, y), p(-hl, hw, y)];
      const [R0, R1] = [p(-ridge, 0, y + rise), p(ridge, 0, y + rise)];
      c.face([A, B, R1, R0], f, roofColor);
      c.face([C2, D, R0, R1], f, roofColor);
      c.face([B, C2, R1], f, roofColor);
      c.face([D, A, R0], f, roofColor);
      return;
    }
    const inner = insetRing(outer, 2.1);
    if (inner) {
      const n = outer.length;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        c.face([[outer[i], wallTop, outer[i + 1]], [outer[j], wallTop, outer[j + 1]], [inner[j], wallTop + 1.7, inner[j + 1]], [inner[i], wallTop + 1.7, inner[i + 1]]], f, roofColor);
      }
      capRoof(c, [inner, ...rings.slice(1)], wallTop + 1.7, f, roofColor);
      return;
    }
  }
  capRoof(c, rings, wallTop, [ROOF_FLAT, seed, 0, 0], roofColor);
  if (area > 160 && b.base < 40 && pointInArea(cx, cz, b)) roofs.push({ x: cx, z: cz, y: b.y + wallTop, yaw: Math.atan2(outer[2] - x0, outer[3] - z0), area });
}

function capRoof(c: ChunkBuilder, rings: number[][], y: number, f: number[], color: THREE.Color) {
  const base = c.pos.length / 3;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) c.vert(r[i], y, r[i + 1], [0, 1, 0], r[i], r[i + 1], f, color);
  const p = c.pos;
  for (const [i, j, k] of triangulate(rings)) {
    const [a, b, d] = [(base + i) * 3, (base + j) * 3, (base + k) * 3];
    const up = (p[b + 2] - p[a + 2]) * (p[d] - p[a]) - (p[b] - p[a]) * (p[d + 2] - p[a + 2]);
    if (up > 0) c.idx.push(base + i, base + j, base + k);
    else c.idx.push(base + i, base + k, base + j);
  }
}

function dome(c: ChunkBuilder, x: number, z: number, y: number, r: number, h: number, f: number[], color: THREE.Color) {
  const rows = 7, cols = 18;
  const base = c.pos.length / 3;
  for (let j = 0; j <= rows; j++) {
    const a = (j / rows) * Math.PI * 0.5;
    for (let i = 0; i <= cols; i++) {
      const t = (i / cols) * Math.PI * 2;
      const n = new THREE.Vector3(Math.cos(t) * Math.cos(a) / r, Math.sin(a) / h, Math.sin(t) * Math.cos(a) / r).normalize();
      c.vert(x + Math.cos(t) * Math.cos(a) * r, y + Math.sin(a) * h, z + Math.sin(t) * Math.cos(a) * r, n.toArray(), i, j, f, color);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i;
      c.idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  // Lantern and finial.
  for (const [w, y0, y1] of [[r * 0.14, y + h * 0.96, y + h * 1.22], [r * 0.035, y + h * 1.2, y + h * 1.5]]) {
    const q = [[-w, -w], [w, -w], [w, w], [-w, w]];
    for (let i = 0; i < 4; i++) {
      const [a, b] = [q[i], q[(i + 1) % 4]];
      const n = [(b[1] - a[1]) / (2 * w), 0, -(b[0] - a[0]) / (2 * w)];
      const v = c.vert(x + a[0], y0, z + a[1], n, 0, 0, f, color);
      c.vert(x + a[0], y1, z + a[1], n, 0, 1, f, color);
      c.vert(x + b[0], y1, z + b[1], n, 1, 1, f, color);
      c.vert(x + b[0], y0, z + b[1], n, 1, 0, f, color);
      c.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
}

/**
 * Plain blocks outside the playable square, so the city does not end at a cliff edge.
 * They are scenery only and can never be reached.
 */
function addBackdrop(c: ChunkBuilder, map: CityMap, city: CityConfig) {
  const rng = makeRng(4242);
  const heights = map.buildings.map((b) => b.height).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length * 0.6)] ?? 15;
  const tall = heights[Math.floor(heights.length * 0.97)] ?? 30;
  const step = 58;
  const reach = map.half + 640;
  for (let x = -reach; x <= reach; x += step)
    for (let z = -reach; z <= reach; z += step) {
      const px = x + (rng() - 0.5) * 16;
      const pz = z + (rng() - 0.5) * 16;
      const d = Math.max(Math.abs(px), Math.abs(pz)) - map.half;
      if (d < 85 || rng() < 0.22) continue;
      if (map.water.some((w) => [[0, 0], [30, 0], [-30, 0], [0, 30], [0, -30]].some(([ox, oz]) => pointInArea(px + ox, pz + oz, w)))) continue;
      const hw = 13 + rng() * 9;
      const hl = 13 + rng() * 10;
      const h = typical * (0.7 + rng() * 0.8) + (rng() < 0.12 ? tall * rng() : 0);
      const layer = pick(rng, city.facades[h > 55 ? 'tower' : h > 21 ? 'mid' : 'low']);
      const tint = new THREE.Color(pick(rng, city.wallTints));
      const f = [layer, Math.floor(rng() * 64), 0, city.litWindows * (0.5 + rng() * 0.8)];
      c.y0 = Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => map.terrain.far.at(px + i * hw, pz + j * hl))) - 0.5;
      const q = [px - hw, pz - hl, px - hw, pz + hl, px + hw, pz + hl, px + hw, pz - hl];
      for (let i = 0; i < 8; i += 2) {
        const j = (i + 2) % 8;
        const len = Math.hypot(q[j] - q[i], q[j + 1] - q[i + 1]);
        const n = [-(q[j + 1] - q[i + 1]) / len, 0, (q[j] - q[i]) / len];
        const u = Math.round(len / BAY), v = Math.round(h / FLOOR);
        const a = c.vert(q[i], 0, q[i + 1], n, 0, 0, f, tint);
        c.vert(q[j], 0, q[j + 1], n, u, 0, f, tint);
        c.vert(q[j], h, q[j + 1], n, u, v, f, tint);
        c.vert(q[i], h, q[i + 1], n, 0, v, f, tint);
        c.idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
      }
      capRoof(c, [q], h, [ROOF_FLAT, 0, 0, 0], new THREE.Color(pick(rng, city.roofTints)));
    }
}
