import type { PostKind } from '../world/collision';

export type PropMaterial = 'metal' | 'wood' | 'stone';
export const PROP_MATERIAL: Record<PostKind, PropMaterial> = {
  lamp: 'metal', signal: 'metal', bollard: 'metal', hydrant: 'metal', bin: 'metal', bench: 'wood', tree: 'wood',
};

/** A car meets a prop. */
export interface PropHit {
  /** Collision post of the prop. */
  post: number;
  /** Newton-seconds that the prop took. */
  impulse: number;
  /** Closing speed in m/s. */
  speed: number;
  /** The way it was pushed, as a unit vector on the ground. */
  nx: number;
  nz: number;
  /** Metres above the ground at which it was struck. */
  height: number;
}
/** What the prop does. `break` takes it off its foot; after the other two it still stands. */
export type PropBreak = 'bend' | 'break' | 'chip';

/** A car's bumper. */
export const BUMPER = 0.45;
/** What becomes of a prop that has held. */
export const holds = (material: PropMaterial): PropBreak => (material === 'stone' ? 'chip' : 'bend');
