import * as THREE from 'three';
import { Pass } from 'postprocessing';
import { cityUniforms } from './cityMaterial';
import { OCCLUDE_GLSL, type OcclusionPass } from './occlusion';

/**
 * Volumetric light. Cones and glows live in their own scene and are drawn at reduced resolution
 * with a manual, softened depth test, then added to the HDR image. Sun and moon shafts are a short
 * radial blur of the visible sky in the same target.
 */
export const volumeUniforms = {
  uDepth: { value: null as THREE.Texture | null },
  uNearFar: { value: new THREE.Vector2(0.1, 1000) },
  uTexel: { value: new THREE.Vector2() },
};

const DEPTH_GLSL = /* glsl */ `
uniform sampler2D uDepth;
uniform vec2 uNearFar;
uniform vec2 uTexel;
float sceneDistance(vec2 uv) {
  float d = texture2D(uDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
}`;

/**
 * Additive light-cone material. The cone's local axis is +y from the source (y = 0) to the end (y = 1).
 * Instances carry colour and brightness in `instanceColor`.
 */
export function makeConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { ...volumeUniforms, uNoise: cityUniforms.uNoise, uTime: cityUniforms.uTime },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vW, vCol;
      varying float vAxis, vDist;
      void main() {
        vAxis = position.y;
        vCol = instanceColor;
        mat4 m = modelViewMatrix * instanceMatrix;
        vec4 mv = m * vec4(position, 1.0);
        // The cones are scaled unevenly, so normals need the inverse transpose.
        vN = normalize(transpose(inverse(mat3(m))) * normal);
        vV = -mv.xyz;
        vDist = -mv.z;
        vW = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vV, vW, vCol;
      varying float vAxis, vDist;
      uniform sampler2D uNoise;
      uniform float uTime;
      ${DEPTH_GLSL}
      void main() {
        float gap = sceneDistance(gl_FragCoord.xy * uTexel) - vDist;
        if (gap <= 0.0) discard;
        float soft = smoothstep(0.0, 1.6, gap);
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        float fall = pow(1.0 - vAxis, 1.7) * smoothstep(0.0, 0.03, vAxis);
        float nearFade = smoothstep(0.4, 3.5, vDist);
        float dust = 0.65 + 0.7 * texture2D(uNoise, vW.xz * 0.035 + vec2(uTime * 0.012, vW.y * 0.04)).g;
        gl_FragColor = vec4(vCol * edge * fall * soft * nearFade * dust, 1.0);
      }`,
  });
}

/** Unit cone: opens from radius `start` at y = 0 to 1 at y = 1. */
export function makeConeGeometry(start = 0.06, segments = 20): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, start, 1, segments, 1, true);
  g.translate(0, 0.5, 0);
  return g;
}

export function makeConeMesh(capacity: number, start = 0.06): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(makeConeGeometry(start), makeConeMaterial(), capacity);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

const Y = new THREE.Vector3(0, 1, 0);
const q = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const scl = new THREE.Vector3();
/** Place a cone instance from `from` along the unit vector `dir`. */
export function setCone(mesh: THREE.InstancedMesh, i: number, from: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, color: THREE.Color, power: number) {
  q.setFromUnitVectors(Y, dir);
  m4.compose(from, q, scl.set(radius, length, radius));
  mesh.setMatrixAt(i, m4);
  const a = mesh.instanceColor!.array as Float32Array;
  a[i * 3] = color.r * power;
  a[i * 3 + 1] = color.g * power;
  a[i * 3 + 2] = color.b * power;
}

/** Something see-through that fills space, drawn at the same reduced resolution: colour, and cover in the alpha channel. */
export interface Fog {
  readonly active: boolean;
  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, to: THREE.WebGLRenderTarget): void;
}

export class VolumetricPass extends Pass {
  /** Drawn behind the light cones, over everything else. */
  fog: Fog | null = null;
  readonly lights = new THREE.Scene();
  shaftColor = new THREE.Color();
  shafts = true;
  /** Draw the beams of lamps. Without them the pass is only there for smoke. */
  beams = true;
  scaleFactor = 0.5;
  private target: THREE.WebGLRenderTarget;
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quadScene = new THREE.Scene();
  private quad: THREE.Mesh;
  private shaftMat: THREE.ShaderMaterial;
  private addMat: THREE.ShaderMaterial;
  private fogTarget: THREE.WebGLRenderTarget;
  private fogMat: THREE.ShaderMaterial;
  private sun = new THREE.Vector3();
  private w = 1;
  private h = 1;

  /** Copies the picture, darkens its corners and adds the light, all in one go. */
  private mixMat: THREE.ShaderMaterial;
  /** The same with fog in front of the darkened picture. */
  private fogMixMat: THREE.ShaderMaterial;

  constructor(private viewCamera: THREE.PerspectiveCamera, type: THREE.TextureDataType, private occlusion: OcclusionPass) {
    super('VolumetricPass');
    this.needsSwap = false;
    this.needsDepthTexture = true;
    this.target = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    const vertexShader = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    this.shaftMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true,
      uniforms: { uDepth: volumeUniforms.uDepth, uSun: { value: new THREE.Vector2() }, uColor: { value: this.shaftColor }, uAspect: { value: 1 } },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uDepth;
        uniform vec2 uSun;
        uniform vec3 uColor;
        uniform float uAspect;
        void main() {
          vec2 d = uSun - vUv;
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float sum = 0.0;
          for (int i = 0; i < 18; i++) {
            float t = (float(i) + jitter) / 18.0;
            vec2 uv = clamp(vUv + d * t, 0.001, 0.999);
            vec2 o = (uSun - uv) * vec2(uAspect, 1.0);
            sum += step(0.99999, texture2D(uDepth, uv).x) * (1.0 - t * 0.6) * exp(-dot(o, o) * 9.0);
          }
          vec2 e = d * vec2(uAspect, 1.0);
          gl_FragColor = vec4(uColor * sum / 18.0 * exp(-dot(e, e) * 1.2), 1.0);
        }`,
    });
    this.addMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true,
      uniforms: { uMap: { value: this.target.texture } },
      vertexShader,
      fragmentShader: 'varying vec2 vUv; uniform sampler2D uMap; void main() { gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.0); }',
    });
    // Tiny until there is any fog.
    this.fogTarget = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    const fogShader = (over: boolean) => ({
      uniforms: { ...volumeUniforms, uMap: { value: this.target.texture }, uFog: { value: this.fogTarget.texture }, ...(over && { uPicture: { value: null }, ...occlusion.uniforms }) },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uMap, uFog;
        // The occlusion brings the depth along, under names of its own.
        ${over ? `uniform sampler2D uPicture;\nuniform vec2 uTexel;\n${OCCLUDE_GLSL}\nfloat sceneDistance(vec2 uv) { return distanceAt(uv); }` : DEPTH_GLSL}
        void main() {
          // Fog behind an edge must not bleed onto what stands in front of it, so of the big pixels around
          // this one, those at another distance count for little.
          float own = sceneDistance(vUv);
          vec2 at = vUv / uTexel - 0.5, f = fract(at);
          vec2 first = (floor(at) + 0.5) * uTexel;
          vec4 fog = vec4(0.0);
          float sum = 0.0;
          for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
            vec2 o = vec2(float(x), float(y)), uv = first + o * uTexel;
            vec2 d = max(1.0 - abs(o - f) * 0.5, 0.0);
            float w = d.x * d.y / (0.02 + abs(sceneDistance(uv) - own) / max(own, 0.5)) + 1e-5;
            fog += texture2D(uFog, uv) * w;
            sum += w;
          }
          fog /= sum;
          gl_FragColor = vec4(fog.rgb + texture2D(uMap, vUv).rgb, fog.a);
          ${over ? `vec4 c = texture2D(uPicture, vUv);
          gl_FragColor = vec4(c.rgb * (1.0 - (1.0 - c.a) * occluded(vUv)) * (1.0 - fog.a) + gl_FragColor.rgb, 1.0);` : ''}
        }`,
    });
    this.fogMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      ...fogShader(false),
    });
    this.fogMixMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...fogShader(true) });
    this.mixMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { uMap: { value: this.target.texture }, uPicture: { value: null }, ...occlusion.uniforms },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uMap, uPicture;
        ${OCCLUDE_GLSL}
        void main() {
          vec4 c = texture2D(uPicture, vUv);
          gl_FragColor = vec4(c.rgb * (1.0 - (1.0 - c.a) * occluded(vUv)) + texture2D(uMap, vUv).rgb, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.addMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  override setDepthTexture(texture: THREE.Texture | null) {
    volumeUniforms.uDepth.value = texture;
  }

  override setSize(width: number, height: number) {
    this.w = width;
    this.h = height;
    this.target.setSize(Math.max(2, Math.round(width * this.scaleFactor)), Math.max(2, Math.round(height * this.scaleFactor)));
  }

  setScale(scale: number) {
    this.scaleFactor = scale;
    this.setSize(this.w, this.h);
  }

  /** Build the shaders of the sun's rays and the fog before either first comes into view. */
  prepare(renderer: THREE.WebGLRenderer) {
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    for (const m of [this.shafts && this.shaftMat, this.fog && (this.occlusion.enabled ? this.fogMixMat : this.fogMat)]) {
      if (!m) continue;
      this.quad.material = m;
      renderer.compile(this.quadScene, this.quadCam);
    }
    this.quad.material = this.addMat;
    renderer.setRenderTarget(old);
  }

  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget | null, outputBuffer: THREE.WebGLRenderTarget | null) {
    const cam = this.viewCamera;
    volumeUniforms.uNearFar.value.set(cam.near, cam.far);
    volumeUniforms.uTexel.value.set(1 / this.target.width, 1 / this.target.height);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    if (this.beams) renderer.render(this.lights, cam);
    if (this.shafts) {
      this.sun.copy(cityUniforms.uSunDir.value).multiplyScalar(500).add(cam.position);
      const ahead = this.sun.clone().applyMatrix4(cam.matrixWorldInverse).z < 0;
      this.sun.project(cam);
      if (ahead && Math.abs(this.sun.x) < 1.7 && Math.abs(this.sun.y) < 1.7) {
        this.shaftMat.uniforms.uSun.value.set(this.sun.x * 0.5 + 0.5, this.sun.y * 0.5 + 0.5);
        this.shaftMat.uniforms.uAspect.value = this.w / this.h;
        this.quad.material = this.shaftMat;
        renderer.render(this.quadScene, this.quadCam);
      }
    }
    const { fog } = this, foggy = !!fog?.active;
    if (fog?.active) {
      if (this.fogTarget.width !== this.target.width || this.fogTarget.height !== this.target.height) this.fogTarget.setSize(this.target.width, this.target.height);
      fog.draw(renderer, cam, this.fogTarget);
    }
    // With occlusion the picture moves on to the other buffer; without it, light and fog are simply laid over it.
    this.needsSwap = this.occlusion.enabled;
    const mat = this.needsSwap ? (foggy ? this.fogMixMat : this.mixMat) : foggy ? this.fogMat : this.addMat;
    if (this.needsSwap) mat.uniforms.uPicture.value = inputBuffer!.texture;
    this.quad.material = mat;
    renderer.setRenderTarget(this.needsSwap ? outputBuffer : inputBuffer);
    renderer.render(this.quadScene, this.quadCam);
  }

  override dispose() {
    this.target.dispose();
    this.fogTarget.dispose();
    super.dispose();
  }
}
