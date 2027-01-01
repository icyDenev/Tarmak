import * as THREE from 'three';
import { clamp } from '../util';
import { LAMPS, PARTS, ZONES, type CarModel, type PartId, type ZoneId } from './carFormat';
import { Crumple } from './crumple';
import type { Anatomy } from '../mechanics/anatomy';
import type { RigidBody } from '../world/loose';
import type { Handicap } from './physics';

export type { HitKind } from './crash';

export type PartState = 'fixed' | 'loose' | 'gone';
type HingeKind = 'up' | 'door' | 'sag' | 'hang' | 'wire';

export interface Panel {
  id: PartId;
  state: PartState;
  hurt: number;
  /** Shift of the metal, in metres, at which it comes loose, and at which it tears off. */
  loosen: number;
  tear: number;
  hinge: HingeKind;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  spin: number;
  max: number;
  body: RigidBody | null;
  /** Some points of the panel, for its size and shape once it is off. */
  cloud: Float32Array;
}

/** [loosen, tear, hinge, how far it can swing]. */
const RULES: Record<PartId, [number, number, HingeKind, number]> = {
  body: [9, 9, 'hang', 0], roof: [9, 9, 'hang', 0],
  hood: [0.16, 0.62, 'up', 0.95], hatch: [0.18, 0.66, 'up', 0.7],
  bumperF: [0.1, 0.3, 'sag', 0.24], bumperR: [0.1, 0.3, 'sag', 0.24],
  fenderFL: [0.2, 0.46, 'hang', 0.1], fenderFR: [0.2, 0.46, 'hang', 0.1], quarterL: [0.4, 9, 'hang', 0.05], quarterR: [0.4, 9, 'hang', 0.05],
  doorL: [0.15, 0.42, 'door', 1.15], doorR: [0.15, 0.42, 'door', 1.15], mirrorL: [0.04, 0.05, 'hang', 0], mirrorR: [0.04, 0.05, 'hang', 0],
  lampFL: [0.11, 0.25, 'wire', 1.2], lampFR: [0.11, 0.25, 'wire', 1.2], lampRL: [0.11, 0.25, 'wire', 1], lampRR: [0.11, 0.25, 'wire', 1],
};
/** Shift of the metal around a pane or lamp at which it cracks, and at which it falls out. Windscreens are laminated and stay in. */
const BRITTLE: Partial<Record<ZoneId, [number, number]>> = {
  windshield: [0.07, 9], winL: [0.08, 0.1], winR: [0.08, 0.1], sideL: [0.08, 0.1], sideR: [0.08, 0.1], rear: [0.08, 0.1],
  headL: [0.05, 9], headR: [0.05, 9], tailL: [0.05, 9], tailR: [0.05, 9],
};

export type Fault = 'radiator' | 'overheating' | 'engine' | 'suspension' | 'leak' | 'tyre' | 'wheel' | 'steering' | 'gearbox' | 'battery' | 'overturned';
export type DamageEvent =
  | { type: 'panel'; id: PartId }
  | { type: 'glass'; id: ZoneId; at: THREE.Vector3; out: boolean }
  | { type: 'wheel'; index: number }
  | { type: 'fault'; what: Fault };

export interface WheelState {
  /** How far the hub has been pushed out of place, in metres. */
  hurt: number;
  camber: number;
  /** Radians the wheel points away from straight ahead, positive to the right. */
  toe: number;
  /** Air in the tyre, in bar. Below `FLAT` it runs on its rim. */
  pressure: number;
  flat: boolean;
  /** The suspension has collapsed: the wheel folds under the arch and drags. */
  broken: boolean;
  gone: boolean;
  body: RigidBody | null;
}
/** Pressure of a sound tyre, below which it starts to feel soft, and at which it no longer carries the car, in bar. */
export const FULL = 2.4, SOFT = 2, FLAT = 0.6;
/** Metres a hub is knocked out of place before the rim lets air past, and before the tyre bursts. */
const LEAKS = 0.05, BURSTS = 0.1;
/** 0 for a tyre with enough air, 1 for a flat one. */
export const softness = (w: WheelState) => clamp((SOFT - w.pressure) / (SOFT - FLAT), 0, 1);
const whole = (): WheelState => ({ hurt: 0, camber: 0, toe: 0, pressure: FULL, flat: false, broken: false, gone: false, body: null });

