import { clamp } from '../util';

/**
 * How loose ground and standing water act on a wheel. Units are SI throughout: metres, newtons, kilograms.
 */
const G = 9.81;
const WATER = 1000;

/** Bekker's soil constants (k in N/m^(n+2)) and the friction angle's tangent. Values after Wong, "Theory of Ground Vehicles". */
export interface Soil {
  k: number;
  n: number;
  /** Tyre grip on it, compared with dry asphalt. */
  grip: number;
  /** Deepest it can give way before something hard is reached. */
  depth: number;
}
export const SOIL = {
  drySand: { k: 1.53e6, n: 1.1, grip: 0.5, depth: 0.14 },
  wetSand: { k: 5.0e6, n: 1.0, grip: 0.62, depth: 0.14 },
  turf: { k: 9.0e6, n: 0.9, grip: 0.62, depth: 0.06 },
  wetTurf: { k: 1.55e6, n: 0.7, grip: 0.38, depth: 0.06 },
} satisfies Record<string, Soil>;

/** Pressure a road tyre puts on ground that gives way and wraps around it. */
const CONTACT = 1.0e5;

/** How far a tyre sinks: p = k z^n, solved for z. */
export const sinkage = (s: Soil, pressure = CONTACT) => Math.min(s.depth, (pressure / s.k) ** (1 / s.n));

/** Force that pressing a rut costs a wheel: the work done per metre, b k z^(n+1) / (n + 1). */
export const rutDrag = (s: Soil, z: number, tyreWidth: number) => (tyreWidth * s.k * z ** (s.n + 1)) / (s.n + 1);

/** Fresh snow (kg/m3) is squeezed until it carries the car. */
export const SNOW = { depth: 0.075, fresh: 110, packed: 480 };
export const snowRut = (depth: number) => depth * (1 - SNOW.fresh / SNOW.packed);

/** Water a tyre has to push out of its way, m3/s. */
export const displaced = (tyreWidth: number, depth: number, speed: number) => tyreWidth * depth * speed;
/** What that costs it: a share of the momentum the water is given. */
export const waterDrag = (tyreWidth: number, depth: number, speed: number) => 0.35 * WATER * displaced(tyreWidth, depth, speed) * speed;

/** Speed at which a tyre starts to float on standing water (Horne): 10.35 mph per root psi. */
export const floatSpeed = (pressurePsi = 33) => 10.35 * Math.sqrt(pressurePsi) * 0.44704;

/** Share of the wet grip left in standing water. Shallow water drains through the tread. */
export function aquaplaning(depth: number, speed: number) {
  const deep = clamp((depth - 0.003) / 0.007, 0, 1);
  const lift = clamp((speed / floatSpeed()) ** 2, 0, 1);
  return 1 - 0.8 * deep * lift;
}

export interface Wheel {
  /** Metres to the left of the centre line; decides which way the drag turns the car. */
  side: number;
  grip: number;
  /** Newtons, against the direction of travel. */
  drag: number;
}

export interface Footing {
  /** Grip compared with dry asphalt. */
  grip: number;
  /** Extra deceleration, m/s2. */
  drag: number;
  /** Turning acceleration from uneven drag, rad/s2, positive to the left. */
  tug: number;
}

/** Add up four wheels. */
export function stand(wheels: Wheel[], mass: number, length: number, width: number): Footing {
  let grip = 0, drag = 0, tug = 0;
  for (const w of wheels) {
    grip += w.grip / wheels.length;
    drag += w.drag;
    tug += w.drag * w.side;
  }
  return { grip, drag: Math.min(drag / mass, 0.6 * G), tug: (12 * tug) / (mass * (length * length + width * width)) };
}
