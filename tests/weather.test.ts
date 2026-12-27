import { describe, expect, it } from 'vitest';
import { WEATHER } from '../src/config';
import { TIMES } from '../src/engine/sky';
import { withWeather } from '../src/engine/weather';
import { Vehicle } from '../src/vehicles/physics';
import { Weathering, type Exposure } from '../src/vehicles/weathering';
import { puddleAt, sampleNoise } from '../src/world/puddles';
import { makeNoiseTexture } from '../src/world/textures';

const calm: Exposure = { rain: 0, snow: 0, road: 0, speed: 0, offroad: false, splash: 0 };
const run = (w: Weathering, seconds: number, e: Partial<Exposure>) => {
  for (let i = 0; i < seconds * 10; i++) w.update(0.1, { ...calm, ...e });
  return w;
};

describe('what sticks to a car', () => {
  it('gets soaked in rain and dries faster when driven', () => {
    const a = run(new Weathering(), 10, { rain: 1 });
    expect(a.wet).toBe(1);
    const parked = run(Object.assign(new Weathering(), { wet: 1 }), 30, {}).wet;
    const driven = run(Object.assign(new Weathering(), { wet: 1 }), 30, { speed: 30 }).wet;
    expect(driven).toBeLessThan(parked);
    expect(driven).toBeGreaterThan(0.2);
  });
  it('gets muddy within half a minute on grass, but takes minutes on a road', () => {
    expect(run(new Weathering(), 25, { speed: 15, offroad: true }).dirt).toBeGreaterThan(0.6);
    expect(run(new Weathering(), 60, { speed: 20 }).dirt).toBeLessThan(0.15);
    expect(run(new Weathering(), 180, { speed: 20, road: 1, rain: 1 }).dirt).toBeGreaterThan(0.3);
  });
  it('collects snow standing still and loses it at speed', () => {
    const still = run(new Weathering(), 60, { snow: 1 });
    expect(still.snow).toBeGreaterThan(0.9);
    expect(run(still, 90, { snow: 1, speed: 35 }).snow).toBeLessThan(0.55);
  });
  it('stays within bounds', () => {
    const w = run(new Weathering(), 600, { rain: 1, road: 1, speed: 40, offroad: true, splash: 1, snow: 1 });
    for (const v of [w.wet, w.dirt, w.snow]) expect(v >= 0 && v <= 1).toBe(true);
  });
});

describe('puddles', () => {
  const noise = makeNoiseTexture(256);
  it('repeats like the texture the ground is drawn with', () => {
    expect(sampleNoise(noise, 0.3, 0.7, 0)).toBeCloseTo(sampleNoise(noise, -1.7, 2.7, 0), 5);
  });
  it('covers part of the road, more of it at the kerb', () => {
    let mid = 0, kerb = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const x = (i * 7.31) % 700, z = (i * 13.7) % 900;
      if (puddleAt(noise, x, z, 4) > 0.3) mid++;
      if (puddleAt(noise, x, z, 0.2) > 0.3) kerb++;
    }
    expect(mid / n).toBeGreaterThan(0.05);
    expect(mid / n).toBeLessThan(0.5);
    expect(kerb).toBeGreaterThan(mid * 1.3);
  });
});

describe('weather', () => {
  it('leaves a clear day alone and hides the sun behind rain and snow', () => {
    expect(withWeather(TIMES.day, 'clear')).toMatchObject({ sunPower: TIMES.day.sunPower, wet: 0, snow: 0 });
    for (const w of ['rain', 'snow'] as const) expect(withWeather(TIMES.day, w).sunPower).toBeLessThan(TIMES.day.sunPower * 0.4);
  });
  it('makes braking longer on wet roads and longer still on snow', () => {
    const stop = (road: number) => {
      const v = new Vehicle({ topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 });
      v.road = road;
      v.vz = 25;
      while (v.vz > 0.05) v.step({ steer: 0, throttle: 0, brake: 1, handbrake: false }, 1 / 120);
      return v.z;
    };
    const [dry, wet, snow] = (['clear', 'rain', 'snow'] as const).map((w) => stop(WEATHER[w].grip));
    expect(wet).toBeGreaterThan(dry);
    expect(snow).toBeGreaterThan(wet * 1.2);
  });
});
