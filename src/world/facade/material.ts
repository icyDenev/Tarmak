import * as THREE from 'three';
import { BREACH_GLSL, breachUniforms } from '../../engine/breach';
import { cityMaterial } from '../../engine/cityMaterial';
import { GOODS_H, GOODS_W } from './goods';
import { BAY, FLOOR, layerOf, SHOP_FLOOR } from './modules';
import { MICRO, MICRO_SIZE } from '../micro';
import { MOTIF } from './motifs';
import type { FacadeSet } from './textures';

/** Roof codes share the layer attribute with the facade modules, and stay clear of their numbers. */
export const ROOF_FLAT = 1000;
export const ROOF_TILE = 1001;
export const ROOF_METAL = 1002;

/** Added to the seed in `aFac.y`: parts that only show from close by, and the plain ground floors that stand in for them from afar. */
export const DETAIL = 4096;
export const PLAINER = 8192;
/** `aFac.z` is stored as a whole number of these. */
export const SHARE = 500;
/** How close is close by, in metres, for the size of the facade pictures. */
const REACH: Record<number, number> = { 128: 60, 256: 150, 512: 260 };

/**
 * Walls and roofs. Mirrors show them up to `mirrored` metres away. `aUv` counts bays and storeys. `aFac` holds the module (or a row of them, see `motifs.ts`), a seed, and then
 *   for walls: the share of lit windows, and -1 where flats are insulated one by one;
 *   for shops: the width in bays, and 1 + the trade.
 */
