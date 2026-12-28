import * as THREE from 'three';
import { makeRng } from '../util';
import { floorAt } from '../world/floor';
import { tileNoise } from '../world/textures';
import { dragRate, GRAVITY, wake, type Blunt } from './airborne';
import { cityUniforms, HAZE_GLSL, POLICE_LIGHTS } from './cityMaterial';

/** Everything wheels throw up. Each particle stands for a small cluster of real drops or grains that fly together. */
export type Matter = 'drops' | 'mist' | 'flakes' | 'powder' | 'grains' | 'dust' | 'mud';
interface Stuff {
  /** Picture row (0 separate pieces, 1 cloud) and colour in the shader. */
  cloud: boolean;
  look: number;
  density: number;
  /** Diameter of one piece, metres. Pieces inside a cluster shelter each other, so it flies as if this big. */
  size: number;
  /** Growth of the cluster in m/s, from its own turbulence. */
  spread: number;
  opacity: number;
}
export const STUFF: Record<Matter, Stuff> = {
  drops: { cloud: false, look: 0, density: 1000, size: 0.0022, spread: 0.9, opacity: 0.95 },
  mist: { cloud: true, look: 0, density: 1000, size: 0.00009, spread: 1.0, opacity: 0.3 },
  flakes: { cloud: false, look: 1, density: 250, size: 0.0022, spread: 0.8, opacity: 1 },
  powder: { cloud: true, look: 1, density: 300, size: 0.00018, spread: 1.2, opacity: 0.62 },
  grains: { cloud: false, look: 2, density: 2600, size: 0.0013, spread: 0.8, opacity: 1 },
  dust: { cloud: true, look: 2, density: 2600, size: 0.00004, spread: 1.3, opacity: 0.6 },
  mud: { cloud: false, look: 3, density: 1500, size: 0.006, spread: 0.25, opacity: 1 },
};
const MATTERS = Object.keys(STUFF) as Matter[];

const LIGHT_GLSL = /* glsl */ `
  uniform float uNight, uMapHalf, uHeadPower;
  uniform sampler2D uLampMap;
  uniform vec3 uLampColor, uHaze, uHeadPos, uHeadDir, uSunDir, uSunLight;
  uniform vec4 uPolice[${POLICE_LIGHTS}];
  uniform vec3 uPoliceColor[${POLICE_LIGHTS}];
  uniform vec4 uTail;
  // Small drops and flakes scatter light mostly onwards, so they flare up against a light.
  float forward(float c, float g) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) * 0.25; }
  vec3 lightIn(vec3 p, float g) {
    vec3 eye = normalize(p - cameraPosition);
    float lamp = texture2D(uLampMap, p.xz / (2.0 * uMapHalf) + 0.5).r;
    vec3 sum = uHaze * mix(1.25, 1.1, uNight) + vec3(0.020, 0.022, 0.026) + mix(uLampColor, vec3(0.8), 0.35) * lamp * lamp * 1.3 * uNight;
    sum += uSunLight * (0.06 + 0.22 * forward(dot(eye, uSunDir), g));
    if (uHeadPower > 0.0) {
      vec3 d = p - uHeadPos;
      float r = length(d);
      d /= max(r, 0.01);
      sum += vec3(1.0, 0.95, 0.86) * uHeadPower * smoothstep(0.75, 0.97, dot(d, uHeadDir)) * (0.5 + forward(dot(eye, -d), g)) * 5.0 / (1.0 + 0.03 * r * r);
    }
    vec3 t = p - uTail.xyz;
    sum += vec3(1.0, 0.10, 0.06) * uTail.w / (1.0 + 2.2 * dot(t, t));
    for (int i = 0; i < ${POLICE_LIGHTS}; i++) {
      vec3 q = p - uPolice[i].xyz;
      sum += uPoliceColor[i] * max(uPolice[i].w, 0.0) * 0.5 / (1.0 + 0.12 * dot(q, q));
    }
    return sum;
  }`;
