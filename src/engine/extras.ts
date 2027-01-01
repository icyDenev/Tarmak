import { QUALITY, type QualityConfig, type QualityId } from '../config';

/** Effects that cost more than DESIGN_PRINCIPLES.md allows a quality setting. Players can still switch them on, one by one. */
export interface Extras {
  /** Soft shade in corners and under things. */
  shade: boolean;
  /** Rays of the low sun between houses. */
  rays: boolean;
  /** Motion blur, soft backgrounds and coloured fringes. */
  blur: boolean;
  /** Glow around lights, and the beams of lamps in the air. */
  glow: boolean;
}
export const NO_EXTRAS: Extras = { shade: false, rays: false, blur: false, glow: false };
/** Which of them there are to switch on. High has all of them anyway. */
export const EXTRAS: Record<QualityId, [keyof Extras, string][]> = {
  high: [],
  medium: [['shade', 'Soft shade in corners'], ['rays', 'Sun rays'], ['blur', 'Motion blur and soft backgrounds']],
  low: [['glow', 'Glow around lights']],
};

/** A quality setting as it is drawn: everything above its limits is off unless it was asked for. */
export function graphics(id: QualityId, extras: Extras): QualityConfig {
  const q = { ...QUALITY[id] };
  for (const [name] of EXTRAS[id]) {
    if (extras[name]) continue;
    if (name === 'shade') q.occlusion = 0;
    if (name === 'rays') q.shafts = false;
    if (name === 'blur') [q.lens, q.aberration] = [0, false];
    if (name === 'glow') [q.bloomLevels, q.volumetric] = [0, 0];
  }
  return q;
}
