import type { CarConfig } from '../config';
import { compiled, type Compiled } from '../vehicles/compiled';
import { type DriveInput, STEP, Vehicle } from '../vehicles/physics';
import { Drivetrain } from './drivetrain';
import { type FittedCar, fittedOf, holds, partsOf } from './fitting';

/** What a car does on the test track, driven by the same code as in the game. */
export interface Measured {
  /** Seconds from a standstill to 100 km/h, and the speed it tops out at in km/h. */
  sprint: number;
  top: number;
  /** Seconds from 80 to 160 km/h, where the engine counts for more than the tyres. */
  pull: number;
  /** Metres to stop from 100 km/h with cold brakes, and after six hard stops in a row. */
  stop: number;
  tired: number;
  /** °C after a long run at full throttle. */
  heat: number;
  /** Cornering in g: dry, wet, in snow and on grass. */
  dry: number;
  wet: number;
  snow: number;
  rough: number;
  /** How far the knocks of a crash have to push a wheel before it breaks, compared with the car as it came. */
  tough: number;
  /** Newton-metres of engine that the drive shafts can take. */
  shafts: number;
}

const IDLE: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false };
const GAS: DriveInput = { ...IDLE, throttle: 1 }, BRAKE: DriveInput = { ...IDLE, brake: 1 };
let code: Compiled | null = null;

/** The car on flat ground, without anything to run into. */
export function onTrack(car: FittedCar) {
  const v = new Vehicle({ ...car, wheelbase: car.body.wheelbase, length: car.body.length, width: car.body.width });
  const insides = (v.insides = new Drivetrain((code ??= compiled()), car));
  return { v, insides };
}
function cornering(car: FittedCar, road: number, ground: { grip: number; loose: number }) {
  const { v, insides } = onTrack(car);
  Object.assign(v, { road });
  Object.assign(v.ground, ground);
  v.vz = 20;
  // Hold the speed and ask for more than the tyres can give.
  let held = 0, steps = 0;
  for (let t = 0; t < 2.4; t += STEP) {
    v.step({ ...IDLE, throttle: v.forwardSpeed < 20 ? 0.5 : 0.05, steer: Math.min(1, t * 2) }, STEP);
    if (t < 1) continue;
    held += Math.min(insides.front, insides.rear);
    steps++;
  }
  return car.grip * insides.grip(v) * (held / steps);
}

const cache = new Map<string, Measured>();
/** Takes about ten milliseconds the first time. */
export function measure(car: FittedCar): Measured {
  const key = car.id + JSON.stringify(car.mech.knobs);
  const known = cache.get(key);
  if (known) return known;
  const { v, insides } = onTrack(car);
  let sprint = 30, from = 0, pull = 30, t = 0, before = -1;
  for (; t < 90; t += STEP) {
    v.step(GAS, STEP);
    v.x = v.z = 0;
    if (sprint === 30 && v.speedKmh >= 100) sprint = t;
    if (!from && v.speedKmh >= 80) from = t;
    if (pull === 30 && v.speedKmh >= 160) pull = t - from;
    // Topped out once it gains less than a tenth of a km/h in two seconds.
    if (Math.round(t / STEP) % 240 === 0) {
      if (v.speedKmh - before < 0.05) break;
      before = v.speedKmh;
    }
  }
  const top = v.speedKmh;
  for (let u = 0; u < 25; u += STEP) v.step(GAS, STEP);
  const heat = insides.heat;
  const halt = () => {
    let far = 0;
    v.vx = 0;
    v.vz = 100 / 3.6;
    v.yaw = v.yawRate = 0;
    for (let u = 0; u < 12 && v.speed > 0.1; u += STEP) {
      v.step(BRAKE, STEP);
      far += v.speed * STEP;
    }
    return far;
  };
  insides.ready();
  const stop = halt();
  let tired = stop;
  for (let k = 0; k < 6; k++) {
    v.vz = top / 3.6 * 0.8;
    for (let u = 0; u < 12 && v.speed > 8; u += STEP) v.step(BRAKE, STEP);
  }
  tired = halt();
  const flat = { grip: 1, loose: 0 };
  const out: Measured = {
    sprint, top, pull, stop, tired, heat, dry: cornering(car, 1, flat), wet: cornering(car, 0.8, flat), snow: cornering(car, 0.45, flat), rough: cornering(car, 1, { grip: 0.6, loose: 1 }),
    shafts: holds(car.mech.layout, car.mech.knobs, 'shafts'),
    tough: car.mech.sturdy * (car.mech.guarded ? 1.1 : 1),
  };
  if (cache.size > 400) cache.clear();
  cache.set(key, out);
  return out;
}
export const measureStock = (car: CarConfig) => measure(fittedOf(car, partsOf({})));
