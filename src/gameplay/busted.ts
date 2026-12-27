/** Five feet, measured between the nearest surfaces of the two cars. */
export const BUSTED_DISTANCE_M = 1.524;
export const BUSTED_SPEED_KMH = 10;
/** Seconds of continuous pinning that fill the meter. */
export const BUSTED_FILL_S = 5;
export const BUSTED_COOL_FACTOR = 2;

export const isPinned = (nearestPoliceDistanceMeters: number, playerSpeedKmh: number) =>
  nearestPoliceDistanceMeters <= BUSTED_DISTANCE_M && playerSpeedKmh <= BUSTED_SPEED_KMH;

/**
 * The busted meter. Fills at 0.20 per second while the player is pinned and empties at 0.40 per
 * second the moment either condition breaks. Once full it stays busted until reset.
 */
export class BustedMeter {
  /** Kept in seconds of fill, so a full bar is reached after exactly five seconds of fixed steps. */
  private seconds = 0;
  busted = false;
  pinned = false;

  get progress() {
    return this.busted ? 1 : this.seconds / BUSTED_FILL_S;
  }

  update(dt: number, nearestPoliceDistanceMeters: number, playerSpeedKmh: number): number {
    if (this.busted) return 1;
    this.pinned = isPinned(nearestPoliceDistanceMeters, playerSpeedKmh);
    const next = this.seconds + (this.pinned ? dt : -dt * BUSTED_COOL_FACTOR);
    // The epsilon absorbs the rounding of a few hundred additions; it is far below one step.
    if (next >= BUSTED_FILL_S - 1e-9) {
      this.seconds = BUSTED_FILL_S;
      this.busted = true;
    } else this.seconds = next < 1e-9 ? 0 : next;
    return this.progress;
  }

  reset() {
    this.seconds = 0;
    this.busted = this.pinned = false;
  }
}
