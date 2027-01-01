import * as THREE from 'three';
import type { MechPart, MechState } from '../contracts/mech';
import type { CarDamage } from '../vehicles/damage';
import type { Vehicle } from '../vehicles/physics';

const WHEELS: MechPart[] = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];
const part = () => ({ health: 1, heat: null, speed: null, at: new THREE.Vector3() });

export const emptyMech = (): MechState => ({
  parts: { radiator: part(), engine: part(), gearbox: part(), battery: part(), wheelFL: part(), wheelFR: part(), wheelRL: part(), wheelRR: part() },
  coolant: 1,
});

/**
 * Bring `out` up to date. This stands in until the parts have bodies of their own: they sit where the damage rules
 * look for them, and the radiator and the engine where the steam comes out from under the bonnet.
 */
export function readMech(out: MechState, d: CarDamage, v: Vehicle): MechState {
  const { radiator, engine, gearbox, battery } = out.parts;
  radiator.health = d.radiator;
  radiator.heat = engine.heat = d.heat;
  radiator.at.set(0, v.bonnet, v.hl - 0.55);
  engine.health = d.engine;
  engine.speed = (v.rpm * Math.PI) / 30;
  engine.at.copy(radiator.at);
  gearbox.health = d.gearbox;
  gearbox.at.set(0, 0.5, v.hl - 0.7);
  battery.health = d.battery;
  battery.at.set(0.45, 0.7, v.hl - 0.55);
  WHEELS.forEach((id, i) => {
    const w = d.wheels[i], to = out.parts[id];
    to.health = w.gone || w.broken ? 0 : 1 - Math.min(1, w.hurt / 0.17);
    to.at.copy(d.model.hubs[i]);
  });
  out.coolant = d.coolant;
  return out;
}