const lightUniforms = () => {
  const u = cityUniforms;
  return { uTime: u.uTime, uNight: u.uNight, uNoise: u.uNoise, uLampMap: u.uLampMap, uMapHalf: u.uMapHalf, uLampColor: u.uLampColor, uHaze: u.uHaze, uHazeDensity: u.uHazeDensity, uSunDir: u.uSunDir, uSunHaze: u.uSunHaze, uSunLight: u.uSunLight, uHeadPos: u.uHeadPos, uHeadDir: u.uHeadDir, uHeadPower: u.uHeadPower, uPolice: u.uPolice, uPoliceColor: u.uPoliceColor, uTail: u.uTail };
};

const TILE = 256;
/** Eight pictures: four clusters of separate drops above four wisps of cloud. R coverage, G brightness. */
function makeAtlas(): THREE.DataTexture {
  const w = TILE * 4, h = TILE * 2;
  const px = new Uint8Array(w * h * 4);
  const rng = makeRng(77);
  const noise = [tileNoise(TILE, 4, 6, makeRng(5)), tileNoise(TILE, 6, 5, makeRng(9))];
  for (let t = 0; t < 4; t++) {
    const a = new Float32Array(TILE * TILE), b = new Float32Array(TILE * TILE);
    const dot = (x: number, y: number, r: number, k: number) => {
      for (let j = Math.max(0, Math.floor(y - r - 1)); j <= Math.min(TILE - 1, y + r + 1); j++)
        for (let i = Math.max(0, Math.floor(x - r - 1)); i <= Math.min(TILE - 1, x + r + 1); i++) {
          const d = Math.hypot(i - x, j - y);
          const c = Math.max(0, Math.min(1, r + 0.5 - d)) * k;
          a[j * TILE + i] = Math.max(a[j * TILE + i], c);
          // Each drop is brightest off centre, where it bends the sky towards the eye.
          b[j * TILE + i] = Math.max(b[j * TILE + i], c * Math.max(0, 1 - Math.hypot(i - x + r * 0.3, j - y - r * 0.4) / (r + 0.8)));
        }
    };
    const n = [2600, 1900, 1300, 2200][t];
    for (let i = 0; i < n; i++) {
      // Most drops are tiny, a few are big; they thin out towards the rim.
      const r = 0.5 + 3.6 * rng() ** 14;
      const ang = rng() * 6.283, rag = noise[1][(((t * 53 + 90 + Math.sin(ang) * 80) & 255) * TILE) + ((128 + Math.cos(ang) * 80) & 255)];
      const far = rng() ** 0.75 * (0.45 + 1.1 * rag);
      if (far > 0.98) continue;
      dot(TILE / 2 + Math.cos(ang) * far * 120, TILE / 2 + Math.sin(ang) * far * 120, r, 0.55 + 0.45 * rng());
    }
    // Threads that are about to break into drops.
    for (let i = 0; i < [2, 5, 9, 3][t]; i++) {
      let x = TILE * (0.3 + 0.4 * rng()), y = TILE * (0.2 + 0.3 * rng()), dir = (rng() - 0.5) * 0.7;
      const len = 30 + rng() * 60, r0 = 0.6 + rng() * 0.9;
      for (let k = 0; k < len; k++) {
        dir += (rng() - 0.5) * 0.12;
        x += Math.sin(dir);
        y += Math.cos(dir);
        dot(x, y, r0 * (0.55 + 0.45 * Math.sin(k * 0.55 + i)), 0.8);
      }
    }
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const i = y * TILE + x, o = (y * w + t * TILE + x) * 4;
        px[o] = a[i] * 255;
        px[o + 1] = b[i] * 255;
        px[o + 3] = 255;
        const u = (x / TILE) * 2 - 1, v = (y / TILE) * 2 - 1;
        const n0 = noise[t % 2][(((y + t * 61) % TILE) * TILE) + ((x + t * 97) % TILE)];
        const r = Math.hypot(u, v) + (n0 - 0.5) * 0.9;
        const c = Math.max(0, Math.min(1, (0.92 - r) / 0.75)) * Math.max(0, Math.min(1, (0.99 - Math.hypot(u, v)) * 6));
        const q = ((y + TILE) * w + t * TILE + x) * 4;
        px[q] = c * (0.45 + 0.55 * n0) * 255;
        px[q + 1] = n0 * 255;
        px[q + 3] = 255;
      }
  }
  const tex = new THREE.DataTexture(px, w, h);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const F = 13; // x y z vx vy vz size life age matter seed ground opacity
