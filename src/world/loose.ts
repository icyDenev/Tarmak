import * as THREE from 'three';
import { clamp } from '../util';
import type { CollisionWorld } from './collision';
import { floorAt } from './floor';

const G = 9.81;

/** A car as loose things meet it. */
export interface Mover {
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  yawRate: number;
  mass: number;
  hl: number;
  hw: number;
  /** Height of the roof and of the bonnet, and the stretch of the car that the roof covers. */
  top?: number;
  bonnet?: number;
}
/** Tells a car what a loose thing did to it: world contact, push on the car, closing speed, the other mass. */
export type Struck = (x: number, y: number, z: number, nx: number, ny: number, nz: number, speed: number, mass: number) => void;

/** Points of a box, for things without a shape of their own. */
export function boxPoints(h: THREE.Vector3): Float32Array {
  const out = new Float32Array(24);
  for (let c = 0; c < 8; c++) out.set([c & 1 ? h.x : -h.x, c & 2 ? h.y : -h.y, c & 4 ? h.z : -h.z], c * 3);
  return out;
}

/** The points of a cloud that can touch a floor, seen from 26 directions. */
export function hullPoints(cloud: Float32Array): Float32Array {
  const pick = new Set<number>();
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (!x && !y && !z) continue;
    let best = -Infinity, k = 0;
    for (let i = 0; i < cloud.length; i += 3) {
      const d = cloud[i] * x + cloud[i + 1] * y + cloud[i + 2] * z;
      if (d > best) [best, k] = [d, i];
    }
    pick.add(k);
  }
  const out = new Float32Array(pick.size * 3);
  [...pick].forEach((k, i) => out.set(cloud.subarray(k, k + 3), i * 3));
  return out;
}

const r = new THREE.Vector3(), vp = new THREE.Vector3(), t = new THREE.Vector3(), j = new THREE.Vector3(), n = new THREE.Vector3();
const dq = new THREE.Quaternion(), qi = new THREE.Quaternion();
const under = { y: 0, vx: 0, vz: 0, car: null as Mover | null };
const UP = new THREE.Vector3(0, 1, 0);

/** Something that has come loose: it falls, tumbles, slides, lands on cars, is hit by them and comes to rest. */
export class RigidBody {
  readonly q = new THREE.Quaternion();
  readonly w = new THREE.Vector3();
  asleep = false;
  /** Height of the lowest point above whatever is under it, after the last step. */
  gap = 0;
  /** Hardest landing of the last step, in m/s. */
  thud = 0;
  /** Carries foliage, which rustles off when it is shaken. */
  leafy = false;
  /** Lowest and highest point, and reach from the middle, after the last step. */
  lowest = 0;
  highest = 0;
  readonly reach: number;
  private readonly inv: THREE.Vector3;
  private still = 0;
  private way = 0;
  private age = 0;
  /** How often it has been tipped off an edge since it was last moved. */
  private tips = 0;
  private readonly was = new THREE.Vector3();
  private readonly wasQ = new THREE.Quaternion();
  /** Points relative to the middle, turned the way the body is now. */
  private readonly now: Float32Array;

  constructor(
    readonly pos: THREE.Vector3,
    readonly half: THREE.Vector3,
    readonly v: THREE.Vector3,
    readonly mass = 5,
    readonly points: Float32Array = boxPoints(half),
    /** Air drag: how fast a light, flat thing is braked. */
    readonly air = 0.03,
    readonly friction = 0.5,
    readonly bounce = 0.25,
  ) {
    const h = half.clone().max(MIN);
    // Boughs that reach out further than the box carry weight too.
    for (let i = 0; i < points.length; i++) h.setComponent(i % 3, Math.max(h.getComponent(i % 3), Math.abs(points[i]) * 0.55));
    // Inverse inertia of a solid box, per unit of mass.
    this.inv = new THREE.Vector3(3 / (h.y * h.y + h.z * h.z), 3 / (h.x * h.x + h.z * h.z), 3 / (h.x * h.x + h.y * h.y));
    this.now = new Float32Array(points.length);
    let far = 0;
    for (let i = 0; i < points.length; i += 3) far = Math.max(far, Math.hypot(points[i], points[i + 1], points[i + 2]));
    this.reach = far;
    this.turnPoints();
  }

