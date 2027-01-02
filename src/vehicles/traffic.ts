import * as THREE from 'three';
import type { CityConfig } from '../config';
import { Horn, threatens } from '../gameplay/horn';
import { clamp, damp, makeRng, pick, span, wrapAngle } from '../util';
import { SIGNAL_AMBER, signalGroup, signalState, type City } from '../world/city';
import { type Body, type Obb, sameFloor } from '../world/collision';
import type { GraphEdge, RoadGraph } from '../world/roadGraph';
import { groundAt, landAt } from '../world/terrain';
import { MODEL_BODY, type ModelId, randomModel } from './fleet';
import { unhurt } from './bruises';

const COLORS = ['#c9ccd0', '#8a9097', '#14161a', '#e9eaea', '#5b1a1c', '#1d3557', '#3f4a42', '#6e5f50', '#26282c', '#93a4b3'].map((c) => new THREE.Color(c));

interface Turn {
  p: [number, number, number, number, number, number];
  len: number;
  s: number;
}

/** Near enough to be in the way; see `behind`. */
const close = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.abs(b.x - a.x) < 50 && Math.abs(b.z - a.z) < 50;

export class TrafficCar implements Body {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  yawRate = 0;
  hl: number;
  hw: number;
  mass: number;
  /** Height of the road under it. */
  h = 0;
  readonly top: number;
  readonly bonnet: number;
  speed = 0;
  spin = 0;
  braking = 0;
  /** Seconds since a crash; negative while the car is driving normally. */
  crashed = -1;
  readonly bruises = unhurt();
  waiting = 0;
  edge!: GraphEdge;
  /** +1 when driving from node a to node b. */
  dir: 1 | -1 = 1;
  /** Distance driven along the edge in the direction of travel. */
  s = 0;
  lane = 0;
  shift = 0;
  next: { edge: GraphEdge; dir: 1 | -1 } | null = null;
  turn: Turn | null = null;
  cruise = 10;
  readonly horn = new Horn();

  constructor(readonly model: ModelId, readonly color: THREE.Color, readonly phase: number) {
    const b = MODEL_BODY[model];
    this.hl = b.length / 2;
    this.hw = b.width / 2;
    this.top = b.height;
    this.bonnet = b.cowl.y;
    this.mass = model === 'camper' ? 3200 : model === 'suv' || model === 'taxi' ? 1900 : model === 'hatch' ? 1100 : 1500;
  }
}

const LIMIT = { m: 20, p: 15, s: 13.5, t: 11, r: 8, w: 4 };
/** Speed that drivers keep to, in m/s. The open motorway is faster than one through town. */
const limitOf = (e: GraphEdge) => LIMIT[e.road.kind] * (e.rural && e.road.kind === 'm' ? 1.6 : 1);

/** Whether something at (dx, dz) from the player lies towards where they are heading or looking. `min` is the cosine of the widest angle. */
export function inSight(dx: number, dz: number, yaw: number, view: number, min: number) {
  const d = span(dx, dz) || 1;
  return Math.max(dx * Math.sin(yaw) + dz * Math.cos(yaw), dx * Math.sin(view) + dz * Math.cos(view)) / d > min;
}

/** Civilian cars that follow lanes, stop at red lights, keep their distance and react to crashes. */
export class Traffic {
  readonly cars: TrafficCar[] = [];
  /** Honks that started since the owner last emptied this list. */
  readonly honks: { car: TrafficCar; long: boolean }[] = [];
  private graph: RoadGraph;
  private rng = makeRng(Date.now() & 0xffff);
  private at = { x: 0, z: 0, dx: 0, dz: 0 };
  private spawnTimer = 0;
  /** Where the cars are, x and z in turn. Reading it makes no garbage, and every car looks at all others. */
  private spots = new Float64Array(128);
  /** Streets around the player, and where they were looked up. */
  private drivable: GraphEdge[] = [];
  private lookedAt = { x: Infinity, z: Infinity };

  constructor(private city: City, private config: CityConfig, private count: number) {
    this.graph = city.map.graph;
  }

  /** Fill the streets around a point at the start of a run. */
  populate(px: number, pz: number) {
    for (let i = 0; i < this.count * 6 && this.cars.length < this.count; i++) this.trySpawn(px, pz, null, 28);
  }

