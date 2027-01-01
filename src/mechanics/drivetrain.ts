import type { Compiled } from '../vehicles/compiled';
import type { DriveInput, Insides, Vehicle } from '../vehicles/physics';
import { clamp } from '../util';
import type { FittedCar } from './fitting';

/** Order of the numbers in `setup` and `now` of scripts/crash/drive.h, and how many of each there are. */
const SETUP = [
  ['mass'], ['base'], ['track'], ['tall'], ['front'], ['inertia'], ['radius'], ['rim'], ['torque', 9], ['idle'], ['limit'], ['flywheel'], ['drag'], ['boost'], ['spool'],
  ['ratio', 11], ['gears'], ['change'], ['carry'], ['efficient'], ['clutch'], ['ahead'], ['lockOn'], ['lockOff'], ['lockAlways'], ['steer'], ['radiator'], ['block'],
  ['stop', 2], ['disc', 2], ['air', 2], ['fade'], ['spring', 2], ['damper', 2], ['bar', 2], ['travel', 2], ['even'], ['wasTall'], ['mu'], ['bite'], ['assist'],
] as const;
const NOW = [
  ['throttle'], ['brake'], ['hand'], ['way'], ['steer'], ['speed'], ['turning'], ['across'], ['along'], ['grip'], ['power'], ['dead'], ['cooling'], ['coolant'], ['keep', 4], ['bump', 4],
  ['push'], ['slow'], ['turn'], ['hold', 2], ['force', 4], ['load', 4], ['travel', 4], ['spin', 4], ['engine'], ['gear'], ['shift'], ['pressure'], ['heat'], ['disc', 2], ['slip'],
  ['pitch'], ['roll'], ['heave'], ['pitching'], ['rolling'], ['heaving'],
] as const;
type Name<T extends readonly (readonly [string, number?])[]> = T[number][0];
const places = <T extends readonly (readonly [string, number?])[]>(list: T) => {
  let at = 0;
  return Object.fromEntries(list.map(([name, n = 1]) => [name, (at += n) - n])) as Record<Name<T>, number>;
};
const AT = places(SETUP), IS = places(NOW);

const G = 9.81;
const RPM = 30 / Math.PI;

/** The numbers of `setup` for a car with its parts. */
export function setupOf(car: FittedCar): Record<Name<typeof SETUP>, number | number[]> {
  const { layout: l, knobs: k, mass, limit } = car.mech, { wheelbase: base, width, wheelRadius: r } = car.body;
  const track = width * 0.84;
  const tall = l.tall + k.ride;
  // What a corner carries, and the spring that lets it swing as often as it should.
  const carries = [(car.mass * l.front) / 2, (car.mass * (1 - l.front)) / 2];
  const rate = carries.map((m) => m * (2 * Math.PI * l.bounce) ** 2);
  // The bars hold what the springs leave of the leaning, shared out so that the balance is right.
  const stiff = (car.mass * G * l.tall) / l.lean, lean = rate.map((x) => (x * track * track) / 2);
  const bars = [l.even, 1 - l.even].map((share, a) => Math.max(0, (stiff * share - lean[a]) / (track * track)));
  const held = bars.map((b, a) => lean[a] + b * track * track);
  // Rolling and the engine used to help the brakes along.
  const mu = (car.brake + 1.2 * k.dry) / G;
  const gears = car.gears, first = l.first * k.first * k.revs, last = l.last * k.last * k.revs;
  // Steps between gears get smaller towards the top.
  const tops = Array.from({ length: gears }, (_, g) => first * (last / first) ** ((g / (gears - 1)) ** 0.86));
  const stop = (mass * G * mu * 1.13 * r) / 2;
  const disc = (mass / 1500) * 9200;
  return {
    mass, base, track, tall, front: l.front, inertia: mass * (base * base * 0.27 + 0.35), radius: r, rim: 1.3 * k.rimMass * (r / 0.335) ** 2,
    torque: l.curve.map((c) => c * l.torque * k.power), idle: 850 / RPM, limit, flywheel: l.flywheel * k.flywheel, drag: l.torque * 0.16, boost: l.boost + k.boost, spool: Math.max(0.6, l.spool + k.spool),
    ratio: [(limit * r) / (first * 0.95), ...tops.map((v) => (limit * r) / v), ...Array<number>(10 - gears).fill(0)], gears, change: Math.max(0.04, 0.17 + k.change), carry: 0.12 + k.carry, efficient: 0.93,
    clutch: l.torque * (1 + l.boost) * 1.6 * k.clutch, ahead: l.ahead, lockOn: l.lockOn + k.lockOn, lockOff: l.lockOff + k.lockOff, lockAlways: 15 + k.lockAlways, steer: k.vector,
    radiator: ((l.torque * (1 + l.boost) * car.redline) / RPM) * (l.blown ? 0.0112 : 0.0092) * k.radiator, block: 62e3,
    stop: [stop * 0.68 * k.stop, stop * 0.32 * k.stop], disc: [disc * 1.25 * k.disc, disc * 0.85 * k.disc], air: [46 * k.cool, 34 * k.cool], fade: 430 + k.fade,
    spring: rate.map((x) => x * k.spring), damper: rate.map((x, a) => 0.9 * Math.sqrt(x * carries[a]) * k.damper), bar: [bars[0] * k.barF, bars[1] * k.barR], travel: [l.travel + k.travel, l.travel + k.travel],
    even: held[0] / (held[0] + held[1]), wasTall: l.tall, mu, bite: l.bite, assist: 0.1,
  };
}

