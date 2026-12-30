import { Pass } from 'postprocessing';
import * as THREE from 'three';

/** Size of the pattern in which the sample directions repeat. The blur is just as wide, so none of it is left. */
const TILE = 3;
/** Metres around a point in which things block its light, and distances at which the effect fades out. */
const RADIUS = 1.5, FADE = [60, 110];

const DISTANCE_GLSL = /* glsl */ `
uniform highp sampler2D uDepth;
uniform highp vec2 uNearFar;
highp float distanceAt(vec2 uv) {
  highp float d = textureLod(uDepth, uv, 0.0).x;
  return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x));
}
`;

/** GLSL for the pass that applies the result: how much of the light from all around is blocked, 0..1. */
export const OCCLUDE_GLSL = /* glsl */ `
${DISTANCE_GLSL}
uniform sampler2D uOcclusion;
uniform vec2 uOcclusionSize;
float occluded(vec2 uv) {
  highp float z = distanceAt(uv);
  if (z > ${FADE[1].toFixed(1)}) return 0.0;
  // The map has half the resolution. Of the four texels around, those on the same surface count.
  vec2 p = uv * uOcclusionSize - 0.5;
  vec2 f = fract(p), base = (floor(p) + 0.5) / uOcclusionSize;
  float sum = 0.0, all = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1), float(i >> 1));
    vec4 t = textureLod(uOcclusion, base + o / uOcclusionSize, 0.0);
    float there = (t.g + t.b / 255.0) * ${FADE[1].toFixed(1)};
    vec2 w = mix(1.0 - f, f, o);
    float k = (w.x * w.y + 0.001) / (0.02 + abs(there - z) / z);
    sum += t.r * k;
    all += k;
  }
  return 1.0 - sum / all;
}
`;

const VERTEX = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/**
 * Ambient occlusion from the depth of the picture: corners, the ground under cars, the reveals of windows.
 * It only fills a map at half the resolution; the volumetric pass darkens the picture with it on its way.
 */
export class OcclusionPass extends Pass {
  readonly uniforms = {
    uDepth: { value: null as THREE.Texture | null },
    uNearFar: { value: new THREE.Vector2(0.1, 1000) },
    uOcclusion: { value: null as THREE.Texture | null },
    uOcclusionSize: { value: new THREE.Vector2(1, 1) },
  };
  private raw: THREE.WebGLRenderTarget;
  private smooth: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private findMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;

