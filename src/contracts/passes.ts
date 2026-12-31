import type * as THREE from 'three';
import { NO_REFLECT } from '../engine/reflection';

/** Which shape of a thing a picture gets. Until the mirror has its own list, `simple` counts as `full` there. */
export type PassShape = 'none' | 'simple' | 'full';

/** Every thing that is drawn is in the view. It says for itself whether it is also in the other pictures of the frame. */
export interface PassMask {
  /** The mirror image on wet roads and water. */
  mirror: PassShape;
  /** The sun's shadows, up to the cascade in which it is large enough to matter. */
  shadow: PassShape;
}

export function setPasses(o: THREE.Object3D, { mirror, shadow }: PassMask) {
  o.castShadow = shadow !== 'none';
  if (mirror === 'none') o.layers.set(NO_REFLECT);
}
