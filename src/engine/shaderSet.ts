import * as THREE from 'three';

/**
 * Materials that are not on show when a drive starts but may be needed during it, each on a small shape. The loading screen
 * draws them once, because a phone that has to build a shader while driving stops for many frames.
 * Whatever is in the scene from the start needs no entry.
 */
export class ShaderSet {
  readonly group = new THREE.Group();

  /** `like` is a mesh of the same kind as the real one: a shader for copies differs from one for a single thing. */
  register(name: string, like: THREE.Mesh) {
    if (this.group.getObjectByName(name)) throw new Error(`Two shaders are called ${name}`);
    like.name = name;
    this.group.add(like);
  }
}
