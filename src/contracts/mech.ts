import type { Vector3 } from 'three';

export type MechPart = 'radiator' | 'engine' | 'gearbox' | 'battery' | 'wheelFL' | 'wheelFR' | 'wheelRL' | 'wheelRR';

export interface MechPartState {
  /** 1 sound, 0 dead. */
  health: number;
  /** In °C, or null where it is not worked out. */
  heat: number | null;
  /** Radians per second at which it turns, or null for a part that does not or where it is not worked out. */
  speed: number | null;
  /** Where it is, in the car's own axes: x to its left, y up from the road, z forward. */
  at: Vector3;
}

/** The insides of the player's car. */
export interface MechState {
  parts: Record<MechPart, MechPartState>;
  /** Share of the coolant that is left. */
  coolant: number;
}
