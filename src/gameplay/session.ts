import { Color } from 'three';
import type { CarConfig, CityConfig, ModeId, QualityConfig } from '../config';
import { clamp, span } from '../util';
import { Police } from '../vehicles/police';
import type { CarModel } from '../vehicles/carFormat';
import { CrashSolver, type HitKind, type Impact } from '../vehicles/crash';
import { CarDamage, type Fault } from '../vehicles/damage';
import { STEP, Vehicle, type DriveInput } from '../vehicles/physics';
import { SoftBody } from '../vehicles/softbody';
import { SoftCrash } from '../vehicles/softcrash';
import { bruise, type Bruises } from '../vehicles/bruises';
import { Traffic, type TrafficCar } from '../vehicles/traffic';
import type { City } from '../world/city';
import { type Body, collideBodies, contact, CRUSH_A, CRUSH_B, type Hole, NARROW, obbDistance, sameFloor, type WallHit } from '../world/collision';
import type { Mover, Struck } from '../world/loose';
import type { RoadGraph } from '../world/roadGraph';
import { groundAt, landAt, standAt } from '../world/terrain';
import { BustedMeter } from './busted';
import { HEAT_RULES, HeatMeter, type HeatLevel } from './heat';

export type GameEvent =
  | { type: 'impact'; strength: number; x: number; z: number; kind: HitKind; nx: number; nz: number; post: number; wall?: WallHit }
  /** A wall gave way. */
  | { type: 'breach'; hole: Hole; speed: number }
  /** Something under the bonnet or on the axles has failed. */
  | { type: 'fault'; what: Fault }
  | { type: 'honk'; car: TrafficCar; long: boolean }
  | { type: 'heat'; level: HeatLevel }
  | { type: 'busted' };

export interface RunStats {
  seconds: number;
  metres: number;
  peakHeat: number;
  topKmh: number;
}

const GREY = new Color('#8a9097');

/** A slow picture is followed by no more steps than this, or catching up would make the next one slow as well. Below 20 pictures a second time runs slower instead. */
const MOST_STEPS = 6;

/** One run in one city: owns the moving things and the rules of the chosen mode. */
export class Session {
  readonly player: Vehicle;
  readonly damage: CarDamage;
  private readonly crash: CrashSolver;
  readonly soft: SoftCrash;
  readonly traffic: Traffic;
  readonly police: Police;
  readonly heat = new HeatMeter();
  readonly busted = new BustedMeter();
  readonly stats: RunStats = { seconds: 0, metres: 0, peakHeat: 0, topKmh: 0 };
  /** Surface-to-surface distance to the closest police car, in metres. */
  nearestPolice = Infinity;
  time = Math.random() * 100;
  events: GameEvent[] = [];
  /** Heading the player looks in, so that nothing appears or vanishes there. */
  view = 0;
  private rest = 0;

  constructor(readonly city: City, cfg: CityConfig, readonly car: CarConfig, model: CarModel, readonly mode: ModeId, q: QualityConfig) {
    this.player = new Vehicle({ ...car, wheelbase: car.body.wheelbase, length: car.body.length, width: car.body.width });
    this.damage = new CarDamage(model, car.body.length / 2, car.body.width / 2);
    this.player.top = car.body.height;
    this.player.bonnet = car.body.cowl.y;
    this.soft = new SoftCrash(this.player, new SoftBody(model, this.damage.crumple, car.mass), city.world, car.body.wheelRadius, (i) => this.damage.sunk(i), (i) => this.damage.wheels[i].gone);
    this.crash = new CrashSolver(this.player, this.damage.crumple, city.world, this.soft);
    this.traffic = new Traffic(city, cfg, q.traffic);
    this.police = new Police(city);
    this.placePlayer();
    this.traffic.populate(this.player.x, this.player.z);
    if (mode === 'wanted') this.stats.peakHeat = 1;
  }

  private placePlayer() {
    const best = startOn(this.city.map.graph);
    if (best) this.player.place(best.x, best.z, best.yaw);
  }

  /** Put the car back on the nearest road, repaired, for a player who is wedged somewhere. */
  resetToRoad() {
    this.soft.stop();
    this.damage.repair();
    this.player.handicap = this.damage.handling();
    const g = this.city.map.graph;
    const p = g.nearest(this.player.x, this.player.z, 400, (e) => e.drivable && g.sameFloor(e, this.player.h, landAt(this.player.x, this.player.z))) ?? g.nearest(this.player.x, this.player.z, 1500, (e) => e.drivable);
    if (!p) return;
    const at = g.at(g.edges[p.edge], p.s);
    this.player.place(p.x, p.z, Math.atan2(at.dx, at.dz), g.deckAt(g.edges[p.edge], p.s) ?? undefined);
  }