/** What damage has left of the parts, 1 for all of it. */
export interface Wear {
  power: number;
  cooling: number;
  coolant: number;
  /** Grip of each wheel: a lost or folded wheel drives nothing. */
  keep: number[];
}

/** The engine, gearbox, axles, brakes and springs of the player's car. The sums are in scripts/crash/drive.h. */
export class Drivetrain implements Insides {
  readonly wear: Wear = { power: 1, cooling: 1, coolant: 1, keep: [1, 1, 1, 1] };
  /** How rough the ground is, 0..1. */
  private phase = 0;
  private readonly f: Float32Array;
  private readonly at: number;
  private along = 0;
  private lastSpeed = 0;

  constructor(private readonly code: Compiled, readonly car: FittedCar) {
    this.f = code.f;
    this.at = code.start4.now;
    const setup = setupOf(car);
    for (const [name, n = 1] of SETUP as readonly (readonly [Name<typeof SETUP>, number?])[]) {
      const v = setup[name];
      if ((typeof v === 'number' ? 1 : v.length) !== n || [v].flat().some((x) => !Number.isFinite(x))) throw new Error(`Setup ${name}`);
      this.f.set([v].flat(), code.start4.setup + AT[name]);
    }
    this.ready();
  }

  /** As it stands after a repair. */
  ready() {
    this.code.run.ready();
    this.along = this.lastSpeed = 0;
  }

  private get(name: Name<typeof NOW>, k = 0) {
    return this.f[this.at + IS[name] + k];
  }
  private set(name: Name<typeof NOW>, v: number, k = 0) {
    this.f[this.at + IS[name] + k] = v;
  }

  /** Grip under the wheels compared with dry asphalt, with the tyres that are fitted. */
  grip(v: Vehicle) {
    const { tyre } = this.car.mech, { loose, grip } = v.ground;
    // `road` is 1 when dry, 0.8 in rain and 0.45 in snow; what lies between is a mixture.
    const wet = clamp((1 - v.road) / 0.2, 0, 1), snow = clamp((0.8 - v.road) / 0.35, 0, 1);
    const weather = (1 + (tyre.wet - 1) * wet) * (1 - snow) + tyre.snow * snow;
    return v.road * grip * (weather + (tyre.loose - weather) * loose * (1 - snow));
  }

