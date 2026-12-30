import { GROUND_GLSL } from '../world/terrain';
import { HAZE_GLSL, POLICE_LIGHTS } from './cityMaterial';

/** Most tyres that smoke at once, and most cars that push the air about. */
export const PLUMES = 8, SOLIDS = 4;
/** Metres after which the pattern of small eddies repeats. */
const EDDIES = 1.5;

/**
 * Reading a box of air stored as a flat picture. Everywhere in these shaders a place is (x, height above the
 * ground, z), so that smoke rolls along a hilly street as it would along a level one.
 */
const grid = (name: string) => /* glsl */ `
uniform highp sampler2D ${name};
uniform vec4 ${name}Dim; // cells across, up and deep, layers in a row
uniform vec4 ${name}Box; // lower corner, size of a cell
vec4 ${name}Cell(ivec3 c) {
  ivec4 n = ivec4(${name}Dim);
  if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, n.xyz))) return vec4(0.0);
  return texelFetch(${name}, ivec2(c.x + (c.y % n.w) * n.x, c.z + (c.y / n.w) * n.z), 0);
}
vec4 ${name}At(vec3 p) {
  vec3 g = (p - ${name}Box.xyz) / ${name}Box.w;
  vec2 h = clamp(g.xz, vec2(0.5), ${name}Dim.xz - 0.5);
  float y = clamp(g.y - 0.5, 0.0, ${name}Dim.y - 1.0);
  vec2 low = vec2(floor(y), min(floor(y) + 1.0, ${name}Dim.y - 1.0));
  vec2 row = floor(low / ${name}Dim.w + 0.001);
  vec2 col = low - row * ${name}Dim.w;
  vec2 size = vec2(textureSize(${name}, 0));
  return mix(textureLod(${name}, (h + vec2(col.x, row.x) * ${name}Dim.xz) / size, 0.0), textureLod(${name}, (h + vec2(col.y, row.y) * ${name}Dim.xz) / size, 0.0), y - low.x);
}
/** Cells to the nearest open side of the box; negative outside. The ground is not an open side. */
float ${name}Depth(vec3 p) {
  vec3 g = (p - ${name}Box.xyz) / ${name}Box.w;
  vec3 d = min(vec3(g.x, ${name}Dim.y, g.z), ${name}Dim.xyz - g);
  return min(d.x, min(d.y, d.z));
}`;

/** The cell that is being worked out: every pixel is one. */
const HERE = /* glsl */ `
uniform vec4 uDim;
uniform vec4 uBox;
bool here(out ivec3 c, out vec3 p) {
  ivec4 n = ivec4(uDim);
  ivec2 f = ivec2(gl_FragCoord.xy);
  c = ivec3(f.x % n.x, (f.y / n.z) * n.w + f.x / n.x, f.y % n.z);
  p = uBox.xyz + (vec3(c) + 0.5) * uBox.w;
  return c.y < n.y;
}`;

export const FULL_VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Cars as solids: a body with a cabin on it, open underneath, and four wheels. */
const SOLID_GLSL = /* glsl */ `
uniform vec4 uCarAt[${SOLIDS}]; // x, z, sine and cosine of the heading
uniform vec4 uCarSize[${SOLIDS}]; // half length, half width, height, turning speed
uniform vec4 uCarMove[${SOLIDS}]; // speed along x and z, height above the ground, 1 if there is one
float block(vec3 p, vec3 half_) { vec3 d = abs(p) - half_; return max(d.x, max(d.y, d.z)); }
/** Distance to the closest car, negative inside; what it does to the air there; and the distance to its body alone. */
float solid(vec3 p, out vec3 speed, out float body) {
  float best = 1e3;
  body = 1e3;
  speed = vec3(0.0);
  for (int i = 0; i < ${SOLIDS}; i++) {
    if (uCarMove[i].w < 0.5) continue;
    vec2 r = p.xz - uCarAt[i].xy;
    vec3 q = vec3(r.x * uCarAt[i].w - r.y * uCarAt[i].z, p.y - uCarMove[i].z, r.x * uCarAt[i].z + r.y * uCarAt[i].w);
    vec4 s = uCarSize[i];
    float shell = block(q - vec3(0.0, 0.2 + s.z * 0.27, 0.0), vec3(s.y * 0.97, s.z * 0.27, s.x * 0.98));
    shell = min(shell, block(q - vec3(0.0, s.z * 0.8, -s.x * 0.12), vec3(s.y * 0.7, s.z * 0.17, s.x * 0.45)));
    float wheel = block(vec3(abs(q.x) - s.y + 0.14, q.y - 0.3, abs(q.z) - s.x * 0.6), vec3(0.11, 0.3, 0.26));
    body = min(body, shell);
    float d = min(shell, wheel);
    if (d < best) {
      best = d;
      speed = vec3(uCarMove[i].x + s.w * r.y, 0.0, uCarMove[i].y - s.w * r.x);
    }
  }
  return best;
}`;

