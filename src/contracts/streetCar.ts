import type { Color } from 'three';
import type { Bruises } from '../vehicles/bruises';
import type { ModelId } from '../vehicles/fleet';

/** One car that is not the player's, as it is to be drawn in this frame. */
export interface StreetCar {
  model: ModelId;
  x: number;
  z: number;
  /** Height it was last seen at, which tells a bridge from what lies below. */
  h: number;
  yaw: number;
  pitch: number;
  roll: number;
  paint: Color;
  /** Brake lights, 0..1. */
  brake: number;
  /** 0 parked, 1 lights on, 2 police. */
  lamps: 0 | 1 | 2;
  /** Radians the wheels have turned. */
  spin: number;
  /** 0..1, different on every car. */
  phase: number;
  dents: Bruises;
  /** 1, or less for a car that is coming into view. */
  size: number;
}
