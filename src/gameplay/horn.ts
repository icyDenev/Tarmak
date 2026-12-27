import type { Body } from '../world/collision';

/** Braking, in m/s², above which a driver no longer trusts the other car to stop in time. */
const ALARMING = 5.5;

/**
 * Whether `player` is heading for `car` so fast that only hard braking or swerving would avoid a crash.
 * The player has to be the one closing in: a car that rolls up to a stationary player is not threatened.
 */
export function threatens(player: Body, car: Body): boolean {
  const rx = car.x - player.x, rz = car.z - player.z;
  const d = Math.hypot(rx, rz);
  if (d > 90 || d < 0.01) return false;
  if ((player.vx * rx + player.vz * rz) / d < 3) return false;
  const vx = player.vx - car.vx, vz = player.vz - car.vz;
  const closing = (vx * rx + vz * rz) / d;
  if (closing < 5) return false;
  const gap = Math.max(0.5, d - player.hl - car.hl);
  if ((closing * closing) / (2 * gap) < ALARMING) return false;
  // How far the player would pass from the middle of the car if neither changed course.
  const v = Math.hypot(vx, vz);
  const miss = Math.abs(rx * vz - rz * vx) / v;
  const turn = car.yaw - Math.atan2(vx, vz);
  return miss < player.hw + Math.abs(Math.sin(turn)) * car.hl + Math.abs(Math.cos(turn)) * car.hw + 0.3;
}

/** A driver's thumb on the horn: when it goes down, and how long before it may again. */
export class Horn {
  private due = -1;
  private long = false;
  private rest = 0;
  private restCrash = 0;

  /** Someone is about to hit this car. */
  alarm(reaction: number) {
    if (this.due >= 0 || this.rest > 0) return;
    this.due = reaction;
    this.long = false;
  }

  /** Someone has hit this car. Overrides a warning, even one that has just sounded. */
  crash(reaction: number) {
    if (this.restCrash > 0) return;
    this.due = reaction;
    this.long = true;
    this.restCrash = 6;
  }

  /** Returns the kind of honk that starts in this step, if any. */
  update(dt: number): 'short' | 'long' | null {
    this.rest = Math.max(0, this.rest - dt);
    this.restCrash = Math.max(0, this.restCrash - dt);
    if (this.due < 0) return null;
    this.due -= dt;
    if (this.due >= 0) return null;
    this.due = -1;
    this.rest = 3.5;
    return this.long ? 'long' : 'short';
  }
}
