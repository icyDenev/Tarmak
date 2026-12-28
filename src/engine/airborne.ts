/**
 * How drops, flakes and grains move through air. Everything here is plain physics in SI units, kept apart
 * from the drawing so that it can be tested against measured fall speeds.
 */
export const GRAVITY = 9.81;
const AIR = 1.2;
const VISCOSITY = 1.8e-5;
const SURFACE_TENSION = 0.072;

/**
 * How quickly the air takes hold of a grain, 1/s: Stokes drag with Schiller and Naumann's correction for
 * faster flow, up to the constant drag of a blunt body. `slip` is the speed through the air.
 */
export function dragRate(diameter: number, density: number, slip: number) {
  const re = (AIR * slip * diameter) / VISCOSITY;
  const stokes = (18 * VISCOSITY) / (density * diameter * diameter);
  return stokes * Math.max(1 + 0.15 * re ** 0.687, (0.44 * re) / 24);
}

/** Steady fall speed in still air. */
export function fallSpeed(diameter: number, density: number) {
  let v = 1;
  for (let i = 0; i < 40; i++) v = 0.5 * (v + GRAVITY / dragRate(diameter, density, v));
  return v;
}

/** Largest drop that survives moving through air at this speed: beyond a Weber number of 12 it is torn apart. */
export const largestDrop = (speed: number) => Math.min(0.006, (12 * SURFACE_TENSION) / (AIR * Math.max(1, speed) ** 2));

/** Velocity of tread leaving the ground at angle `a` past the contact, for a tyre whose surface runs at `surface` while the car does `speed`. */
export const treadThrow = (speed: number, surface: number, a: number) => ({ along: speed - surface * Math.cos(a), up: surface * Math.sin(a) });

/** A car as the air around it sees it. */
export interface Blunt { x: number; z: number; yaw: number; vx: number; vz: number; speed: number; hl: number; hw: number; ground: number }

const wind = { x: 0, y: 0, z: 0, stir: 0 };
/** Air dragged along behind a car. It fades and widens with distance; the flow rolls outwards and up at the sides. The result is shared. */
export function wake(c: Blunt, x: number, y: number, z: number) {
  wind.x = wind.y = wind.z = wind.stir = 0;
  if (c.speed < 2) return wind;
  const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
  const dx = x - c.x, dz = z - c.z;
  const back = -(dx * s + dz * k) - c.hl;
  if (back < -2 * c.hl || back > 16) return wind;
  const left = dx * k - dz * s, high = y - c.ground;
  const w = c.hw * 0.95 + 0.11 * Math.max(0, back);
  const h = 1.1 + 0.07 * Math.max(0, back);
  const core = Math.exp(-((left / w) ** 2) * 1.4 - (Math.max(0, high - 0.4) / h) ** 2);
  // Beside the car the air is only brushed along; right behind it, it is almost carried.
  const hold = back < 0 ? 0.22 : 0.62 / (1 + 0.3 * back);
  wind.x = c.vx * hold * core;
  wind.z = c.vz * hold * core;
  const roll = c.speed * core * (back < 0 ? 0.03 : 0.1 * Math.exp(-back / 5));
  wind.y = roll * (0.5 + Math.min(1, Math.abs(left) / w));
  const out = Math.sign(left) * roll * 0.5;
  wind.x += k * out;
  wind.z -= s * out;
  wind.stir = c.speed * core * (back < 0 ? 0.06 : 0.16 / (1 + 0.15 * back));
  return wind;
}
