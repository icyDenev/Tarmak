import type * as THREE from 'three';
import { Breaches } from '../engine/breach';
import { Particles, TyreMarks } from '../engine/effects';
import { NO_REFLECT } from '../engine/reflection';
import { WallScars } from '../engine/scars';
import { Scrap } from '../engine/scrap';
import { Shards } from '../engine/shards';
import { Smoke } from '../engine/smoke';
import type { City } from '../world/city';
import type { LooseThings } from '../world/loose';
import { floorAt } from '../world/floor';
import { Leaves } from '../world/timber';

/** The pools of small things that fly, lie or stick. Streets and cars both draw from them, so neither owns them. */
export class Effects {
  readonly scars = new WallScars();
  readonly smoke = new Smoke();
  readonly leaves = new Leaves(floorAt);
  breaches!: Breaches;
  marks!: TyreMarks;
  particles!: Particles;
  shards!: Shards;
  scrap!: Scrap;

  open(city: City) {
    this.breaches = new Breaches(city.facade);
  }

  /** The rest. What is transparent is drawn in the order in which it was made, so this comes after the cars. */
  fill(loose: LooseThings) {
    this.marks = new TyreMarks();
    this.particles = new Particles();
    this.shards = new Shards();
    this.scrap = new Scrap(loose);
    this.smoke.points.layers.set(NO_REFLECT);
    this.particles.points.layers.set(NO_REFLECT);
    for (const o of [this.scrap.group, this.leaves.mesh, this.breaches.mesh]) o.traverse((c) => c.layers.set(NO_REFLECT));
  }

  get objects(): THREE.Object3D[] {
    return [this.scrap.group, this.smoke.points, this.leaves.mesh, this.breaches.mesh, this.shards.mesh, this.scars.mesh, this.marks.mesh, this.particles.points];
  }

  dispose() {
    for (const e of [this.marks, this.particles, this.shards, this.scars, this.breaches, this.scrap, this.smoke, this.leaves]) e.dispose();
  }
}
