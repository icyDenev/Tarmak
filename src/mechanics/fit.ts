import type { CarConfig } from '../config';
import type { Build } from '../contracts/build';

/** The car as it drives with a build. There are no parts to choose from yet, so every build is the car as it came. */
export function fit(car: CarConfig, _build: Build): CarConfig {
  return car;
}
