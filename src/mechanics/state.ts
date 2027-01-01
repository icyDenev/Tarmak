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

/** Moved with the metal it is bolted to. */
const place = (to: THREE.Vector3, at: THREE.Vector3, d: CarDamage) => d.crumple.moved(at, to);

/** Bring `out` up to date: how each part is, and where it is now. */
export function readMech(out: MechState, d: CarDamage, v: Vehicle): MechState {
  const { radiator, engine, gearbox, battery } = out.parts;
  const spots = d.insides?.anatomy;
  radiator.health = d.radiator;
  radiator.heat = engine.heat = d.heat;
  engine.health = d.engine;
  engine.speed = (v.rpm * Math.PI) / 30;
  gearbox.health = d.gearbox;
  battery.health = d.battery;
  if (spots) {
    place(radiator.at, spots.radiator, d);
    place(engine.at, spots.engine, d);
    place(gearbox.at, spots.gearbox, d);
    place(battery.at, spots.battery, d);
  } else {
    // A car without worked-out parts steams from under its bonnet.
    radiator.at.set(0, v.bonnet, v.hl - 0.55);
    engine.at.copy(radiator.at);
    gearbox.at.set(0, 0.5, v.hl - 0.7);
    battery.at.set(0.45, 0.7, v.hl - 0.55);
  }
  for (let i = 0; i < 4; i++) {
    const w = d.wheels[i], to = out.parts[WHEELS[i]];
    to.health = w.gone || w.broken ? 0 : 1 - Math.min(1, w.hurt / 0.17);
    to.speed = w.gone ? 0 : v.insides ? v.insides.spin(i) : null;
    if (spots) place(to.at, d.model.hubs[i], d);
    else to.at.copy(d.model.hubs[i]);
  }
  out.coolant = d.coolant;
  return out;
}
