import { Vector2 } from 'three';

/** Size of a pixel in the picture that is being drawn, as a share of its width and height. A uniform for shaders. */
export const pixelSize = { value: new Vector2(1 / 1280, 1 / 720) };