/** Tyres that smoke: strokes from where each was in the last step to where it is now. */
const PLUME_GLSL = /* glsl */ `
uniform vec4 uFrom[${PLUMES}]; // start of the stroke, radius
uniform vec4 uTo[${PLUMES}]; // its end, thickness of the smoke
uniform vec4 uPush[${PLUMES}]; // speed given to the air, warmth
uniform int uPlumes;
float stroke(int i, vec3 p, float radius) {
  vec3 a = uFrom[i].xyz, d = uTo[i].xyz - a, q = p - a;
  q -= d * clamp(dot(q, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
  float k = max(0.0, 1.0 - dot(q, q) / (radius * radius));
  return k * k;
}`;

/** Small eddies: a swirling pattern that neither gathers nor thins the air. */
const EDDY_GLSL = /* glsl */ `
uniform highp sampler3D uEddies;
uniform float uClock;
vec3 eddy(vec3 p) {
  vec3 q = p / ${EDDIES.toFixed(2)};
  return textureLod(uEddies, q + vec3(0.13, -0.21, 0.17) * uClock, 0.0).xyz * 2.0 - 1.0 + (textureLod(uEddies, q * 2.7 - vec3(0.31, 0.45, -0.27) * uClock, 0.0).xyz * 2.0 - 1.0) * 0.5;
}`;

/** Carry the movement of the air along with itself, and add everything that pushes it. */
export const FLOW_FRAGMENT = /* glsl */ `
${HERE}
${grid('uFlow')}
${grid('uOuter')}
${SOLID_GLSL}
${PLUME_GLSL}
${EDDY_GLSL}
uniform float uDt;
uniform vec3 uWind;
uniform bool uHasOuter;
vec4 around(vec3 p) { return uHasOuter && uOuterDepth(p) > 0.0 ? uOuterAt(p) : vec4(uWind, 0.0); }
vec4 before(vec3 p) { return uFlowDepth(p) > 0.5 ? uFlowAt(p) : around(p); }
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  vec3 back = p - before(p).xyz * uDt;
  back.y = max(back.y, 0.0);
  vec4 v = before(back);
  // Hot air rises, and mixes with the cold.
  v.y += v.w * uDt * 0.033;
  v.w *= exp(-0.9 * uDt);
  v.xyz = mix(uWind, v.xyz, exp(-0.22 * uDt));
  vec3 swirl = eddy(p);
  float busy = length(v.xyz - uWind);
  v.xyz += swirl * min(busy, 6.0) * 4.0 * uDt;
  for (int i = 0; i < ${PLUMES}; i++) {
    if (i >= uPlumes) break;
    // A tyre drags along more air than it fills with smoke.
    float k = stroke(i, p, max(uFrom[i].w * 1.5, uBox.w * 0.9));
    if (k <= 0.0) continue;
    float take = 1.0 - exp(-k * 70.0 * uDt);
    v.xyz += (uPush[i].xyz + swirl * (1.3 + 0.55 * length(uPush[i].xyz)) - v.xyz) * take;
    v.w = min(60.0, v.w + uPush[i].w * k * uDt);
  }
  vec3 speed;
  float body;
  float near = solid(p, speed, body);
  // Air sticks to the skin of a car and slips along a little further out.
  v.xyz = mix(v.xyz, speed, clamp(0.5 - near / uBox.w, 0.0, 1.0));
  if (c.y == 0) v.xz *= exp(-2.5 * uDt);
  float rim = uDim.y - float(c.y);
  rim = min(rim, min(min(float(c.x), float(c.z)) + 1.0, min(uDim.x - float(c.x), uDim.z - float(c.z))));
  if (rim < 3.0) v = mix(around(p), v, rim / 3.0);
  gl_FragColor = clamp(v, -80.0, 80.0);
}`;