  constructor(private viewCamera: THREE.PerspectiveCamera) {
    super('OcclusionPass');
    this.needsSwap = false;
    this.needsDepthTexture = true;
    const o = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const;
    this.raw = new THREE.WebGLRenderTarget(4, 4, o);
    this.smooth = new THREE.WebGLRenderTarget(4, 4, o);
    this.uniforms.uOcclusion.value = this.smooth.texture;
    const { uDepth, uNearFar, uOcclusionSize } = this.uniforms;
    this.findMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      defines: { SAMPLES: 8 },
      uniforms: { uDepth, uNearFar, uSize: uOcclusionSize, uView: { value: new THREE.Vector2(1, 1) } },
      vertexShader: VERTEX,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform highp vec2 uSize;
        /** Half the width and height of the picture, one metre from the camera. */
        uniform highp vec2 uView;
        ${DISTANCE_GLSL}
        /** Where the picture's own pixel lies: this map's pixels sit on the corners of those, and guessing in between bends flat ground. */
        highp vec3 pointAt(highp vec2 uv) {
          highp vec2 full = vec2(textureSize(uDepth, 0));
          uv = (floor(uv * full + 0.01) + 0.5) / full;
          return vec3((uv * 2.0 - 1.0) * uView, -1.0) * distanceAt(uv);
        }
        void main() {
          highp vec3 p = pointAt(vUv);
          float z = -p.z;
          if (z > ${FADE[1].toFixed(1)}) { gl_FragColor = vec4(1.0); return; }
          // The surface, from whichever neighbour on each side is on it.
          highp vec2 px = 1.0 / uSize;
          highp vec3 r = pointAt(vUv + vec2(px.x, 0.0)) - p, l = p - pointAt(vUv - vec2(px.x, 0.0));
          highp vec3 u = pointAt(vUv + vec2(0.0, px.y)) - p, d = p - pointAt(vUv - vec2(0.0, px.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          // Close up, the circle would cover half of the picture and miss everything small.
          vec2 reach = ${RADIUS.toFixed(2)} / z * 0.5 / uView;
          reach *= min(1.0, 0.16 / reach.y);
          vec2 cell = mod(gl_FragCoord.xy - 0.5, ${TILE.toFixed(1)});
          float turn = mod(cell.x * 2.0 + cell.y * 5.0, 9.0) / 9.0, sum = 0.0;
          for (int i = 0; i < SAMPLES; i++) {
            float k = (float(i) + 0.15 + 0.7 * turn) / float(SAMPLES);
            float a = (float(i) * 0.381966 + turn) * 6.2831853;
            highp vec3 v = pointAt(clamp(vUv + vec2(cos(a), sin(a)) * reach * k, 0.001, 0.999)) - p;
            highp float dd = dot(v, v);
            float near = max(1.0 - dd / ${(RADIUS * RADIUS).toFixed(2)}, 0.0);
            // Depth has steps, and they grow with the distance.
            sum += max(dot(v, n) - 0.012 - z * 0.0022, 0.0) / sqrt(dd + 0.0001) * near;
          }
          float open = clamp(1.0 - 2.3 * sum / float(SAMPLES), 0.0, 1.0);
          open = mix(open, 1.0, smoothstep(${FADE[0].toFixed(1)}, ${FADE[1].toFixed(1)}, z));
          float far = z / ${FADE[1].toFixed(1)} * 255.0;
          gl_FragColor = vec4(open, floor(far) / 255.0, fract(far), 1.0);
        }`,
    });
    this.blurMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { uMap: { value: this.raw.texture }, uSize: uOcclusionSize },
      vertexShader: VERTEX,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uMap;
        uniform highp vec2 uSize;
        void main() {
          vec4 c = textureLod(uMap, vUv, 0.0);
          float z = c.g + c.b / 255.0, sum = c.r, all = 1.0;
          for (int i = 0; i < 9; i++) {
            if (i == 4) continue;
            vec4 t = textureLod(uMap, vUv + vec2(float(i % 3 - 1), float(i / 3 - 1)) / uSize, 0.0);
            float k = max(1.0 - abs(t.g + t.b / 255.0 - z) / (0.0015 + z * 0.06), 0.0);
            sum += t.r * k;
            all += k;
          }
          gl_FragColor = vec4(sum / all, c.gba);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.findMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** Depth samples per point; 0 turns the pass off. */
  setSamples(n: number) {
    this.enabled = n > 0;
    if (!n || this.findMat.defines.SAMPLES === n) return;
    this.findMat.defines.SAMPLES = n;
    this.findMat.needsUpdate = true;
  }

  override setDepthTexture(texture: THREE.Texture | null) {
    this.uniforms.uDepth.value = texture;
  }

  override setSize(width: number, height: number) {
    const w = Math.max(2, Math.round(width / 2)), h = Math.max(2, Math.round(height / 2));
    this.raw.setSize(w, h);
    this.smooth.setSize(w, h);
    this.uniforms.uOcclusionSize.value.set(w, h);
  }

  override render(renderer: THREE.WebGLRenderer) {
    const cam = this.viewCamera;
    this.uniforms.uNearFar.value.set(cam.near, cam.far);
    this.findMat.uniforms.uView.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5]);
    for (const [mat, target] of [[this.findMat, this.raw], [this.blurMat, this.smooth]] as const) {
      this.quad.material = mat;
      renderer.setRenderTarget(target);
      renderer.render(this.quadScene, this.quadCam);
    }
  }

  override dispose() {
    this.raw.dispose();
    this.smooth.dispose();
    super.dispose();
  }
}
