import { describe, expect, it } from 'vitest';
import { WEATHER } from '../src/config';
import { dragRate, fallSpeed, largestDrop, treadThrow, wake } from '../src/engine/airborne';
import { TraceLog } from '../src/engine/traces';
import { aquaplaning, floatSpeed, rutDrag, sinkage, SNOW, snowRut, SOIL, stand, waterDrag } from '../src/vehicles/footing';
import { Vehicle } from '../src/vehicles/physics';

const spec = { topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 };
const TYRE = 0.2;

describe('flight through air', () => {
  it('matches measured fall speeds', () => {
    // Gunn and Kinzer (1949): 1 mm drops fall at 4.0 m/s, 2 mm at 6.5, 3 mm at 8.1.
    expect(fallSpeed(0.001, 1000)).toBeCloseTo(4.0, 0);
    expect(Math.abs(fallSpeed(0.002, 1000) - 6.5)).toBeLessThan(0.7);
    expect(Math.abs(fallSpeed(0.003, 1000) - 8.1)).toBeLessThan(0.8);
    // Sand of 0.3 mm: about 2 m/s. Fog hardly falls at all.
    expect(Math.abs(fallSpeed(0.0003, 2650) - 2.1)).toBeLessThan(0.5);
    expect(fallSpeed(0.00005, 1000)).toBeLessThan(0.1);
  });
  it('stops small drops sooner than big ones and tears big ones apart at speed', () => {
    expect(dragRate(0.0005, 1000, 10)).toBeGreaterThan(dragRate(0.003, 1000, 10) * 5);
    expect(largestDrop(25)).toBeLessThan(largestDrop(12));
  });
  it('lets go of the tread without speed at the contact, and backwards when the wheel spins', () => {
    expect(treadThrow(20, 20, 0)).toEqual({ along: 0, up: 0 });
    expect(treadThrow(20, 20, 0.5).up).toBeGreaterThan(0);
    expect(treadThrow(5, 15, 0.2).along).toBeLessThan(0);
  });
  it('drags air along behind the car, less with distance, and none beside a parked one', () => {
    const car = { x: 0, z: 0, yaw: 0, vx: 0, vz: 20, speed: 20, hl: 2.3, hw: 0.9, ground: 0 };
    const near = wake(car, 0, 0.5, -3).z, far = wake(car, 0, 0.5, -12).z;
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(wake({ ...car, vz: 0, speed: 0 }, 0, 0.5, -3).z).toBe(0);
  });
});

describe('ground under the wheels', () => {
  it('gives way by centimetres: dry sand most, turf least', () => {
    const sand = sinkage(SOIL.drySand);
    expect(sand).toBeGreaterThan(0.05);
    expect(sand).toBeLessThan(0.12);
    expect(sinkage(SOIL.wetSand)).toBeLessThan(sand);
    expect(sinkage(SOIL.turf)).toBeLessThan(sinkage(SOIL.wetTurf));
    expect(snowRut(SNOW.depth)).toBeLessThan(SNOW.depth);
  });
  it('makes dry sand cost about a fifth of the weight of the car', () => {
    const share = (4 * rutDrag(SOIL.drySand, sinkage(SOIL.drySand), TYRE)) / (1500 * 9.81);
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.35);
  });
  it('floats on deep water only at speed, at about 95 km/h', () => {
    expect(floatSpeed() * 3.6).toBeGreaterThan(85);
    expect(floatSpeed() * 3.6).toBeLessThan(105);
    expect(aquaplaning(0.02, 28)).toBeLessThan(0.3);
    expect(aquaplaning(0.02, 8)).toBeGreaterThan(0.85);
    expect(aquaplaning(0.001, 40)).toBe(1);
  });
  it('pulls the car towards the side that runs through water', () => {
    const drag = waterDrag(TYRE, 0.02, 20);
    const f = stand([1, -1, 1, -1].map((s) => ({ side: s * 0.8, grip: 1, drag: s > 0 ? drag : 0 })), 1500, 4.6, 1.85);
    expect(f.tug).toBeGreaterThan(0);
    const v = new Vehicle(spec);
    v.vz = 20;
    Object.assign(v.ground, f);
    for (let i = 0; i < 120; i++) v.step({ steer: 0, throttle: 0.5, brake: 0, handbrake: false }, 1 / 120);
    // Positive x is the car's left when it heads along +z.
    expect(v.x).toBeGreaterThan(0.005);
  });
  it('slows a car that rolls onto sand, yet lets it drive away again', () => {
    const roll = (drag: number, throttle: number, from: number) => {
      const v = new Vehicle(spec);
      v.vz = from;
      Object.assign(v.ground, { grip: SOIL.drySand.grip, drag });
      for (let i = 0; i < 240; i++) v.step({ steer: 0, throttle, brake: 0, handbrake: false }, 1 / 120);
      return v.vz;
    };
    const drag = (4 * rutDrag(SOIL.drySand, sinkage(SOIL.drySand), TYRE)) / 1500;
    expect(roll(drag, 0, 15)).toBeLessThan(roll(0, 0, 15) - 2);
    expect(roll(drag, 1, 0)).toBeGreaterThan(1.5);
  });
  it('is slippery in this order: dry, rain, snow', () => {
    expect(WEATHER.rain.grip).toBeLessThan(WEATHER.clear.grip);
    expect(WEATHER.snow.grip).toBeLessThan(WEATHER.rain.grip);
  });
});

describe('memory of marks', () => {
  it('keeps the newest ones when it is full', () => {
    const log = new TraceLog(3);
    for (let i = 0; i < 5; i++) log.add(i, 0, i + 1, 0, 0.1, { rut: 1 }, i);
    expect(log.total).toBe(5);
    expect([0, 1, 2].map((k) => log.data[k * 11]).sort()).toEqual([2, 3, 4]);
  });
});
