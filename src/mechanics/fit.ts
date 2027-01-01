import type { CarConfig } from '../config';
import type { Build } from '../contracts/build';
import { measure, measureStock } from './bench';
import { type FittedCar, fitParts, fittedOf } from './fitting';

/** The car as it drives with a build. The top speed is the one it reaches on the test track; the pull is measured too, and given on the scale of the car's own figure. */
export function fit(car: CarConfig, build: Build): FittedCar {
  const fitted = fittedOf(car, fitParts(car, build)), now = measure(fitted), was = measureStock(car);
  return { ...fitted, topKmh: Math.round(now.top), accel: car.accel * (was.sprint / now.sprint) };
}
