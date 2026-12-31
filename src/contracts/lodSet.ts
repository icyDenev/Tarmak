import type * as THREE from 'three';

/** One shape of a thing that is drawn many times. */
export interface LodShape {
  geometry: THREE.BufferGeometry;
  /** Metres from the camera at which it has taken over from the shape before it. 0 for the first. */
  from: number;
  /** How many copies of it there may be. */
  cap: number;
}

/**
 * Up to three shapes, the finest first. They blend into each other by leaving out pixels; nothing grows from the ground.
 * For now a field draws the first and the last, so a middle one may be handed in but is not used yet.
 */
export type LodSet = readonly [LodShape, ...LodShape[]];

/** Something that has one shape at every distance. */
export const oneShape = (geometry: THREE.BufferGeometry, cap: number): LodSet => [{ geometry, from: 0, cap }];