  step(v: Vehicle, input: DriveInput, dt: number) {
    const { wear } = this, { handicap } = v;
    const way = v.reversing ? -1 : 1;
    this.along += ((v.forwardSpeed - this.lastSpeed) / dt - this.along) * Math.min(1, dt * 30);
    this.lastSpeed = v.forwardSpeed;
    this.set('throttle', handicap.dead ? 0 : v.reversing ? clamp(input.brake, 0, 1) * 0.6 : clamp(input.throttle, 0, 1));
    // The pedal also stops a car that rolls the wrong way.
    this.set('brake', v.braking || (!v.reversing && input.throttle > 0.05 && v.forwardSpeed < -0.5) ? Math.max(clamp(input.brake, 0, 1), input.throttle > 0.05 && v.forwardSpeed < -0.5 ? 1 : 0) : 0);
    this.set('hand', input.handbrake ? 1 : 0);
    this.set('way', way);
    this.set('steer', v.steerAngle);
    this.set('speed', v.forwardSpeed);
    this.set('turning', v.yawRate);
    // The tyres cannot press the car sideways harder than they hold.
    const most = v.spec.grip * this.grip(v) * G;
    this.set('across', clamp(v.yawRate * v.forwardSpeed, -most, most));
    this.set('along', clamp(this.along, -16, 14));
    this.set('grip', this.grip(v) * handicap.grip);
    this.set('power', wear.power);
    this.set('dead', handicap.dead ? 1 : 0);
    this.set('cooling', wear.cooling);
    this.set('coolant', wear.coolant);
    // Grass and sand are uneven: every wheel meets bumps of its own.
    this.phase += v.forwardSpeed * dt;
    const rough = v.ground.loose * 0.022 * Math.min(1, Math.abs(v.forwardSpeed) / 8);
    for (let i = 0; i < 4; i++) {
      this.set('keep', wear.keep[i], i);
      const p = this.phase + (i < 2 ? v.spec.wheelbase : 0), q = i & 1 ? 1.9 : 0;
      this.set('bump', rough * (Math.sin(p * 1.7 + q) + 0.6 * Math.sin(p * 3.1 + q * 2.3)), i);
    }
    this.code.run.drive(dt);
  }

  /** m/s² from the engine and from the brakes, and the twist of uneven wheels in rad/s². */
  get push() { return this.get('push'); }
  get slow() { return this.get('slow'); }
  get turn() { return this.get('turn'); }
  /** Share of the grip that the springs leave the front and the rear, compared with the car as it came. */
  get front() { return this.get('hold', 0); }
  get rear() { return this.get('hold', 1); }
  force(wheel: number) { return this.get('force', wheel); }
  get rpm() { return this.get('engine') * RPM; }
  get gear() { return this.get('gear'); }
  get shift() { return this.get('shift'); }
  get slip() { return this.get('slip'); }
  get pitch() { return this.get('pitch'); }
  get roll() { return this.get('roll'); }
  get heave() { return this.get('heave'); }
  get heat() { return this.get('heat'); }
  /** 0..1, how far a turbo or compressor is up to speed. */
  get pressure() { return this.get('pressure'); }
  load(wheel: number) { return this.get('load', wheel); }
  travel(wheel: number) { return this.get('travel', wheel); }
  /** Radians per second at which a wheel turns. */
  spin(wheel: number) { return this.get('spin', wheel); }
  /** °C of the discs, front or rear. */
  disc(axle: number) { return this.get('disc', axle); }

  /** How much more the front wheels turn. */
  get lock() { return this.car.mech.knobs.lock; }
  get air() { return this.car.mech.layout.air; }

  kick(pitch: number, roll: number) {
    this.set('pitching', this.get('pitching') + pitch);
    this.set('rolling', this.get('rolling') + roll);
  }
}
