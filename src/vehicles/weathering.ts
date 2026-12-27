import { clamp } from '../util';

export interface Exposure {
  /** Falling rain and snow, 0..1. */
  rain: number;
  snow: number;
  /** Water on the road, 0..1. */
  road: number;
  speed: number;
  /** On grass or sand. */
  offroad: boolean;
  /** Water thrown up around the car right now, 0..1. */
  splash: number;
}

/** What the weather and the road have left on a car. Each value runs from 0 to 1. */
export class Weathering {
  wet = 0;
  dirt = 0.06;
  snow = 0;

  /** A car that has been out for a while already. */
  settle(rain: number, snow: number) {
    this.wet = rain;
    this.snow = snow * 0.55;
    this.dirt = 0.06 + 0.1 * Math.max(rain, snow);
  }

  update(dt: number, e: Exposure) {
    const pace = clamp(e.speed / 30, 0, 1.5);
    // Rain soaks a car in seconds. Wind dries it within a minute or two.
    this.wet += (e.rain * 0.14 + e.splash * 1.6 + e.snow * 0.04) * dt;
    if (e.rain < 0.1) this.wet -= (0.006 + 0.014 * pace) * dt;
    // Wet roads throw a grey film, grass and sand throw mud. Rain keeps rinsing some of it off.
    const film = pace * (0.0006 + 0.0032 * e.road);
    const mud = e.offroad ? pace * (0.05 + 0.06 * e.road) : 0;
    const rinse = e.rain * 0.012 * Math.max(0, this.dirt - 0.4);
    this.dirt += (film + mud + e.splash * 0.03 - rinse) * dt;
    // Snow settles while the car is slow, and blows off at speed or when it melts.
    this.snow += (e.snow * 0.02 * clamp(1.2 - pace * 1.6, 0, 1) - pace * pace * 0.012 * Math.max(0, this.snow - 0.3) - (e.snow > 0 ? 0 : 0.02) - e.rain * 0.1) * dt;
    this.wet = clamp(this.wet, 0, 1);
    this.dirt = clamp(this.dirt, 0, 1);
    this.snow = clamp(this.snow, 0, 1);
  }
}