  private turnPoints() {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < this.points.length; i += 3) {
      r.set(this.points[i], this.points[i + 1], this.points[i + 2]).applyQuaternion(this.q);
      this.now[i] = r.x;
      this.now[i + 1] = r.y;
      this.now[i + 2] = r.z;
      lo = Math.min(lo, r.y);
      hi = Math.max(hi, r.y);
    }
    this.lowest = this.pos.y + lo;
    this.highest = this.pos.y + hi;
  }

  private turn(v: THREE.Vector3) {
    qi.copy(this.q).conjugate();
    return v.applyQuaternion(qi).multiply(this.inv).applyQuaternion(this.q);
  }
  /** Change of speed along `dir` at `at` for a unit push there, per unit of mass. */
  private ease(at: THREE.Vector3, dir: THREE.Vector3) {
    t.copy(at).cross(dir);
    const x = t.x, y = t.y, z = t.z;
    this.turn(t);
    return 1 + x * t.x + y * t.y + z * t.z;
  }
  private push(by: THREE.Vector3, at: THREE.Vector3) {
    this.v.add(by);
    this.w.add(this.turn(t.copy(at).cross(by)));
  }
  private pointVelocity(at: THREE.Vector3) {
    return vp.copy(this.w).cross(at).add(this.v);
  }

  wake() {
    if (this.asleep) this.tips = 0;
    this.asleep = false;
    this.still = 0;
  }

  /** A blow at `at`, seen from the middle, that gives the metal there the velocity `v`. */
  strike(at: THREE.Vector3, v: THREE.Vector3) {
    this.wake();
    if (v.lengthSq() < 1e-6) return;
    this.push(j.copy(v).divideScalar(this.ease(at, n.copy(v).normalize())), at);
  }

  step(dt: number, world?: CollisionWorld, cars: readonly Mover[] = NOBODY, struck?: (car: Mover) => Struck | undefined) {
    this.thud = 0;
    this.age += dt;
    if (this.asleep) return;
    this.v.y -= G * dt;
    this.v.multiplyScalar(1 / (1 + this.air * this.v.length() * dt));
    this.w.multiplyScalar(1 - 0.3 * dt);
    if (this.w.lengthSq() > 1600) this.w.setLength(40);
    this.pos.addScaledVector(this.v, dt);
    dq.set(this.w.x * dt * 0.5, this.w.y * dt * 0.5, this.w.z * dt * 0.5, 0).multiply(this.q);
    this.q.set(this.q.x + dq.x, this.q.y + dq.y, this.q.z + dq.z, this.q.w + dq.w).normalize();
    this.turnPoints();

    // Walls are looked for after every few centimetres of travel, not in every step.
    this.way += Math.hypot(this.v.x, this.v.z) * dt;
    if (world && this.way > 0.06) {
      this.way = 0;
      this.meetWalls(world);
    }

    // What is under each point: the ground, or the top of a car.
    let near = false;
    for (const c of cars) if (Math.abs(c.x - this.pos.x) + Math.abs(c.z - this.pos.z) < this.reach * 1.5 + 4.5) near = true;
    let riding = false;
    let touching = 0, deep = 0, lowest = Infinity;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.now.length; i += 3) {
        r.set(this.now[i], this.now[i + 1], this.now[i + 2]);
        const x = this.pos.x + r.x, y = this.pos.y + r.y, z = this.pos.z + r.z;
        this.below(x, y, z, near ? cars : NOBODY);
        const gap = y - under.y;
        if (pass === 0) {
          lowest = Math.min(lowest, gap);
          deep = Math.max(deep, -gap);
          if (gap < 0.012) touching++;
          if (under.car && gap < 0.012) riding = true;
        }
        if (gap > 0.002) continue;
        this.pointVelocity(r);
        vp.x -= under.vx;
        vp.z -= under.vz;
        if (vp.y >= 0) continue;
        const drop = -vp.y;
        this.thud = Math.max(this.thud, drop);
        const slide = Math.hypot(vp.x, vp.z);
        const sx = vp.x, sz = vp.z;
        const jn = ((drop > 1 ? 1 + this.bounce : 1) * drop) / this.ease(r, UP);
        this.push(j.set(0, jn, 0), r);
        if (slide > 1e-3) {
          n.set(sx / slide, 0, sz / slide);
          const jt = Math.min(this.friction * jn, slide / this.ease(r, n));
          this.push(j.copy(n).multiplyScalar(-jt), r);
        }
        if (under.car && pass === 0 && drop > 1.5) struck?.(under.car)?.(x, y, z, 0, -1, 0, drop, this.mass);
      }
      if (!touching) break;
    }
    this.gap = lowest;
    if (deep > 0.002) this.pos.y += Math.min(deep - 0.002, 0.02 + deep * 0.5);
    // Bending and grit take up the last small movements, which rigid contacts would keep passing around.
    if (touching > 1 && !riding && this.v.lengthSq() + this.w.lengthSq() * this.reach * this.reach < 0.12) {
      this.v.multiplyScalar(1 - 14 * dt);
      this.w.multiplyScalar(1 - 14 * dt);
    }
    // At rest means that no part of it has gone anywhere for a while; trembling in place does not count.
    const turned = 2 * Math.acos(Math.min(1, Math.abs(this.q.dot(this.wasQ)))) * this.reach;
    if (!touching || riding || turned + this.pos.distanceTo(this.was) > 0.03) {
      this.was.copy(this.pos);
      this.wasQ.copy(this.q);
      this.still = 0;
    } else this.still += dt;
    if (this.still > 0.45) {
      // Standing on an edge or a corner is not rest: tip it over.
      if (touching < 3 && this.tips < 4) {
        this.tips++;
        this.w.x += (Math.random() - 0.5) * 0.8;
        this.w.z += (Math.random() - 0.5) * 0.8;
        this.still = 0;
      } else this.asleep = true;
    }
  }

  /** Height and speed of the ground or car roof under a point. */
  private below(x: number, y: number, z: number, cars: readonly Mover[]) {
    under.y = floorAt(x, z);
    under.vx = under.vz = 0;
    under.car = null;
    for (const c of cars) {
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz > 9) continue;
      const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
      const along = dx * s + dz * k, across = dx * k - dz * s;
      if (Math.abs(along) > c.hl * 0.96 || Math.abs(across) > c.hw * 0.9) continue;
      const top = floorAt(c.x, c.z) + carTop(c, along);
      // Whatever is far below the top is beside or under the car, not on it.
      if (y < top - 0.3) continue;
      under.y = top;
      under.vx = c.vx + c.yawRate * dz;
      under.vz = c.vz - c.yawRate * dx;
      under.car = c;
    }
  }

  private meetWalls(world: CollisionWorld) {
    // The middle and both ends of the longest side.
    const { x: hx, y: hy, z: hz } = this.half;
    const long = hy >= hx && hy >= hz ? 1 : hx >= hz ? 0 : 2;
    const size = Math.max(0.08, Math.min(0.45, long === 0 ? Math.min(hy, hz) : long === 1 ? Math.min(hx, hz) : Math.min(hx, hy)));
    for (let k = 0; k < 3; k++) {
      r.set(0, 0, 0);
      if (k) r.setComponent(long, (k === 1 ? 1 : -1) * (this.half.getComponent(long) - size));
      r.applyQuaternion(this.q);
      const hit = world.nearestWall(this.pos.x + r.x, this.pos.z + r.z, size);
      if (!hit) continue;
      this.pos.x += hit.nx * hit.depth;
      this.pos.z += hit.nz * hit.depth;
      this.pointVelocity(r);
      const into = -(vp.x * hit.nx + vp.z * hit.nz);
      if (into <= 0) continue;
      n.set(hit.nx, 0, hit.nz);
      this.push(j.copy(n).multiplyScalar((1.25 * into) / this.ease(r, n)), r);
    }
  }

  /**
   * Meet a car from the side. Momentum is shared, so a hub cap is swept away and a tree trunk stops the car.
   * Returns the closing speed.
   */
  meetCar(c: Mover, struck?: Struck): number {
    const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
    const far = this.reach + 3.2;
    if (dx * dx + dz * dz > far * far) return 0;
    const ground = floorAt(c.x, c.z);
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
    if (this.lowest > ground + (c.top ?? 1.4)) return 0;
    const thick = this.highest - floorAt(this.pos.x, this.pos.z);
    const moving = (c.vx - this.v.x) ** 2 + (c.vz - this.v.z) ** 2;
    if (moving < 0.09) return 0;
    // The point of the body that is furthest inside the car. Long things are sampled along their length.
    let best = 0, bx = 0, by = 0, bz = 0, nx = 0, nz = 0;
    const probe = (px: number, py: number, pz: number) => {
      const x = this.pos.x + px - c.x, y = this.pos.y + py - ground, z = this.pos.z + pz - c.z;
      const along = x * s + z * k, across = x * k - z * s;
      const da = c.hl - Math.abs(along), db = c.hw - Math.abs(across);
      if (da <= 0 || db <= 0 || y < 0.14 || y > carTop(c, along) - 0.05) return;
      // Leave through the side the car is moving into.
      const ahead = (c.vx - this.v.x) * s + (c.vz - this.v.z) * k;
      const nose = da < db * 1.3 || (Math.abs(ahead) > 4 && da < Math.abs(ahead) * 0.03 + 0.25);
      const d = nose ? da : db;
      if (d <= best) return;
      best = d;
      [bx, by, bz] = [px, py, pz];
      const f = nose ? Math.sign(along) : Math.sign(across);
      [nx, nz] = nose ? [s * f, k * f] : [k * f, -s * f];
    };
    const p = this.now;
    for (let i = 0; i < p.length; i += 3) probe(p[i], p[i + 1], p[i + 2]);
    if (this.reach > 0.6) {
      const { x: hx, y: hy, z: hz } = this.half;
      const long = hy >= hx && hy >= hz ? 1 : hx >= hz ? 0 : 2;
      const len = this.half.getComponent(long);
      const count = Math.min(24, Math.ceil(len / 0.3));
      for (let i = -count; i <= count; i++) {
        r.set(0, 0, 0).setComponent(long, (len * i) / count).applyQuaternion(this.q);
        probe(r.x, r.y, r.z);
      }
    }
    if (best <= 0) {
      this.runOver(c, s, k, ground, thick, struck);
      return 0;
    }
    this.wake();
    r.set(bx, by, bz);
    n.set(nx, 0, nz);
    this.pointVelocity(r);
    const cx = this.pos.x + bx - c.x, cz = this.pos.z + bz - c.z;
    const vn = (c.vx + c.yawRate * cz - vp.x) * nx + (c.vz - c.yawRate * cx - vp.z) * nz;
    const share = this.mass / (this.mass + c.mass);
    this.pos.x += nx * best * (1 - share);
    this.pos.z += nz * best * (1 - share);
    c.x -= nx * best * share * 0.5;
    c.z -= nz * best * share * 0.5;
    if (vn <= 0) return 0;
    const inertia = (c.mass * (c.hl * c.hl + c.hw * c.hw)) / 3;
    const arm = cz * nx - cx * nz;
    const imp = (1.1 * vn) / (this.ease(r, n) / this.mass + 1 / c.mass + (arm * arm) / inertia);
    // Metal that is struck low climbs a little.
    this.push(j.copy(n).multiplyScalar(imp / this.mass).setY(Math.min(2.5, vn * 0.08 * (1 - share))), r);
    c.vx -= (nx * imp) / c.mass;
    c.vz -= (nz * imp) / c.mass;
    c.yawRate = clamp(c.yawRate - (imp * arm) / inertia, -5, 5);
    // Half of what the car felt went into its bodywork.
    struck?.(this.pos.x + bx, this.pos.y + by, this.pos.z + bz, -nx, 0, -nz, vn, this.mass);
    return vn;
  }

  /** Flat things pass under the car: a wheel presses them down, flips them, and jolts. */
  private runOver(c: Mover, s: number, k: number, ground: number, thick: number, struck?: Struck) {
    if (this.lowest > ground + 0.12 || this.age < this.pressed) return;
    const speed = Math.hypot(c.vx, c.vz);
    if (speed < 0.6 || (this.v.x - c.vx) ** 2 + (this.v.z - c.vz) ** 2 < speed * speed * 0.2) return;
    // The longest side, as a line on the road.
    const { x: hx, y: hy, z: hz } = this.half;
    const long = hy >= hx && hy >= hz ? 1 : hx >= hz ? 0 : 2;
    const len = this.half.getComponent(long);
    n.set(0, 0, 0).setComponent(long, 1).applyQuaternion(this.q);
    const girth = 0.14 + Math.min(0.3, Math.max(long === 0 ? 0 : hx, long === 2 ? 0 : hz, long === 1 ? 0 : hy));
    for (let i = 0; i < 4; i++) {
      const f = c.hl * (i < 2 ? 0.6 : -0.6), o = c.hw * (i % 2 ? -0.84 : 0.84);
      const wx = c.x + s * f + k * o - this.pos.x, wz = c.z + k * f - s * o - this.pos.z;
      const along = clamp(wx * n.x + wz * n.z, -len, len);
      if (Math.hypot(wx - n.x * along, wz - n.z * along) > girth) continue;
      if (Math.abs(this.pos.y + n.y * along - ground) > 0.45) continue;
      this.wake();
      this.pressed = this.age + 0.12;
      r.copy(n).multiplyScalar(along);
      const light = clamp(25 / this.mass, 0.22, 1);
      const side = i % 2 ? -1 : 1;
      this.push(j.set(c.vx * 0.3 + k * side * speed * 0.05, Math.min(2.2, 0.4 + speed * 0.05), c.vz * 0.3 - s * side * speed * 0.05).multiplyScalar(light), r);
      struck?.(this.pos.x + r.x, ground, this.pos.z + r.z, 0, 1, 0, Math.min(speed, 12) * Math.min(1, thick * 3), this.mass);
      return;
    }
  }
  private pressed = 0;
}
const MIN = new THREE.Vector3(0.05, 0.05, 0.05);
const NOBODY: readonly Mover[] = [];

