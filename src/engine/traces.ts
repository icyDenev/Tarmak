import * as THREE from 'three';

const blank = () => {
  const t = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** Read by the ground shader. `At` holds the window's centre, its size in metres and whether it is in use. */
export const traceUniforms = {
  uTrace: { value: blank() as THREE.Texture },
  uTraceAt: { value: new THREE.Vector4(0, 0, 1, 0) },
  uTraceFar: { value: blank() as THREE.Texture },
  uTraceFarAt: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** Size of a texel in metres, and how many steps are taken to find the floor of a rut. */
  uTraceFine: { value: new THREE.Vector2(0.05, 0) },
  uWave: { value: blank() as THREE.Texture },
  uWaveAt: { value: new THREE.Vector4(0, 0, 1, 0) },
};

const TILE_GLSL = /* glsl */ `
  uniform vec3 uTile; // the copy of the texture being drawn into, and the window's size
  vec4 place(vec2 p) { return vec4((p / uTile.z - uTile.xy) * 2.0 - 1.0, 0.0, 1.0); }`;

/**
 * A square window of the world that travels with the car. The texture wraps around, so ground that stays
 * in view is never copied: when the window moves, only the strip that comes into view is redrawn.
 */
abstract class Window {
  protected cx = NaN;
  protected cz = NaN;
  protected camera = new THREE.Camera();
  protected tile = { value: new THREE.Vector3() };
  private keep = new THREE.Color();

  constructor(readonly size: number, readonly res: number) {}

  /** Move the window; `expose` is called with each strip [x0, z0, x1, z1] that has come into view. */
  protected follow(x: number, z: number, expose: (r: number[]) => void) {
    const step = this.size / 16, h = this.size / 2;
    const nx = Math.round(x / step) * step, nz = Math.round(z / step) * step;
    if (nx === this.cx && nz === this.cz) return;
    const dx = nx - this.cx, dz = nz - this.cz;
    [this.cx, this.cz] = [nx, nz];
    if (!(Math.abs(dx) < this.size && Math.abs(dz) < this.size)) return expose([nx - h, nz - h, nx + h, nz + h]);
    if (dx) expose(dx > 0 ? [nx + h - dx, nz - h, nx + h, nz + h] : [nx - h, nz - h, nx - h - dx, nz + h]);
    if (dz) expose(dz > 0 ? [nx - h, nz + h - dz, nx + h, nz + h] : [nx - h, nz - h, nx + h, nz - h - dz]);
  }

  /** Run `draw` once for every copy of the texture that a rectangle of the world falls into, cropped to it. */
  protected into(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, [x0, z0, x1, z1]: number[], draw: () => void) {
    const { size, res } = this;
    target.scissorTest = true;
    const e = 1e-4;
    for (let i = Math.floor(x0 / size + e); i < x1 / size - e; i++)
      for (let j = Math.floor(z0 / size + e); j < z1 / size - e; j++) {
        const px = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * res);
        const a = px(x0 / size - i), b = px(z0 / size - j);
        const w = px(x1 / size - i) - a, h = px(z1 / size - j) - b;
        // Marks made just outside the window leave nothing to draw.
        if (w <= 0 || h <= 0) continue;
        target.scissor.set(a, b, w, h);
        this.tile.value.set(i, j, size);
        r.setRenderTarget(target);
        draw();
      }
    target.scissorTest = false;
  }

  /** Draw off screen and leave the renderer as it was. */
  protected aside(r: THREE.WebGLRenderer, draw: () => void) {
    const old = r.getRenderTarget(), auto = r.autoClear, alpha = r.getClearAlpha();
    r.getClearColor(this.keep);
    r.autoClear = false;
    r.setClearColor(0x000000, 0);
    draw();
    r.setClearColor(this.keep, alpha);
    r.autoClear = auto;
    r.setRenderTarget(old);
  }
}

const makeTarget = (res: number, type: THREE.TextureDataType, format: THREE.PixelFormat = THREE.RGBAFormat) =>
  new THREE.WebGLRenderTarget(res, res, { type, format, depthBuffer: false, generateMipmaps: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });

/** A quad per segment, long enough for the rounded ends and wide enough for what is pushed aside. */
function strokes(count: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const seg = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const mark = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const wide = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aSeg', seg);
  g.setAttribute('aMark', mark);
  g.setAttribute('aWide', wide);
  return { g, seg, mark, wide };
}
/** The part of a rectangle that the first `n` strokes can touch. Mostly that is one copy of the texture and not all four. */
function touched({ seg: { array: p }, wide: { array: w } }: ReturnType<typeof strokes>, n: number, [x0, z0, x1, z1]: number[]): number[] {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const k = i * 4, m = w[i * 2] * 3.2;
    b[0] = Math.min(b[0], p[k] - m, p[k + 2] - m); b[1] = Math.min(b[1], p[k + 1] - m, p[k + 3] - m);
    b[2] = Math.max(b[2], p[k] + m, p[k + 2] + m); b[3] = Math.max(b[3], p[k + 1] + m, p[k + 3] + m);
  }
  return [Math.max(x0, b[0]), Math.max(z0, b[1]), Math.min(x1, b[2]), Math.min(z1, b[3])];
}
const STROKE_GLSL = /* glsl */ `
  attribute vec4 aSeg, aMark;
  attribute vec2 aWide; // half width, distance rolled
  varying vec4 vMark;
  varying vec3 vAt; // across and along in half widths, length
  varying vec2 vRoll;
  varying float vSoft;
  ${TILE_GLSL}
  void main() {
    vec2 d = aSeg.zw - aSeg.xy;
    float l = length(d);
    d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    float along = mix(-aWide.x * 2.2, l + aWide.x * 2.2, position.y);
    float across = position.x * aWide.x * 2.2;
    vMark = aMark;
    vAt = vec3(across, along, l) / aWide.x;
    vSoft = aWide.y < 0.0 ? 1.0 : 0.0;
    vRoll = vec2(across, aWide.y + along);
    gl_Position = place(aSeg.xy + d * along + vec2(-d.y, d.x) * across);
  }`;

const FIELDS = 11;
/** Marks fade by at least this much at a time. */
const STEP = 0.05;
const BATCH = 512;

/** What happened to the ground: x0, z0, x1, z1, then the four marks. */
export interface Mark {
  /** 0..1, how far loose ground was pressed down. */
  rut?: number;
  /** 0..1, loose ground pushed up beside the tyre. Negative: dirt left behind on the track itself. */
  berm?: number;
  /** 0..1, water squeezed off a wet road. */
  film?: number;
  /** 0..1, water left on a dry road. */
  wet?: number;
}

/** Remembers every rut and print of the run, so that they are still there on the way back. */
export class TraceLog {
  readonly data: Float32Array;
  total = 0;
  /** When each of the four marks was last made. */
  readonly latest = [-1e9, -1e9, -1e9, -1e9];
  constructor(readonly count: number) {
    this.data = new Float32Array(count * FIELDS);
  }
  /** `soft` gives a round, blurred spot instead of a tyre's profile. */
  add(x0: number, z0: number, x1: number, z1: number, halfWidth: number, m: Mark, time: number, rolled = 0, soft = false) {
    this.data.set([x0, z0, x1, z1, soft ? -halfWidth : halfWidth, rolled, m.rut ?? 0, m.berm ?? 0, m.film ?? 0, m.wet ?? 0, time], (this.total % this.count) * FIELDS);
    this.total++;
    if (m.rut) this.latest[0] = time;
    if (m.berm) this.latest[1] = time;
    if (m.film) this.latest[2] = time;
    if (m.wet) this.latest[3] = time;
  }
}

/** How fast each kind of mark disappears, per second. */
export interface Fading { rut: number; berm: number; film: number; wet: number }

/**
 * The marks drawn from above into a texture that the ground shader reads as heights and wetness.
 * R rut, G loose ground pushed up or carried along, B film squeezed away, A water left behind.
 * Marks are combined with MAX, so they can be drawn again at any time without building up.
 */
