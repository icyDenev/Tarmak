import * as THREE from 'three';
import { rayUniforms } from './rays';
import { pixelSize } from './pixelSize';

/** Objects on this layer are left out of the mirror image (they are small, flat or below the water line). */
export const NO_REFLECT = 1;

/**
 * Real-time planar reflection for one flat surface: the slope under the car, or open water. The scene is drawn from a camera mirrored
 * below the road into a small HDR target, clipped exactly at that surface.
 */
export class PlanarReflection {
  readonly uniforms = {
    uReflect: { value: null as THREE.Texture | null },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uReflectOn: { value: 0 },
    /** The mirror: xyz normal, w distance, so that dot(p, xyz) + w is the height above it. */
    uMirror: { value: new THREE.Vector4(0, 1, 0, 0) },
  };
  private target: THREE.WebGLRenderTarget;
  private cam = new THREE.PerspectiveCamera();
  private scale = 0;
  private plane = new THREE.Plane();
  private normal = new THREE.Vector3();
  private q = new THREE.Vector4();
  private clip = new THREE.Vector4();

  constructor(type: THREE.TextureDataType) {
    // Mipmaps give a cheap blur for rough, merely damp asphalt.
    this.target = new THREE.WebGLRenderTarget(4, 4, { type, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.uniforms.uReflect.value = this.target.texture;
  }

  configure(scale: number, width: number, height: number) {
    this.scale = scale;
    if (scale > 0) this.target.setSize(Math.max(4, Math.round(width * scale)), Math.max(4, Math.round(height * scale)));
  }

  /** Place the mirror through a point. */
  setMirror(at: THREE.Vector3, normal: THREE.Vector3) {
    this.uniforms.uMirror.value.set(normal.x, normal.y, normal.z, -at.dot(normal));
  }

  /** Nothing in view needs a mirror image: dry road and no water nearby. */
  idle = false;

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    this.uniforms.uReflectOn.value = this.scale > 0 && !this.idle ? 1 : 0;
    if (!this.scale || this.idle) return;
    const c = this.cam;
    camera.updateMatrixWorld();
    const p = camera.getWorldPosition(new THREE.Vector3());
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    const w = this.uniforms.uMirror.value;
    const n = this.normal.set(w.x, w.y, w.z);
    c.position.copy(p).addScaledVector(n, -2 * (p.dot(n) + w.w));
    c.up.copy(up).reflect(n);
    c.lookAt(c.position.clone().add(dir.reflect(n)));
    c.far = camera.far;
    c.near = camera.near;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);

    // World position -> mirror texture coordinates.
    this.uniforms.uReflectMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix)
      .multiply(c.matrixWorldInverse);

    // Oblique near plane (Lengyel): replace the near plane with the mirror.
    this.plane.setComponents(w.x, w.y, w.z, w.w - 0.02).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const m = c.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + m[8]) / m[0], (Math.sign(this.clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    m[2] = this.clip.x;
    m[6] = this.clip.y;
    m[10] = this.clip.z + 1;
    m[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    // In a wet road the car's own paint need not be exact.
    rayUniforms.uRaySharp.value = 0;
    const was = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    const size = pixelSize.value.clone();
    pixelSize.value.set(1 / this.target.width, 1 / this.target.height);
    renderer.render(scene, c);
    pixelSize.value.copy(size);
    renderer.setRenderTarget(old);
    renderer.shadowMap.autoUpdate = shadows;
    hide.forEach((o, i) => (o.visible = was[i]));
    rayUniforms.uRaySharp.value = 1;
  }

  dispose() {
    this.target.dispose();
  }
}
