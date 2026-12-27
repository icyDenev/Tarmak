import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import type { PlanarReflection } from '../engine/reflection';
import type { Area, CityMap } from './osmLoader';
import { PUDDLE } from './puddles';
import type { GraphEdge } from './roadGraph';
import { GROUND, type SurfaceSet } from './textures';

export const sidewalkWidth = (kind: string) => (kind === 'm' ? 1.2 : kind === 'p' || kind === 's' ? 3.2 : 2.3);

/** Signed area in the x/z plane. */
export function flatArea(r: number[]) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
}

/** Triangulate rings; indices refer to the rings' points in order. */
export function triangulate(rings: number[][]): number[][] {
  const v = (r: number[]) => {
    const out: THREE.Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1]));
    return out;
  };
  return THREE.ShapeUtils.triangulateShape(v(rings[0]), rings.slice(1).map(v));
}

/** Offset both sides of a polyline by `w`, mitred at the bends. Returns [leftX, leftZ, rightX, rightZ] per point. */
export function offsetSides(pts: number[], w: number): number[] {
  const n = pts.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) {
      ax = pts[i * 2] - pts[i * 2 - 2];
      az = pts[i * 2 + 1] - pts[i * 2 - 1];
      const l = Math.hypot(ax, az) || 1;
      ax /= l; az /= l;
    }
    if (i < n - 1) {
      bx = pts[i * 2 + 2] - pts[i * 2];
      bz = pts[i * 2 + 3] - pts[i * 2 + 1];
      const l = Math.hypot(bx, bz) || 1;
      bx /= l; bz /= l;
    }
    let tx = ax + bx, tz = az + bz;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const cos = i === 0 || i === n - 1 ? 1 : Math.max(0.5, tx * bx + tz * bz);
    // Right of travel is (-dz, dx).
    const rx = (-tz * w) / cos;
    const rz = (tx * w) / cos;
    out.push(pts[i * 2] - rx, pts[i * 2 + 1] - rz, pts[i * 2] + rx, pts[i * 2 + 1] + rz);
  }
  return out;
}

const FLAG_CROSSING = 1;
const FLAG_PARKING = 2;
const FLAG_EDGE = 4;

class GroundBuilder {
  pos: number[] = [];
  /** layer, half width, lanes (negative when one-way), flags */
  g: number[] = [];
  /** across, along, distance past the junction at the start, same at the end */
  r: number[] = [];
  idx: number[] = [];

