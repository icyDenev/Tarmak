import { describe, expect, it } from 'vitest';
import { CARS, carById } from '../src/config';
import { measureStock, onTrack } from '../src/mechanics/bench';
import { type FittedCar, fittedOf, partsOf } from '../src/mechanics/fitting';
import { type DriveInput, STEP, Vehicle } from '../src/vehicles/physics';

const IDLE: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false };
const GAS = { ...IDLE, throttle: 1 };
const car = (id: string, parts = {}, tweak = {}) => fittedOf(carById(id), partsOf(parts), tweak);
const plain = (c: (typeof CARS)[number]) => new Vehicle({ ...c, wheelbase: c.body.wheelbase, length: c.body.length, width: c.body.width });
/** Drive for some seconds. */
function go(v: Vehicle, input: DriveInput, seconds: number, each?: () => void) {
  for (let t = 0; t < seconds; t += STEP) {
    v.step(input, STEP);
    each?.();
  }
}
function until(v: Vehicle, kmh: number) {
  let t = 0;
  for (; t < 40 && v.speedKmh < kmh; t += STEP) v.step(GAS, STEP);
  return t;
}
const start = (c: FittedCar, speed = 0) => {
  const r = onTrack(c);
  r.v.vz = speed;
  return r;
};

describe('a car with its factory parts', () => {
  it('drives as it did before its mechanics were worked out', () => {
    for (const c of CARS) {
      const now = onTrack(fittedOf(c, partsOf({}))).v, was = plain(c);
      const near = (a: number, b: number, by: number, what: string) => expect(Math.abs(a / b - 1), `${c.id} ${what}: ${a.toFixed(2)} for ${b.toFixed(2)}`).toBeLessThan(by);
      near(until(now, 100), until(was, 100), 0.08, 'to 100');
      near(until(now, 150), until(was, 150), 0.14, 'on to 150');
      const halt = (v: Vehicle) => {
        v.place(0, 0, 0);
        v.vz = 28;
        go(v, { ...IDLE, brake: 1 }, 2.2);
        return v.z;
      };
      near(halt(now), halt(was), 0.1, 'braking');
      const turned = (v: Vehicle) => {
        v.place(0, 0, 0);
        v.vz = 20;
        go(v, { ...IDLE, steer: 1, throttle: 0.5 }, 1.5);
        return v.yaw;
      };
      near(turned(now), turned(was), 0.12, 'turning');
      const flatOut = plain(c);
      go(flatOut, GAS, 60);
      near(measureStock(c).top, flatOut.speedKmh, 0.05, 'top speed');
    }
  });
});

describe('the engine and the gearbox', () => {
  it('shifts up through every gear and stays below the limit', () => {
    const { v, insides } = start(car('norda'));
    const seen = new Set<number>();
    let most = 0;
    go(v, GAS, 40, () => {
      seen.add(v.gear);
      most = Math.max(most, v.rpm);
    });
    expect([...seen]).toEqual(Array.from({ length: seen.size }, (_, i) => i + 1));
    expect(seen.size).toBeGreaterThan(4);
    expect(most).toBeLessThan(carById('norda').redline * 1.09);
    // In gear and with grip the wheels and the engine turn together.
    expect(insides.spin(2) * carById('norda').body.wheelRadius).toBeCloseTo(v.speed, -1);
  });
  it('goes backwards', () => {
    const { v } = start(car('norda'));
    go(v, { ...IDLE, brake: 1 }, 3);
    expect(v.forwardSpeed).toBeLessThan(-3);
  });
  it('waits for the turbo, but not for the supercharger', () => {
    const rises = (engine: string) => {
      const { v, insides } = start(car('bulwark', { engine }), 15);
      go(v, GAS, 0.3);
      return insides.pressure;
    };
    expect(rises('blower')).toBeGreaterThan(rises('turbo') * 1.5);
  });
});

describe('the differential', () => {
  /** One driven wheel on ice: how much push is left. */
  const split = (diff: string) => {
    const { v, insides } = start(car('norda', { diff }), 6);
    insides.wear.keep[2] = 0.15;
    go(v, GAS, 0.7);
    return v.speed - 6;
  };
  it('loses its push to a spinning wheel when open, and keeps it when welded', () => {
    expect(split('welded')).toBeGreaterThan(split('stock') * 1.25);
    expect(split('clutch')).toBeGreaterThan(split('stock') * 1.08);
  });
  it('turns both wheels alike when welded', () => {
    const apart = (diff: string) => {
      const { v, insides } = start(car('norda', { diff }), 8);
      go(v, { ...IDLE, steer: 0.7, throttle: 0.2 }, 1);
      return Math.abs(insides.spin(2) - insides.spin(3));
    };
    expect(apart('welded')).toBeLessThan(apart('stock') * 0.4);
  });
  it('steers with torque vectoring', () => {
    const turned = (diff: string) => {
      const { v } = start(car('norda', { diff }), 20);
      go(v, { ...IDLE, steer: 0.5, throttle: 0.5 }, 1.2);
      return -v.yaw;
    };
    expect(turned('vector')).toBeGreaterThan(turned('stock'));
  });
});

describe('heat', () => {
  it('climbs when the coolant is gone', () => {
    const { v, insides } = start(car('norda'), 20);
    go(v, GAS, 20);
    expect(insides.heat).toBeLessThan(105);
    insides.wear.coolant = 0;
    go(v, GAS, 25);
    expect(insides.heat).toBeGreaterThan(125);
  });
  it('makes small brakes fade and leaves carbon ones cold', () => {
    const tired = (brakes: string) => {
      const { v } = start(car('norda', { brakes }));
      for (let k = 0; k < 7; k++) {
        v.vz = 50;
        v.vx = 0;
        go(v, { ...IDLE, brake: 1 }, 3);
      }
      v.place(0, 0, 0);
      v.vz = 28;
      go(v, { ...IDLE, brake: 1 }, 1);
      return 28 - v.speed;
    };
    expect(tired('carbon')).toBeGreaterThan(tired('stock') * 1.1);
  });
});

describe('the springs', () => {
  it('lean less when stiff, and stay within their travel', () => {
    const lean = (springs: string) => {
      const { v } = start(car('norda', { springs }), 22);
      let most = 0;
      go(v, { ...IDLE, steer: 0.8, throttle: 0.4 }, 1.5, () => (most = Math.max(most, Math.abs(v.roll))));
      return most;
    };
    expect(lean('track')).toBeLessThan(lean('stock') * 0.75);
    expect(lean('stock')).toBeLessThan(0.1);
  });
  it('loosen the tail with a stiff rear bar', () => {
    const balance = (bars: string) => {
      const { v, insides } = start(car('norda', { bars }), 20);
      go(v, { ...IDLE, steer: 0.8, throttle: 0.3 }, 1);
      return insides.rear / insides.front;
    };
    expect(balance('rear')).toBeLessThan(balance('stock'));
    expect(balance('front')).toBeGreaterThan(balance('stock'));
  });
});