  private trySpawn(px: number, pz: number, sight: { yaw: number; view: number } | null, minDist: number) {
    if (span(px - this.lookedAt.x, pz - this.lookedAt.z) > 60) {
      this.lookedAt = { x: px, z: pz };
      this.drivable = [];
      this.graph.forNearby(px, pz, 340, (e) => {
        if (e.drivable && e.len > 24) this.drivable.push(e);
      });
    }
    if (!this.drivable.length) return;
    const e = pick(this.rng, this.drivable);
    const s = 8 + this.rng() * (e.len - 16);
    this.graph.at(e, s, this.at);
    const dx = this.at.x - px, dz = this.at.z - pz;
    const d = span(dx, dz);
    if (d < minDist || d > 280) return;
    // Never pop up in front of the player.
    if (sight && d < 170 && inSight(dx, dz, sight.yaw, sight.view, 0.2)) return;
    if (this.cars.some((c) => span(c.x - this.at.x, c.z - this.at.z) < 14)) return;
    const taxi = this.rng() < this.config.taxiShare;
    const r = this.rng();
    const model: ModelId = taxi ? 'taxi' : randomModel(r);
    const car = new TrafficCar(model, taxi ? new THREE.Color(this.config.taxi) : pick(this.rng, COLORS), this.rng());
    car.edge = e;
    car.dir = e.road.oneway || this.rng() < 0.5 ? 1 : -1;
    car.s = car.dir > 0 ? s : e.len - s;
    car.lane = this.laneOffset(e);
    car.cruise = limitOf(e) * (0.85 + this.rng() * 0.3);
    car.speed = car.cruise * 0.7;
    this.pose(car);
    car.h = this.graph.deckAt(e, s) ?? landAt(car.x, car.z);
    car.yaw = Math.atan2(this.at.dx * car.dir, this.at.dz * car.dir);
    this.cars.push(car);
  }

  /** A parked car that was hit joins as a wreck, so it can be shoved around. */
  adopt(model: ModelId, color: THREE.Color, x: number, z: number, yaw: number) {
    const car = new TrafficCar(model, color, this.rng());
    Object.assign(car, { x, z, yaw, h: landAt(x, z), crashed: 0 });
    this.cars.push(car);
  }

  /** Distance to the right of the road's centre line for a random lane. */
  private laneOffset(e: GraphEdge) {
    const r = e.road;
    const use = r.width / 2 - (r.parking ? 2.2 : 0.35);
    if (r.oneway) {
      const w = (2 * use) / r.lanes;
      return -use + w * (Math.floor(this.rng() * r.lanes) + 0.5);
    }
    const n = Math.max(1, Math.floor(r.lanes / 2));
    const w = use / n;
    return w * (Math.floor(this.rng() * n) + 0.5);
  }

  private cut(e: GraphEdge, node: number) {
    const n = this.graph.nodes[node];
    return Math.min(this.graph.degree(n) >= 3 ? n.radius + 1.6 : 0.6, e.len * 0.45);
  }

  /** World pose for the car's position on its edge. */
  private pose(c: TrafficCar) {
    this.graph.at(c.edge, c.dir > 0 ? c.s : c.edge.len - c.s, this.at);
    const dx = this.at.dx * c.dir, dz = this.at.dz * c.dir;
    const o = c.lane + c.shift;
    c.x = this.at.x - dz * o;
    c.z = this.at.z + dx * o;
    c.h = this.graph.deckAt(c.edge, c.dir > 0 ? c.s : c.edge.len - c.s) ?? groundAt(c.x, c.z, c.h);
    return Math.atan2(dx, dz);
  }

  private chooseNext(c: TrafficCar) {
    const node = c.dir > 0 ? c.edge.b : c.edge.a;
    const all = this.graph.exits(node);
    const other = all.filter((id) => id !== c.edge.id);
    const id = pick(this.rng, other.length ? other : all);
    if (id === undefined) return null;
    const edge = this.graph.edges[id];
    return { edge, dir: (edge.a === node ? 1 : -1) as 1 | -1 };
  }

