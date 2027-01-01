import * as THREE from 'three';
import type { CarBody } from '../config';
import { cityMaterial } from '../engine/cityMaterial';
import { DISSOLVE_GLSL } from '../engine/instancing';
import { RAY_MIRROR_GLSL, rayUniforms } from '../engine/rays';
import { movedDepth } from '../engine/sunShadow';
import { ROW, SPAN, STREET_SURF as S, TURNS } from './carBuilder';

// The look of every car that is not the player's. All kinds share one material, so that one call can draw them all.
// Attributes of each copy:
//   iKind  x first corner in the texture, y kind of car, z and w which share of its pixels to draw
//   iCar   x brake lights, y 0 parked / 1 under way / 2 police, z wheel angle, w a number of its own, 0..1
//   iHurt  how far each side is pushed in: front, rear, left, right

/** What the shader has to know about a kind of car. */
export interface StreetMeasures {
  body: CarBody;
  /** Height of the axles, and how far forward they are. The last one counts twice on cars with two. */
  hubs: [number, number, number, number];
}
const glsl = (v: number) => v.toFixed(4);
const list = (type: string, rows: number[][]) => `${type}[${rows.length}](${rows.map((r) => `${type}(${r.map(glsl).join(', ')})`).join(', ')})`;

/** Fetch a corner of a car and turn its wheel. Afterwards `carAt` and `carNormal` hold for the undamaged car. */
const FETCH = (kinds: StreetMeasures[]) => /* glsl */ `
  attribute vec4 iKind, iCar, iHurt;
  uniform highp usampler2D uShapes;
  const vec4 HUBS[${kinds.length}] = ${list('vec4', kinds.map((k) => k.hubs))};
  const vec2 SIZES[${kinds.length}] = ${list('vec2', kinds.map((k) => [k.body.length, k.body.width]))};
  vec3 carAt, carNormal;
  float carSurf, carShade, carDent;
  bool carWheel;
  void fetchCar() {
    int i = int(position.x + 0.5) + int(iKind.x + 0.5);
    uvec2 t = texelFetch(uShapes, ivec2(i % ${ROW}, i / ${ROW}), 0).rg;
    carAt = vec3(float(t.x & 2047u) / 2047.0 - 0.5, float((t.x >> 11) & 2047u) / 2047.0, float(t.y & 8191u) / 8191.0 - 0.5) * vec3(${glsl(SPAN.x)}, ${glsl(SPAN.y)}, ${glsl(SPAN.z)});
    vec2 o = vec2(float(t.x >> 22), float((t.y >> 13) & 1023u)) / 1023.0 * 2.0 - 1.0;
    carNormal = vec3(o, 1.0 - abs(o.x) - abs(o.y));
    float fold = max(-carNormal.z, 0.0);
    carNormal.xy += vec2(carNormal.x < 0.0 ? fold : -fold, carNormal.y < 0.0 ? fold : -fold);
    carNormal = normalize(carNormal);
    carSurf = float((t.y >> 23) & 31u);
    carShade = float(t.y >> 28) / 15.0;
    carWheel = ${TURNS.map((n) => `carSurf == ${S[n]}.0`).join(' || ')};
    carDent = 0.0;
  }
  /** The middle of the wheel that a corner belongs to, as (height, distance forwards). */
  vec2 hubOf(vec3 p, int kind) {
    vec4 h = HUBS[kind];
    vec3 away = abs(h.yzw - p.z);
    return vec2(h.x, away.x < away.y ? h.y : away.y <= away.z ? h.z : h.w);
  }
  vec3 foldCar(vec3 p) {
    if (carWheel || dot(iHurt, vec4(1.0)) <= 0.0) return p;
    // Struck sides fold in: most at the very end, with a buckle in the metal behind it.
    vec2 ends = p.zx * 2.0 / SIZES[int(iKind.y + 0.5)];
    float lump = 0.72 + 0.28 * sin(p.x * 7.3 + p.y * 5.1 + iCar.w * 9.0) * cos(p.z * 6.1 + p.y * 3.0);
    vec4 near = smoothstep(vec4(0.5, 0.5, 0.35, 0.35), vec4(1.0), vec4(ends.x, -ends.x, ends.y, -ends.y));
    // Crumpling gets weaker towards the stiff cabin roof, and along the doors away from the middle.
    vec4 push = iHurt * near * lump * vec4(vec2(1.0 - 0.45 * smoothstep(0.7, 1.3, p.y)), vec2((1.0 - ends.x * ends.x * 0.8) * (1.0 - 0.7 * smoothstep(0.9, 1.4, p.y))));
    vec3 q = p;
    q.z += (push.y - push.x) * 0.62;
    q.x += (push.w - push.z) * 0.34;
    q.y += (push.x + push.y) * (1.0 - max(near.x, near.y)) * 0.9 * step(0.55, p.y) - (push.x + push.y) * 0.05;
    carDent = clamp(dot(iHurt, near), 0.0, 1.0);
    return q;
  }`;

