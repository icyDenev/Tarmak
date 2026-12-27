import { clamp01 } from '../util';

export type HeatLevel = 1 | 2 | 3 | 4 | 5;
/** Heat points needed for each level. Just staying free earns one point per second. */
export const HEAT_THRESHOLDS = [0, 40, 100, 180, 290];
export const SPEEDING_KMH = 80;

export interface HeatRules {
  pursuers: number;
  /** Share of heavy SUVs among the pursuers. */
  suvs: number;
  topKmh: number;
  accel: number;
  flank: boolean;
  aggressive: boolean;
  /** Seconds between roadblocks; 0 for none. */
  roadblockEvery: number;
  roadblockGap: boolean;
  helicopter: boolean;
}
export const HEAT_RULES: Record<HeatLevel, HeatRules> = {
  1: { pursuers: 2, suvs: 0, topKmh: 165, accel: 6.4, flank: false, aggressive: false, roadblockEvery: 0, roadblockGap: true, helicopter: false },
  2: { pursuers: 3, suvs: 0, topKmh: 205, accel: 7.8, flank: true, aggressive: false, roadblockEvery: 0, roadblockGap: true, helicopter: false },
  3: { pursuers: 5, suvs: 0, topKmh: 225, accel: 8.6, flank: true, aggressive: true, roadblockEvery: 26, roadblockGap: true, helicopter: false },
  4: { pursuers: 6, suvs: 0.4, topKmh: 250, accel: 9.6, flank: true, aggressive: true, roadblockEvery: 18, roadblockGap: false, helicopter: false },
  5: { pursuers: 8, suvs: 0.4, topKmh: 275, accel: 10.8, flank: true, aggressive: true, roadblockEvery: 11, roadblockGap: false, helicopter: true },
};

/** Escalation from heat 1 to heat 5. Heat only ever goes up during a run. */
export class HeatMeter {
  points = 0;
  level: HeatLevel = 1;

  /** Returns true when the level has just gone up. */
  update(dt: number, speedKmh: number, evading: boolean): boolean {
    this.add(dt * (1 + (speedKmh > SPEEDING_KMH ? 0.7 : 0) + (evading ? 0.4 : 0)));
    return this.sync();
  }
  add(points: number) {
    this.points += points;
  }
  private sync() {
    let l = 1;
    for (let i = 1; i < 5; i++) if (this.points >= HEAT_THRESHOLDS[i]) l = i + 1;
    const up = l > this.level;
    if (up) this.level = l as HeatLevel;
    return up;
  }
  /** Progress towards the next level, 0..1. */
  get toNext() {
    if (this.level === 5) return 1;
    const a = HEAT_THRESHOLDS[this.level - 1];
    return clamp01((this.points - a) / (HEAT_THRESHOLDS[this.level] - a));
  }
  reset() {
    this.points = 0;
    this.level = 1;
  }
}