/** How long the shutter of the imagined camera stays open. Moving drops are drawn as streaks this long. */
const SHUTTER = 1 / 90;

export interface Landing { matter: Matter; x: number; z: number; size: number }

/** Drops, flakes, grains and the clouds they leave, moved by gravity and air on the processor and drawn in one call. */
export class Spray {
  readonly mesh: THREE.InstancedMesh;
  /** Clusters that reached the ground in the last update. */
  readonly landed: Landing[] = [];
  count = 0;
  private p: Float32Array;
  private pos: THREE.InstancedBufferAttribute;
  private vel: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;
  private atlas = makeAtlas();

  constructor(readonly max: number) {
    this.p = new Float32Array(max * F);
    const g = new THREE.PlaneGeometry(1, 1);
    const attr = (name: string) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.pos = attr('aPos'); // position, size
    this.vel = attr('aVel'); // velocity, seed
    this.look = attr('aLook'); // kind (look + 4 * cloud), opacity, age, ground
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...lightUniforms(), uAtlas: { value: this.atlas } },
      vertexShader: /* glsl */ `
        attribute vec4 aPos, aVel, aLook;
        varying vec2 vUv, vP;
        varying vec3 vW, vLight;
        varying vec4 vK; // look, cloud, opacity, age
        varying float vGround;
        ${LIGHT_GLSL}
        void main() {
          float cloud = step(3.5, aLook.x);
          vec3 p = aPos.xyz;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          vec2 run = (mat3(viewMatrix) * aVel.xyz).xy;
          float fast = length(run);
          float turn = aVel.w * 6.2832;
          vec2 up = mix(fast > 0.3 ? run / fast : vec2(0.0, 1.0), vec2(cos(turn), sin(turn)), cloud);
          float streak = (1.0 - cloud) * fast * ${SHUTTER.toFixed(5)} * 2.5;
          vP = position.xy * 2.0;
          vec2 off = up * position.y * (aPos.w + streak) + vec2(up.y, -up.x) * position.x * aPos.w;
          mv.xy += off;
          vW = p + (inverse(mat3(viewMatrix)) * vec3(off, 0.0));
          float pick = floor(fract(aVel.w * 7.31) * 4.0);
          vUv = vec2((position.x + 0.5 + pick) * 0.25, (position.y + 0.5 + cloud) * 0.5);
          vK = vec4(mod(aLook.x, 4.0), cloud, aLook.y * smoothstep(0.5, 2.2, -mv.z), aLook.z);
          vGround = aLook.w;
          vLight = lightIn(p, vK.x < 0.5 ? 0.72 : vK.x < 1.5 ? 0.45 : 0.2);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv, vP;
        varying vec3 vW, vLight;
        varying vec4 vK;
        varying float vGround;
        uniform sampler2D uAtlas;
        ${HAZE_GLSL}
        void main() {
          vec4 t = texture2D(uAtlas, vUv);
          vec3 c = vLight;
          float a;
          if (vK.y > 0.5) {
            // Clouds wear away where they are thin, and are darker underneath.
            a = smoothstep(vK.w * 0.35, vK.w * 0.35 + 0.65, t.r * 1.25) * vK.z;
            a *= smoothstep(0.0, 0.35, vW.y - vGround);
            float lit = 0.74 + 0.4 * (t.g - 0.5) + 0.26 * clamp((vW.y - vGround) * 0.8, 0.0, 1.0);
            c *= lit;
          } else {
            a = t.r * vK.z * smoothstep(0.0, 0.04, vW.y - vGround);
            c *= vK.x < 0.5 ? 0.42 + 1.25 * t.g : 0.75 + 0.35 * t.g;
          }
          if (vK.x > 2.5) c *= vec3(0.13, 0.095, 0.062);
          else if (vK.x > 1.5) c *= vK.y > 0.5 ? vec3(0.92, 0.80, 0.62) : vec3(0.52, 0.41, 0.28);
          else if (vK.x > 0.5) c *= vec3(1.12, 1.15, 1.2);
          if (a < 0.004) discard;
          gl_FragColor = vec4(applyHaze(c, vW), a);
        }`,
    }), max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 6;
  }

  add(matter: Matter, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, opacity = 1) {
    // When it is full, new spray replaces some of the old at random, which nobody can see.
    const i = this.count < this.max ? this.count++ : Math.floor(Math.random() * this.max);
    this.p.set([x, y, z, vx, vy, vz, size, life, 0, MATTERS.indexOf(matter), Math.random(), floorAt(x, z), opacity], i * F);
  }

  update(dt: number, cars: Blunt[]) {
    const { p, landed } = this;
    const pos = this.pos.array, vel = this.vel.array, look = this.look.array;
    landed.length = 0;
    const calm = Math.exp(-dt * 3);
    for (let i = 0; i < this.count; i++) {
      const o = i * F;
      const matter = MATTERS[p[o + 9]], s = STUFF[matter];
      p[o + 8] += dt;
      const age = p[o + 8] / p[o + 7];
      const floor = p[o + 11];
      const down = p[o + 1] <= floor + 0.01 && p[o + 4] < 0;
      if (age >= 1 || (down && !s.cloud)) {
        if (down) landed.push({ matter, x: p[o], z: p[o + 2], size: p[o + 6] });
        this.count--;
        p.copyWithin(o, this.count * F, (this.count + 1) * F);
        i--;
        continue;
      }
      // Air: whatever the closest cars drag along, plus the swirl in it.
      let ax = 0.4, ay = 0, az = 0.15, stir = 0.25;
      for (const c of cars) {
        const w = wake(c, p[o], p[o + 1], p[o + 2]);
        ax += w.x;
        ay += w.y;
        az += w.z;
        stir += w.stir;
      }
      const seed = p[o + 10] * 60, t = p[o + 8] * 5;
      ax += Math.sin(seed + t) * stir;
      ay += Math.sin(seed * 1.7 + t * 1.3) * stir * 0.6;
      az += Math.cos(seed * 2.3 + t * 0.9) * stir;
      const ux = ax - p[o + 3], uy = ay - p[o + 4], uz = az - p[o + 5];
      const k = dragRate(s.size, s.density, Math.sqrt(ux * ux + uy * uy + uz * uz)) * dt;
      // Taken implicitly, so that fine mist simply follows the air instead of overshooting it.
      const f = 1 / (1 + k);
      p[o + 3] = (p[o + 3] + ax * k) * f;
      p[o + 4] = (p[o + 4] + ay * k - GRAVITY * dt) * f;
      p[o + 5] = (p[o + 5] + az * k) * f;
      p[o] += p[o + 3] * dt;
      p[o + 1] += p[o + 4] * dt;
      p[o + 2] += p[o + 5] * dt;
      if ((i + (p[o + 8] / dt | 0)) % 4 === 0) p[o + 11] = floorAt(p[o], p[o + 2]);
      if (p[o + 1] < floor) {
        p[o + 1] = floor;
        if (s.cloud) p[o + 4] = Math.abs(p[o + 4]) * 0.2;
      }
      const grown = s.spread * (s.cloud ? 1 + stir * 0.35 : 1);
      // Past a certain size a cluster is simply thinner, or its drops would swell into balls.
      if (s.cloud || p[o + 6] < 0.9) p[o + 6] += grown * dt * (s.cloud ? calm + 0.4 : 1);
      const q = i * 4;
      pos[q] = p[o];
      pos[q + 1] = p[o + 1];
      pos[q + 2] = p[o + 2];
      pos[q + 3] = p[o + 6];
      vel[q] = p[o + 3];
      vel[q + 1] = p[o + 4];
      vel[q + 2] = p[o + 5];
      vel[q + 3] = p[o + 10];
      look[q] = s.look + (s.cloud ? 4 : 0);
      // The same amount of matter covers a growing area ever more thinly.
      look[q + 1] = s.opacity * p[o + 12] * (s.cloud ? Math.min(1, age * 7) * (1 - age) ** 1.5 : Math.min(1, (1 - age) * 3));
      look[q + 2] = age;
      look[q + 3] = p[o + 11];
    }
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    for (const a of [this.pos, this.vel, this.look]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
      a.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.atlas.dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}

const STRIPS = 4, COLS = 56, ROWS = 9;
/** Seconds a sheet holds together at most. */
const SHEET_LIFE = 0.95;

/**
 * The curtain of water a tyre pushes out of a puddle, as a real surface: a row of launch directions for
 * every moment of the wheel's path. It stretches as it flies, thins, tears into threads and is gone.
 */
export class WaterSheets {
  readonly mesh: THREE.Mesh;
  private born: THREE.BufferAttribute;
  private vel: THREE.BufferAttribute;
  private run: THREE.BufferAttribute;
  private head = [0, 0, 0, 0];
  private live = [false, false, false, false];
  private until = -1;

  constructor() {
    const g = new THREE.BufferGeometry();
    const n = STRIPS * COLS * ROWS;
    const attr = (name: string, size: number) => {
      const a = new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    // three.js wants an attribute with this name; the shader uses it as the starting point.
    this.born = attr('position', 3);
    this.vel = attr('aVel', 4); // velocity, time of birth
    this.run = attr('aRun', 4); // metres along the wheel's path, row 0..1, strength, ground
    (this.vel.array as Float32Array).fill(-1e4);
    const idx: number[] = [];
    for (let s = 0; s < STRIPS; s++)
      for (let c = 0; c < COLS; c++)
        for (let r = 0; r < ROWS - 1; r++) {
          const a = (s * COLS + c) * ROWS + r, b = (s * COLS + ((c + 1) % COLS)) * ROWS + r;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: lightUniforms(),
      vertexShader: /* glsl */ `
        attribute vec4 aVel, aRun;
        uniform float uTime;
        varying vec4 vRun;
        varying vec3 vW, vLight;
        varying vec2 vAge; // age, height above the ground
        ${LIGHT_GLSL}
        void main() {
          float t = clamp(uTime - aVel.w, 0.0, ${SHEET_LIFE.toFixed(2)});
          // Thin water is slowed by the air far more than a drop is.
          float k = 0.9;
          vec3 p = position + aVel.xyz * (1.0 - exp(-k * t)) / k - vec3(0.0, 0.5 * ${GRAVITY} * t * t * (1.0 - 0.25 * t), 0.0);
          float over = p.y - aRun.w;
          p.y = max(p.y, aRun.w + 0.005);
          vRun = aRun; vW = p; vAge = vec2(t, over);
          vLight = lightIn(p, 0.7);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vRun;
        varying vec3 vW, vLight;
        varying vec2 vAge;
        uniform sampler2D uNoise;
        ${HAZE_GLSL}
        void main() {
          float age = vAge.x / ${SHEET_LIFE.toFixed(2)};
          if (vRun.z < 0.01 || age >= 0.999) discard;
          // Threads run the way the water flew; they drift apart towards the rim.
          float row = vRun.y;
          float thread = texture2D(uNoise, vec2(vRun.x * 0.61, row * 0.21 + vRun.x * 0.13)).a * 0.6 + texture2D(uNoise, vec2(vRun.x * 1.7, row * 0.55 - vRun.x * 0.4)).a * 0.4;
          float lace = texture2D(uNoise, vec2(vRun.x * 0.9, row * 1.3 - vAge.x * 0.35)).a * 0.5 + texture2D(uNoise, vec2(vRun.x * 2.6, row * 3.7 - vAge.x * 0.6)).a * 0.5;
          // Water thins as it spreads, holes open in it, and the rim breaks up into fingers.
          float thick = vRun.z * (1.25 - 0.35 * row) - age * 1.7;
          float body = thick + (thread - 0.5) * (0.7 + 0.7 * age) + (lace - 0.5) * (0.8 + 2.4 * age) - smoothstep(0.55 + (thread - 0.5) * 0.9, 1.05, row) * 0.9;
          float cover = smoothstep(0.02, 0.32, body);
          float edge = cover * smoothstep(0.62, 0.12, body);
          vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
          vec3 eye = normalize(cameraPosition - vW);
          n = normalize(n + (vec3(thread, lace, thread * lace * 2.0) - 0.5) * 1.6);
          float rim = pow(1.0 - abs(dot(n, eye)), 3.0);
          float foam = clamp(edge * 0.8 + (lace - 0.42) * 1.4 + age * 0.35, 0.0, 1.0);
          vec3 c = vLight * (0.45 + 0.75 * foam + 0.9 * rim * smoothstep(-0.2, 0.9, n.y + 0.3));
          float a = cover * (0.12 + 0.42 * foam + 0.25 * rim) * smoothstep(0.0, 0.05, vAge.y) * smoothstep(1.0, 0.55, age) * smoothstep(0.0, 0.02, vAge.x + 0.004);
          a *= smoothstep(0.3, 1.4, distance(vW, cameraPosition));
          if (a < 0.004) discard;
          gl_FragColor = vec4(applyHaze(c, vW), a);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5.5;
  }

  /**
   * One more moment of the curtain from wheel `k`. `launch` gives the velocity for a share 0..1 of the way up it.
   * `strength` 0 closes the curtain.
   */
  add(k: number, x: number, y: number, z: number, along: number, strength: number, launch: (row: number, out: THREE.Vector3) => void) {
    if (strength <= 0) {
      if (!this.live[k]) return;
      this.live[k] = false;
    } else if (!this.live[k]) {
      // Start from nothing, or the new curtain would hang on to the end of the last one.
      this.live[k] = true;
      this.column(k, x, y, z, along, 0, launch);
    }
    this.column(k, x, y, z, along, Math.max(0, strength), launch);
    this.mesh.visible = true;
  }

  private column(k: number, x: number, y: number, z: number, along: number, strength: number, launch: (row: number, out: THREE.Vector3) => void) {
    const c = this.head[k], next = (c + 1) % COLS, now = cityUniforms.uTime.value;
    this.head[k] = next;
    this.until = now + SHEET_LIFE;
    const at = (k * COLS + c) * ROWS;
    for (let r = 0; r < ROWS; r++) {
      launch(r / (ROWS - 1), V);
      this.born.setXYZ(at + r, x, y, z);
      this.vel.setXYZW(at + r, V.x, V.y, V.z, now);
      this.run.setXYZW(at + r, along, r / (ROWS - 1), strength, y);
      // The oldest column must not be joined to the newest.
      this.run.setZ((k * COLS + next) * ROWS + r, 0);
      this.vel.setW((k * COLS + next) * ROWS + r, -1e4);
    }
    for (const a of [this.born, this.vel, this.run]) {
      a.addUpdateRange(at * a.itemSize, ROWS * a.itemSize);
      a.addUpdateRange((k * COLS + next) * ROWS * a.itemSize, ROWS * a.itemSize);
      a.needsUpdate = true;
    }
  }

  update() {
    if (cityUniforms.uTime.value > this.until) this.mesh.visible = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}
const V = new THREE.Vector3();
