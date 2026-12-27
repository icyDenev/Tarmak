import type { Body } from '../world/collision';
import { clamp } from '../util';

/** How far each side of a car is pushed in, 0..1: front, rear, left, right. */
export type Bruises = [number, number, number, number];
export const unhurt = (): Bruises => [0, 0, 0, 0];

/** Dent the side of a car that was struck at a world point. Traffic and police bend by this alone. */
export function bruise(b: Bruises, car: Body, x: number, z: number, speed: number) {
  if (speed < 2.5) return;
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  const dx = x - car.x, dz = z - car.z;
  const along = (dx * s + dz * c) / car.hl;
  const across = (dx * c - dz * s) / car.hw;
  const side = Math.abs(along) > Math.abs(across) * 0.92 ? (along > 0 ? 0 : 1) : across > 0 ? 2 : 3;
  b[side] = clamp(b[side] + (speed - 1.5) / (side < 2 ? 20 : 26), 0, 1);
}
