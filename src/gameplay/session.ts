import { Color } from 'three';
import type { CarConfig, CityConfig, ModeId, QualityConfig } from '../config';
import { clamp } from '../util';
import { Police } from '../vehicles/police';
import type { CarModel } from '../vehicles/carFormat';
import { CarDamage, type HitKind } from '../vehicles/damage';
import { STEP, Vehicle, type DriveInput } from '../vehicles/physics';
import { bruise, type Bruises } from '../vehicles/bruises';
import { Traffic, type TrafficCar } from '../vehicles/traffic';
import type { City } from '../world/city';
import { type Body, collideBodies, contact, obbDistance, type WallHit } from '../world/collision';
import { BustedMeter } from './busted';
import { HEAT_RULES, HeatMeter, type HeatLevel } from './heat';

export type GameEvent =
  | { type: 'impact'; strength: number; x: number; z: number; kind: HitKind; wall?: WallHit }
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

/** One run in one city: owns the moving things and the rules of the chosen mode. */
export class Session {
  readonly player: Vehicle;
  readonly damage: CarDamage;
  readonly traffic: Traffic;
  readonly police: Police;
  readonly heat = new HeatMeter();
  readonly busted = new BustedMeter();
  readonly stats: RunStats = { seconds: 0, metres: 0, peakHeat: 0, topKmh: 0 };
  /** Surface-to-surface distance to the closest police car, in metres. */
  nearestPolice = Infinity;
  time = Math.random() * 100;
  events: GameEvent[] = [];
  private rest = 0;

  constructor(readonly city: City, cfg: CityConfig, readonly car: CarConfig, model: CarModel, readonly mode: ModeId, q: QualityConfig) {
    this.player = new Vehicle({ ...car, wheelbase: car.body.wheelbase, length: car.body.length, width: car.body.width });
    this.damage = new CarDamage(model, car.body.length / 2, car.body.width / 2);
    this.traffic = new Traffic(city, cfg, q.traffic);
    this.police = new Police(city);
    this.placePlayer();
    this.traffic.populate(this.player.x, this.player.z);
    if (mode === 'wanted') this.stats.peakHeat = 1;
  }

  /** Start on a wide road near the middle of the district, in the right-hand lane. */
  private placePlayer() {
    const g = this.city.map.graph;
    let best = null as { x: number; z: number; yaw: number } | null;
    let score = -Infinity;
    const at = { x: 0, z: 0, dx: 0, dz: 0 };
    for (const e of g.edges) {
      if (!e.drivable || e.len < 45 || e.road.width < 7) continue;
      g.at(e, e.len * 0.4, at);
      const main = e.road.kind === 'p' ? 90 : e.road.kind === 's' ? 70 : e.road.kind === 't' ? 25 : 0;
      const s = main - (e.road.parking ? 50 : 0) + Math.min(e.road.width, 16) * 6 + Math.min(e.len, 160) * 0.7 - Math.hypot(at.x, at.z) * 0.45;
      if (s <= score) continue;
      const r = e.road;
      const o = r.oneway ? 0.01 : Math.min(r.width / 4, 3.4);
      score = s;
      best = { x: at.x - at.dz * o, z: at.z + at.dx * o, yaw: Math.atan2(at.dx, at.dz) };
    }
    if (best) this.player.place(best.x, best.z, best.yaw);
  }

  /** Put the car back on the nearest road, repaired, for a player who is wedged somewhere. */
  resetToRoad() {
    this.damage.repair();
    this.player.handicap = this.damage.handling();
    const g = this.city.map.graph;
    const p = g.nearest(this.player.x, this.player.z, 400, (e) => e.drivable);
    if (!p) return;
    const at = g.at(g.edges[p.edge], p.s);
    this.player.place(p.x, p.z, Math.atan2(at.dx, at.dz));
  }

  /** Advance the simulation by a frame, in fixed steps. */
  update(frame: number, input: DriveInput) {
    this.rest = Math.min(this.rest + frame, 0.1);
    while (this.rest >= STEP) {
      this.rest -= STEP;
      this.step(STEP, input);
    }
  }

  /** Grip of the road in this weather, compared with dry asphalt. */
  grip = 1;

  private step(dt: number, input: DriveInput) {
    const { player, police, traffic } = this;
    this.time += dt;
    player.road = this.grip;
    for (const u of police.units) u.car.road = this.grip;
    const stopped = this.busted.busted;
    player.step(stopped ? { steer: 0, throttle: 0, brake: player.speed > 0.4 ? 1 : 0, handbrake: true } : input, dt);
    const wanted = this.mode === 'wanted';
    if (wanted && !stopped) {
      police.update(dt, player, HEAT_RULES[this.heat.level]);
      if (this.heat.update(dt, player.speedKmh, police.lostFor > 2)) {
        this.stats.peakHeat = this.heat.level;
        this.events.push({ type: 'heat', level: this.heat.level });
      }
    }
    const cops = police.units.map((u) => u.car);
    traffic.update(dt, this.time, player, cops, wanted ? cops : []);
    for (const h of traffic.honks) this.events.push({ type: 'honk', ...h });
    traffic.honks.length = 0;
    this.collide(cops);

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

  private collide(cops: Vehicle[]) {
    const { player, city } = this;
    const hit = city.world.resolve(player);
    if (hit > 1.2) {
      const l = city.world.last;
      this.impact(hit, l.x, l.z, l.nx, l.nz, l.post ? 'post' : 'wall', l.wall);
    }
    for (const c of cops) {
      const v = city.world.resolve(c);
      if (v > 2) bruise(this.bruisesOf(c), c, city.world.last.x, city.world.last.z, v);
    }
    for (const i of city.world.woken) {
      const p = city.parked[i];
      if (p.gone) continue;
      p.gone = true;
      city.world.release(i);
      this.traffic.adopt(p.model ?? 'sedan', p.color ?? GREY, p.x, p.z, p.yaw);
    }
    city.world.woken.length = 0;
    const cars = this.traffic.cars;
    for (const c of cops) {
      const v = collideBodies(player, c);
      if (v > 1) this.impact(v, contact.x, contact.z, -contact.nx, -contact.nz, 'car');
      bruise(this.bruisesOf(c), c, contact.x, contact.z, v);
    }
    for (let i = 0; i < cops.length; i++) for (let j = i + 1; j < cops.length; j++) this.bump(cops[i], cops[j]);
    for (const t of cars) {
      const v = collideBodies(player, t);
      if (v > 0.4) {
        t.crashed = Math.max(0, t.crashed);
        bruise(t.bruises, t, contact.x, contact.z, v);
        if (v > 1) {
          this.impact(v, contact.x, contact.z, -contact.nx, -contact.nz, 'car');
          t.horn.crash(0.25 + t.phase * 0.5);
        }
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

  /** `nx`, `nz` is the direction the player was pushed. */
  private impact(strength: number, x: number, z: number, nx: number, nz: number, kind: HitKind, wall: WallHit | null = null) {
    const { player } = this;
    player.jolt(clamp(strength, 0, 14));
    this.events.push({ type: 'impact', strength, x, z, kind, wall: wall ?? undefined });
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    const dx = x - player.x, dz = z - player.z;
    this.damage.hit(dx * c - dz * s, dx * s + dz * c, nx * c - nz * s, nx * s + nz * c, strength, kind);
    player.handicap = this.damage.handling();
  }

}