export class TraceField extends Window {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private fadeScene = new THREE.Scene();
  private s = strokes(BATCH);
  private mat: THREE.ShaderMaterial;
  private fadeMat: THREE.ShaderMaterial;
  private seen = 0;
  private due = [0, 0, 0, 0];
  private texel: number;

  constructor(private log: TraceLog, size: number, res: number, type: THREE.TextureDataType, private far: boolean) {
    super(size, res);
    this.texel = size / res;
    this.target = makeTarget(res, type);
    this.mat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uTile: this.tile, uTread: { value: this.texel < 0.03 ? 1 : 0 } },
      side: THREE.DoubleSide,
      vertexShader: STROKE_GLSL,
      fragmentShader: /* glsl */ `
        varying vec4 vMark;
        varying vec3 vAt;
        varying vec2 vRoll;
        varying float vSoft;
        uniform float uTread;
        float wobble(float a) { return sin(a * 3.1) * 0.5 + sin(a * 7.7 + 1.3) * 0.3 + sin(a * 17.0 + 4.0) * 0.2; }
        void main() {
          if (vSoft > 0.5) {
            // A clump that landed here.
            float r = length(vec2(vAt.x, vAt.y));
            gl_FragColor = vMark * smoothstep(1.0, 0.0, r);
            return;
          }
          float end = max(max(-vAt.y, vAt.y - vAt.z), 0.0);
          float u = abs(vAt.x);
          float cap = smoothstep(0.5, 0.0, end);
          float side = step(0.0, vAt.x) * 40.0;
          float lip = 1.0 + 0.07 * wobble(vRoll.y * 9.0 + side);
          float inside = smoothstep(lip + 0.1, lip - 0.18, u) * cap;
          // What the tyre squeezes out piles up right beside it and slumps outwards.
          float heap = smoothstep(lip - 0.15, lip + 0.12, u) * smoothstep(2.1, lip + 0.15, u) * (0.72 + 0.4 * wobble(vRoll.y * 5.3 + side * 3.0)) * cap;
          // Tread blocks: slanted lugs either side of a centre rib.
          float lug = smoothstep(-0.3, 0.3, sin((vRoll.y + u * 0.05) * 74.0)) * smoothstep(0.12, 0.3, u);
          float tread = mix(1.0, 0.8 + 0.2 * lug, uTread);
          float print = inside * mix(1.0, 0.45 + 0.55 * lug, uTread);
          gl_FragColor = vec4(vMark.x * inside * tread, vMark.y < 0.0 ? -vMark.y * print : vMark.y * heap, vMark.z * inside, vMark.w * print);
        }`,
    });
    const mesh = new THREE.Mesh(this.s.g, this.mat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    // Subtract a little from every channel. The result may pass below zero; readers clamp it.
    this.fadeMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uFade: { value: new THREE.Vector4() } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform vec4 uFade; void main() { gl_FragColor = uFade; }',
    });
    const full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.fadeMat);
    full.frustumCulled = false;
    this.fadeScene.add(full);
  }

  /** Build the shaders before the first mark is made. */
  prepare(r: THREE.WebGLRenderer) {
    this.aside(r, () => {
      r.setRenderTarget(this.target);
      for (const s of [this.scene, this.fadeScene]) r.compile(s, this.camera);
    });
  }

  update(r: THREE.WebGLRenderer, x: number, z: number, dt: number, time: number, fading: Fading) {
    const rates = [fading.rut, fading.berm, fading.film, fading.wet];
    const [tex, at] = this.far ? [traceUniforms.uTraceFar, traceUniforms.uTraceFarAt] : [traceUniforms.uTrace, traceUniforms.uTraceAt];
    // On clean dry roads there is nothing to keep, and the ground shader can skip its part too.
    if (!this.log.total) {
      at.value.w = 0;
      return;
    }
    this.aside(r, () => {
      // In steps big enough for a half float to register.
      rates.forEach((v, i) => (this.due[i] = v && time - this.log.latest[i] < 1 / v + 1 ? this.due[i] + v * dt : 0));
      if (this.due.some((d) => d > STEP)) {
        const f = this.due.map((d, i) => (d > STEP ? ((this.due[i] = 0), d) : 0));
        (this.fadeMat.uniforms.uFade.value as THREE.Vector4).fromArray(f);
        r.setRenderTarget(this.target);
        r.render(this.fadeScene, this.camera);
      }
      const h = this.size / 2, { log } = this;
      this.follow(x, z, (rect) => {
        this.into(r, this.target, rect, () => r.clear(true, false, false));
        this.paint(r, rect, Math.max(0, log.total - log.count), this.seen, time, rates);
      });
      this.paint(r, [this.cx - h, this.cz - h, this.cx + h, this.cz + h], Math.max(this.seen, log.total - log.count), log.total, time, rates);
      this.seen = log.total;
    });
    tex.value = this.target.texture;
    at.value.set(this.cx, this.cz, this.size, 1);
    if (!this.far) traceUniforms.uTraceFine.value.x = this.texel;
  }

  /** Draw the marks numbered `from` to `to` that touch a rectangle. */
  private paint(r: THREE.WebGLRenderer, rect: number[], from: number, to: number, time: number, rates: number[]) {
    const { data, count } = this.log;
    const { seg, mark, wide, g } = this.s;
    let n = 0;
    const send = () => {
      if (!n) return;
      g.instanceCount = n;
      for (const a of [seg, mark, wide]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
      this.into(r, this.target, touched(this.s, n, rect), () => r.render(this.scene, this.camera));
      n = 0;
    };
    for (let k = from; k < to; k++) {
      const o = (k % count) * FIELDS;
      const x0 = data[o], z0 = data[o + 1], x1 = data[o + 2], z1 = data[o + 3];
      const soft = data[o + 4] < 0, real = Math.abs(data[o + 4]), w = Math.max(real, this.texel * 0.8), m = w * 2.2;
      if (Math.max(x0, x1) + m < rect[0] || Math.min(x0, x1) - m > rect[2] || Math.max(z0, z1) + m < rect[1] || Math.min(z0, z1) - m > rect[3]) continue;
      const age = time - data[o + 10], thin = real / w;
      let any = false;
      for (let c = 0; c < 4; c++) {
        const v = data[o + 6 + c], left = Math.sign(v) * Math.max(0, Math.abs(v) * thin - rates[c] * age);
        mark.array[n * 4 + c] = left;
        any ||= left !== 0;
      }
      if (!any) continue;
      seg.array.set([x0, z0, x1, z1], n * 4);
      wide.array.set([w, data[o + 5]], n * 2);
      if (soft) {
        // The shader tells a spot from a track by its negative roll.
        seg.array.set([x0, z0, x0, z0], n * 4);
        wide.array[n * 2 + 1] = -1;
      }
      if (++n === BATCH) send();
    }
    send();
  }

  dispose() {
    this.target.dispose();
    this.s.g.dispose();
    this.mat.dispose();
    this.fadeMat.dispose();
    (this.fadeScene.children[0] as THREE.Mesh).geometry.dispose();
    const [tex, at] = this.far ? [traceUniforms.uTraceFar, traceUniforms.uTraceFarAt] : [traceUniforms.uTrace, traceUniforms.uTraceAt];
    tex.value = NOTHING;
    at.value.set(0, 0, 1, 0);
  }
}
const NOTHING = blank();