export function buildingMaterial(tex: FacadeSet, interiors: boolean, mirrored = Infinity): THREE.MeshStandardMaterial {
  const full = REACH[tex.albedo.image.width] ?? REACH[256];
  const reach = { value: full, full, mirrored };
  const base = new THREE.MeshStandardMaterial({ vertexColors: true });
  base.userData.reach = reach;
  return cityMaterial(base, {
    key: `building-${interiors}`,
    uniforms: { uFA: { value: tex.albedo }, uFD: { value: tex.detail }, uFM: { value: tex.meta }, uGoods: { value: tex.goods }, uWallReach: reach, ...breachUniforms },
    vertexPars: 'attribute vec2 aUv; attribute vec4 aFac; varying vec2 vFUv; flat varying vec4 vFac; flat varying float vClose;',
    vertexMain: `vFUv = aUv; vFac = aFac; vClose = floor(aFac.y / ${DETAIL}.0); vFac.y -= vClose * ${DETAIL}.0; vFac.z /= ${SHARE}.0;`,
    fragmentPars: /* glsl */ `
      precision highp sampler2DArray;
      ${BREACH_GLSL}
      uniform sampler2DArray uFA, uFD, uGoods;
      uniform highp sampler2D uFM;
      varying vec2 vFUv;
      flat varying vec4 vFac;
      /** 1 a part that only shows from close by, 2 what stands in for it from afar. */
      flat varying float vClose;
      uniform float uWallReach;
      int fLayer;
      vec4 fDetail;
      vec2 fGrain; // slope of the plaster
      float fTone;
      vec3 fGlow;
      float fMask, fOffice;
      float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      // What stands behind a shop window: a display half a metre in, and a room three metres deep.
      vec3 shopRoom(vec2 p, vec3 rd, float width, float trade, float seed, vec2 gx, vec2 gy) {
        vec2 s = vec2(${BAY}, ${SHOP_FLOOR}) / vec2(${GOODS_W}, ${GOODS_H});
        gx *= s; gy *= s;
        vec2 size = vec2(${GOODS_W}, ${GOODS_H});
        vec3 lim = vec3(((rd.x > 0.0 ? width : 0.0) - p.x) / rd.x, ((rd.y > 0.0 ? 3.1 : 0.04) - p.y) / rd.y, 3.0 / rd.z);
        float t = max(min(lim.x, min(lim.y, lim.z)), 0.0);
        vec3 hit = vec3(p, 0.0) + rd * t;
        float slide = floor(seed * 7.0) * ${(GOODS_W / 2).toFixed(1)}; // Same as shopSlide().
        vec3 c;
        if (t == lim.z) c = textureGrad(uGoods, vec3((hit.xy + vec2(slide, 0.0)) / size, trade * 2.0), gx * 1.3, gy * 1.3).rgb;
        else if (t == lim.y) {
          vec2 tile = fract(vec2(hit.x, hit.z) / 0.6);
          c = rd.y > 0.0 ? vec3(0.62) + 1.6 * step(abs(fract(hit.x / 1.6) - 0.5), 0.12) * step(abs(hit.z - 1.5), 1.0) : mix(vec3(0.24, 0.19, 0.15), vec3(0.42, 0.40, 0.37), h12(vec2(trade, seed))) * (0.85 + 0.15 * step(0.03, min(tile.x, tile.y)));
        } else c = textureLod(uGoods, vec3(hit.z / 7.0, hit.y / ${GOODS_H}, trade * 2.0), 3.0).rgb * 0.75;
        c *= 1.05 - 0.14 * hit.z;
        vec2 near = p + rd.xy / rd.z * 0.5;
        if (near.x > 0.0 && near.x < width && near.y > 0.0) {
          vec4 d = textureGrad(uGoods, vec3((near + vec2(slide, 0.0)) / size, trade * 2.0 + 1.0), gx, gy);
          c = mix(c, d.rgb / max(d.a, 0.01) * 0.95, smoothstep(0.3, 0.7, d.a));
        }
        return c;
      }`,
    color: /* glsl */ `
      if (uHoles > 0 && breached(vCityPos)) discard;
      fGlow = vec3(0.0); fMask = fOffice = 0.0; fGrain = vec2(0.0); fTone = 0.5;
      if (vClose > 0.5) {
        // One takes over from the other pixel by pixel.
        float part = 1.0 - smoothstep(uWallReach * 0.84, uWallReach, distance(vCityPos.xz, cameraPosition.xz));
        float at = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (vClose < 1.5 ? at >= part : at < part) discard;
      }
      fLayer = -1;
      float near = smoothstep(45.0, 12.0, length(vCityPos - cameraPosition));
      if (vFac.x > 999.0 && vFac.x < 1999.0) {
        vec3 rn = texture2D(uNoise, vCityPos.xz / 23.0).rgb;
        if (vFac.x > 1002.5) {
          // Mouldings: render or stone, a row of dentils, or painted sheet metal.
          fDetail = vec4(0.5, 0.5, abs(vFac.x - 1005.0) < 0.5 ? 0.42 : 0.84, 0.0);
          diffuseColor.rgb *= (0.82 + 0.3 * rn.g) * (0.66 + 0.34 * smoothstep(0.0, 1.4, vCityAGL + rn.r * 0.6));
          if (vFac.x > 1003.5 && vFac.x < 1004.5) {
            float w = fwidth(vFUv.x) / 0.26, s = abs(fract(vFUv.x / 0.26) - 0.5);
            float gap = mix(smoothstep(0.30 - w, 0.30 + w, s), 0.4, clamp(w * 1.6 - 0.3, 0.0, 1.0)) * step(vFUv.y, 0.86);
            diffuseColor.rgb *= 1.0 - 0.62 * gap;
          }
          if (vFac.x > 1005.5) {
            // Corner stones: every second one is a little narrower and darker.
            float w = fwidth(vFUv.y) / 0.46, row = vFUv.y / 0.46, s = abs(fract(row) - 0.5);
            diffuseColor.rgb *= (1.0 - 0.4 * smoothstep(0.47 - w, 0.47 + w * 0.5, s) * clamp(1.2 - w * 3.0, 0.0, 1.0)) * (0.93 + 0.1 * h12(vec2(floor(row), vFac.y)));
          }
          #if BUMPS > 0
          if (abs(vFac.x - 1005.0) > 0.5) fGrain = micro(vec2(vCityPos.x + vCityPos.z, vCityPos.y), ${MICRO.plaster}.0, ${MICRO_SIZE.plaster.toFixed(2)}).xy * near * 0.7;
          #endif
        }
        else if (vFac.x > 1001.5) {
          // Sheets joined by standing seams, a little dented and dulled.
          float w = fwidth(vFUv.x) + 0.0001, s = fract(vFUv.x / 0.55) * 0.55 - 0.275;
          float seam = smoothstep(0.018 + w, 0.018, abs(s)) * clamp(0.036 / w, 0.0, 1.0);
          fDetail = vec4(0.5 + clamp(s / 0.018, -1.0, 1.0) * 0.4 * seam, 0.5, 0.26 + 0.3 * rn.b, 1.0);
          fGrain = (texture2D(uNoise, vFUv * 0.7).ga - 0.5) * 0.10;
          diffuseColor.rgb *= 0.9 + 0.2 * rn.r;
        }
        else if (vFac.x > 1000.5) {
          float row = fract(vFUv.y / 0.34), colm = fract(vFUv.x / 0.24);
          float shade = 0.78 + 0.22 * smoothstep(0.0, 0.35, row);
          fDetail = vec4(0.5 + (colm - 0.5) * 0.5, 0.5 + 0.12 * (1.0 - row), 0.82, 0.0);
          fDetail.b = 0.62 + 0.25 * rn.b;
          diffuseColor.rgb *= shade * (0.75 + 0.5 * h12(floor(vFUv / vec2(0.24, 0.34)))) * (0.75 + 0.45 * rn.g);
        } else { fDetail = vec4(0.5, 0.5, 0.9, 0.0); diffuseColor.rgb *= 0.55 + 0.7 * rn.g;
        #if BUMPS > 0
        fGrain = micro(vCityPos.xz, ${MICRO.concrete}.0, 1.4).xy * near;
        #endif
        }
      } else {
        bool shop = vFac.w > 0.5;
        vec2 size = vec2(${BAY}, shop ? ${SHOP_FLOOR} : ${FLOOR});
        vec2 cell = floor(vFUv), st = vFUv - cell;
        vec2 id = cell + vec2(vFac.y * 91.0, 0.0);
        vec2 home = vec2(floor(cell.x * 0.5) + vFac.y * 57.0, cell.y);
        int layer = int(vFac.x + 0.5);
        if (layer >= ${MOTIF}) {
          // A wall that repeats a row of modules, mirrored about its middle.
          int code = layer - ${MOTIF}, row = code / 64, n = code - row * 64, c = clamp(int(cell.x), 0, n - 1);
          c = min(c, n - 1 - c);
          vec4 m = texelFetch(uFM, ivec2(2, row), 0);
          c -= (c / int(m.x)) * int(m.x);
          layer = int(c < 3 ? m[c + 1] : texelFetch(uFM, ivec2(3, row), 0)[c - 3]);
        }
        fLayer = layer;
        float alts = texelFetch(uFM, ivec2(1, layer), 0).y;
        if (alts > 1.5) layer += int(h12(home + 3.7) * alts * 0.999);
        vec4 hole = texelFetch(uFM, ivec2(0, layer), 0);
        vec4 more = texelFetch(uFM, ivec2(1, layer), 0);
        float deep = more.x, coarse = fract(more.w) * 2.0;
        fOffice = floor(more.w);
        vec2 gx = dFdx(vFUv), gy = dFdy(vFUv);
        vec3 vd = normalize(vCityPos - cameraPosition);
        vec3 wn = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
        vec3 rd = vec3(dot(vd, vec3(wn.z, 0.0, -wn.x)), vd.y, max(-dot(vd, wn), 0.04));
        // Keep level rays off zero without changing their side; the wrong side gives a blinding streak at eye height.
        rd.xy = mix(vec2(-1.0), vec2(1.0), step(0.0, rd.xy)) * max(abs(rd.xy), 0.001);
        // Openings are set back: follow the view past the edge of the wall to what lies behind it.
        float side = 0.0, dim = 1.0;
        vec2 q = (st - hole.xy) / max(hole.zw, 0.001);
        if (deep > 0.0 && q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0) {
          // Never quite zero: the division below would leave a bright line at that distance.
          float fade = clamp(3.0 - length(vCityPos - cameraPosition) / 60.0, 0.001, 1.0);
          vec2 step_ = rd.xy / rd.z * deep * fade / (size * hole.zw);
          vec2 to = ((vec2(rd.x > 0.0 ? 1.0 : 0.0, rd.y > 0.0 ? 1.0 : 0.0)) - q) / step_;
          float t = min(to.x, to.y);
          if (t < 1.0) side = t; else q += step_;
          st = hole.xy + clamp(q, 0.002, 0.998) * hole.zw;
          float in_ = min(deep, 1.0);
          dim = t < 1.0 ? mix(0.88, 0.5, t * in_) * (to.y < to.x && rd.y > 0.0 ? 0.6 : 1.0) : 1.0 - in_ * 0.35 - (0.25 + 0.2 * in_) * smoothstep(1.0 - 0.2 - 0.3 * in_, 1.0, q.y);
        }
        vec4 a = textureGrad(uFA, vec3(st, more.z), gx, gy);
        fDetail = vec4(textureGrad(uFD, vec3(st, more.z), gx, gy).rgb, 0.0);
        if (side > 0.0) { a = vec4(vec3(0.78), 0.0); fDetail = vec4(0.5, 0.5, 0.9, 0.0); }
        fMask = smoothstep(0.7, 0.95, a.a);
        vec2 flat_ = vec2(dot(vCityPos.xz, vec2(wn.z, -wn.x)), vCityPos.y);
        #if BUMPS > 0
        vec4 grit = micro(flat_, ${MICRO.plaster}.0, ${MICRO_SIZE.plaster.toFixed(2)});
        float bare = near * coarse * smoothstep(0.35, 0.1, a.a) * step(side, 0.0);
        fGrain = grit.xy * bare;
        fTone = mix(0.5, grit.w, bare);
        #endif
        vec3 tint = diffuseColor.rgb;
        if (vFac.w < -0.5) {
          // Flats insulated one at a time, each in a colour of its owner's choosing.
          float own = h12(home + 9.1), hue = h12(home + 21.7);
          if (own < 0.24) tint = hue < 0.25 ? vec3(0.80, 0.55, 0.36) : hue < 0.45 ? vec3(0.78, 0.72, 0.45) : hue < 0.65 ? vec3(0.62, 0.70, 0.55) : hue < 0.85 ? vec3(0.86, 0.84, 0.80) : vec3(0.55, 0.62, 0.68);
        }
        tint = mix(tint, vec3(1.0), smoothstep(0.1, 0.4, a.a));
        vec3 grime = texture2D(uNoise, vec2(vFUv.x * 0.09 + vFac.y, vCityPos.y / 31.0)).rgb;
        float grain = texture2D(uNoise, flat_ * 0.9).b;
        diffuseColor.rgb = a.rgb * tint * dim * (0.80 + 0.30 * grime.g) * (0.93 + 0.14 * grain) * (0.75 + 0.5 * fTone) * (0.66 + 0.34 * smoothstep(0.0, 2.2, vCityAGL + grime.r));
        if (fMask > 0.05) {
          float r = h12(id), r2 = h12(id + 17.3), r3 = h12(home + 31.0);
          if (shop) {
            vec3 c = shopRoom(vec2(vFUv.x * ${BAY}, st.y * ${SHOP_FLOOR}), rd, vFac.z * ${BAY}, vFac.w - 1.0, fract(vFac.y * 0.137), gx, gy);
            float open = step(0.22, h12(vec2(vFac.y, 5.0))); // Same as shopOpen().
            fGlow = c * mix(0.30, 0.05 + 0.42 * open, uNight) * fMask;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02), fMask);
          } else {
            // Net curtains, drapes and blinds.
            vec2 w = clamp(q, 0.0, 1.0);
            float fold = 0.85 + 0.15 * sin(w.x * 70.0 + r * 20.0);
            vec4 cloth = vec4(0.0);
            if (more.w > 0.5) cloth = vec4(vec3(0.42, 0.43, 0.42), 0.22 * step(0.75, r3) * step(0.3 + 0.6 * r, w.y));
            else if (r3 < 0.34) cloth = vec4(vec3(0.60, 0.59, 0.55) * fold, 0.72);
            else if (r3 < 0.60) cloth = vec4(mix(vec3(0.62, 0.55, 0.42), vec3(0.42, 0.24, 0.20), step(0.5, r2)) * fold, step(0.27 + 0.1 * r, abs(w.x - 0.5)));
            else if (r3 < 0.78) cloth = vec4(vec3(0.66, 0.65, 0.60) * (0.8 + 0.2 * step(0.3, fract(w.y * 26.0))), step(0.25 + 0.6 * r, w.y));
            cloth.a *= fMask;
            diffuseColor.rgb = mix(diffuseColor.rgb, cloth.rgb * 0.62, cloth.a);
            float lit = step(1.0 - vFac.z, r) * uNight;
            float room = 1.0;
            ${interiors ? /* glsl */ `
            // A box-shaped room behind the glass, traced once per pixel: pale ceiling, boards, a picture and a cupboard on the back wall.
            vec3 lim = vec3(((rd.x > 0.0 ? 1.0 : 0.0) - st.x) * ${BAY} / rd.x, ((rd.y > 0.0 ? 1.0 : 0.0) - st.y) * ${FLOOR} / rd.y, 4.2 / rd.z);
            float t = min(lim.x, min(lim.y, lim.z));
            vec3 hit = vec3(st * vec2(${BAY}, ${FLOOR}), 0.0) + rd * t;
            vec3 paint = mix(vec3(0.62, 0.58, 0.50), h12(home + 5.3) < 0.5 ? vec3(0.50, 0.58, 0.56) : vec3(0.66, 0.50, 0.40), h12(home + 8.9) * 0.8);
            if (t == lim.y) paint = rd.y > 0.0 ? vec3(0.80) : vec3(0.34, 0.23, 0.15) * (0.85 + 0.15 * step(0.12, fract(hit.x / 0.2)));
            else if (t == lim.z) {
              vec2 w_ = hit.xy - vec2(0.5 + 1.6 * r2, 0.0);
              if (w_.x > 0.0 && w_.x < 1.0 && hit.y < 2.1) paint = vec3(0.30, 0.20, 0.13) * (0.8 + 0.4 * r) * (0.8 + 0.2 * step(0.03, abs(w_.x - 0.5)));
              else if (abs(hit.x - 0.45 - 2.2 * (1.0 - r2)) < 0.3 && abs(hit.y - 1.75) < 0.24) paint = mix(vec3(0.2, 0.32, 0.42), vec3(0.62, 0.42, 0.2), r);
            } else paint *= 0.72;
            // Daylight dies away towards the back; the lamp at night hangs in the middle.
            fGlow = paint * (0.012 + 0.2 * exp(-hit.z * 0.75)) * (1.0 - uNight) * (1.0 - cloth.a) * fMask * dim;
            diffuseColor.rgb *= 1.0 - 0.7 * fMask * (1.0 - cloth.a);
            room = dot(paint, vec3(0.8)) * (1.15 - 0.16 * abs(hit.z - 1.8)) + 0.06;` : ''}
            if (lit > 0.0) {
              vec3 warm = mix(vec3(1.0, 0.50, 0.20), vec3(1.0, 0.78, 0.52), r2);
              if (r2 > 0.88) warm = vec3(0.42, 0.68, 1.0);
              fGlow += warm * (0.24 + 0.9 * r2 * r2) * mix(vec3(room), cloth.rgb * 1.5, cloth.a) * fMask * dim;
            }
          }
        }
      }`,
    roughness: 'roughnessFactor = mix(fDetail.b, fDetail.b * 0.6, uWet * (1.0 - fMask) * 0.6);',
    metalness: 'metalnessFactor = fDetail.a;',
    normal: /* glsl */ `
      {
        vec3 wn = normalize(inverseTransformDirection(normal, viewMatrix));
        vec3 wt = normalize(vec3(wn.z, 0.0, -wn.x) + vec3(0.0001, 0.0, 0.0));
        vec3 wb = cross(wn, wt);
        vec2 nb = fGrain + (fDetail.rg - 0.5) * 2.0 * clamp(70.0 / length(vViewPosition), 0.0, 1.0);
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
        vec3 sky = mix(uHaze * 0.35, uHaze * vec3(0.86, 0.95, 1.05), smoothstep(-0.12, 0.22, up));
        // The houses across the street stand in the lower part of the reflection.
        float turn = atan(gr.x, gr.z) * 7.0, block = floor(turn);
        float roof_ = 0.10 + 0.20 * h12(vec2(block, 3.0)) + 0.04 * step(0.5, h12(vec2(floor(turn * 3.0), 9.0)));
        vec2 win = fract(vec2(turn * 5.0, gr.y * 24.0));
        vec3 front = uHaze * mix(vec3(0.34, 0.31, 0.28), vec3(0.24, 0.25, 0.27), h12(vec2(block, 1.0))) * (1.0 - 0.35 * step(0.3, win.x) * step(win.x, 0.7) * step(0.3, win.y) * step(win.y, 0.8));
        sky = mix(sky, front, (1.0 - smoothstep(roof_ - 0.015, roof_ + 0.015, gr.y)) * 0.8);
        float fres = 0.10 + 0.9 * pow(1.0 - max(dot(-gv, gn), 0.0), 4.0);
        outgoingLight += sky * (fOffice > 0.5 || fLayer == ${layerOf('glass')} ? 0.22 + 0.6 * fres : 0.6 * fres) * (1.0 - uNight);
      }`,
  });
}
