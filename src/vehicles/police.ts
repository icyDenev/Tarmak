import type { HeatRules } from '../gameplay/heat';
import { clamp, makeRng, wrapAngle } from '../util';
import type { City } from '../world/city';
import type { Body } from '../world/collision';
import type { GraphEdge, RoadGraph } from '../world/roadGraph';
import { landAt } from '../world/terrain';
import { MODEL_BODY, type ModelId } from './fleet';
import { Vehicle, type DriveInput } from './physics';
import { inSight } from './traffic';

type Role = 'chase' | 'flank' | 'pit' | 'box' | 'ram' | 'block';

export class PoliceUnit {
  readonly car: Vehicle;
  readonly model: ModelId;
  role: Role = 'chase';
  spin = 0;
  readonly phase: number;
  /** Way points as x, z pairs. */
  path: number[] = [];
  think = 0;
  stuck = 0;
  reverse = 0;
  sees = false;
  age = 0;
  readonly slot: number;
  input: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false };

  constructor(readonly suv: boolean, rules: HeatRules, slot: number) {
    this.model = suv ? 'policeSuv' : 'police';
    this.slot = slot;
    this.phase = (slot * 0.37) % 1;
    const b = MODEL_BODY[this.model];
    this.car = new Vehicle({
      topKmh: rules.topKmh * (suv ? 0.92 : 1), accel: rules.accel * (suv ? 0.95 : 1), brake: 12.5, grip: suv ? 1.12 : 1.3, drift: 0.2,
      mass: suv ? 2750 : 1750, redline: 6500, gears: 6, wheelbase: b.wheelbase, length: b.length + 0.16, width: b.width,
    });
  }
}

export interface Helicopter {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tilt: number;
  spotX: number;
  spotZ: number;
}

/** Runs the pursuit: who drives where, when units join, roadblocks, and the helicopter. */
export class Police {
  readonly units: PoliceUnit[] = [];
  readonly heli: Helicopter = { active: false, x: 0, y: 70, z: 0, yaw: 0, tilt: 0, spotX: 0, spotZ: 0 };
  /** Seconds since any unit last had the player in sight. */
  lostFor = 0;
  private graph: RoadGraph;
  private rng = makeRng((Date.now() >> 3) & 0xffff);
  private spawnTimer = 0;
  private blockTimer = 14;
  private at = { x: 0, z: 0, dx: 0, dz: 0 };
  private serial = 0;

  constructor(private city: City) {
    this.graph = city.map.graph;
  }

  private get chasers() {
    return this.units.filter((u) => u.role !== 'block');
  }

  update(dt: number, player: Body, rules: HeatRules, view = player.yaw) {
    this.manage(dt, player, rules, view);
    let seen = false;
    for (const u of this.units) {
      u.age += dt;
      const d = Math.hypot(u.car.x - player.x, u.car.z - player.z);
      u.think -= dt;
      if (u.think <= 0) {
        u.think = 0.55 + this.rng() * 0.35;
        u.sees = d < 130 && this.city.world.clear(u.car.x, u.car.z, player.x, player.z);
        if (u.role !== 'block') this.plan(u, player, d, rules);
      }
      if (u.sees) seen = true;
      if (u.role === 'block') {
        u.input = { steer: 0, throttle: 0, brake: u.car.speed > 0.3 ? 1 : 0, handbrake: true };
      } else this.steer(u, player, d, dt);
      u.car.step(u.input, dt);
      u.spin += (u.car.forwardSpeed / 0.36) * dt;
    }
    this.lostFor = seen ? 0 : this.lostFor + dt;
    this.fly(dt, player, rules);
  }

  // ---- unit management -------------------------------------------------------------------------