/**
 * What can be seen through the windows, worked out per pixel by following the line of sight through a cabin of flat shapes:
 * seats with headrests, whoever is driving, the steering wheel, the dashboard, and the street behind the windows on the far side.
 */
const CABIN = (kinds: StreetMeasures[]) => /* glsl */ `
  // Foot of the windscreen (forwards, up), height of the roof, half the width inside.
  const vec4 ROOMS[${kinds.length}] = ${list('vec4', kinds.map(({ body: b }) => [b.cowl.z, b.cowl.y, b.height, b.width / 2 - 0.1]))};
  float blob(vec2 p, vec2 r) { float k = length(p / r); return (k - 1.0) * min(r.x, r.y); }
  float slab(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
  float seat(vec2 p, float belt) {
    return min(slab(p - vec2(0.0, belt - 0.27), vec2(0.25, 0.34), 0.09), slab(p - vec2(0.0, belt + 0.19), vec2(0.13, 0.085), 0.06));
  }
  /** rgb: colour of what is inside; a: how much of the street behind shows. \`px\` is the size of a pixel in metres. */
  vec4 cabin(vec3 p, vec3 d, float px, float mine, bool driven, int kind) {
    vec4 room = ROOMS[kind];
    float soft = 0.006 + px;
    vec3 cloth = mine < 0.55 ? vec3(0.022, 0.022, 0.025) : mine < 0.8 ? vec3(0.075, 0.072, 0.068) : vec3(0.15, 0.11, 0.07);
    vec3 sum = vec3(0.0);
    float open = 1.0;
    d.z = abs(d.z) < 0.001 ? 0.001 : d.z;
    float wayZ = d.z > 0.0 ? 1.0 : -1.0;
    // Two rows of seats and the wheel in front of the driver, in the order in which the eye meets them.
    for (int n = 0; n < 3; n++) {
      int k = wayZ > 0.0 ? n : 2 - n;
      float z = room.x - (k == 2 ? 0.48 : k == 1 ? 1.28 : 2.1);
      float t = (z - p.z) / d.z;
      if (t < 0.0) continue;
      vec2 q = p.xy + d.xy * t;
      if (abs(q.x) > room.w || q.y > room.z) continue;
      if (k == 2) {
        float ring = abs(length(vec2(q.x - 0.37, (q.y - room.y + 0.02) * 1.1)) - 0.17) - 0.014;
        float cover = 1.0 - smoothstep(-soft, soft, ring);
        sum += open * cover * vec3(0.012);
        open *= 1.0 - cover;
        continue;
      }
      vec2 s = vec2(abs(q.x) - 0.37, q.y);
      float cover = 1.0 - smoothstep(-soft, soft, seat(s, room.y));
      vec3 c = cloth * (0.55 + 0.45 * smoothstep(room.y - 0.5, room.y + 0.3, q.y));
      if (k == 1 && driven) {
        vec2 o = q - vec2(0.37, room.y);
        float man = min(blob(o - vec2(0.0, 0.22), vec2(0.085, 0.115)), slab(o - vec2(0.0, -0.17), vec2(0.215, 0.24), 0.13));
        float body = 1.0 - smoothstep(-soft, soft, man);
        vec3 skinned = o.y > 0.1 ? (o.y > 0.255 ? vec3(0.03, 0.022, 0.018) : vec3(0.27, 0.16, 0.11)) : mix(vec3(0.03, 0.05, 0.1), vec3(0.2, 0.19, 0.17), step(0.5, fract(mine * 7.0)));
        // From the front the driver sits before the seat, from behind the seat hides all but the sides of the head.
        if (wayZ < 0.0) { c = mix(c, skinned, body); cover = max(cover, body); }
        else { c = mix(skinned, c, cover / max(max(cover, body), 0.001)); cover = max(cover, body); }
      }
      sum += open * cover * c;
      open *= 1.0 - cover;
    }
    // Where the line of sight leaves the cabin again.
    float side = ((d.x > 0.0 ? room.w : -room.w) - p.x) / (abs(d.x) < 0.001 ? 0.001 : d.x);
    float end = ((wayZ > 0.0 ? room.x - 0.1 : room.x - 2.9) - p.z) / d.z;
    float cross_ = d.y < 0.0 ? (room.y - 0.06 - p.y) / d.y : (room.z - 0.07 - p.y) / max(d.y, 0.001);
    float out_ = min(side, max(end, 0.0));
    float glass = smoothstep(-soft, soft, (cross_ - out_) * max(abs(d.y), 0.04));
    // Pillars stand between the windows of the sides.
    vec3 e = p + d * out_;
    if (side < end) glass *= smoothstep(0.045 - soft, 0.045 + soft, abs(e.z - room.x + 1.42));
    vec3 lining = (d.y > 0.0 ? vec3(0.05, 0.048, 0.045) : cloth * 0.35);
    sum += open * (1.0 - glass) * lining;
    return vec4(sum, open * glass);
  }`;