  private vert(x: number, z: number, g: number[], r: number[]) {
    this.pos.push(x, 0, z);
    this.g.push(...g);
    this.r.push(...r);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    const p = this.pos;
    // Keep every triangle facing up.
    const up = (p[b * 3 + 2] - p[a * 3 + 2]) * (p[c * 3] - p[a * 3]) - (p[b * 3] - p[a * 3]) * (p[c * 3 + 2] - p[a * 3 + 2]);
    if (up > 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }
  area(a: Area, layer: number) {
    const base = this.pos.length / 3;
    for (const r of a.rings) for (let i = 0; i < r.length; i += 2) this.vert(r[i], r[i + 1], [layer, 0, 0, 0], [99, 0, -1, -1]);
    for (const [i, j, k] of triangulate(a.rings)) this.tri(base + i, base + j, base + k);
  }
  disc(x: number, z: number, radius: number, layer: number) {
    const c = this.vert(x, z, [layer, 0, 0, 0], [99, 0, -1, -1]);
    const n = 14;
    for (let i = 0; i < n; i++) this.vert(x + Math.cos((i / n) * 6.28319) * radius, z + Math.sin((i / n) * 6.28319) * radius, [layer, 0, 0, 0], [99, 0, -1, -1]);
    for (let i = 0; i < n; i++) this.tri(c, c + 1 + i, c + 1 + ((i + 1) % n));
  }
  ribbon(e: GraphEdge, w: number, g: number[], startCut: number, endCut: number) {
    const side = offsetSides(e.pts, w);
    let prev = -1;
    for (let i = 0; i < e.cum.length; i++) {
      const s = e.cum[i];
      const rest = [s, s - startCut, e.len - s - endCut];
      const l = this.vert(side[i * 4], side[i * 4 + 1], g, [-w, ...rest]);
      const r = this.vert(side[i * 4 + 2], side[i * 4 + 3], g, [w, ...rest]);
      if (prev >= 0) {
        this.tri(prev, l, r);
        this.tri(prev, r, prev + 1);
      }
      prev = l;
    }
  }
}

/**
 * All flat surfaces of a city in one mesh and one draw call. Triangles are stored bottom layer
 * first and drawn with the depth test set to "always", so overlapping layers never flicker.
 */
export function buildGround(map: CityMap, american: boolean, tex: SurfaceSet, reflection: PlanarReflection): THREE.Mesh {
  const b = new GroundBuilder();
  const R = map.half + 2700;
  b.area({ rings: [[-R, -R, R, -R, R, R, -R, R]] }, GROUND.concrete);
  for (const a of map.parks) b.area(a, GROUND.grass);
  for (const a of map.beaches) b.area(a, GROUND.sand);
  for (const a of map.water) b.area(a, GROUND.water);
  for (const a of map.plazas) b.area(a, GROUND.cobble);

  const { graph } = map;
  const inside = (e: GraphEdge) => e.road.kind !== 'w';
  for (const e of graph.edges) {
    const hw = e.road.width / 2;
    if (inside(e)) b.ribbon(e, hw + sidewalkWidth(e.road.kind), [GROUND.sidewalk, hw, 0, 0], 0, 0);
    else b.ribbon(e, hw, [GROUND.cobble, 0, 0, 0], 0, 0);
  }
  for (const n of graph.nodes) {
    if (graph.degree(n) < 1) continue;
    const kinds = n.edges.map((i) => graph.edges[i].road).filter((r) => r.kind !== 'w');
    b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2 + sidewalkWidth(r.kind))), GROUND.sidewalk);
  }
  for (const n of graph.nodes) {
    const kinds = n.edges.map((i) => graph.edges[i].road).filter((r) => r.kind !== 'w');
    if (kinds.length) b.disc(n.x, n.z, Math.max(...kinds.map((r) => r.width / 2)), kinds.every((r) => r.cobble) ? GROUND.cobble : GROUND.asphalt);
  }
  for (const e of graph.edges) {
    if (!inside(e)) continue;
    const cut = (id: number) => (graph.degree(graph.nodes[id]) >= 3 ? graph.nodes[id].radius + 1.5 : -1000);
    const r = e.road;
    let flags = 0;
    if (r.kind !== 'r' || american) flags |= FLAG_CROSSING;
    if (r.parking) flags |= FLAG_PARKING;
    if (r.kind === 'm' || r.kind === 'p') flags |= FLAG_EDGE;
    b.ribbon(e, r.width / 2, [r.cobble ? GROUND.cobble : GROUND.asphalt, r.width / 2, r.oneway ? -r.lanes : r.lanes, flags], cut(e.a), cut(e.b));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  geo.setAttribute('aG', new THREE.Float32BufferAttribute(b.g, 4));
  geo.setAttribute('aR', new THREE.Float32BufferAttribute(b.r, 4));
  geo.setIndex(b.idx);

  const mat = cityMaterial(new THREE.MeshStandardMaterial({ depthFunc: THREE.AlwaysDepth }), {
    key: `ground-${american}`,
    uniforms: {
      ...reflection.uniforms,
      uGA: { value: tex.albedo }, uGD: { value: tex.detail },
      uCenterLine: { value: new THREE.Color(american ? '#e8a800' : '#e9e9e4') },
      uSkyRef: { value: new THREE.Color() },
    },
    beginNormal: 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);',
    vertexPars: 'attribute vec4 aG; attribute vec4 aR; flat varying vec4 vG; varying vec4 vR;',
    vertexMain: 'vG = aG; vR = aR;',
    fragmentPars: /* glsl */ `
      precision highp sampler2DArray;
      flat varying vec4 vG;
      varying vec4 vR;
      uniform sampler2DArray uGA, uGD;
      uniform sampler2D uReflect;
      uniform mat4 uReflectMatrix;
      uniform float uReflectOn;
      uniform vec3 uCenterLine;
      vec4 gDetail;
      float gPuddle, gPaint, gDamp, gSnow;
      bool gWater;
      float stripe(float x, float w) {
        float f = fwidth(x);
        return (1.0 - smoothstep(w - f, w + f, abs(x))) * clamp(w * 2.0 / max(f, 0.0001), 0.0, 1.0);
      }
      float box(float x, float a, float b) { float f = fwidth(x) + 0.0001; return smoothstep(a - f, a + f, x) * (1.0 - smoothstep(b - f, b + f, x)); }
      // Lane paint. Returns white coverage in x and centre-line coverage in y.
      vec2 markings() {
        vec2 m = vec2(0.0);
        float hw = vG.y, across = vR.x, along = vR.y;
        float lanes = abs(vG.z);
        bool oneway = vG.z < 0.0;
        int flags = int(vG.w + 0.5);
        float d = min(vR.z, vR.w);
        if (d < 0.0 || lanes < 0.5) return m;
        bool nearCross = d < 900.0 && (flags & ${FLAG_CROSSING}) != 0;
        if (nearCross) {
          m.x += box(d, 0.6, 3.6) * smoothstep(0.02, 0.10, 0.5 - abs(fract(across / 1.1) - 0.5) - 0.24) * step(abs(across), hw - 0.4);
          float side = vR.w < vR.z ? 1.0 : -1.0;
          if (oneway ? side > 0.0 : across * side > 0.0) m.x += box(d, 4.6, 5.0) * step(abs(across), hw - 0.3);
        }
        if (nearCross && d < 5.4) return m;
        bool parking = (flags & ${FLAG_PARKING}) != 0;
        float use = hw - (parking ? 2.2 : 0.35);
        float laneW = oneway ? 2.0 * use / lanes : use / max(1.0, floor(lanes * 0.5 + 0.01));
        float count = oneway ? lanes : max(1.0, floor(lanes * 0.5 + 0.01));
        float u = oneway ? across + use : abs(across);
        float k = floor(u / laneW + 0.5);
        if (k > 0.5 && k < count - 0.5) m.x += stripe(u - k * laneW, 0.07) * step(fract(along / 9.0), 0.36);
        if (!oneway && lanes > 1.5) {
          if (lanes > 3.5 || ${american}) m.y += stripe(abs(across) - 0.16, 0.06);
          else m.y += stripe(across, 0.07) * step(fract(along / 6.0), 0.5);
        }
        if (parking) {
          float p = abs(across) - use;
          m.x += stripe(p, 0.05) * 0.8 * step(fract(along / 6.0), 0.3);
          m.x += step(0.0, p) * step(p, 2.0) * stripe((fract(along / 6.0) - 0.15) * 6.0, 0.05) * 0.8;
        } else if ((flags & ${FLAG_EDGE}) != 0) m.x += stripe(abs(across) - use, 0.06);
        return m;
      }`,
    color: /* glsl */ `
      float layer = vG.x;
      gWater = layer > 5.5;
      bool asphalt = layer < 0.5;
      vec2 w2 = vCityPos.xz;
      float scale = asphalt ? 5.0 : layer < 1.5 ? 4.8 : layer < 2.5 ? 2.6 : layer < 3.5 ? 6.0 : 9.0;
      vec4 lowN = texture2D(uNoise, w2 / ${PUDDLE.broad}.0);
      vec4 g0 = vec4(0.0);
      gPaint = 0.0; gPuddle = 0.0; gDamp = 0.0; gSnow = 0.0;
      if (gWater) {
        vec2 a = texture(uGD, vec3(w2 / 23.0 + uTime * vec2(0.011, 0.006), 6.0)).rg;
        vec2 c = texture(uGD, vec3(w2 / 9.0 - uTime * vec2(0.014, 0.019), 6.0)).rg;
        gDetail = vec4((a + c) * 0.5, 0.05, 0.0);
        diffuseColor.rgb = mix(vec3(0.012, 0.045, 0.06), vec3(0.02, 0.10, 0.13), 1.0 - uNight);
      } else {
        vec3 uvw = vec3(w2 / scale, layer);
        g0 = texture(uGA, uvw);
        gDetail = texture(uGD, uvw);
        vec3 col = g0.rgb;
        // A second, larger sample breaks up the repetition.
        col *= 0.72 + 0.56 * texture(uGA, vec3(w2 / (scale * 7.3), layer)).a;
        if (layer > 0.5 && layer < 1.5 && vG.y > 0.0) {
          float curb = 1.0 - smoothstep(0.26, 0.30, abs(vR.x) - vG.y);
          col = mix(col, vec3(0.40, 0.39, 0.37), curb);
        }
        if (asphalt || layer < 2.5) {
          vec2 m = clamp(markings(), 0.0, 1.0);
          float wear = smoothstep(0.18, 0.5, g0.a * 0.6 + lowN.g * 0.5);
          m *= 0.45 + 0.5 * wear;
          col = mix(col, vec3(0.72, 0.72, 0.69), m.x);
          col = mix(col, uCenterLine * 0.8, m.y);
          gPaint = max(m.x, m.y);
          // Tyre-polished wheel tracks and darker patches of repaired road.
          col *= 0.86 + 0.28 * lowN.b;
        }
        vec2 baked = texture2D(uLampMap, w2 / (2.0 * uMapHalf) + 0.5).rg;
        col *= 1.0 - 0.6 * baked.g;
        // Water collects in the low spots of the noise and along the kerb.
        float gutter = asphalt ? smoothstep(${PUDDLE.kerbWidth.toFixed(1)}, 0.0, vG.y - abs(vR.x)) * step(0.1, vG.y) * ${PUDDLE.kerb} : 0.0;
        float take = asphalt ? 1.0 : layer < 2.5 ? 0.75 : layer > 4.5 ? 0.6 : 0.0;
        gPuddle = smoothstep(${PUDDLE.lo}, ${PUDDLE.hi}, lowN.r * 0.75 + texture2D(uNoise, w2 / ${PUDDLE.fine}.0).g * 0.25 + gutter) * uWet * take;
        gDamp = uWet * (layer > 2.5 && layer < 4.5 ? 0.5 : 1.0);
        if (uSnow > 0.0) {
          // Traffic packs the snow into slush along the wheel tracks; the kerbs keep it.
          float n = texture2D(uNoise, w2 / 3.7).g, driven = 0.0;
          if (asphalt || (layer > 2.5 && layer < 3.5 && vG.y > 0.0)) {
            float across = abs(vR.x), lane = abs(mod(across, 3.2) - 1.6);
            float track = smoothstep(0.52, 0.18, abs(lane - 0.78) + (n - 0.5) * 0.17);
            driven = vG.y > 0.0 ? max(track, 0.42) * smoothstep(0.3, 1.3, vG.y - across) : 0.6;
          } else if (layer < 2.5) driven = 0.22 + 0.25 * smoothstep(0.5, 0.7, lowN.b);
          gSnow = uSnow * (1.0 - smoothstep(0.25, 0.95, driven * (0.75 + n * 0.6)) * 0.92);
          gDamp = max(gDamp, uSnow * driven);
        }
        col *= mix(1.0, 0.55, gDamp);
        col = mix(col, vec3(0.70, 0.75, 0.82) * (0.86 + 0.2 * lowN.g) * (1.0 - 0.3 * baked.g), gSnow);
        gDamp *= 1.0 - gSnow; gPuddle *= 1.0 - gSnow; gPaint *= 1.0 - gSnow;
        gDetail.b = mix(gDetail.b, 0.9, gSnow);
        diffuseColor.rgb = col;
      }`,
    roughness: 'roughnessFactor = mix(gDetail.b, 0.34 + 0.18 * gDetail.b, gDamp); roughnessFactor = mix(roughnessFactor, 0.045, gPuddle); if (gWater) roughnessFactor = 0.12;',
    metalness: 'metalnessFactor = 0.0;',
    snow: '0.0', // laid in the colour step, where the lanes are known
    normal: /* glsl */ `
      vec2 bump = (gDetail.rg - 0.5) * 2.0;
      bump *= gWater ? 0.28 : mix(1.0, 0.04, gPuddle) * (1.0 - gPaint * 0.5);
      // Ripples from drizzle.
      if (uWet > 0.6 && !gWater) bump += (texture(uGD, vec3(w2 / 1.7 + uTime * vec2(0.21, -0.17), 6.0)).rg - 0.5) * 0.05 * gPuddle;
      float fadeN = clamp(60.0 / length(vViewPosition), 0.15, 1.0);
      vec3 worldN = normalize(vec3(bump.x * fadeN, 1.0, bump.y * fadeN));
      normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);`,
    output: /* glsl */ `
      if (uReflectOn > 0.5 && (gWater || gDamp > 0.05)) {
        vec4 rp = uReflectMatrix * vec4(vCityPos, 1.0);
        vec2 ruv = rp.xy / rp.w + worldN.xz * (gWater ? vec2(0.35, 0.5) : vec2(0.10, 0.16));
        float cosV = max(dot(normalize(cameraPosition - vCityPos), vec3(0.0, 1.0, 0.0)), 0.0);
        float fres = 0.03 + 0.97 * pow(1.0 - cosV, 4.0);
        float rough = gWater ? 0.8 : mix(3.4, 0.0, gPuddle);
        // Wet asphalt smears lights towards the viewer: average along the screen's vertical.
        vec3 refl = vec3(0.0);
        float spread = gWater ? 0.012 : mix(0.055, 0.0, gPuddle);
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(0.0, (float(i) - 1.5) * spread);
          refl += textureLod(uReflect, clamp(ruv + o, 0.002, 0.998), rough).rgb;
        }
        refl *= 0.25;
        float k = gWater ? 0.12 + 0.88 * fres : gDamp * mix(0.10 + 0.42 * fres, 0.34 + 0.62 * fres, gPuddle) * (1.0 - gPaint * 0.35);
        outgoingLight = outgoingLight * (1.0 - k * 0.75) + min(refl, vec3(12.0)) * k;
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.name = 'ground';
  return mesh;
}
