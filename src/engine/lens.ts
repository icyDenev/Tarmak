import * as THREE from 'three';
import { BlendFunction, Effect, Pass } from 'postprocessing';
import { clamp, damp, makeRng } from '../util';

/** How long the shutter is open, in seconds. Streaks are measured against this and not against a frame, so they are as long at 30 fps as at 120. */
export const SHUTTER = 1 / 72;
/** Longest streak, as a share of the picture's height. */
const LONGEST = 0.06;
/** Nothing in the game goes this fast, in m/s: a camera that does has been moved, not flown. */
const JUMP = 120;
/** Cars that can have streaks of their own at the same time. */
const MOVERS = 24;
/** Pictures a second on the film; the grain changes this often. */
const FILM = 24;
const GRAIN_SIZE = 256;

/** What a camera does in the scene, and what is sharp. */
export interface Focus {
  /** Everything between these two distances is sharp, in metres. */
  near: number;
  far: number;
  /** Radius of the blur infinitely far away, as a share of the picture's height. */
  blur: number;
}

/** Radius of the blur at a distance, as a share of the picture's height. The shader does the same. */
export function blurAt(f: Focus, d: number) {
  if (d > f.far) return f.blur * (1 - f.far / d);
  return d < f.near ? Math.min(f.blur * (f.near / d - 1), f.blur * 1.5) : 0;
}

/**
 * What the chase, hood and bumper cameras focus on. Under way the whole street stays sharp and only the far
 * distance goes soft; once the car stands still, `still` 0..1, the focus closes in on it.
 */
export function drivingFocus(still: number, distance: number, length: number): Focus {
  const mix = (a: number, b: number) => 1 / (1 / a + (1 / b - 1 / a) * still);
  return { near: mix(2.6, Math.max(1, distance - length * 0.6)), far: mix(110, distance + length * 0.6 + 2), blur: 0.0017 + (0.0055 - 0.0017) * still };
}

const q1 = new THREE.Quaternion(), axis = new THREE.Vector3(), p1 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);

/** Turn rate, as an axis times radians per second, that leads from `from` to `to` in `dt`. */
export function turnRate(from: THREE.Quaternion, to: THREE.Quaternion, dt: number, out: THREE.Vector3) {
  q1.copy(from).invert().premultiply(to);
  if (q1.w < 0) q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
  const s = Math.hypot(q1.x, q1.y, q1.z);
  return s < 1e-9 ? out.set(0, 0, 0) : out.set(q1.x, q1.y, q1.z).multiplyScalar((2 * Math.atan2(s, q1.w)) / s / dt);
}

/** Where something was `t` seconds ago. */
export function poseAgo(pos: THREE.Vector3, quat: THREE.Quaternion, vel: THREE.Vector3, turn: THREE.Vector3, t: number, out: THREE.Matrix4) {
  const w = turn.length();
  q1.setFromAxisAngle(w > 1e-9 ? axis.copy(turn).divideScalar(w) : axis.set(0, 1, 0), -w * t).multiply(quat);
  return out.compose(p1.copy(pos).addScaledVector(vel, -t), q1, one);
}

/** A pose followed from frame to frame, with its speed. */
export class Track {
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly vel = new THREE.Vector3();
  readonly turn = new THREE.Vector3();
  private known = false;

  /** `cut` says that this is a new place, not a movement. */
  to(pos: THREE.Vector3, quat: THREE.Quaternion, dt: number, cut = false) {
    if (dt > 0) {
      this.vel.subVectors(pos, this.pos).divideScalar(dt);
      if (cut || !this.known || this.vel.length() > JUMP) {
        this.vel.set(0, 0, 0);
        this.turn.set(0, 0, 0);
      } else turnRate(this.quat, quat, dt, this.turn);
    }
    this.known = true;
    this.pos.copy(pos);
    this.quat.copy(quat);
  }
}

const QUAD = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** `streak` tells how far a point moved across the picture while the shutter was open; `softness` how far out of focus it is. */
const FLOW_GLSL = /* glsl */ `
uniform sampler2D uDepth;
uniform mat4 uUnproject;
uniform vec4 uFocus;
uniform float uAspect;
vec4 viewPoint(vec2 uv) {
  vec4 v = uUnproject * vec4(vec3(uv, texture2D(uDepth, uv).x) * 2.0 - 1.0, 1.0);
  return vec4(v.xyz / v.w, 1.0);
}
vec2 streak(vec4 past, vec2 uv) {
  if (past.w < 0.05) return vec2(0.0);
  vec2 v = (past.xy / past.w * 0.5 + 0.5 - uv) * vec2(uAspect, 1.0);
  float l = length(v);
  return v * min(1.0, ${LONGEST} / max(l, 1e-6)) / vec2(uAspect, 1.0);
}
float softness(float d) {
  return d > uFocus.y ? uFocus.z * (1.0 - uFocus.y / d) : d < uFocus.x ? min(uFocus.z * (uFocus.x / d - 1.0), uFocus.z * 1.5) : 0.0;
}`;