const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();

/** What sits under the skin of a car whose mechanics are worked out, and how well it is protected. */
export interface UnderTheSkin {
  anatomy: Anatomy;
  /** How much further a wheel can be knocked than on the car as it came. */
  sturdy: number;
  /** Has a plate under its nose. */
  guarded: boolean;
  /** °C of the engine, as its work and its cooling have made it. */
  readonly heat: number;
}

/** What a run has done to a car: folded metal, broken panes, loose and lost panels, and what fails underneath. */
export class CarDamage {
  readonly crumple: Crumple;
  readonly panels: Panel[];
  /** 0 whole, 1 cracked or dead, 2 gone. */
  readonly zones = new Float32Array(ZONES.length);
  readonly cracks = ZONES.map(() => new THREE.Vector3());
  readonly wheels: WheelState[] = [0, 1, 2, 3].map(whole);
  readonly events: DamageEvent[] = [];
  /** Health of what sits in the engine bay, 1 to 0. */
  engine = 1;
  radiator = 1;
  gearbox = 1;
  battery = 1;
  /** Share of the coolant that is left, and its temperature in °C. */
  coolant = 1;
  heat = 88;
  /** Bumped by a repair, so that views know to start again from the clean car. */
  version = 0;
  /** Null for a car that only has the rules below: then the engine is taken to be in the nose. */
  insides: UnderTheSkin | null = null;
  private rack = 0;
  private known = new Set<Fault>();
  private luck: number[];
  private zoneLuck: number[];
  private near: THREE.Vector3[];

  constructor(readonly model: CarModel, readonly hl: number, readonly hw: number, private rng: () => number = Math.random) {
    this.crumple = new Crumple(model, hl, hw);
    // No two welds are the same.
    this.luck = PARTS.map(() => 0.8 + rng() * 0.5);
    this.zoneLuck = ZONES.map(() => 0.8 + rng() * 0.6);
    const clouds = this.clouds();
    this.panels = PARTS.map((id, i): Panel => {
      const { center: c, half: h } = model.parts[i];
      const [loosen, tear, hinge, max] = RULES[id];
      const left = c.x >= 0 ? 1 : -1;
      // Bonnets are hinged at the windscreen, boots at the rear window, doors and wings at their front or rear edge.
      const pivot = hinge === 'up' ? new THREE.Vector3(0, c.y + h.y, id === 'hood' ? c.z - h.z : c.z + h.z)
        : hinge === 'door' ? new THREE.Vector3(c.x + left * h.x, c.y, c.z + h.z)
          : hinge === 'wire' ? new THREE.Vector3(c.x, c.y + h.y * 0.8, c.z - Math.sign(c.z) * h.z * 0.7)
          : hinge === 'hang' ? new THREE.Vector3(c.x, c.y + h.y * 0.6, c.z - h.z)
            : new THREE.Vector3(c.x - h.x * 0.9, c.y + h.y * 0.5, c.z);
      const axis = hinge === 'up' ? new THREE.Vector3(id === 'hood' ? -1 : 1, 0, 0) : hinge === 'door' ? new THREE.Vector3(0, left, 0)
        : hinge === 'wire' ? new THREE.Vector3(Math.sign(c.z), 0, 0) : hinge === 'hang' ? new THREE.Vector3(0.6, left, 0).normalize() : new THREE.Vector3(0, 0, -1);
      return { id, state: 'fixed', hurt: 0, loosen, tear, hinge, pivot, axis, angle: 0, spin: 0, max, body: null, cloud: clouds[i] };
    });
    this.near = ZONES.map((_, i) => model.zones[i].center.clone());
  }

