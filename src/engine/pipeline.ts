import * as THREE from 'three';
import { BlendFunction, BloomEffect, ChromaticAberrationEffect, Effect, EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import type { Grade, QualityConfig } from '../config';
import { grainRepeat, grainShift, LensPass, makeGrain } from './lens';
import { surfaceDetail } from './cityMaterial';
import { pixelSize } from './pixelSize';
import { OcclusionPass } from './occlusion';
import { NO_REFLECT, PlanarReflection } from './reflection';
import { CASCADES, shadowDetail } from './sunShadow';
import { VolumetricPass } from './volumetrics';

/** Lift / gamma / gain, contrast, saturation, vignette and film grain, applied after tone mapping. */
class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', /* glsl */ `
      uniform vec3 uLift, uGamma, uGain;
      uniform float uContrast, uSaturation, uVignette, uPulse;
      uniform vec3 uPulseColor;
      uniform sampler2D uGrain;
      uniform vec2 uGrainRepeat, uGrainShift;
      uniform float uGrainPower;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        // Grade in a perceptual space, where lift and contrast behave as they do in a colour suite.
        vec3 c = pow(max(inputColor.rgb, 0.0), vec3(1.0 / 2.2));
        c = c * uGain + uLift * (1.0 - c);
        c = pow(max(c, 0.0), 1.0 / uGamma);
        c = (c - 0.42) * uContrast + 0.42;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, uSaturation);
        vec2 d = (uv - 0.5) * vec2(1.0, 0.86);
        float edge = smoothstep(0.28, 0.78, length(d));
        c *= 1.0 - edge * uVignette;
        c += uPulseColor * uPulse * edge;
        // Grain is strongest in the mid-tones, and gone in clean white and deep black.
        float tone = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
        c += (texture2D(uGrain, uv * uGrainRepeat + uGrainShift).rgb - 0.5) * uGrainPower * (0.12 + 3.5 * tone * (1.0 - tone));
        outputColor = vec4(pow(max(c, 0.0), vec3(2.2)), inputColor.a);
      }`, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ['uLift', new THREE.Uniform(new THREE.Vector3())],
        ['uGamma', new THREE.Uniform(new THREE.Vector3(1, 1, 1))],
        ['uGain', new THREE.Uniform(new THREE.Vector3(1, 1, 1))],
        ['uContrast', new THREE.Uniform(1)],
        ['uSaturation', new THREE.Uniform(1)],
        ['uVignette', new THREE.Uniform(0.3)],
        ['uPulse', new THREE.Uniform(0)],
        ['uPulseColor', new THREE.Uniform(new THREE.Color())],
        ['uGrain', new THREE.Uniform(makeGrain())],
        ['uGrainRepeat', new THREE.Uniform(new THREE.Vector2(1, 1))],
        ['uGrainShift', new THREE.Uniform(new THREE.Vector2())],
        ['uGrainPower', new THREE.Uniform(0)],
      ]),
    });
  }
  set(g: Grade) {
    const u = this.uniforms;
    u.get('uLift')!.value.set(...g.lift);
    u.get('uGamma')!.value.set(...g.gamma);
    u.get('uGain')!.value.set(...g.gain);
    u.get('uContrast')!.value = g.contrast;
    u.get('uSaturation')!.value = g.saturation;
    u.get('uVignette')!.value = g.vignette;
  }
  pulse(amount: number, color?: THREE.Color) {
    this.uniforms.get('uPulse')!.value = amount;
    if (color) this.uniforms.get('uPulseColor')!.value.copy(color);
  }
  /** Lay out the grain for a picture of this size in CSS pixels. */
  frame(width: number, height: number) {
    grainRepeat(width, height, this.uniforms.get('uGrainRepeat')!.value);
  }
  grain(power: number, time: number) {
    this.uniforms.get('uGrainPower')!.value = power;
    grainShift(time, this.uniforms.get('uGrainShift')!.value);
  }
}

/** Strength of the film grain, as a share of the full range of brightness. */
const GRAIN = 0.085;

/** Owns the WebGL renderer and the HDR image chain. */
export class Pipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.25, 1600);
  readonly reflection: PlanarReflection;
  readonly volumetrics: VolumetricPass;
  readonly lens: LensPass;
  readonly occlusion: OcclusionPass;
  readonly grade = new GradeEffect();
  readonly hdr: boolean;
  /** Draw calls in the last frame, all passes included. */
  drawCalls = 0;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloom: BloomEffect | null = null;
  private bloomPower = 1;
  private aberration!: ChromaticAberrationEffect;
  private finalPass: EffectPass | null = null;
  private q!: QualityConfig;
  /** Lowered automatically when frames take too long. */
  private dynamicScale = 1;
  /** The largest scale worth trying: just below one that proved too slow. */
  private scaleLimit = 1;
  private calm = 0;
  /** Two-second spells without trouble that have to pass before the lens is tried again; twice as many after each failure. */
  private lensRest = 30;
  private film = 0;
  /** The window or the scale changed; the buffers follow with the next frame. */
  stale = false;

  constructor(canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NoToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    // Asking after errors makes the page wait for every shader.
    r.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer = r;
    this.camera.layers.enable(NO_REFLECT);
    // Some older phones can sample half-float textures but not draw to them.
    this.hdr = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
    const type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.composer = new EffectComposer(r, { frameBufferType: type, multisampling: 0 });
    this.reflection = new PlanarReflection(type);
    this.renderPass = new RenderPass(new THREE.Scene(), this.camera);
    this.occlusion = new OcclusionPass(this.camera);
    this.volumetrics = new VolumetricPass(this.camera, type, this.occlusion);
    this.composer.addPass(this.renderPass);
    this.lens = new LensPass(this.camera, this.hdr);
    this.composer.addPass(this.occlusion);
    this.composer.addPass(this.volumetrics);
    this.composer.addPass(this.lens);
  }

  setQuality(q: QualityConfig) {
    this.q = q;
    surfaceDetail.bumps = q.bumps;
    shadowDetail.cascades = q.cascades || CASCADES;
    this.dynamicScale = this.scaleLimit = 1;
    this.calm = 0;
    this.lensRest = 30;
    this.lens.afford = true;
    this.lens.setTaps(q.lens);
    this.composer.multisampling = q.msaa;
    this.occlusion.setSamples(q.occlusion);
    this.volumetrics.shafts = q.shafts;
    this.volumetrics.beams = q.volumetric > 0;
    this.volumetrics.setScale(q.volumetric || 0.33);
    if (this.finalPass) {
      this.composer.removePass(this.finalPass);
      this.finalPass.dispose();
      this.bloom?.dispose();
      this.aberration.dispose();
    }
    this.bloom = q.bloomLevels === 0 ? null : new BloomEffect({
      mipmapBlur: true, intensity: this.bloomPower, radius: 0.72, levels: q.bloomLevels,
      // Without HDR buffers nothing exceeds 1, so the threshold has to come down.
      luminanceThreshold: this.hdr ? 1.05 : 0.82, luminanceSmoothing: 0.25, blendFunction: BlendFunction.ADD,
    });
    this.aberration = new ChromaticAberrationEffect({ offset: new THREE.Vector2(0.0009, 0.0006), radialModulation: true, modulationOffset: 0.25 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
    this.finalPass = new EffectPass(this.camera, ...(q.aberration ? [this.aberration] : []), ...(q.lens && this.hdr ? [this.lens.effect] : []), ...(this.bloom ? [this.bloom] : []), tone, this.grade);
    this.composer.addPass(this.finalPass);
    this.resize();
  }

  /** The plane that shows a mirror image in this frame, if there is one. */
  get mirror() {
    return this.q.reflection > 0 && !this.reflection.idle ? this.reflection.uniforms.uMirror.value : null;
  }

  setBloom(k: number) {
    this.bloomPower = k;
    if (this.bloom) this.bloom.intensity = k;
  }

  /** Resizing a canvas wipes it, so that waits until there is a new picture to put there. */
  resize() {
    this.stale = true;
    this.camera.aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();
  }

  private applySize() {
    this.stale = false;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatio) * this.dynamicScale);
    this.renderer.setSize(w, h, true);
    this.composer.setSize(w, h);
    this.grade.frame(w, h);
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    pixelSize.value.set(1 / s.x, 1 / s.y);
    this.reflection.configure(this.q.reflection, s.x, s.y);
  }

  /**
   * Trade resolution for frame rate in small steps. Called every two seconds. A scale that was too
   * slow is not tried again for a minute, or the picture would keep switching between two sizes.
   * `busy` is the share of the time that went into the game itself: where that is most of it, a coarser
   * picture would only be blurred and not come any faster. The camera's blur goes first: it is missed less than
   * a sharp picture.
   */
  adapt(fps: number, busy: number) {
    let next = this.dynamicScale;
    if (fps < 42 && busy > 0.6) {
      this.calm = 0;
    } else if (fps < 42 && this.lens.running && this.lens.afford) {
      this.lens.afford = false;
      this.calm = 0;
    } else if (fps < 42) {
      next = Math.max(0.6, next - 0.1);
      this.scaleLimit = next;
      this.calm = 0;
    } else if (++this.calm % 30 === 0) {
      this.scaleLimit = 1;
      if (this.calm >= this.lensRest && next >= 1 && fps > 57 && !this.lens.afford) {
        this.lens.afford = true;
        this.lensRest *= 2;
        this.calm = 0;
      }
    }
    if (fps > 57) next = Math.min(this.scaleLimit, next + 0.05);
    if (Math.abs(next - this.dynamicScale) > 0.01) {
      this.dynamicScale = next;
      this.resize();
    }
  }

  /** Resolution now, as a share of what the quality setting asks for. */
  get sharpness() {
    return this.dynamicScale;
  }

  render(scene: THREE.Scene, dt: number, hideInMirror: THREE.Object3D[] = []) {
    if (this.stale) this.applySize();
    this.renderer.info.reset();
    this.reflection.render(this.renderer, scene, this.camera, hideInMirror);
    this.renderPass.mainScene = scene;
    this.film += dt;
    this.grade.grain(this.lens.wanted ? GRAIN : 0, this.film);
    this.volumetrics.enabled = this.volumetrics.beams || this.volumetrics.shafts || !!this.volumetrics.fog?.active;
    this.composer.render(dt);
    this.drawCalls = this.renderer.info.render.calls;
  }
}