const NEIGHBOURS = [['1, 0, 0', 'x'], ['0, 1, 0', 'y'], ['0, 0, 1', 'z']] as const;

/** Where air piles up, and a first guess of the pressure from the last step. R pressure, G what flows out. */
export const PILE_FRAGMENT = /* glsl */ `
${HERE}
${grid('uFlow')}
${grid('uPress')}
uniform ivec3 uShift; // how far the box has moved since the last step, in cells
${PLUME_GLSL}
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  float out_ = 0.0, sum = 0.0;
  ${NEIGHBOURS.map(([d, a]) => `out_ += uFlowCell(c + ivec3(${d})).${a}; ${a === 'y' ? `out_ -= c.y > 0 ? uFlowCell(c - ivec3(${d})).y : -uFlowCell(c).y;` : `out_ -= uFlowCell(c - ivec3(${d})).${a};`}`).join('\n  ')}
  // Open sides let the air through.
  if (c.x == 0 || c.z == 0 || c.x == int(uDim.x) - 1 || c.z == int(uDim.z) - 1 || c.y == int(uDim.y) - 1) out_ = 0.0;
  out_ *= 0.5;
  // Hot smoke takes up more room than the rubber it was: air streams away from it.
  for (int i = 0; i < ${PLUMES}; i++) {
    if (i >= uPlumes) break;
    out_ -= stroke(i, p, max(uFrom[i].w * 1.3, uBox.w * 0.9)) * uPush[i].w * 0.05 * uBox.w;
  }
  ivec3 o = c + uShift;
  ${NEIGHBOURS.map(([d]) => `sum += uPressCell(o + ivec3(${d})).r + uPressCell(${d === '0, 1, 0' ? 'ivec3(o.x, max(o.y - 1, 0), o.z)' : `o - ivec3(${d})`}).r;`).join('\n  ')}
  gl_FragColor = vec4((sum - out_) / 6.0, out_, 0.0, 1.0);
}`;

/** One round of evening out the pressure. */
export const EVEN_FRAGMENT = /* glsl */ `
${HERE}
${grid('uPress')}
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  float sum = 0.0;
  ${NEIGHBOURS.map(([d]) => `sum += uPressCell(c + ivec3(${d})).r + uPressCell(${d === '0, 1, 0' ? 'ivec3(c.x, max(c.y - 1, 0), c.z)' : `c - ivec3(${d})`}).r;`).join('\n  ')}
  float out_ = uPressCell(c).g;
  gl_FragColor = vec4((sum - out_) / 6.0, out_, 0.0, 1.0);
}`;

/** Let the pressure push the air, so that as much leaves every cell as comes in. */
export const PUSH_FRAGMENT = /* glsl */ `
${HERE}
${grid('uFlow')}
${grid('uPress')}
${grid('uInner')}
uniform bool uHasInner;
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  // The box inside this one knows better.
  if (uHasInner && uInnerDepth(p) > 3.0) { gl_FragColor = uInnerAt(p); return; }
  vec4 v = uFlowCell(c);
  v.xyz -= 0.5 * vec3(uPressCell(c + ivec3(1, 0, 0)).r - uPressCell(c - ivec3(1, 0, 0)).r,
    uPressCell(c + ivec3(0, 1, 0)).r - uPressCell(ivec3(c.x, max(c.y - 1, 0), c.z)).r,
    uPressCell(c + ivec3(0, 0, 1)).r - uPressCell(c - ivec3(0, 0, 1)).r);
  gl_FragColor = v;
}`;

const CARRY_GLSL = /* glsl */ `
${grid('uFlow')}
${EDDY_GLSL}
uniform float uDt;
/** Movement of the air, with the eddies that are too small for its cells. */
vec3 wind(vec3 p) {
  vec3 v = uFlowAt(p).xyz;
  return v + eddy(p) * (0.14 + 0.26 * min(length(v), 7.0));
}
vec3 origin(vec3 p) {
  vec3 a = p - wind(p) * uDt * 0.5;
  a.y = max(a.y, 0.0);
  vec3 b = p - wind(a) * uDt;
  b.y = max(b.y, 0.0);
  return b;
}`;