  /** Advance the simulation by a frame, in fixed steps. */
  update(frame: number, input: DriveInput) {
    this.rest = Math.min(this.rest + frame, MOST_STEPS * STEP + 1e-9);
    while (this.rest >= STEP) {
      this.rest -= STEP;
      this.soft.shown = this.rest < STEP;
      this.step(STEP, input);
    }
  }

  /** Grip of the road in this weather, compared with dry asphalt. */
  grip = 1;

  private step(dt: number, input: DriveInput) {
    const { player, police, traffic } = this;
    this.time += dt;
    standAt(player.h);
    player.road = this.grip;
    for (const u of police.units) u.car.road = this.grip;
    const stopped = this.busted.busted;
    const pedals = stopped ? { steer: 0, throttle: 0, brake: player.speed > 0.4 ? 1 : 0, handbrake: true } : input;
    // A crash moves the car itself.
    if (!this.soft.active) player.step(pedals, dt);
    const wanted = this.mode === 'wanted';
    if (wanted && !stopped) {
      police.update(dt, player, HEAT_RULES[this.heat.level], this.view);
      if (this.heat.update(dt, player.speedKmh, police.lostFor > 2)) {
        this.stats.peakHeat = this.heat.level;
        this.events.push({ type: 'heat', level: this.heat.level });
      }
    }
    const cops = police.units.map((u) => u.car);
    traffic.update(dt, this.time, player, cops, wanted ? cops : [], this.view);
    for (const h of traffic.honks) this.events.push({ type: 'honk', ...h });
    traffic.honks.length = 0;
    this.collide(dt, cops, pedals);
    this.meetLoose(dt, cops);
    for (const c of [player, ...cops]) c.h = groundAt(c.x, c.z, c.h);
    standAt(player.h);
    this.city.world.level = player.h;

    if (wanted) {
      let near = Infinity;
      for (const c of cops) near = Math.min(near, obbDistance(player, c));
      this.nearestPolice = near;
      if (!stopped) {
        this.busted.update(dt, near, player.speedKmh);
        if (this.busted.busted) this.events.push({ type: 'busted' });
      }
    }
    if (!stopped) {
      this.stats.seconds += dt;
      this.stats.metres += player.speed * dt;
      this.stats.topKmh = Math.max(this.stats.topKmh, player.speedKmh);
    }
  }

  /** Cars on the same level as the player, and things near the player. Used again in every step. */
  private level: (Vehicle | TrafficCar)[] = [];
  private near: Mover[] = [];

  private collide(dt: number, cops: Vehicle[], input: DriveInput) {
    const { player, city, soft } = this;
    const cars = this.traffic.cars;
    const { level } = this;
    level.length = 0;
    for (const c of cops) if (sameFloor(player, c)) level.push(c);
    for (const c of cars) if (sameFloor(player, c)) level.push(c);
    this.crash.step(dt, level, input);
    const { impact, jerk, breaches, struck } = this.crash;
    if (impact.strength > 1.2) {
      this.report(impact);
      this.damage.assess(impact.strength, jerk);
      player.handicap = this.damage.handling();
    } else if (soft.active && soft.body.folding > 0.3) {
      // Metal goes on folding for a while after the blow.
      this.damage.assess(impact.strength, jerk);
      player.handicap = this.damage.handling();
    }
    this.damage.capsize(soft.overturned > 2);
    this.quiet = Math.max(0, this.quiet - dt);
    for (const hole of breaches) this.events.push({ type: 'breach', hole, speed: Math.hypot(...player.before) });
    if (this.damage.run(dt, player.throttle, player.speed)) player.handicap = this.damage.handling();
    for (const c of cops) {
      const v = city.world.resolve(c);
      if (v > 2) bruise(this.bruisesOf(c), c, city.world.last.x, city.world.last.z, v);
    }
    for (const i of city.world.woken) {
      const p = city.parked[i];
      if (p.gone) continue;
      p.gone = true;
      city.world.release(i);
      this.traffic.adopt(p.model ?? 'hatch', p.color ?? GREY, p.x, p.z, p.yaw);
    }
    city.world.woken.length = 0;
    for (let i = 0; i < cops.length; i++) for (let j = i + 1; j < cops.length; j++) this.bump(cops[i], cops[j]);
    for (const t of cars) {
      const v = struck.get(t) ?? 0;
      if (v > 0.4) {
        t.crashed = Math.max(0, t.crashed);
        if (v > 1) t.horn.crash(0.25 + t.phase * 0.5);
        if (this.mode === 'wanted' && v > 5) this.heat.add(2);
      }
      for (const c of cops) if (this.bump(c, t) > 0.4) t.crashed = Math.max(0, t.crashed);
      if (t.crashed >= 0) for (const o of cars) if (o !== t && this.bump(t, o) > 0.6) o.crashed = Math.max(0, o.crashed);
    }
  }

