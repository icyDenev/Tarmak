import { clamp, smoothstep } from '../util';
import type { Vehicle } from './physics';

/** Warmth of the air and road, °C. */
const COLD = 20;
/** Rubber starts to smoke at the first temperature and gives all it can at the second. */
const SMOKES = 180, BURNS = 380;
/** How fast sliding warms the skin of the tread, °C per metre slid, and how long it takes to cool, seconds. */
const RUBBING = 85, COOLING = 1.2;
/** Smoke per metre slid, as the area it would hide, m². */
const SMOKE = 0.9;

/** Speed at which each tyre slides over the road, m/s: front left, front right, rear left, rear right. */
export function slides(v: Pick<Vehicle, 'skid' | 'slip' | 'speed' | 'forwardSpeed' | 'handbrake' | 'braking' | 'throttle'>): [number, number, number, number] {
  if (v.skid < 0.15) return [0, 0, 0, 0];
  // The driving model has no wheel speeds of its own; `skid` tells how much of the engine's push or the brakes' pull is lost.
  const locked = v.handbrake && v.speed > 1;
  const spin = locked ? Math.abs(v.forwardSpeed) : v.braking ? 0.3 * Math.abs(v.forwardSpeed) * v.skid : v.throttle * v.skid * 14;
  const rear = Math.min(18, Math.hypot(v.slip, spin));
  const front = Math.min(18, Math.hypot(v.slip * 0.4, v.braking && !locked ? 0.45 * Math.abs(v.forwardSpeed) * v.skid : 0));
  return [front, front, rear, rear];
}

/** The skin of one car's tyres: it warms while they slide, and smokes once it is hot. */
export class TyreHeat {
  /** °C, in the order of `slides`. */
  readonly skin = [COLD, COLD, COLD, COLD];
  /** Smoke given off now, in m² of cover a second. */
  readonly smoke = [0, 0, 0, 0];

  /** `dry` is 1 on dry asphalt and 0 where rubber finds nothing to rub on. */
  update(dt: number, slide: readonly number[], dry: number) {
    for (let i = 0; i < 4; i++) {
      const s = slide[i] * dry;
      const cool = Math.exp(-dt / COOLING);
      this.skin[i] = clamp(COLD + (this.skin[i] - COLD) * cool + RUBBING * s * dt, COLD, 500);
      this.smoke[i] = SMOKE * s * smoothstep(SMOKES, BURNS, this.skin[i]);
    }
  }
}

/** A tyre that gives off smoke, as the simulation of the air wants to know it. */
export interface Plume {
  /** Where it is, and where it was when the air was last worked out. */
  x: number;
  z: number;
  fromX: number;
  fromZ: number;
  /** m² of cover a second. */
  rate: number;
  /** Speed the tyre gives to the air around it, m/s. */
  push: [number, number, number];
  /** 0..1, how hot the smoke is. */
  heat: number;
}

/** What is needed of a car to know how its tyres smoke. */
type Smoker = Pick<Vehicle, 'x' | 'z' | 'yaw' | 'vx' | 'vz' | 'hl' | 'hw' | 'skid' | 'slip' | 'speed' | 'forwardSpeed' | 'handbrake' | 'braking' | 'throttle'>;

/** The four tyres of one car: how hot they are and what they give off. */
export class SmokingTyres {
  readonly heat = new TyreHeat();
  readonly plumes: Plume[] = [0, 1, 2, 3].map(() => ({ x: NaN, z: NaN, fromX: NaN, fromZ: NaN, rate: 0, push: [0, 0, 0], heat: 0 }));

  /** `axle` is the distance from the middle of the car to its axles. Wheels that are gone or off the ground give nothing. */
  update(dt: number, v: Smoker, axle: number, dry: number, rolls: (wheel: number) => boolean) {
    const slide = slides(v).map((s, i) => (rolls(i) ? s : 0));
    this.heat.update(dt, slide, dry);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    this.plumes.forEach((p, i) => {
      const front = i < 2, side = (i % 2 ? -1 : 1) * v.hw * 0.84;
      // Smoke comes out just behind the patch of rubber on the road.
      const f = (front ? axle : -axle) - 0.24 * (v.forwardSpeed < -0.5 ? -1 : 1);
      p.x = v.x + s * f + c * side;
      p.z = v.z + c * f - s * side;
      // Nothing is drawn between two places if the car was put somewhere else.
      if (!(Math.hypot(p.x - p.fromX, p.z - p.fromZ) < 8)) [p.fromX, p.fromZ] = [p.x, p.z];
      p.rate = this.heat.smoke[i];
      p.heat = (this.heat.skin[i] - COLD) / 480;
      // A spinning tyre throws its smoke backwards; one that is dragged along pulls the smoke with it.
      const spin = !front && !v.handbrake && !v.braking ? slide[i] * 0.55 : 0;
      const out = Math.sign(side) * 0.8;
      p.push[0] = v.vx * 0.3 - s * spin + c * out;
      p.push[1] = 0.6 + 0.12 * slide[i];
      p.push[2] = v.vz * 0.3 - c * spin - s * out;
    });
  }
}