  private manage(dt: number, player: Body, rules: HeatRules, view: number) {
    const hx = Math.sin(player.yaw), hz = Math.cos(player.yaw);
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      const dx = u.car.x - player.x, dz = u.car.z - player.z;
      const d = Math.hypot(dx, dz);
      // Nothing vanishes from a street the player has turned round to look at.
      const watched = Math.cos(view - player.yaw) < 0.5 && d < 170 && inSight(dx, dz, view, view, 0.2);
      if (u.role === 'block') {
        const passed = dx * hx + dz * hz < 0 && d > 30;
        if (d > 330 || (passed && d > 90 && !watched)) this.units.splice(i, 1);
        else if (passed && rules.aggressive && this.chasers.length < rules.pursuers) u.role = 'chase';
      } else if (d > 420 || (u.stuck > 4 && d > 55 && !watched)) this.units.splice(i, 1);
    }
    this.spawnTimer -= dt;
    if (this.chasers.length < rules.pursuers && this.spawnTimer <= 0) {
      this.spawnTimer = 0.5;
      if (this.spawnChaser(player, rules, view)) this.spawnTimer = 1.6;
    }
    if (rules.roadblockEvery > 0) {
      this.blockTimer -= dt;
      if (this.blockTimer <= 0) this.blockTimer = this.roadblock(player, rules) ? rules.roadblockEvery * (0.8 + this.rng() * 0.4) : 2.5;
    }
  }

  private spawnChaser(player: Body, rules: HeatRules, view: number): boolean {
    for (let k = 0; k < 14; k++) {
      const a = this.rng() * Math.PI * 2;
      const r = 110 + this.rng() * 110;
      const p = this.graph.nearest(player.x + Math.sin(a) * r, player.z + Math.cos(a) * r, 60, (e) => e.drivable && e.len > 14);
      if (!p) continue;
      const dx = p.x - player.x, dz = p.z - player.z;
      const d = Math.hypot(dx, dz);
      if (d < 80) continue;
      const ahead = inSight(dx, dz, player.yaw, view, 0.35);
      if (ahead && this.city.world.clear(p.x, p.z, player.x, player.z)) continue;
      if (this.units.some((u) => Math.hypot(u.car.x - p.x, u.car.z - p.z) < 12)) continue;
      const suvs = this.chasers.filter((u) => u.suv).length;
      const u = new PoliceUnit(suvs < Math.round(rules.pursuers * rules.suvs), rules, this.serial++);
      const e = this.graph.edges[p.edge];
      this.graph.at(e, p.s, this.at);
      const toward = this.at.dx * -dx + this.at.dz * -dz > 0 ? 1 : -1;
      u.car.place(p.x, p.z, Math.atan2(this.at.dx * toward, this.at.dz * toward), this.graph.deckAt(e, p.s) ?? undefined);
      const v = Math.min(18, 6 + Math.hypot(player.vx, player.vz) * 0.6);
      u.car.vx = Math.sin(u.car.yaw) * v;
      u.car.vz = Math.cos(u.car.yaw) * v;
      this.units.push(u);
      return true;
    }
    return false;
  }

  /** Follow the road the player is on, always taking the straightest exit. Returns the place `ahead` metres on. */
  private lookAhead(player: Body, ahead: number): { edge: GraphEdge; s: number; dir: 1 | -1 } | null {
    const land = landAt(player.x, player.z), h = player.h ?? land;
    const p = this.graph.nearest(player.x, player.z, 40, (e) => e.drivable && this.graph.sameFloor(e, h, land));
    if (!p) return null;
    let edge = this.graph.edges[p.edge];
    this.graph.at(edge, p.s, this.at);
    const sp = Math.hypot(player.vx, player.vz);
    const hx = sp > 3 ? player.vx / sp : Math.sin(player.yaw), hz = sp > 3 ? player.vz / sp : Math.cos(player.yaw);
    let dir: 1 | -1 = this.at.dx * hx + this.at.dz * hz >= 0 ? 1 : -1;
    let s = p.s;
    let left = ahead;
    for (let hop = 0; hop < 40; hop++) {
      const room = dir > 0 ? edge.len - s : s;
      if (left <= room) return { edge, s: s + dir * left, dir };
      left -= room;
      const node = dir > 0 ? edge.b : edge.a;
      this.graph.at(edge, dir > 0 ? edge.len : 0, this.at);
      const [ox, oz] = [this.at.dx * dir, this.at.dz * dir];
      let best: GraphEdge | null = null;
      let bd: 1 | -1 = 1;
      let score = -0.3;
      for (const id of this.graph.nodes[node].edges) {
        const e = this.graph.edges[id];
        if (e === edge || !e.drivable) continue;
        const d: 1 | -1 = e.a === node ? 1 : -1;
        this.graph.at(e, d > 0 ? 0 : e.len, this.at);
        const c = ox * this.at.dx * d + oz * this.at.dz * d;
        if (c > score) [score, best, bd] = [c, e, d];
      }
      if (!best) return null;
      edge = best;
      dir = bd;
      s = dir > 0 ? 0 : edge.len;
    }
    return null;
  }

  private roadblock(player: Body, rules: HeatRules): boolean {
    const v = Math.hypot(player.vx, player.vz);
    if (v < 7 || this.units.filter((u) => u.role === 'block').length > 3) return false;
    const spot = this.lookAhead(player, clamp(v * 6.5, 130, 260));
    if (!spot || spot.edge.road.width < 6) return false;
    this.graph.at(spot.edge, spot.s, this.at);
    const { x, z, dx, dz } = this.at;
    if (Math.hypot(x - player.x, z - player.z) < 95) return false;
    if (this.units.some((u) => Math.hypot(u.car.x - x, u.car.z - z) < 12)) return false;
    const width = spot.edge.road.width + 2;
    const n = clamp(Math.floor(width / 5.4), 1, rules.roadblockGap ? 2 : 4);
    const along = Math.atan2(dx, dz);
    for (let i = 0; i < n; i++) {
      const off = n === 1 ? 0 : (i - (n - 1) / 2) * (rules.roadblockGap ? Math.max(5.6, width / n) : 5.15);
      const u = new PoliceUnit(!rules.roadblockGap && i % 2 === 1, rules, this.serial++);
      u.role = 'block';
      u.car.place(x - dz * off, z + dx * off, along + Math.PI / 2 + (i % 2 ? 0.22 : -0.22), this.graph.deckAt(spot.edge, spot.s) ?? undefined);
      this.units.push(u);
    }
    return true;
  }

  // ---- driving ---------------------------------------------------------------------------------

  private plan(u: PoliceUnit, player: Body, d: number, rules: HeatRules) {
    const rank = this.chasers.indexOf(u);
    const speed = Math.hypot(player.vx, player.vz);
    if (u.suv) u.role = 'ram';
    else if (rules.aggressive && d < 60 && u.sees) u.role = speed < 7 || rank % 3 === 2 ? 'box' : 'pit';
    else if (rules.flank && rank % 2 === 1 && d > 45) u.role = 'flank';
    else u.role = 'chase';

    if (u.sees && d < 60) {
      u.path.length = 0;
      return;
    }
    let goal: { x: number; z: number } = player;
    if (u.role === 'flank') {
      const cut = this.lookAhead(player, clamp(speed * 5, 60, 220));
      if (cut) {
        this.graph.at(cut.edge, cut.s, this.at);
        goal = { x: this.at.x, z: this.at.z };
      }
    }
    u.path = this.findPath(u.car, goal) ?? [player.x, player.z];
  }

  /** Way points along the road network from a car to a point. */
  private findPath(car: Body, goal: { x: number; z: number; h?: number }): number[] | null {
    const road = ({ x, z, h }: { x: number; z: number; h?: number }) => {
      const land = landAt(x, z);
      return this.graph.nearest(x, z, 90, (e) => e.drivable && (h === undefined || this.graph.sameFloor(e, h, land)));
    };
    const a = road(car), b = road(goal);
    if (!a || !b) return null;
    const out: number[] = [];
    const walk = (e: GraphEdge, s0: number, s1: number) => {
      const up = s1 >= s0;
      const n = e.cum.length;
      for (let k = 0; k < n; k++) {
        const i = up ? k : n - 1 - k;
        const s = e.cum[i];
        if (up ? s > s0 + 1 && s < s1 : s < s0 - 1 && s > s1) out.push(e.pts[i * 2], e.pts[i * 2 + 1]);
      }
      this.graph.at(e, s1, this.at);
      out.push(this.at.x, this.at.z);
    };
    const ea = this.graph.edges[a.edge], eb = this.graph.edges[b.edge];
    if (ea === eb) walk(ea, a.s, b.s);
    else {
      this.graph.at(ea, a.s, this.at);
      const facing = this.at.dx * Math.sin(car.yaw) + this.at.dz * Math.cos(car.yaw) >= 0;
      const start = facing ? ea.b : ea.a;
      const end = b.s < eb.len / 2 ? eb.a : eb.b;
      const nodes = this.graph.route(start, end);
      if (!nodes) return null;
      let from = start;
      if (nodes[1] === (facing ? ea.a : ea.b) && this.graph.edgeBetween(nodes[0], nodes[1]) === ea) {
        nodes.shift(); // the best way is to turn round
        from = nodes[0];
      }
      walk(ea, a.s, from === ea.b ? ea.len : 0);
      for (let i = 0; i < nodes.length - 1; i++) {
        const e = this.graph.edgeBetween(nodes[i], nodes[i + 1]);
        if (!e) break;
        if (e === eb) break;
        walk(e, e.a === nodes[i] ? 0 : e.len, e.a === nodes[i] ? e.len : 0);
      }
      const last = nodes[nodes.length - 1];
      const via = nodes.length > 1 && this.graph.edgeBetween(nodes[nodes.length - 2], last) === eb ? nodes[nodes.length - 2] : last;
      walk(eb, eb.a === via ? 0 : eb.len, b.s);
    }
    out.push(goal.x, goal.z);
    return out;
  }

  private steer(u: PoliceUnit, player: Body, d: number, dt: number) {
    const c = u.car;
    const v = c.speed;
    const pv = Math.hypot(player.vx, player.vz);
    let tx: number, tz: number;
    let want: number;
    if (u.path.length >= 2) {
      // Drop way points that are behind or already reached, then aim a little ahead along the path.
      const p = u.path;
      while (p.length > 2 && (Math.hypot(p[0] - c.x, p[1] - c.z) < 5 + v * 0.22 || ((p[2] - p[0]) * (c.x - p[0]) + (p[3] - p[1]) * (c.z - p[1]) > 0 && Math.hypot(p[0] - c.x, p[1] - c.z) < 22))) p.splice(0, 2);
      [tx, tz] = [p[0], p[1]];
      want = 80;
      if (p.length > 2) {
        // Slow down for the bend at the next way point.
        const l1 = Math.hypot(p[0] - c.x, p[1] - c.z) || 1, l2 = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1;
        const cos = clamp(((p[0] - c.x) * (p[2] - p[0]) + (p[1] - c.z) * (p[3] - p[1])) / (l1 * l2), -1, 1);
        const bend = Math.acos(cos);
        const corner = bend < 0.25 ? 80 : clamp(24 - bend * 11, 7.5, 24);
        want = Math.sqrt(corner * corner + 2 * 9 * l1);
      }
    } else {
      const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
      const side = u.slot % 2 ? 1 : -1;
      const lead = clamp(d / 45, 0, 0.9);
      let along = 0, across = 0;
      want = pv + clamp(d * 0.9, 4, 30);
      if (u.role === 'pit') {
        // Aim for the rear quarter, then lean on it.
        along = -1.6;
        across = d < 8 ? side * 0.4 : side * 2.1;
        want = pv + (d < 10 ? 5 : 16);
      } else if (u.role === 'box') {
        const s = u.slot % 4;
        along = pv < 7 ? [2.6, -2.6, 0, 0][s] : [7, -1, 6, -4][s];
        across = [0, 0, 2, -2][s];
        want = pv + clamp(d * 0.8, 1.5, 22);
      } else if (pv < 5) {
        const s = u.slot % 4;
        along = [-2, 2.4, 0.5, -0.5][s];
        across = [0, 0, 1.4, -1.4][s];
      }
      tx = player.x + player.vx * lead + fx * along - fz * across;
      tz = player.z + player.vz * lead + fz * along + fx * across;
      // Patrol cars tail and hem in; only the aggressive roles shove.
      if (u.role === 'chase' && d < 7.5) want = Math.max(0, pv - 1);
      else if (u.role === 'box' && d < 6.5 && pv < 8) want = pv * 0.5;
      // Ease up to a stationary car instead of bouncing off it.
      if (pv < 3 && u.role !== 'ram') want = clamp((d - 3) * 1.6, 1.2, 22);
      else if (pv < 3) want = clamp((d - 3) * 2.4, 2.5, 24);
    }
    // Arrive with the player's own speed instead of slamming into a stationary car.
    if (u.role !== 'ram' && u.role !== 'pit') want = Math.min(want, pv + 3 + Math.sqrt(2 * 7 * Math.max(0, d - 5)));
    const err = wrapAngle(Math.atan2(tx - c.x, tz - c.z) - c.yaw);
    const i = u.input;

    // Reverse out when wedged.
    const near = d < 6.5;
    u.stuck = v < 1.2 && !near ? u.stuck + dt : Math.max(0, u.stuck - dt * 2);
    if (u.reverse > 0) {
      u.reverse -= dt;
      i.throttle = 0;
      i.brake = 1;
      i.handbrake = false;
      i.steer = clamp(err * 1.5, -1, 1);
      return;
    }
    if (u.stuck > 1.3 && u.stuck < 4) {
      u.reverse = 1.1;
      u.stuck += 0.6;
    }
    if (Math.abs(err) > 2.2 && v < 9 && !near) {
      u.reverse = 0.9;
      return;
    }
    i.steer = clamp(-err * 2.1, -1, 1);
    want *= 1 - 0.55 * clamp(Math.abs(err) - 0.35, 0, 1);
    // Units that have fallen behind drive harder.
    if (d > 120) want *= 1.1;
    i.handbrake = Math.abs(err) > 1.1 && v > 11;
    if (v < want) {
      i.throttle = clamp((want - v) * 0.5, 0.15, 1);
      i.brake = 0;
    } else {
      i.throttle = 0;
      i.brake = v - want > 1.5 ? clamp((v - want) * 0.18, 0, 1) : 0;
    }
  }

  private flyTime = 0;

  private fly(dt: number, player: Body, rules: HeatRules) {
    const h = this.heli;
    if (!rules.helicopter) {
      h.active = false;
      return;
    }
    const t = (this.flyTime += dt);
    if (!h.active) {
      Object.assign(h, { active: true, x: player.x + 160, z: player.z + 120, y: 75, spotX: player.x + 30, spotZ: player.z + 20 });
    }
    // Lags behind, so hard turns can shake the beam off for a moment.
    const gx = player.x + player.vx * 0.8 + Math.sin(t * 0.25) * 26, gz = player.z + player.vz * 0.8 + Math.cos(t * 0.25) * 26;
    const k = 1 - Math.exp(-0.9 * dt);
    const mx = (gx - h.x) * k, mz = (gz - h.z) * k;
    h.x += mx;
    h.z += mz;
    h.y += (44 - h.y) * k;
    const sp = Math.hypot(mx, mz) / Math.max(dt, 1e-4);
    if (sp > 2) h.yaw += wrapAngle(Math.atan2(mx, mz) - h.yaw) * Math.min(1, dt * 1.6);
    h.tilt += (clamp(sp / 60, 0, 0.35) - h.tilt) * Math.min(1, dt * 2);
    const s = 1 - Math.exp(-2.6 * dt);
    h.spotX += (player.x + player.vx * 0.25 - h.spotX) * s;
    h.spotZ += (player.z + player.vz * 0.25 - h.spotZ) * s;
  }
}
