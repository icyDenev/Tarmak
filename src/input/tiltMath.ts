import { clamp } from '../util';

export const TILT_DEADZONE = 4;
export const TILT_MAX = 35;
/** Time constant of the smoothing filter, in seconds. */
export const TILT_SMOOTHING = 0.09;

/** Screen rotation as 0, 90, 180 or 270 degrees. `window.orientation` reports -90 for 270. */
export const normalizeAngle = (angle: number) => ((Math.round(angle / 90) * 90) % 360 + 360) % 360;

/** The device angle, in degrees, that means "steer right" when positive, for a given screen rotation. */
export function steeringAxis(beta: number, gamma: number, screenAngle: number): number {
  // When the phone passes the vertical, beta jumps to the far side of 90 degrees. Fold it back.
  const b = beta > 90 ? 180 - beta : beta < -90 ? -180 - beta : beta;
  switch (normalizeAngle(screenAngle)) {
    case 90: return b;
    case 270: return -b;
    case 180: return -gamma;
    default: return gamma;
  }
}

/** Map a tilt relative to the calibrated zero to -1..1: dead zone, then linear up to full lock. */
export function tiltToSteer(degrees: number, sensitivity = 1): number {
  const size = Math.abs(degrees);
  if (size <= TILT_DEADZONE) return 0;
  return Math.sign(degrees) * clamp(((size - TILT_DEADZONE) / (TILT_MAX - TILT_DEADZONE)) * sensitivity, 0, 1);
}

/** Exponential low-pass filter whose response does not depend on the event rate. */
export const lowPass = (previous: number, sample: number, dt: number, tau = TILT_SMOOTHING) =>
  previous + (sample - previous) * (1 - Math.exp(-dt / tau));

/** Calibrated tilt steering, independent of the browser so it can be tested. */
export class TiltFilter {
  zero = 0;
  sensitivity = 1;
  private raw: number | null = null;
  private smooth = 0;

  /** Feed one orientation sample. */
  sample(beta: number, gamma: number, screenAngle: number, dt: number) {
    const v = steeringAxis(beta, gamma, screenAngle);
    this.smooth = this.raw === null ? v : lowPass(this.smooth, v, dt);
    this.raw = v;
  }
  get ready() {
    return this.raw !== null;
  }
  /** Tilt away from the calibrated position, in degrees. */
  get degrees() {
    return this.raw === null ? 0 : this.smooth - this.zero;
  }
  get steer() {
    return tiltToSteer(this.degrees, this.sensitivity);
  }
  /** Make the way the phone is held right now mean "straight ahead". */
  recenter() {
    if (this.raw !== null) {
      this.smooth = this.raw;
      this.zero = this.raw;
    }
  }
  /** Forget the last sample, for example after the screen has rotated. */
  restart() {
    this.raw = null;
  }
}