/** Rims far away are a flat dish with the spokes painted on. `a` runs around the wheel, `r` from 0 to 1 at its rim. */
const SPOKES = /* glsl */ `
  float spokes(float a, float r, float mine, float px) {
    float n = mine < 0.4 ? 5.0 : mine < 0.7 ? 7.0 : 10.0;
    float w = abs(fract(a / 6.2832 * n) - 0.5) * 6.2832 / n * r;
    float s = 0.02 + px;
    float bar = 1.0 - smoothstep(-s, s, w - (n > 8.0 ? 0.075 : 0.11) - 0.05 * (1.0 - r));
    return max(max(bar, smoothstep(0.86 - s, 0.86 + s, r)), 1.0 - smoothstep(0.2 - s, 0.2 + s, r));
  }`;

/** 1 while the panorama around the player's car is kept up to date, which it is not in the views from inside. */
export const streetPano = { value: 0 };
/**
 * Paint, glass and metal mirror the panorama that is drawn around the player's car (`CarRays`), so that other cars show the
 * same street as the player's own. Without it they have the sky, as far as the street lets it in.
 */
const STREET_MIRROR = (chunk: string) => {
  const ibl = 'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );', coat = 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );';
  if (![ibl, coat, '#ifndef USE_CLEARCOAT'].every((t) => chunk.includes(t))) throw new Error('This version of three.js looks up reflections in another way.');
  return chunk.replace(ibl, /* glsl */ `
    vec3 mirrorDir = inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix);
    float mirrorFoot = clamp(length(fwidth(mirrorDir)), 0.02, 1.5);
    bool mirrorStreet = uStreetPano > 0.5 && uRayOn > 0.5;
    vec3 iblRadiance = mirrorStreet
      ? rayPano(inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix), max(2.2 * material.roughness * material.roughness, mirrorFoot))
      : getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);`)
    .replace('#ifndef USE_CLEARCOAT', '#if 1').replace('if (probed > 0.0) {\n      vec3 to', 'if (probed > 0.0 && !mirrorStreet) {\n      vec3 to')
    .replace(coat, /* glsl */ `
    if (mirrorStreet) clearcoatRadiance += rayPano(mirrorDir, mirrorFoot);
    else {
      vec3 sky = getIBLRadiance(geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness);
      clearcoatRadiance += probed > 0.0 ? mix(sky, sky * clamp(0.25 + skySeen(mirrorDir), 0.0, 1.0) + bounced(mirrorDir) * RECIPROCAL_PI, probed) : sky;
    }`);
};