/** Speed of long waves on water this deep: the square root of g h. */
const WAVE_SPEED = Math.sqrt(9.81 * 0.022);

/** Waves on the puddles around the car: the wave equation, solved on a grid. R height in metres, G its rate of change. */
export class Ripples extends Window {
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private stepScene = new THREE.Scene();
  private pushScene = new THREE.Scene();
  private stepMat: THREE.ShaderMaterial;
  private pushMat: THREE.ShaderMaterial;
  private s = strokes(64);
  private n = 0;
  private quiet = 99;

  constructor(size: number, res: number, type: THREE.TextureDataType) {
    super(size, res);
    this.a = makeTarget(res, type);
    this.b = makeTarget(res, type);
    this.stepMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { uFrom: { value: null }, uStep: { value: new THREE.Vector3() } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uFrom;
        uniform vec3 uStep; // texel, (c / dx)^2 dt, dt
        void main() {
          vec4 c = texture2D(uFrom, vUv);
          vec2 e = vec2(uStep.x, 0.0);
          float around = texture2D(uFrom, vUv + e.xy).r + texture2D(uFrom, vUv - e.xy).r + texture2D(uFrom, vUv + e.yx).r + texture2D(uFrom, vUv - e.yx).r;
          float v = (c.g + (around - 4.0 * c.r) * uStep.y) * (1.0 - 1.3 * uStep.z);
          gl_FragColor = vec4((c.r + v * uStep.z) * (1.0 - 0.25 * uStep.z), v, 0.0, 1.0);
        }`,
    });
    const full = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.stepMat);
    full.frustumCulled = false;
    this.stepScene.add(full);
    this.pushMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide,
      uniforms: { uTile: this.tile },
      vertexShader: STROKE_GLSL,
      fragmentShader: /* glsl */ `
        varying vec4 vMark;
        varying vec3 vAt;
        varying vec2 vRoll;
        void main() {
          float end = max(max(-vAt.y, vAt.y - vAt.z), 0.0);
          float r = length(vec2(vAt.x, end));
          // The water pushed down in the middle comes up around it.
          gl_FragColor = vec4(vMark.x * (exp(-0.5 * r * r * 2.6) * -1.0 + 0.62 * exp(-pow(r - 1.35, 2.0) * 7.0)), 0.0, 0.0, 0.0);
        }`,
    });
    const mesh = new THREE.Mesh(this.s.g, this.pushMat);
    mesh.frustumCulled = false;
    this.pushScene.add(mesh);
  }

  /** Build the shaders before the first splash. */
  prepare(r: THREE.WebGLRenderer) {
    this.aside(r, () => {
      r.setRenderTarget(this.a);
      for (const s of [this.pushScene, this.stepScene]) r.compile(s, this.camera);
    });
  }

  /** Something moves through the water from one point to another, `depth` metres deep. */
  push(x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number) {
    if (this.n >= 64) return;
    const i = this.n++;
    this.s.seg.array.set([x0, z0, x1, z1], i * 4);
    this.s.mark.array.set([depth, 0, 0, 0], i * 4);
    this.s.wide.array.set([Math.max(halfWidth, (this.size / this.res) * 0.9), 0], i * 2);
  }

  update(r: THREE.WebGLRenderer, x: number, z: number, dt: number) {
    this.quiet = this.n ? 0 : this.quiet + dt;
    const u = traceUniforms;
    // Still water needs no work.
    if (this.quiet > 6) {
      this.cx = this.cz = NaN;
      u.uWaveAt.value.w = 0;
      return;
    }
    const h = this.size / 2;
    this.aside(r, () => {
      this.follow(x, z, (rect) => this.into(r, this.a, rect, () => r.clear(true, false, false)));
      if (this.n) {
        this.s.g.instanceCount = this.n;
        this.s.seg.needsUpdate = this.s.mark.needsUpdate = this.s.wide.needsUpdate = true;
        this.into(r, this.a, touched(this.s, this.n, [this.cx - h, this.cz - h, this.cx + h, this.cz + h]), () => r.render(this.pushScene, this.camera));
        this.n = 0;
      }
      const t = Math.min(dt, 0.04), dx = this.size / this.res;
      if (t > 0) {
        this.stepMat.uniforms.uFrom.value = this.a.texture;
        this.stepMat.uniforms.uStep.value.set(1 / this.res, (WAVE_SPEED / dx) ** 2 * t, t);
        r.setRenderTarget(this.b);
        r.render(this.stepScene, this.camera);
        [this.a, this.b] = [this.b, this.a];
      }
    });
    u.uWave.value = this.a.texture;
    u.uWaveAt.value.set(this.cx, this.cz, this.size, 1);
  }

  dispose() {
    this.a.dispose();
    this.b.dispose();
    this.s.g.dispose();
    this.stepMat.dispose();
    this.pushMat.dispose();
    (this.stepScene.children[0] as THREE.Mesh).geometry.dispose();
    traceUniforms.uWave.value = NOTHING;
    traceUniforms.uWaveAt.value.set(0, 0, 1, 0);
  }
}