const SOURCE_GLSL = /* glsl */ `
${SOLID_GLSL}
${PLUME_GLSL}
/** Add new smoke, thin out the old, and keep it out of the cars. */
float settle(vec3 p, float smoke) {
  smoke = max(0.0, smoke * exp(-0.34 * uDt) - 0.012 * uDt);
  for (int i = 0; i < ${PLUMES}; i++) {
    if (i >= uPlumes) break;
    float wide = max(uFrom[i].w, uBox.w * 0.9);
    float along = distance(uFrom[i].xyz, uTo[i].xyz);
    // The same amount of smoke, spread over what this box can show.
    smoke += uTo[i].w * stroke(i, p, wide) / (0.957 * wide * wide * wide + 1.047 * wide * wide * along);
  }
  vec3 speed;
  float body;
  solid(p, speed, body);
  return min(smoke, 60.0) * smoothstep(-0.06, 0.0, body);
}`;

/** Carry the smoke along with the air. */
export const SMOKE_FRAGMENT = /* glsl */ `
${HERE}
${grid('uSmoke')}
${grid('uOuter')}
${grid('uInner')}
${CARRY_GLSL}
${SOURCE_GLSL}
uniform bool uHasOuter, uHasInner, uFinish;
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  if (uHasInner && uInnerDepth(p) > 6.0) {
    // Eight samples between cells take in all 64 small cells that lie in this one.
    float sum = 0.0, e = uInnerBox.w;
    for (int i = 0; i < 8; i++) sum += uInnerAt(p + (vec3(i & 1, (i >> 1) & 1, i >> 2) * 2.0 - 1.0) * e).r;
    gl_FragColor = vec4(sum / 8.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 o = origin(p);
  float s = uSmokeDepth(o) > 0.5 ? uSmokeAt(o).r : uHasOuter && uOuterDepth(o) > 0.0 ? uOuterAt(o).r : 0.0;
  gl_FragColor = vec4(uFinish ? settle(p, s) : s, 0.0, 0.0, 1.0);
}`;

/**
 * Second half of carrying smoke without blurring it: carry the result back again, see how much it differs from
 * where it started, and take half of that off, but never beyond what the cells around the origin held.
 */
export const CRISP_FRAGMENT = /* glsl */ `
${HERE}
${grid('uSmoke')}
${grid('uMoved')}
${CARRY_GLSL}
${SOURCE_GLSL}
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  float s = uMovedCell(c).r;
  vec3 o = origin(p);
  vec3 ahead = p + (p - o);
  if (uSmokeDepth(o) > 1.5 && uMovedDepth(ahead) > 1.0 && uSmokeDepth(p) > 0.5) {
    ivec3 b = ivec3(floor((o - uSmokeBox.xyz) / uSmokeBox.w - 0.5));
    float least = 1e3, most = 0.0;
    for (int i = 0; i < 8; i++) {
      float n = uSmokeCell(ivec3(b.x + (i & 1), max(b.y + ((i >> 1) & 1), 0), b.z + (i >> 2))).r;
      least = min(least, n);
      most = max(most, n);
    }
    if (most > 0.002) s = clamp(s + 0.5 * (uSmokeAt(p).r - uMovedAt(ahead).r), least, most);
  }
  gl_FragColor = vec4(settle(p, s), 0.0, 0.0, 1.0);
}`;