/** Height of a car's upper surface, `along` metres ahead of its middle. */
function carTop(c: Mover, along: number) {
  const roof = c.top ?? 1.42, bonnet = c.bonnet ?? roof * 0.66;
  const f = along / c.hl;
  // Windscreen and rear window slope between the levels.
  const k = f > 0 ? clamp((0.5 - f) / 0.3, 0, 1) : clamp((f + 0.95) / 0.25, 0, 1);
  return bonnet + (roof - bonnet) * k;
}

/** Everything that has come loose in a run. */
export class LooseThings {
  readonly bodies: RigidBody[] = [];
  /** Foliage that was shaken since the owner last looked, with the speed of the blow. */
  readonly rustled: { body: RigidBody; speed: number }[] = [];

  constructor(private world: CollisionWorld, private limit = 140) {}

  add(b: RigidBody) {
    this.bodies.push(b);
    // The oldest resting things leave the simulation first; they stay visible where they lie.
    if (this.bodies.length > this.limit) {
      const i = this.bodies.findIndex((o) => o.asleep);
      this.bodies.splice(Math.max(0, i), 1);
    }
    return b;
  }
  remove(b: RigidBody) {
    const i = this.bodies.indexOf(b);
    if (i >= 0) this.bodies.splice(i, 1);
  }
  clear() {
    this.bodies.length = 0;
  }

  step(dt: number, cars: readonly Mover[], struck?: (car: Mover) => Struck | undefined) {
    for (const b of this.bodies) {
      let blow = 0;
      for (const c of cars) if (c.vx * c.vx + c.vz * c.vz > 0.04 || !b.asleep) blow = Math.max(blow, b.meetCar(c, struck?.(c)));
      b.step(dt, this.world, cars, struck);
      if (b.leafy && Math.max(blow, b.thud) > 1.5 && this.rustled.length < 4) this.rustled.push({ body: b, speed: Math.max(blow, b.thud) });
    }
  }
}