  /** Two cars that are not the player's. */
  private bump(a: Body, b: Body) {
    const v = collideBodies(a, b);
    if (v > 2) for (const c of [a, b]) bruise(this.bruisesOf(c), c, contact.x, contact.z, v);
    return v;
  }
  private bruisesOf(c: Body): Bruises {
    return c instanceof Vehicle ? c.bruises : (c as TrafficCar).bruises;
  }

  private quiet = 0;
  private lastHit = 0;
  /** Tell the rest of the game about a hit. One crash lasts for several steps but is reported once. */
  private report(i: Impact) {
    if (this.quiet > 0 && i.strength < this.lastHit * 1.25) return;
    this.quiet = 0.2;
    this.lastHit = i.strength;
    this.player.jolt(clamp(i.strength, 0, 14));
    this.events.push({ type: 'impact', strength: i.strength, x: i.x, z: i.z, nx: i.nx, nz: i.nz, kind: i.kind, post: i.post, wall: i.wall ?? undefined });
  }

  /** Loose things meet the cars around the player, and hurt them in proportion to their weight. */
  private meetLoose(dt: number, cops: Vehicle[]) {
    const { player } = this;
    const { near } = this;
    near.length = 0;
    near.push(player);
    for (const list of [cops, this.traffic.cars]) for (const c of list) if (Math.abs(c.x - player.x) + Math.abs(c.z - player.z) < 70 && sameFloor(player, c)) near.push(c);
    this.city.loose.step(dt, near, (c) => (c === player ? this.hurtPlayer : undefined));
  }
  private readonly hurtPlayer: Struck = (x, _y, z, nx, ny, nz, speed, mass) => {
    const { player, damage } = this;
    if (ny > 0.5) {
      // Driven over: a jolt, and perhaps a torn sump.
      player.jolt(Math.min(4, speed * Math.min(1, mass / 25) * 0.35));
      damage.scrape(speed, mass);
      player.handicap = damage.handling();
      return;
    }
    const m = (mass * player.mass) / (mass + player.mass);
    const energy = 0.5 * m * speed * speed;
    if (energy < 900) return;
    // How deep that much energy folds a narrow strip of the car.
    const soft = ny < -0.5 ? 0.45 : 1;
    const e = energy / (NARROW * soft);
    const depth = Math.min(0.4, (Math.sqrt(CRUSH_A * CRUSH_A + 2 * CRUSH_B * e) - CRUSH_A) / CRUSH_B);
    if (depth < 0.012) return;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    const dx = x - player.x, dz = z - player.z;
    const lx = clamp(dx * c - dz * s, -player.hw, player.hw), lz = clamp(dx * s + dz * c, -player.hl, player.hl);
    const px = nx * c - nz * s, pz = nx * s + nz * c;
    damage.crumple.press(lx, ny < -0.5 ? player.top : 0.6, lz, px, ny, pz, depth, 0.28);
    damage.crumple.settle(px, ny, pz);
    const strength = speed * Math.min(1, Math.sqrt(m / 400));
    damage.assess(strength, 0);
    player.handicap = damage.handling();
    if (strength > 1.5) this.report({ strength, x, z, nx, nz, kind: 'post', wall: null, post: -1 });
  };
}

/** Where a run starts: on a wide road near the middle of the map, in the right-hand lane. */
export function startOn(g: RoadGraph): { x: number; z: number; yaw: number } | null {
  let best = null as { x: number; z: number; yaw: number } | null;
  let score = -Infinity;
  const at = { x: 0, z: 0, dx: 0, dz: 0 };
  for (const e of g.edges) {
    if (!e.drivable || e.ys || e.len < 45 || e.road.width < 7) continue;
    g.at(e, e.len * 0.4, at);
    const main = e.road.kind === 'p' ? 90 : e.road.kind === 's' ? 70 : e.road.kind === 't' ? 25 : 0;
    const s = main - (e.road.parking ? 50 : 0) + Math.min(e.road.width, 16) * 6 + Math.min(e.len, 160) * 0.7 - span(at.x, at.z) * 0.45;
    if (s <= score) continue;
    const r = e.road;
    const o = r.oneway ? 0.01 : Math.min(r.width / 4, 3.4);
    score = s;
    best = { x: at.x - at.dz * o, z: at.z + at.dx * o, yaw: Math.atan2(at.dx, at.dz) };
  }
  return best;
}