/**
 * Depth of field and motion blur in one go, at half resolution. The first picture holds, for every point, its
 * streak, its softness and its distance. The second gathers light along the streak and over the lens at the same
 * time. `LensEffect` then lays it over the sharp picture, only where there is something to blur.
 */
export class LensPass extends Pass {
  readonly effect = new LensEffect();
  readonly focus: Focus = { near: 1, far: 200, blur: 0 };
  /** Off when the player or the graphics quality says so. */
  wanted = true;
  /** Off while the phone cannot keep up. */
  afford = true;
  private strength = 1;
  private shutter = 0;
  private eye = new Track();
  private flow: THREE.WebGLRenderTarget;
  private soft: THREE.WebGLRenderTarget;
  private flowMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private boxes: THREE.InstancedMesh;
  private toBox: THREE.InstancedBufferAttribute;
  private toPast: THREE.InstancedBufferAttribute;
  private list: { m: THREE.Matrix4; past: THREE.Matrix4 }[] = [];
  private used = 0;
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadScene = new THREE.Scene();
  private boxScene = new THREE.Scene();
  private quad: THREE.Mesh;
  private past = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private size = new THREE.Vector2(1, 1);

  /** Streaks point both ways, so the buffers must hold negative numbers: `able` is false on phones that cannot draw to such buffers. */
  constructor(private view: THREE.PerspectiveCamera, private able: boolean) {
    super('LensPass');
    this.needsSwap = false;
    this.needsDepthTexture = true;
    const type = able ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.flow = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.soft = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    const shared = { uDepth: { value: null }, uUnproject: { value: view.projectionMatrixInverse }, uFocus: { value: new THREE.Vector4() }, uAspect: { value: 1 } };
    this.flowMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { ...shared, uPast: { value: this.past } },
      vertexShader: QUAD,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform mat4 uPast;
        ${FLOW_GLSL}
        void main() {
          vec4 p = viewPoint(vUv);
          gl_FragColor = vec4(streak(uPast * p, vUv), softness(-p.z), -p.z);
        }`,
    });
    this.blurMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      defines: { TAPS: 8 },
      uniforms: { uFlow: { value: this.flow.texture }, uScene: { value: null }, uAspect: shared.uAspect, uHeight: { value: 1 } },
      vertexShader: QUAD,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uFlow, uScene;
        uniform float uAspect, uHeight;
        void main() {
          vec4 here = texture2D(uFlow, vUv);
          vec3 sum = texture2D(uScene, vUv).rgb;
          vec2 wide = vec2(uAspect, 1.0);
          // Radius of what there is to blur here, in pixels of the full picture.
          float reach = (length(here.xy * wide) * 0.5 + here.z) * uHeight;
          float share = smoothstep(0.4, 1.7, reach);
          if (share <= 0.0) { gl_FragColor = vec4(sum, 0.0); return; }
          // The pattern stays put on the screen, so that a picture at rest is at rest.
          float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float weight = 1.0;
          for (int i = 0; i < TAPS; i++) {
            float k = float(i);
            float a = k * 2.39996 + n * 6.28318;
            float r = sqrt((mod(k * 5.0, float(TAPS)) + 0.5) / float(TAPS)) * here.z;
            vec2 o = here.xy * ((k + n) / float(TAPS) - 0.5) + vec2(cos(a), sin(a)) * r / wide;
            vec2 uv = clamp(vUv + o, 0.001, 0.999);
            vec4 there = texture2D(uFlow, uv);
            // Something sharp in front, such as the car, must not smear into the street behind it.
            float covers = (length(there.xy * wide) * 0.5 + there.z) / max(length(o * wide), 1e-5);
            float w = there.w > here.w * 0.93 - 0.2 ? 1.0 : smoothstep(0.5, 1.0, covers);
            sum += texture2D(uScene, uv).rgb * w;
            weight += w;
          }
          gl_FragColor = vec4(sum / weight, share);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.flowMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    // Cars move by themselves. A box round each one finds the points that belong to it and overwrites their streaks.
    const box = new THREE.BoxGeometry(2, 2, 2);
    this.toBox = new THREE.InstancedBufferAttribute(new Float32Array(MOVERS * 16), 16).setUsage(THREE.DynamicDrawUsage);
    this.toPast = new THREE.InstancedBufferAttribute(new Float32Array(MOVERS * 16), 16).setUsage(THREE.DynamicDrawUsage);
    box.setAttribute('aToBox', this.toBox);
    box.setAttribute('aToPast', this.toPast);
    this.boxes = new THREE.InstancedMesh(box, new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, side: THREE.BackSide,
      uniforms: { ...shared, uTexel: { value: new THREE.Vector2() } },
      vertexShader: /* glsl */ `
        attribute mat4 aToBox, aToPast;
        flat varying mat4 vToBox, vToPast;
        void main() {
          vToBox = aToBox;
          vToPast = aToPast;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        flat varying mat4 vToBox, vToPast;
        uniform vec2 uTexel;
        ${FLOW_GLSL}
        void main() {
          vec2 uv = gl_FragCoord.xy * uTexel;
          vec4 p = viewPoint(uv);
          vec3 b = abs((vToBox * p).xyz);
          if (max(b.x, max(b.y, b.z)) > 1.0) discard;
          gl_FragColor = vec4(streak(vToPast * p, uv), softness(-p.z), -p.z);
        }`,
    }), MOVERS);
    this.boxes.frustumCulled = false;
    this.boxes.count = 0;
    this.boxScene.add(this.boxes);
    this.effect.uniforms.get('tLens')!.value = this.soft.texture;
  }

  /** Samples for each blurred point; 0 leaves the lens out. */
  setTaps(taps: number) {
    this.taps = taps;
    if (!taps || this.blurMat.defines.TAPS === taps) return;
    this.blurMat.defines.TAPS = taps;
    this.blurMat.needsUpdate = true;
  }
  private taps = 8;

  /** True while blurred pictures are being made. */
  get running() {
    return this.able && this.taps > 0 && this.strength > 0.01;
  }

  /**
   * Note where the camera is in this frame. `jolt` is how far it was shaken away from its path, which must not
   * leave a streak. `open` shortens the shutter, for when the player swings the view round.
   */
  follow(jolt: THREE.Vector3, dt: number, cut: boolean, open = 1) {
    const c = this.view;
    this.eye.to(p1.copy(c.position).sub(jolt), c.quaternion, dt, cut);
    this.shutter = SHUTTER * open;
    this.used = 0;
    if (dt > 0) this.strength = damp(this.strength, this.wanted && this.afford ? 1 : 0, 6, dt);
  }

  /** Ease the focus over; at once after a cut. Distances ease as 1/d, which is how a lens turns. */
  aim(f: Focus, dt: number, cut = false) {
    const o = this.focus;
    const k = cut ? 1 : 1 - Math.exp(-2.6 * dt);
    o.near = 1 / (1 / o.near + (1 / f.near - 1 / o.near) * k);
    o.far = 1 / (1 / o.far + (1 / f.far - 1 / o.far) * k);
    o.blur += (f.blur - o.blur) * k;
  }

  /** Something in this frame that moves by itself. `box` turns a cube from -1 to 1 into its place in the world. */
  mover(box: THREE.Matrix4, pos: THREE.Vector3, quat: THREE.Quaternion, vel: THREE.Vector3, turn: THREE.Vector3) {
    if (this.used >= MOVERS || !this.running) return;
    const e = (this.list[this.used++] ??= { m: new THREE.Matrix4(), past: new THREE.Matrix4() });
    e.m.copy(box);
    // Box to world now, undone, and then the place it had: a world position now to the one back then.
    poseAgo(pos, quat, vel, turn, this.shutter, e.past).multiply(this.m.compose(pos, quat, one).invert());
  }

  override setDepthTexture(texture: THREE.Texture | null) {
    this.flowMat.uniforms.uDepth.value = texture;
  }

  override setSize(width: number, height: number) {
    this.size.set(width, height);
    const w = Math.max(2, Math.round(width / 2)), h = Math.max(2, Math.round(height / 2));
    this.flow.setSize(w, h);
    this.soft.setSize(w, h);
    this.effect.uniforms.get('uLensTexel')!.value.set(1 / w, 1 / h);
  }

  /** Build the shaders before anything moves. */
  prepare(renderer: THREE.WebGLRenderer) {
    if (!this.able) return;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.flow);
    renderer.compile(this.boxScene, this.view);
    for (const m of [this.blurMat, this.flowMat]) {
      this.quad.material = m;
      renderer.compile(this.quadScene, this.quadCam);
    }
    renderer.setRenderTarget(old);
  }

  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget | null) {
    const on = this.running;
    this.effect.uniforms.get('uLens')!.value = on ? this.strength : 0;
    if (!on || !input) return;
    const c = this.view, u = this.flowMat.uniforms;
    // View space now, to the world, to the view back then, to the picture.
    const e = this.eye;
    const back = poseAgo(c.position, c.quaternion, e.vel, e.turn, this.shutter, new THREE.Matrix4()).invert().premultiply(c.projectionMatrix);
    this.past.multiplyMatrices(back, c.matrixWorld);
    u.uUnproject.value.copy(c.projectionMatrixInverse);
    u.uFocus.value.set(this.focus.near, this.focus.far, this.focus.blur, 0);
    u.uAspect.value = this.size.x / this.size.y;
    this.blurMat.uniforms.uHeight.value = this.size.y;
    this.blurMat.uniforms.uScene.value = input.texture;

    const auto = renderer.autoClear, shadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.flow);
    this.quad.material = this.flowMat;
    renderer.render(this.quadScene, this.quadCam);
    this.boxes.count = this.used;
    if (this.used) {
      for (let i = 0; i < this.used; i++) {
        const { m, past } = this.list[i];
        this.boxes.setMatrixAt(i, m);
        this.m.copy(m).invert().multiply(c.matrixWorld).toArray(this.toBox.array as Float32Array, i * 16);
        this.m.multiplyMatrices(back, past).multiply(c.matrixWorld).toArray(this.toPast.array as Float32Array, i * 16);
      }
      this.boxes.instanceMatrix.needsUpdate = this.toBox.needsUpdate = this.toPast.needsUpdate = true;
      (this.boxes.material as THREE.ShaderMaterial).uniforms.uTexel.value.set(1 / this.flow.width, 1 / this.flow.height);
      renderer.render(this.boxScene, c);
    }
    renderer.setRenderTarget(this.soft);
    this.quad.material = this.blurMat;
    renderer.render(this.quadScene, this.quadCam);
    renderer.autoClear = auto;
    renderer.shadowMap.autoUpdate = shadows;
  }

  override dispose() {
    this.flow.dispose();
    this.soft.dispose();
    super.dispose();
  }
}

/** Lays the blurred picture over the sharp one. Part of the last pass, so it costs no pass of its own. */
class LensEffect extends Effect {
  constructor() {
    super('LensEffect', /* glsl */ `
      uniform sampler2D tLens;
      uniform vec2 uLensTexel;
      uniform float uLens;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        outputColor = inputColor;
        if (uLens <= 0.0) return;
        vec4 b = texture2D(tLens, uv);
        if (b.a > 0.0) {
          // Four neighbours even out the pattern of the samples.
          vec4 s = texture2D(tLens, uv + uLensTexel * vec2(0.5, 0.5)) + texture2D(tLens, uv + uLensTexel * vec2(-0.5, 0.5))
            + texture2D(tLens, uv + uLensTexel * vec2(0.5, -0.5)) + texture2D(tLens, uv - uLensTexel * vec2(0.5, 0.5));
          outputColor.rgb = mix(inputColor.rgb, s.rgb * 0.25, min(b.a, s.a * 0.25) * uLens);
        }
      }`, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ['tLens', new THREE.Uniform(null)],
        ['uLensTexel', new THREE.Uniform(new THREE.Vector2())],
        ['uLens', new THREE.Uniform(0)],
      ]),
    });
  }
}

/** Film grain: soft clumps rather than single dots, mostly grey with a little colour, around a mean of one half. */
export function grainPixels(n = GRAIN_SIZE): Uint8Array {
  const rng = makeRng(1895);
  const raw = Float32Array.from({ length: n * n * 4 }, () => rng() + rng() + rng() - 1.5);
  const out = new Uint8Array(n * n * 4);
  const at = (x: number, y: number, c: number) => raw[(((y + n) % n) * n + ((x + n) % n)) * 4 + c];
  const soft = (x: number, y: number, c: number) => at(x, y, c) * 0.62 + (at(x - 1, y, c) + at(x + 1, y, c) + at(x, y - 1, c) + at(x, y + 1, c)) * 0.3;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const grey = soft(x, y, 3), i = (y * n + x) * 4;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(clamp(0.5 + (grey * 0.85 + soft(x, y, c) * 0.35) * 0.3, 0, 1) * 255);
    out[i + 3] = 255;
  }
  return out;
}

export function makeGrain(): THREE.DataTexture {
  const t = new THREE.DataTexture(grainPixels(), GRAIN_SIZE, GRAIN_SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Where on the grain texture the film picture shown at `time` starts. */
export function grainShift(time: number, out: THREE.Vector2) {
  const n = Math.floor(time * FILM) % 4096;
  return out.set((n * 0.754877666) % 1, (n * 0.569840291) % 1);
}

/** Repeats of the grain across a picture of this size in CSS pixels. It does not depend on the resolution, which changes by itself. */
export function grainRepeat(width: number, height: number, out: THREE.Vector2) {
  const lines = Math.max(720, height);
  return out.set(((width / height) * lines) / GRAIN_SIZE, lines / GRAIN_SIZE);
}