  update(dt: number, time: number, player: Body, others: readonly Obb[], sirens: readonly { x: number; z: number }[], view = player.yaw) {
    const { cars } = this;
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i];
      const d = span(c.x - player.x, c.z - player.z);
      // Cars are cleared away where the player is neither heading nor looking.
      const ahead = d < 170 && inSight(c.x - player.x, c.z - player.z, player.yaw, view, 0.2);
      if (d > 320 || (!ahead && ((c.crashed > 9 && d > 60) || (c.waiting > 25 && d > 90)))) {
        cars.splice(i, 1);
      }
    }
    if (this.spots.length < cars.length * 2) this.spots = new Float64Array(cars.length * 4);
    for (let i = 0; i < cars.length; i++) this.spot(i);
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i];
      if (c.crashed >= 0) this.slideWreck(c, dt);
      else {
        this.drive(c, i, dt, time, player, others, sirens);
        if (threatens(player, c)) c.horn.alarm(0.12 + c.phase * 0.3);
      }
      this.spot(i);
      c.h = groundAt(c.x, c.z, c.h);
      const honk = c.horn.update(dt);
      if (honk) this.honks.push({ car: c, long: honk === 'long' });
    }
    this.spawnTimer -= dt;
    if (cars.reduce((n, c) => n + (c.crashed < 0 ? 1 : 0), 0) < this.count && this.spawnTimer <= 0) {
      this.spawnTimer = 0.08;
      this.trySpawn(player.x, player.z, { yaw: player.yaw, view }, 90);
    }
  }

  private spot(i: number) {
    const c = this.cars[i];
    this.spots[i * 2] = c.x;
    this.spots[i * 2 + 1] = c.z;
  }

  /** A car that has been hit slides to a stop under tyre friction. */
  private slideWreck(c: TrafficCar, dt: number) {
    c.crashed += dt;
    const v = span(c.vx, c.vz);
    const drop = Math.min(v, 7.5 * dt);
    if (v > 0) {
      c.vx -= (c.vx / v) * drop;
      c.vz -= (c.vz / v) * drop;
    }
    c.yawRate = damp(c.yawRate, 0, 2.4, dt);
    c.yaw += c.yawRate * dt;
    c.x += c.vx * dt;
    c.z += c.vz * dt;
    c.speed = span(c.vx, c.vz);
    c.braking = 1;
    this.city.world.resolve(c);
  }

  /** The speed at which a car heading along (fx, fz) can still stop behind `o`; infinite when it is not in the way. */
  private behind(c: TrafficCar, o: Obb, fx: number, fz: number) {
    const dx = o.x - c.x, dz = o.z - c.z;
    const along = dx * fx + dz * fz;
    if (along < 0 || along > 40 || o === (c as Obb) || !sameFloor(o, c)) return Infinity;
    const side = Math.abs(dx * fz - dz * fx);
    const width = c.hw + (Math.abs(Math.cos(o.yaw - c.yaw)) > 0.7 ? o.hw : o.hl * 0.8) + 0.25;
    if (side > width) return Infinity;
    const gap = along - c.hl - o.hl - 2;
    return gap <= 0 ? 0 : Math.sqrt(2 * 3.5 * gap) * 0.8;
  }

  private drive(c: TrafficCar, index: number, dt: number, time: number, player: Obb, others: readonly Obb[], sirens: readonly { x: number; z: number }[]) {
    const e = c.edge;
    const node = c.dir > 0 ? e.b : e.a;
    const end = e.len - this.cut(e, node);
    let target = c.cruise;

    // Red light or a sharp turn ahead.
    if (!c.turn) {
      const left = end - c.s;
      const n = this.graph.nodes[node];
      if (n.signal && left > 0) {
        const axis = this.city.axes.get(node);
        if (axis) {
          this.graph.at(e, c.dir > 0 ? e.len - 1 : 1, this.at);
          const st = signalState(node, signalGroup(this.at.dx * c.dir, this.at.dz * c.dir, axis[0], axis[1]), time);
          if (st === 0 || (st === 1 && left > c.speed * SIGNAL_AMBER * 0.6)) target = Math.min(target, Math.sqrt(Math.max(0, 2 * 3.2 * (left - c.hl - 4.5))));
        }
      }
      if (left < 45) {
        c.next ??= this.chooseNext(c);
        if (c.next) {
          this.graph.at(e, c.dir > 0 ? e.len : 0, this.at);
          const ax = this.at.dx * c.dir, az = this.at.dz * c.dir;
          this.graph.at(c.next.edge, c.next.dir > 0 ? 0 : c.next.edge.len, this.at);
          const cos = ax * this.at.dx * c.next.dir + az * this.at.dz * c.next.dir;
          if (cos < 0.85) target = Math.min(target, Math.sqrt(5 ** 2 + 2 * 3 * Math.max(0, left)));
        }
      }
    }

    // Keep a gap to anything ahead in the lane.
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    if (close(c, player)) target = Math.min(target, this.behind(c, player, fx, fz));
    for (const o of others) if (close(c, o)) target = Math.min(target, this.behind(c, o, fx, fz));
    const { spots, cars } = this, x = spots[index * 2], z = spots[index * 2 + 1];
    for (let i = 0; i < cars.length; i++)
      if (Math.abs(spots[i * 2] - x) < 50 && Math.abs(spots[i * 2 + 1] - z) < 50) target = Math.min(target, this.behind(c, cars[i], fx, fz));

    // Pull over for sirens coming up from behind.
    const siren = sirens.some((p) => {
      const dx = p.x - c.x, dz = p.z - c.z;
      return dx * dx + dz * dz < 45 * 45 && dx * fx + dz * fz < 8;
    });
    c.shift = damp(c.shift, siren ? Math.max(0, Math.min(1.1, e.road.width / 2 - 1.3 - c.lane)) : 0, 1.6, dt);
    if (siren) target = Math.min(target, 4);

    const rate = target < c.speed ? 6.5 : 2.4;
    const before = c.speed;
    c.speed += clamp(target - c.speed, -rate * dt, rate * dt);
    c.braking = before - c.speed > 0.8 * dt || (c.speed < 0.3 && target < 0.5) ? 1 : 0;
    c.waiting = c.speed < 0.4 ? c.waiting + dt : 0;
    const move = c.speed * dt;
    c.spin += move / 0.34;
    const ox = c.x, oz = c.z;

    if (c.turn) {
      const t = c.turn;
      t.s += move;
      const k = Math.min(1, t.s / t.len);
      const [x0, z0, x1, z1, x2, z2] = t.p;
      const i = 1 - k;
      c.x = i * i * x0 + 2 * i * k * x1 + k * k * x2;
      c.z = i * i * z0 + 2 * i * k * z1 + k * k * z2;
      const tx = i * (x1 - x0) + k * (x2 - x1), tz = i * (z1 - z0) + k * (z2 - z1);
      if (span(tx, tz) > 0.01) c.yaw += wrapAngle(Math.atan2(tx, tz) - c.yaw) * Math.min(1, dt * 12);
      if (k >= 1) c.turn = null;
    } else {
      c.s += move;
      if (c.s >= end) this.startTurn(c);
      else {
        const yaw = this.pose(c);
        c.yaw += wrapAngle(yaw - c.yaw) * Math.min(1, dt * 7);
      }
    }
    if (dt > 0) {
      c.vx = (c.x - ox) / dt;
      c.vz = (c.z - oz) / dt;
    }
    c.yawRate = 0;
  }

  private startTurn(c: TrafficCar) {
    const n = c.next ?? this.chooseNext(c);
    c.next = null;
    if (!n) {
      c.crashed = 0; // nowhere to go: park here until the player leaves
      return;
    }
    const yaw = this.pose(c);
    const [x0, z0] = [c.x, c.z];
    const from = n.dir > 0 ? n.edge.a : n.edge.b;
    c.edge = n.edge;
    c.dir = n.dir;
    c.s = this.cut(n.edge, from);
    c.lane = this.laneOffset(n.edge);
    c.cruise = limitOf(n.edge) * (0.85 + this.rng() * 0.3);
    const yaw2 = this.pose(c);
    const [x2, z2] = [c.x, c.z];
    [c.x, c.z] = [x0, z0];
    const len = span(x2 - x0, z2 - z0);
    // Control point where the two headings cross; halfway when they are nearly parallel.
    const [ax, az, bx, bz] = [Math.sin(yaw), Math.cos(yaw), Math.sin(yaw2), Math.cos(yaw2)];
    const det = ax * bz - az * bx;
    let k = Math.abs(det) > 0.15 ? ((x2 - x0) * bz - (z2 - z0) * bx) / det : len / 2;
    if (k < 0 || k > len * 1.5) k = len / 2;
    c.turn = { p: [x0, z0, x0 + ax * k, z0 + az * k, x2, z2], len: Math.max(0.5, len * (1 + 0.12 * Math.abs(det))), s: 0 };
  }
}