/** Light that reaches every cell and turns towards the eye there: sun, sky, street lamps, headlights, tail lamps, police. */
export const LIGHT_FRAGMENT = /* glsl */ `
${HERE}
${grid('uSmoke')}
${grid('uOuter')}
${GROUND_GLSL}
uniform bool uHasOuter, uShaded;
uniform vec3 uEye;
uniform highp sampler2DShadow uShadow;
uniform mat4 uShadowAt;
uniform float uNight, uMapHalf, uHeadPower;
uniform sampler2D uLampMap;
uniform vec3 uLampColor, uHaze, uHeadPos, uHeadDir, uSunDir, uSunLight;
uniform vec4 uPolice[${POLICE_LIGHTS}];
uniform vec3 uPoliceColor[${POLICE_LIGHTS}];
uniform vec4 uTail, uSpot;
float thick(vec3 p) {
  if (uSmokeDepth(p) > 0.5) return uSmokeAt(p).r;
  return uHasOuter && uOuterDepth(p) > 0.0 ? uOuterAt(p).r : 0.0;
}
/** Smoke on the way towards a light, in steps that grow. */
float along(vec3 p, vec3 d, int n) {
  float sum = 0.0, step_ = uSmokeBox.w * 2.0, t = step_ * 0.75;
  for (int i = 0; i < n; i++) {
    vec3 q = p + d * t;
    if (q.y > 0.0) sum += thick(q) * step_;
    step_ *= 1.6;
    t += step_;
  }
  return sum;
}
float forward(float c, float g) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.25; }
/** Light left behind so much smoke. What the first wisp turns aside is not lost: some of it still gets through deep clouds. */
float left(float depth) { return 0.72 * exp(-depth) + 0.28 * exp(-0.28 * depth); }
void main() {
  ivec3 c;
  vec3 p;
  if (!here(c, p)) { gl_FragColor = vec4(0.0); return; }
  float own = thick(p);
  float near = max(own, max(thick(p + vec3(uBox.w, 0.0, 0.0)), max(thick(p - vec3(uBox.w, 0.0, 0.0)), max(thick(p + vec3(0.0, 0.0, uBox.w)), max(thick(p - vec3(0.0, 0.0, uBox.w)), max(thick(p + vec3(0.0, uBox.w, 0.0)), thick(p - vec3(0.0, uBox.w, 0.0))))))));
  if (near < 0.001) { gl_FragColor = vec4(uHaze, 1.0); return; }
  vec3 w = vec3(p.x, p.y + groundHeight(p.xz), p.z);
  vec3 eye = normalize(w - uEye);
  float above = along(p, vec3(0.0, 1.0, 0.0), 4);
  // Sky from above, and a little that comes back from the road.
  vec3 sum = (uHaze * mix(1.35, 1.1, uNight) + vec3(0.020, 0.022, 0.026)) * (0.34 + 0.66 * left(above * 0.8)) * (0.8 + 0.2 * smoothstep(0.0, 1.2, p.y));
  if (uSunLight.r + uSunLight.g > 0.01) {
    float open = 1.0;
    if (uShaded) {
      vec4 s = uShadowAt * vec4(w, 1.0);
      // The widest cascade fills this quarter of the map.
      if (all(greaterThan(s.xyz, vec3(0.501, 0.501, 0.0))) && all(lessThan(s.xyz, vec3(0.999, 0.999, 1.0)))) open = texture(uShadow, vec3(s.xy, s.z - 0.0006));
    }
    float turn = 0.10 + 0.16 * forward(dot(eye, uSunDir), 0.55) + 0.05 * forward(dot(eye, uSunDir), -0.3);
    if (open > 0.0) sum += uSunLight * turn * 1.35 * open * left(along(p, uSunDir, 6));
  }
  float lamp = texture2D(uLampMap, w.xz / (2.0 * uMapHalf) + 0.5).r;
  sum += mix(uLampColor, vec3(0.8), 0.25) * lamp * lamp * 1.5 * uNight * left(above);
  if (uHeadPower > 0.0) {
    vec3 d = w - uHeadPos;
    float r = length(d);
    d /= max(r, 0.01);
    float cone = smoothstep(0.75, 0.97, dot(d, uHeadDir));
    if (cone > 0.0) sum += vec3(1.0, 0.95, 0.86) * uHeadPower * cone * (0.5 + forward(dot(eye, -d), 0.5)) * 5.0 / (1.0 + 0.03 * r * r);
  }
  vec3 t = w - uTail.xyz;
  float far = length(t);
  if (uTail.w > 0.01) sum += vec3(1.0, 0.10, 0.06) * uTail.w * left(along(p, -t / max(far, 0.05), 3)) * 1.3 / (1.0 + 2.0 * far * far);
  for (int i = 0; i < ${POLICE_LIGHTS}; i++) {
    if (uPolice[i].w <= 0.0) continue;
    vec3 q = w - uPolice[i].xyz;
    sum += uPoliceColor[i] * uPolice[i].w * 0.55 / (1.0 + 0.10 * dot(q, q));
  }
  if (uSpot.w > 0.0) sum += vec3(0.85, 0.93, 1.0) * uSpot.w * 0.5 * smoothstep(8.0, 5.0, distance(w.xz, uSpot.xz)) * left(above);
  gl_FragColor = vec4(sum, 1.0);
}`;

export const VIEW_VERTEX = /* glsl */ `
varying vec3 vW;
void main() {
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}`;

