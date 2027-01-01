import type { CarConfig } from '../config';
import type { Session } from '../gameplay/session';
import type { CarDamage } from '../vehicles/damage';
import type { Vehicle } from '../vehicles/physics';
import { anatomyOf } from './anatomy';
import { Drivetrain } from './drivetrain';
import type { FittedCar } from './fitting';

/** The engine, gearbox, axles, brakes and springs in the player's car, and what damage does to them. */
export class Mounted {
  private version: number;

  constructor(readonly drive: Drivetrain, private readonly damage: CarDamage) {
    this.version = damage.version;
  }

  /** Tell each side what has become of the other. Once a frame is enough: nothing here changes faster. */
  sync() {
    const { damage: d, drive } = this, { wear } = drive;
    if (this.version !== d.version) {
      this.version = d.version;
      drive.ready();
    }
    wear.power = d.output;
    wear.cooling = d.radiator;
    wear.coolant = d.coolant;
    for (let i = 0; i < 4; i++) wear.keep[i] = d.wheels[i].gone ? 0 : d.wheels[i].broken ? 0.12 : 1;
  }
}

/** Put the mechanics of `car` into the car that is driven. Null for a car that has none. */
export function mount({ player, damage, soft }: Pick<Session, 'player' | 'damage' | 'soft'>, car: CarConfig | FittedCar): Mounted | null {
  if (!('mech' in car)) return null;
  const drive = new Drivetrain(soft.body.code, car);
  (player as Vehicle).insides = drive;
  const { layout, sturdy, guarded } = car.mech;
  damage.insides = { anatomy: anatomyOf(layout, damage.model.hubs, damage.hl), sturdy, guarded, get heat() { return drive.heat; } };
  const mounted = new Mounted(drive, damage);
  mounted.sync();
  player.handicap = damage.handling();
  return mounted;
}