  /** Up to 90 vertices of every panel. */
  private clouds() {
    const pos = this.model.body.getAttribute('position'), info = this.model.body.getAttribute('aInfo');
    const count = PARTS.map(() => 0);
    for (let i = 0; i < pos.count; i++) count[info.getX(i)]++;
    const step = count.map((n) => Math.max(1, Math.floor(n / 90)));
    const out: number[][] = PARTS.map(() => []);
    const seen = PARTS.map(() => 0);
    for (let i = 0; i < pos.count; i++) {
      const p = info.getX(i);
      if (seen[p]++ % step[p] === 0) out[p].push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    // A part made of nothing but glass still needs a shape once it lies on the road.
    out.forEach((o, p) => {
      const { center: c, half: h } = this.model.parts[p];
      if (!o.length && h.x) for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) o.push(c.x + h.x * x, c.y + h.y * y, c.z + h.z * z);
    });
    return out.map((o) => new Float32Array(o));
  }

  /** Shape of a panel as it is now: middle, half size and points around the middle. */
  shape(i: number) {
    const { cloud } = this.panels[i];
    const pts = new Float32Array(cloud.length);
    const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9);
    for (let k = 0; k < cloud.length; k += 3) {
      this.crumple.moved(a.set(cloud[k], cloud[k + 1], cloud[k + 2]), v);
      pts.set([v.x, v.y, v.z], k);
      lo.min(v);
      hi.max(v);
    }
    const center = lo.clone().add(hi).multiplyScalar(0.5);
    for (let k = 0; k < pts.length; k += 3) {
      pts[k] -= center.x;
      pts[k + 1] -= center.y;
      pts[k + 2] -= center.z;
    }
    return { center, half: hi.sub(lo).multiplyScalar(0.5), points: pts };
  }

  /**
   * Work out what fails once the bodywork has moved. `jerk` is the speed the car lost in this step in m/s,
   * `strength` the closing speed at the contact.
   */
  assess(strength: number, jerk: number) {
    this.shake += jerk;
    if (!this.crumple.touched) return;
    const { crumple, model } = this;
    this.panels.forEach((p, i) => {
      if (p.state === 'gone' || !model.parts[i].half.x) return;
      const { center: c, half: h } = model.parts[i];
      let most = 0;
      for (let k = 0; k < 8; k++) {
        crumple.sample(c.x + (k > 5 ? 0 : h.x * (k % 2 ? 0.7 : -0.7)), c.y + (k === 4 || k === 5 ? h.y * 0.6 : 0), c.z + h.z * (k > 5 ? 0.8 - (k - 6) * 1.6 : k % 4 < 2 ? 0.8 : -0.8), v);
        most = Math.max(most, v.length());
      }
      p.hurt = Math.max(p.hurt, most);
      if (p.hurt > p.tear * this.luck[i]) this.tear(p);
      else if (p.hurt > p.loosen * this.luck[i] && p.state === 'fixed') {
        p.state = 'loose';
        this.unplug(p.id);
        p.spin = p.hinge === 'up' ? 1.2 + strength * 0.14 : p.hinge === 'door' ? 1 + strength * 0.06 : 0.8;
      }
    });
    ZONES.forEach((id, i) => {
      const rule = BRITTLE[id];
      const z = model.zones[i];
      if (!rule || this.zones[i] > 1 || !z.half.x) return;
      crumple.sample(this.near[i].x, this.near[i].y, this.near[i].z, v);
      const lamp = id.startsWith('head') || id.startsWith('tail');
      // The whole shell rings, so glass breaks further from the blow than metal bends.
      const most = v.length() + (lamp ? 0 : Math.max(0, this.shake - 6) * 0.0075);
      const was = this.zones[i];
      const k = this.zoneLuck[i];
      this.zones[i] = Math.max(was, most > rule[1] * k ? 2 : most > rule[0] * k ? 1 : 0);
      if (this.zones[i] === was) return;
      if (was === 0) this.cracks[i].set(z.center.x + z.half.x * (this.rng() - 0.5), z.center.y - z.half.y * 0.3 * this.rng(), z.center.z);
      this.events.push({ type: 'glass', id, at: z.center.clone(), out: this.zones[i] > 1 });
    });
    this.running();
    this.engineBay();
  }
  /** Speed lost in the current crash. */
  private shake = 0;

  /** Hubs move with the metal they are bolted to. */
  private running() {
    this.model.hubs.forEach((h, i) => {
      const w = this.wheels[i];
      if (w.gone) return;
      const side = h.x > 0 ? 1 : -1, front = i < 2;
      this.crumple.sample(h.x, h.y, h.z, v);
      this.crumple.sample(h.x + side * 0.12, h.y, h.z + 0.3, a);
      this.crumple.sample(h.x + side * 0.12, h.y, h.z - 0.3, b);
      const hurt = Math.max(v.length(), (a.length() + b.length()) * 0.42) / (this.insides?.sturdy ?? 1);
      if (hurt <= w.hurt + 0.004) return;
      w.hurt = hurt;
      // Pushed in at the front edge the wheel toes in; pushed in at the rear edge it splays.
      w.toe = clamp((a.x - b.x) * -1.6 + (w.toe || (this.rng() - 0.5) * hurt * 0.5), -0.6, 0.6);
      w.camber = clamp((hurt - 0.05) * 1.1, 0, 0.32) * side;
      if (hurt > BURSTS) this.fail('tyre');
      else if (hurt > LEAKS) this.fail('leak');
      if (hurt > 0.17 && !w.broken) {
        w.broken = true;
        w.camber = side * (0.4 + this.rng() * 0.25);
        w.toe += (this.rng() - 0.5) * 0.8;
        if (front) this.rack += (this.rng() - 0.5) * 0.3;
        this.fail('suspension');
      }
      if (hurt > 0.3 * this.luck[i]) this.lose(i);
      if (front && hurt > 0.05) {
        this.rack = clamp(this.rack + (v.x * 0.5 + (this.rng() - 0.5) * hurt * 0.3), -0.35, 0.35);
        if (hurt > 0.12) this.fail('steering');
      }
    });
  }

  lose(i: number) {
    const w = this.wheels[i];
    if (w.gone) return;
    w.gone = w.flat = w.broken = true;
    w.pressure = 0;
    this.events.push({ type: 'wheel', index: i });
    this.fail('wheel');
  }

  /** Radiator, battery, engine and gearbox, from front to back. */
  private engineBay() {
    const { hl, crumple } = this;
    let push = 0;
    for (const x of [-0.45, 0, 0.45]) {
      crumple.sample(x, 0.5, hl - 0.35, v);
      push = Math.max(push, -v.z);
    }
    if (push > 0.13) {
      const left = clamp(1 - (push - 0.13) / 0.16, 0, 1);
      if (left < this.radiator) {
        this.radiator = left;
        this.fail('radiator');
      }
    }
    crumple.sample(0.45, 0.7, hl - 0.55, a);
    if (a.length() > 0.38) {
      this.battery = 0;
      this.fail('battery');
    }
    // An engine behind the seats is safe in a head-on crash, and the first to suffer when something runs into the tail.
    const behind = this.insides?.anatomy.layout.engine === 'mid';
    crumple.sample(0, 0.5, behind ? 0.5 - hl : hl - 0.7, b);
    const deep = behind ? b.z : -b.z;
    // A blow that stops the car dead from town speed trips the fuel cut-off or tears the mounts.
    if (deep > 0.1) this.engine = Math.min(this.engine, clamp(1 - (deep - 0.1) / 0.24, 0, 1));
    if (this.shake > 19.5) this.engine = 0;
    if (deep > 0.26) {
      this.gearbox = Math.min(this.gearbox, 0.4);
      this.fail('gearbox');
    }
    if (this.insides?.anatomy.diffR && !behind) {
      // The rear axle takes the blow that the gearbox takes in front.
      const { x, y, z } = this.insides.anatomy.diffR;
      crumple.sample(x, y, z, b);
      if (b.z > 0.26) {
        this.gearbox = Math.min(this.gearbox, 0.55);
        this.fail('gearbox');
      }
    }
    if (this.engine < 0.12) this.stall();
  }

  /** Something scraped along the underside. */
  scrape(speed: number, mass: number) {
    if (this.insides?.guarded || speed * mass < 260 || this.radiator < 0.2) return;
    this.radiator = Math.min(this.radiator, 0.75);
    this.fail('radiator');
  }

  private stall() {
    this.engine = 0;
    this.fail('engine');
  }
  /** The car lies on its side or roof, or no longer does. */
  capsize(on: boolean) {
    if (on) this.fail('overturned');
    else this.known.delete('overturned');
  }
  private fail(what: Fault) {
    if (this.known.has(what)) return;
    this.known.add(what);
    this.events.push({ type: 'fault', what });
  }

  /** A lamp that has left its mount goes dark. */
  private unplug(id: PartId) {
    for (const z of Object.keys(LAMPS) as (keyof typeof LAMPS)[]) if (LAMPS[z] === id) this.zones[ZONES.indexOf(z)] = Math.max(1, this.zones[ZONES.indexOf(z)]);
  }

  private tear(p: Panel) {
    p.state = 'gone';
    this.unplug(p.id);
    this.crumple.freeze(PARTS.indexOf(p.id));
    this.events.push({ type: 'panel', id: p.id });
    // Whatever hangs on the panel goes with it.
    if (p.id === 'doorL' || p.id === 'doorR') {
      const m = this.panels[PARTS.indexOf(p.id === 'doorL' ? 'mirrorL' : 'mirrorR')];
      if (m.state !== 'gone') this.tear(m);
    }
  }

  /** Heat, leaks and wear. `load` is how hard the engine works, 0..1. Returns true when something changed for the driver. */
  run(dt: number, load: number, speed: number): boolean {
    this.shake *= Math.exp(-dt * 4);
    let changed = false;
    // A holed radiator empties itself whether the engine runs or not.
    if (this.radiator < 1) this.coolant = Math.max(0, this.coolant - (dt * (1.05 - this.radiator)) / 22);
    if (this.insides) this.heat = this.insides.heat;
    if (this.engine > 0) {
      const cooling = this.coolant * this.radiator * (0.4 + Math.min(1, speed / 20) * 0.6);
      const want = 88 + Math.max(0, 0.55 - cooling) * (70 + load * 90);
      if (!this.insides) this.heat += clamp(want - this.heat, -3 * dt, (1.2 + load * 3.2) * dt);
      if (this.heat > 118) this.fail('overheating');
      if (this.heat > 128) {
        const before = this.engine;
        this.engine -= dt * 0.03 * (0.4 + load);
        if (Math.floor(before * 20) !== Math.floor(this.engine * 20)) changed = true;
        if (this.engine < 0.12) {
          this.stall();
          changed = true;
        }
      }
    }
    for (const w of this.wheels) {
      if (w.hurt <= LEAKS || w.pressure <= 0) continue;
      const before = w.pressure;
      // A burst tyre is empty in a second; a bent rim takes from one to several minutes.
      w.pressure = w.hurt > BURSTS ? (w.pressure < 0.02 ? 0 : w.pressure * Math.exp(-dt * 4)) : Math.max(0, w.pressure - dt * (0.004 + (w.hurt - LEAKS) * 0.5));
      w.flat ||= w.pressure < FLAT;
      if (Math.floor(before * 10) !== Math.floor(w.pressure * 10)) changed = true;
    }
    // A wheel that hangs by a thread comes off after a while at speed.
    this.wheels.forEach((w, i) => {
      if (w.broken && !w.gone && speed > 9) {
        w.hurt += dt * speed * 0.0012;
        if (w.hurt > 0.42) {
          this.lose(i);
          changed = true;
        }
      }
    });
    return changed;
  }

  /** Swing loose panels. `along` and `across` are the car's accelerations in m/s², across positive to its left. */
  update(dt: number, speed: number, along: number, across: number) {
    for (const p of this.panels) {
      if (p.state !== 'loose' || !p.max) continue;
      let push: number;
      if (p.hinge === 'up') {
        // Wind lifts a bonnet from its front edge and presses a boot lid shut.
        const wind = p.id === 'hood' ? speed * speed * 0.012 : speed * speed * -0.004;
        push = wind + Math.sin(p.angle * 40 + speed) * Math.min(3, speed * 0.1) - 7 * Math.cos(p.angle) - along * 0.4;
        if (p.id === 'hood' && speed > 34 && p.angle > 0.8) this.tear(p);
      } else if (p.hinge === 'door') push = -across * (p.id === 'doorL' ? 1 : -1) * 0.9 + along * 0.8 - speed * 0.35 * p.angle;
      else if (p.hinge === 'wire') push = 24 * Math.cos(p.angle) - along * 0.8 * Math.sin(p.angle) + Math.sin(speed * 2 + p.angle * 30) * Math.min(5, speed * 0.3);
      else {
        push = (p.max * 0.8 - p.angle) * 60 + Math.sin(speed * 3 + p.angle * 90) * Math.min(6, speed * 0.3);
        // A bumper that drags on the road is worn off its last clips.
        if (p.hinge === 'sag') {
          p.hurt += dt * speed * 0.0006;
          if (p.hurt > p.tear * this.luck[PARTS.indexOf(p.id)]) {
            this.tear(p);
            continue;
          }
        }
      }
      p.spin += push * dt;
      p.spin *= 1 - Math.min(0.5, 1.6 * dt);
      p.angle += p.spin * dt;
      // A bent panel no longer shuts.
      const lo = p.hinge === 'up' ? 0.05 + p.hurt * 0.4 : p.hinge === 'door' ? 0.03 + p.hurt * 0.3 : 0;
      if (p.angle < lo || p.angle > p.max) {
        p.angle = clamp(p.angle, lo, p.max);
        p.spin *= -0.25;
      }
    }
  }

  /** Share of its power that the engine still brings to the axles. */
  get output() {
    const engine = this.engine <= 0 ? 0 : 0.25 + 0.75 * this.engine;
    return engine * (this.heat > 118 ? 0.65 : 1) * (0.5 + 0.5 * this.gearbox);
  }

  handling(): Handicap {
    let pull = this.rack, drag = 0, grip = 1, lock = 1, driven = 1;
    this.wheels.forEach((w, i) => {
      const side = i % 2 ? 1 : -1;
      const d = w.gone ? 1.9 : w.broken ? 1.5 : Math.max(softness(w) * 0.45, w.flat ? 0 : Math.abs(w.toe) * 1.5);
      drag += d;
      // A corner that drags turns the car towards itself.
      pull += side * d * 0.09 + (i < 2 && !w.gone ? w.toe * 0.45 : 0);
      grip -= w.gone ? 0.17 : w.broken ? 0.14 : softness(w) * 0.08;
      if (i < 2) lock -= w.gone || w.broken ? 0.32 : softness(w) * 0.1;
      // An open differential spins the wheel that carries nothing. Differentials that are worked out do so by themselves.
      if (!this.insides && i > 1 && (w.gone || w.broken)) driven *= 0.45;
    });
    return { pull: clamp(pull, -0.6, 0.6), power: this.output * driven, drag, grip, lock, dead: this.engine <= 0 };
  }

  /** How badly the steering is bent, 0 straight to 1. */
  get bent() {
    return Math.min(1, Math.max(Math.abs(this.rack) / 0.35, this.known.has('steering') ? 0.5 : 0));
  }

  /** How far each corner of the car has sunk, in metres. */
  sunk(i: number) {
    const w = this.wheels[i];
    return w.gone ? 0.13 : w.broken ? 0.09 : softness(w) * 0.04;
  }

  repair() {
    this.version++;
    this.crumple.repair();
    this.events.length = 0;
    this.known.clear();
    this.zones.fill(0);
    this.engine = this.radiator = this.gearbox = this.battery = this.coolant = 1;
    this.heat = 88;
    this.rack = this.shake = 0;
    for (const w of this.wheels) Object.assign(w, whole());
    for (const p of this.panels) Object.assign(p, { state: 'fixed', hurt: 0, angle: 0, spin: 0, body: null });
  }
}
