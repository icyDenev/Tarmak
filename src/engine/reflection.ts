import * as THREE from 'three';

/** Objects on this layer are left out of the mirror image (they are small, flat or below the water line). */
export const NO_REFLECT = 1;

/**
 * Real-time planar reflection for the ground plane (y = 0). The scene is drawn from a camera mirrored
 * below the road into a small HDR target, clipped exactly at the road and water surface.
 */
export class PlanarReflection {
  readonly uniforms = {
    uReflect: { value: null as THREE.Texture | null },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uReflectOn: { value: 0 },
  };
  private target: THREE.WebGLRenderTarget;
  private cam = new THREE.PerspectiveCamera();
  private scale = 0;
  private plane = new THREE.Plane();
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
    c.position.set(p.x, -p.y, p.z);
    c.up.set(up.x, -up.y, up.z);
    c.lookAt(p.x + dir.x, -p.y - dir.y, p.z + dir.z);
    c.far = camera.far;
    c.near = camera.near;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);

    // World position -> mirror texture coordinates.
    this.uniforms.uReflectMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix)
      .multiply(c.matrixWorldInverse);

    // Oblique near plane (Lengyel): replace the near plane with the ground plane.
    this.plane.setComponents(0, 1, 0, -0.02).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const m = c.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + m[8]) / m[0], (Math.sign(this.clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    m[2] = this.clip.x;
    m[6] = this.clip.y;
    m[10] = this.clip.z + 1;
    m[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const was = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(old);
    renderer.shadowMap.autoUpdate = shadows;
    hide.forEach((o, i) => (o.visible = was[i]));
  }

  dispose() {
    this.target.dispose();
  }
}
