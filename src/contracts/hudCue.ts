import type { Fault } from '../vehicles/damage';

/** `critical` ends the drive or needs an answer now, `warning` changes how to drive, `info` is good to know. */
export type Severity = 'info' | 'warning' | 'critical';

/**
 * Something the player has to know. Whoever sends it says what happened and how much it matters; the HUD alone decides
 * on the words, the place and the look.
 */
export type HudCue = {
  severity: Severity;
  /** Seconds that it matters. */
  seconds?: number;
} & (
  | { kind: 'fault'; part: Fault }
  | { kind: 'heat'; level: number }
  | { kind: 'busted' }
  | { kind: 'start'; wanted: boolean }
  | { kind: 'camera'; index: number }
  | { kind: 'time'; time: 'day' | 'golden' | 'night' }
);
