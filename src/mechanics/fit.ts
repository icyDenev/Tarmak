import type { CarConfig } from '../config';
import type { Build } from '../contracts/build';
import { measure, measureStock } from './bench';
import { type FittedCar, fitParts, fittedOf } from './fitting';

/** The car as it drives with a build. Speed and pull are measured and given on the scale of the car's own figures. */
export function fit(car: CarConfig, build: Build): FittedCar {
  const fitted = fittedOf(car, fitParts(car, build)), now = measure(fitted), was = measureStock(car);
  return { ...fitted, topKmh: Math.round(car.topKmh * (now.top / was.top)), accel: car.accel * (was.sprint / now.sprint) };
}