/** Look through the smoke. Colour is already multiplied by the cover in the alpha channel. */
export const VIEW_FRAGMENT = /* glsl */ `
varying vec3 vW;
${['0', '1', '2'].map((i) => grid(`uSmoke${i}`) + grid(`uLight${i}`)).join('')}
${GROUND_GLSL}
${HAZE_GLSL}
uniform highp sampler3D uEddies;
uniform sampler2D uDepth;
uniform vec2 uNearFar, uTexel;
uniform vec3 uLow, uHigh, uAhead;
uniform float uFade, uClock;
uniform int uSteps;
float roughen(vec3 p, float size, float s) {
  // Big cells know nothing of the curls inside them; wear their thin parts away in a pattern of the same kind.
  float n = textureLod(uEddies, p / size + vec3(0.02, -0.05, 0.03) * uClock, 0.0).a * 0.62 + textureLod(uEddies, p / size * 2.3 - vec3(0.04, 0.09, 0.02) * uClock, 0.0).a * 0.38;
  return s * smoothstep(0.18, 0.72, n + 0.32 * smoothstep(0.0, 2.5, s)) * 1.35;
}
void main() {
  vec3 dir = normalize(vW - cameraPosition);
  vec3 inv = 1.0 / (dir + vec3(equal(dir, vec3(0.0))) * 1e-6);
  vec3 a = (uLow - cameraPosition) * inv, b = (uHigh - cameraPosition) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  float start = max(max(lo.x, max(lo.y, lo.z)), 0.3);
  float z = texture2D(uDepth, gl_FragCoord.xy * uTexel).x * 2.0 - 1.0;
  float scene = 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x)) / max(dot(dir, uAhead), 0.1);
  float end = min(min(hi.x, min(hi.y, hi.z)), scene);
  if (end <= start) discard;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  // Long lines of sight take longer steps rather than stop short.
  float pace = max(1.0, (end - start) / (float(uSteps) * 0.2));
  float t = start, clear = 1.0, reach = 0.0;
  vec3 sum = vec3(0.0);
  float ds = 0.06 * pace * jitter;
  for (int i = 0; i < uSteps; i++) {
    t += ds;
    if (t >= end) break;
    vec3 p = cameraPosition + dir * t;
    p.y -= groundHeight(p.xz);
    float s = 0.0;
    vec3 light = vec3(0.0);
    ds = 0.4 * pace;
    if (p.y > -0.05) {
      float d1 = uSmoke1Depth(p);
      float in1 = clamp((d1 - 0.5) * 0.4, 0.0, 1.0);
      if (in1 < 1.0) {
        float s2 = uSmoke2At(p).r;
        if (s2 > 0.002) {
          s = roughen(p, 3.4, s2) * smoothstep(0.5, 5.0, uSmoke2Depth(p));
          light = uLight2At(p).rgb;
        }
      }
      if (in1 > 0.0) {
        ds = 0.14 * pace;
        float s1 = uSmoke1At(p).r;
        float in0 = clamp((uSmoke0Depth(p) - 1.0) * 0.12, 0.0, 1.0);
        vec3 l1 = vec3(0.0);
        if (s1 > 0.002) {
          float fine = in0 < 1.0 ? roughen(p, 2.1, s1) : 0.0;
          l1 = uLight1At(p).rgb;
          if (in0 > 0.0) {
            ds = max(0.05, t * 0.006) * pace;
            float s0 = uSmoke0At(p).r;
            fine = mix(fine, s0, in0);
            if (s0 > 0.002) l1 = mix(l1, uLight0At(p).rgb, in0);
          }
          s1 = fine;
        }
        s = mix(s, s1, in1);
        light = mix(light, l1, in1);
      }
    }
    if (s <= 0.002) continue;
    float cover = 1.0 - exp(-s * uFade * min(ds, end - t));
    // Rubber smoke is a little blue where it is thin and grey-white where it is thick.
    sum += clear * cover * light * mix(vec3(0.80, 0.84, 0.90), vec3(0.93, 0.93, 0.92), min(1.0, s * 0.35));
    reach += clear * cover * t;
    clear *= 1.0 - cover;
    if (clear < 0.015) break;
  }
  float all_ = 1.0 - clear;
  if (all_ < 0.003) discard;
  vec3 c = applyHaze(sum / all_, cameraPosition + dir * (reach / all_));
  gl_FragColor = vec4(c * all_, all_);
}`;