export function makeStreetMaterial(shapes: THREE.Texture, kinds: StreetMeasures[], american: boolean): THREE.MeshPhysicalMaterial {
  const is = (n: keyof typeof S) => `surf == ${S[n]}`;
  return cityMaterial(new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.2 }), {
    key: `street-${american}`,
    uniforms: { ...rayUniforms, uShapes: { value: shapes }, uStreetPano: streetPano },
    surroundings: STREET_MIRROR,
    vertexPars: /* glsl */ `${FETCH(kinds)}
      varying vec3 vBody, vEye, vBodyN; varying float vDent, vShade; varying vec2 vRim;
      flat varying vec4 vCar; flat varying vec3 vKind; flat varying vec2 vLampOut; flat varying int vSurf;`,
    beginNormal: /* glsl */ `
      fetchCar();
      vec3 objectNormal = carNormal;
      float spinS = sin(iCar.z), spinC = cos(iCar.z);
      if (carWheel) objectNormal.yz = vec2(carNormal.y * spinC - carNormal.z * spinS, carNormal.y * spinS + carNormal.z * spinC);`,
    vertexMain: /* glsl */ `
      vSurf = int(carSurf + 0.5); vCar = iCar; vBody = carAt; vBodyN = carNormal; vShade = carShade; vRim = vec2(0.0);
      transformed = carAt;
      if (carWheel) {
        vec2 hub = hubOf(carAt, int(iKind.y + 0.5)), r = carAt.yz - hub;
        vRim = r / hub.x;
        transformed.yz = hub + vec2(r.x * spinC - r.y * spinS, r.x * spinS + r.y * spinC);
      }
      transformed = foldCar(transformed);
      vDent = carDent;
      vLampOut = iHurt.xy;
      vKind = iKind.yzw;
      #ifdef USE_INSTANCING
        // The camera as the car sees it, for a look through its windows.
        mat3 turned = mat3(instanceMatrix);
        vEye = (cameraPosition - instanceMatrix[3].xyz) * turned / dot(turned[0], turned[0]);
      #endif`,
    fragmentPars: /* glsl */ `
      varying vec3 vBody, vEye, vBodyN; varying float vDent, vShade; varying vec2 vRim;
      flat varying vec4 vCar; flat varying vec3 vKind; flat varying vec2 vLampOut; flat varying int vSurf;
      float cRough, cMetal, cCoat, cAo, cOut;
      uniform float uStreetPano;
      ${RAY_MIRROR_GLSL}
      float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.545); }
      // Digits and A B C E H K, three blocks wide and five high.
      const int GLYPHS[16] = int[16](31599, 11415, 29671, 29647, 23497, 31183, 31215, 29257, 31727, 31695, 11245, 27566, 14627, 31143, 23533, 23469);
      ${DISSOLVE_GLSL} ${CABIN(kinds)} ${SPOKES}`,
    color: /* glsl */ `
      if (dissolved(vKind.yz)) discard;
      int surf = vSurf;
      // A number of its own for every car, also for those that share one.
      float mine = fract(vCar.w * 7.31 + 0.17);
      vec3 paint = diffuseColor.rgb, cc = vec3(0.012);
      float away = length(vViewPosition), px = away * 0.0012;
      cRough = 0.6; cMetal = 0.0; cCoat = 0.0; cOut = 0.0;
      // The hidden side of a panel, as seen through the wheel arches.
      bool inside = !gl_FrontFacing && ${is('paint')};
      cAo = vShade * (inside ? 0.4 : 1.0);
      if (inside) cc = vec3(0.012);
      else if (${is('paint')}) {
        // Black-and-white livery: dark bonnet and boot, white doors and roof.
        if (vCar.y > 1.5) paint = abs(vBody.z + 0.25) < 0.95 ? vec3(0.78) : vec3(0.012, 0.014, 0.02);
        cc = paint; cCoat = 1.0;
        // Light paints are mostly plain, dark and grey ones metallic.
        float light = dot(paint, vec3(0.333));
        cMetal = mix(0.5, 0.0, smoothstep(0.45, 0.75, light)); cRough = 0.36;
      }
      else if (${is('glass')}) {
        vec3 d = normalize(vBody - vEye);
        // Panes further away than this are a few pixels high.
        float look = 1.0 - smoothstep(45.0, 60.0, away);
        vec4 room = vec4(vec3(0.02), 0.25);
        if (look > 0.0) room = mix(room, cabin(vBody, d, px, mine, vCar.y > 0.5, int(vKind.x + 0.5)), look);
        // Rear windows are tinted darker on some cars.
        float tint = vBody.z < ROOMS[int(vKind.x + 0.5)].x - 1.5 && fract(mine * 3.7) < 0.45 ? 0.3 : 0.72;
        cc = room.rgb * tint; cOut = room.a * tint * tint;
        cRough = 0.3; cCoat = 1.0; cAo = 1.0;
      }
      else if (${is('head')}) {
        // A mirror behind fluted glass, brightest in the middle of its height.
        float flute = mix(0.5, abs(fract(vBody.x * 38.0) - 0.5) * 2.0, smoothstep(12.0, 5.0, away));
        cc = vec3(0.5, 0.54, 0.58) * (0.45 + 0.55 * flute); cRough = 0.2; cMetal = 0.7; cCoat = 1.0;
      }
      else if (${is('tail')}) { cc = vec3(0.2, 0.004, 0.006); cRough = 0.12; cCoat = 1.0; }
      else if (${is('signal')}) { cc = vec3(0.45, 0.1, 0.008); cRough = 0.12; cCoat = 1.0; }
      else if (${is('red')}) { cc = vec3(0.5, 0.01, 0.01); cRough = 0.1; cCoat = 1.0; }
      else if (${is('blue')}) { cc = vec3(0.01, 0.03, 0.5); cRough = 0.1; cCoat = 1.0; }
      else if (${is('metal')}) { cc = vec3(0.5, 0.52, 0.54); cRough = 0.22; cMetal = 0.95; }
      else if (${is('rim')}) { cc = mix(vec3(0.36, 0.37, 0.39), vec3(0.06), step(0.85, mine)); cRough = 0.3; cMetal = 0.85; cCoat = 0.5; }
      else if (${is('spokes')}) {
        float r = length(vRim) / 0.7, on = spokes(atan(vRim.y, vRim.x), r, mine, px * 4.0);
        // Between the spokes lie the brake disc and, around it, the dark.
        vec3 behind = mix(vec3(0.012), vec3(0.12), step(r, 0.72) * step(0.26, r));
        cc = mix(behind, mix(vec3(0.36, 0.37, 0.39), vec3(0.06), step(0.85, mine)), on);
        cRough = 0.32; cMetal = 0.85 * on; cAo *= mix(0.45, 1.0, on);
      }
      else if (${is('disc')}) { cc = vec3(0.4) * (0.85 + 0.15 * sin(length(vRim) * 260.0 * smoothstep(12.0, 4.0, away))); cRough = 0.36; cMetal = 0.9; }
      else if (${is('caliper')}) { cc = mine < 0.25 ? vec3(0.45, 0.012, 0.016) : vec3(0.16); cRough = 0.45; }
      else if (${is('tyre')}) { cc = vec3(0.013); cRough = 0.88; }
      else if (${is('well')}) { cc = vec3(0.012); cRough = 0.8; }
      else if (${is('white')}) { cc = vec3(0.68, 0.68, 0.65); cRough = 0.35; }
      else if (${is('plate')}) {
        cc = vec3(0.62); cRough = 0.4;
        // A letter, four digits and two letters, out of blocks. Gone before they can shimmer.
        vec2 q = vec2((vBody.x * (vBody.z > 0.0 ? 1.0 : -1.0)${american ? '' : ' - 0.02'}) / ${american ? '0.04' : '0.058'} + 3.5, (vShade - 0.5) * ${american ? '2.2' : '1.5'} + 0.5);
        if (q.x > 0.0 && q.x < 7.0 && q.y > 0.0 && q.y < 1.0) {
          float n = floor(q.x), pick = hash2(vec2(n, floor(vCar.w * 997.0)));
          int glyph = GLYPHS[n < 1.0 || n > 4.0 ? 10 + int(pick * 6.0) : int(pick * 10.0)];
          ivec2 c = ivec2(int(fract(q.x) * 4.2 - 0.35 + 1.0) - 1, int(q.y * 5.0));
          if (c.x >= 0 && c.x < 3 && ((glyph >> (c.y * 3 + 2 - c.x)) & 1) == 1) cc *= 1.0 - 0.92 * smoothstep(20.0, 10.0, away);
        }
        cAo = 1.0;
        ${american ? '' : 'if (abs(vBody.x) > 0.222 && vBody.x * vBody.z < 0.0) cc = vec3(0.01, 0.04, 0.3);'}
      }
      if (${is('paint')} && vDent > 0.03 && !inside) {
        // Paint comes off in thin scrapes along the car where it was struck, not in patches all over.
        vec4 g = texture2D(uNoise, vec2(vBody.z * 0.6 + vCar.w, vBody.y * 9.0 + vBody.x * 4.0));
        vec4 f = texture2D(uNoise, vBody.zy * 6.3 + vBody.x * 4.1);
        float lost = smoothstep(0.52, 0.72, vDent * vDent * 0.5 + (g.a - 0.5) * 0.8 + (f.g - 0.5) * 0.5) * 0.65;
        cc = mix(cc, vec3(0.16, 0.155, 0.15), lost);
        cCoat *= 1.0 - lost;
      }
      if (${is('glass')}) {
        // Crazed glass.
        float crazed = smoothstep(0.25, 0.5, vDent) * (0.45 + 0.4 * smoothstep(0.35, 0.7, texture2D(uNoise, vBody.xy * 9.0 + vBody.z * 3.0).a));
        cc = mix(cc, vec3(0.42, 0.46, 0.47), crazed);
        cOut *= 1.0 - crazed; cCoat *= 1.0 - crazed;
      } else {
        // Road film on the sills and around the wheels, thicker on wet days and different on every car.
        float film = smoothstep(0.75, 0.2, vBody.y + (texture2D(uNoise, vBody.zy * 0.7 + vCar.w).g - 0.5) * 0.5) * (0.12 + 0.3 * mine + 0.45 * max(uWet, uSnow)) * (${is('paint')} || ${is('trim')} ? 1.0 : 0.5);
        cc = mix(cc, vec3(0.12, 0.105, 0.085), film);
        cRough = mix(cRough, 0.8, film); cMetal *= 1.0 - film; cCoat *= 1.0 - film * 0.8;
      }
      diffuseColor.rgb = cc;`,
    // Parked cars collect snow; moving ones keep a little on the roof.
    snow: 'smoothstep(0.55, 0.85, snowUp + (texture2D(uNoise, vBody.xz * 0.4 + vCar.w).g - 0.5) * 0.4) * (vCar.y < 0.5 ? 1.0 : 0.75 * smoothstep(1.2, 1.35, vBody.y))',
    roughness: 'roughnessFactor = cRough;',
    metalness: 'metalnessFactor = cMetal;',
    occlusion: 'cAo',
    physical: `material.clearcoat *= cCoat * (1.0 - smoothstep(0.55, 0.85, inverseTransformDirection(normal, viewMatrix).y) * uSnow * (vCar.y < 0.5 ? 1.0 : 0.0));
      // Lacquer mirrors 4 % head-on. As on the player’s car it is more here, or dark paint would show nothing of the street.
      material.clearcoatF0 = vec3(0.11);
      if (${is('glass')}) material.clearcoatRoughness = 0.03;`,
    // Creases too fine for the mesh.
    normal: 'if (vDent > 0.03) normal = normalize(normal + (texture2D(uNoise, vBody.zy * 0.55 + vBody.x * 0.6).agb - 0.5) * vDent * 1.3);',
    emissive: /* glsl */ `
      // The street behind the car, through both windows.
      if (cOut > 0.0) totalEmissiveRadiance += uHaze * cOut * mix(0.16, 0.42, smoothstep(-0.12, 0.1, normalize(vBody - vEye).y));
      float on = step(0.5, vCar.y) * step(0.2, uNight);
      // By day the lamps of moving cars glow a little.
      if (${is('head')}) totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * max(on * 5.0, step(0.5, vCar.y) * 0.25) * step(vLampOut.x, 0.45);
      else if (${is('tail')}) {
        // Light guides behind the red lenses, blurred out with distance.
        float ribs = mix(1.0, 0.45 + 1.1 * smoothstep(0.25, 0.4, abs(fract(vBody.y * 42.0) - 0.5)), smoothstep(14.0, 6.0, away));
        totalEmissiveRadiance += vec3(1.0, 0.03, 0.02) * (on * 1.3 + vCar.x * 6.0) * ribs * step(vLampOut.y, 0.45);
      }
      else if (${is('white')} && vCar.y < 1.5) totalEmissiveRadiance += vec3(1.0, 0.85, 0.5) * on * 1.6;
      else if (${is('plate')} && vBody.z < 0.0) totalEmissiveRadiance += vec3(0.25) * on * diffuseColor.r;
      else if (vCar.y > 1.5 && (${is('red')} || ${is('blue')})) {
        float t = fract(uTime * 2.1 + vCar.w);
        float quick = step(0.35, fract(t * 6.0));
        float side = ${is('red')} ? step(t, 0.5) : step(0.5, t);
        totalEmissiveRadiance += (${is('red')} ? vec3(1.0, 0.03, 0.03) : vec3(0.05, 0.18, 1.0)) * (0.5 + side * quick * 16.0);
      }`,
  });
}

/**
 * The shadow of a car. It is thrown by a simpler shape than the one on show, drawn in by a few centimetres, so that the two
 * never cut through each other and stain the paint.
 */
export function makeStreetDepth(shapes: THREE.Texture, kinds: StreetMeasures[], american: boolean): THREE.MeshDepthMaterial {
  return movedDepth({
    key: `street-${american}`, uniforms: { uShapes: { value: shapes } }, pars: FETCH(kinds),
    main: 'fetchCar();\ntransformed = foldCar(carAt - carNormal * 0.03);',
  }, { side: THREE.DoubleSide });
}
