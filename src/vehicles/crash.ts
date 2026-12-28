import * as THREE from 'three';
import { clamp } from '../util';
import { type Body, CRUSH_A, CRUSH_B, CRUSH_MAX, crushForce, type CollisionWorld, type Hole, NARROW, type Obb, type WallHit } from '../world/collision';
import type { Bruises } from './bruises';
import { type Crumple, OUTLINE } from './crumple';
import type { DriveInput } from './physics';
import { MASONRY, SHOPFRONT, type SoftCrash } from './softcrash';

export type HitKind = 'post' | 'wall' | 'car';

export interface Impact {
  strength: number;
  x: number;
  z: number;
  /** Direction the car was pushed. */
  nx: number;
  nz: number;
  kind: HitKind;
  wall: WallHit | null;
  /** The post that was hit, or -1. */
  post: number;
}

/** One place where the outline of the car is inside something. */
interface Contact {
  /** Outline point, or the closest part of the outline, on the undamaged car. */
  lx: number;
  lz: number;
  /** World position relative to the car's middle. */
  ox: number;
  oz: number;
  nx: number;
  nz: number;
  depth: number;
  /** Metres of structure behind it, and the narrowness of what is being hit. */
  width: number;
  radius: number;
  kind: HitKind;
  /** Newtons after which the other side gives way. */
  hold: number;
  post: number;
  wall: number;
  hole: Hole | null;
  other: (Body & { bruises: Bruises }) | null;
}

/** Bumpers spring back from this much. */
const SPRING = 0.045;
/** The middle of a bumper, where the crash structure sits. */
const BUMPER_Y = 0.52;
/** Doors resist less than the ends of a car do. */
const SIDE = 0.62;
/** Slower than this, in m/s, a car only leans on them. */
const MASONRY_FROM = 5, SHOPFRONT_FROM = 2.5;
/** Hit faster than this, in m/s, by something that stops more than this many newtons, the car is run as a soft body. */
const HARD_FROM = 2.5, HARD = 20e3;
const COAST: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false };

/**
 * Collides the player's car, in the shape it has now, with walls, posts and other cars. Whatever it
 * hits pushes back only as hard as the metal can: the rest of the speed goes on folding the car until
 * it has all been used up, a few steps later.
 */
export class CrashSolver {
  /** The hardest contact of the last step. */
  readonly impact: Impact = { strength: 0, x: 0, z: 0, nx: 0, nz: 0, kind: 'wall', wall: null, post: -1 };
  /** Cars that were touched in the last step, with the closing speed. */
  readonly struck = new Map<object, number>();
  /** Speed taken out of the car in the last step, in m/s. */
  jerk = 0;
  /** Places where a wall gave way in the last step. */
  readonly breaches: Hole[] = [];
  private contacts: Contact[] = [];
  private walls: number[] = [];
  private posts: number[] = [];
  private seg: number[] = [0, 0, 0, 0];
  private world: Float32Array = new Float32Array(OUTLINE * 2);
  private give = new Map<number, number>();
  private d = new THREE.Vector3();

  constructor(readonly car: Body & { shock?: number }, readonly crumple: Crumple, private scene: CollisionWorld, readonly soft: SoftCrash | null = null) {}

  step(dt: number, others: readonly (Body & { bruises: Bruises })[], input = COAST) {
    const { car, crumple, scene, soft } = this;
    this.impact.strength = this.jerk = 0;
    this.breaches.length = 0;
    this.struck.clear();
    this.contacts.length = 0;
    if (soft?.active) {
      this.fold(dt, others, input);
      return;
    }
    const reach = Math.hypot(car.hl, car.hw) + 0.1;
    scene.near(car.x, car.z, reach, this.walls, this.posts);
    const close = others.filter((o) => o !== car && Math.hypot(o.x - car.x, o.z - car.z) < reach + Math.hypot(o.hl, o.hw));
    if (!this.walls.length && !this.posts.length && !close.length) {
      if (this.give.size) this.give.clear();
      return;
    }
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    for (let k = 0; k < OUTLINE; k++) {
      const lx = crumple.outline[k * 2], lz = crumple.outline[k * 2 + 1];
      crumple.sample(lx, BUMPER_Y, lz, this.d);
      const x = lx + this.d.x, z = lz + this.d.z;
      this.world[k * 2] = x * c + z * s;
      this.world[k * 2 + 1] = z * c - x * s;
    }
    for (const i of this.walls) this.meetWall(i, s, c);
    for (const h of scene.holes) if (Math.abs(h.x - car.x) + Math.abs(h.z - car.z) < 9) this.meetHoleEnd(h, s, c);
    for (const id of this.posts) {
      const p = scene.post(id);
      this.meetDisc(p.x, p.z, p.r, { kind: 'post', hold: p.rule?.strength ?? Infinity, post: id });
    }
    for (const o of close) this.meetCar(o);
    if (!this.contacts.length) return;
    if (soft && this.contacts.some((k) => this.hard(k))) {
      soft.start(dt);
      this.fold(dt, others, input);
    } else this.solve(dt, s, c);
  }

  private fold(dt: number, others: readonly (Body & { bruises: Bruises })[], input: DriveInput) {
    const soft = this.soft!;
    soft.step(dt, others.filter((o) => o !== this.car), input, this);
    this.jerk = soft.jerk;
  }
  /** Is this more than a nudge? Thin posts and shop windows break without folding the car. */
  private hard(k: Contact) {
    const { car } = this;
    const o = k.other;
    const vx = car.vx + car.yawRate * k.oz - (o?.vx ?? 0), vz = car.vz - car.yawRate * k.ox - (o?.vz ?? 0);
    return -(vx * k.nx + vz * k.nz) > HARD_FROM && k.hold > HARD;
  }

  private add(k: number, ox: number, oz: number, nx: number, nz: number, depth: number, extra: Partial<Contact>) {
    const { crumple, car } = this;
    const lx = crumple.outline[k * 2], lz = crumple.outline[k * 2 + 1];
    // Outline points sit about this far apart, along the end or along the side.
    const width = Math.abs(nx * Math.sin(car.yaw) + nz * Math.cos(car.yaw)) > 0.7 ? (car.hw * 8) / OUTLINE : (car.hl * 8) / OUTLINE;
    this.contacts.push({ lx, lz, ox, oz, nx, nz, depth, width, radius: 0.26, kind: 'wall', hold: Infinity, post: -1, wall: -1, hole: null, other: null, ...extra });
  }

  private meetWall(i: number, s: number, c: number) {
    const { car, scene, seg, world, crumple } = this;
    const tag = scene.segment(i, seg);
    const [x0, z0, x1, z1] = [seg[0] - car.x, seg[1] - car.z, seg[2] - car.x, seg[3] - car.z];
    const ex = x1 - x0, ez = z1 - z0;
    const len = Math.hypot(ex, ez);
    if (len < 1e-3) return;
    // Facing the car's middle.
    let nx = -ez / len, nz = ex / len;
    if (-(x0 * nx + z0 * nz) < 0) [nx, nz] = [-nx, -nz];
    if (tag > 0) {
      // A parked car: once touched with any force it becomes a car like the others.
      for (let k = 0; k < OUTLINE; k++) {
        const u = ((world[k * 2] - x0) * ex + (world[k * 2 + 1] - z0) * ez) / (len * len);
        if (u > 0 && u < 1 && (world[k * 2] - x0) * nx + (world[k * 2 + 1] - z0) * nz < 0 && Math.hypot(car.vx, car.vz) > 0.8) {
          scene.wake(tag - 1);
          return;
        }
      }
    }
    for (let k = 0; k < OUTLINE; k++) {
      const x = world[k * 2], z = world[k * 2 + 1];
      const out = (x - x0) * nx + (z - z0) * nz;
      if (out >= 0) continue;
      // The line from the car's spine to this point has to cross the wall.
      const spine = clamp(crumple.outline[k * 2 + 1], -car.hl + car.hw, car.hl - car.hw) * 0.5;
      const ax = spine * s, az = spine * c;
      const from = (ax - x0) * nx + (az - z0) * nz;
      if (from <= 0) continue;
      const t = from / (from - out);
      const hx = ax + (x - ax) * t, hz = az + (z - az) * t;
      const u = ((hx - x0) * ex + (hz - z0) * ez) / (len * len);
      if (u < 0 || u > 1) continue;
      const shop = tag === -2;
      const hole = tag < 0 ? scene.holeAt(hx + car.x, hz + car.z, nx, nz) : null;
      let depth = -out;
      if (hole) {
        depth -= hole.depth;
        if (depth <= 0 || hole.depth >= hole.limit) continue;
      } else if (tag < 0 && depth > 0.3) {
        // Deep inside a hole and touching its edge: slide back sideways instead of being spat out.
        const h = scene.holes.find((o) => o.nx * nx + o.nz * nz > 0.9 && Math.abs((hx + car.x - o.x) * o.nx + (hz + car.z - o.z) * o.nz) < 0.3 && Math.abs((hx + car.x - o.x) * o.nz - (hz + car.z - o.z) * o.nx) < o.half + 0.8);
        if (h && depth <= h.depth + 0.1) {
          const lat = (hx + car.x - h.x) * h.nz - (hz + car.z - h.z) * h.nx;
          const f = -Math.sign(lat);
          this.add(k, x, z, h.nz * f, -h.nx * f, Math.abs(lat) - h.half, { wall: i });
          continue;
        }
      }
      this.add(k, x, z, nx, nz, depth, { wall: i, hole, hold: tag >= 0 ? Infinity : shop ? SHOPFRONT : MASONRY });
    }
    // The end of a wall is a sharp corner that cuts in between the outline points.
    if (tag <= 0) for (const [x, z] of [[x0, z0], [x1, z1]]) if (Math.abs(x) + Math.abs(z) < 8) this.meetDisc(x + car.x, z + car.z, 0.03, { kind: 'wall', wall: i });
  }

  /** What stands behind a broken wall: rubble, a counter, the next room. */
  private meetHoleEnd(h: Hole, s: number, c: number) {
    const { car, world, crumple } = this;
    const x0 = h.x - h.nx * h.limit - car.x, z0 = h.z - h.nz * h.limit - car.z;
    for (let k = 0; k < OUTLINE; k++) {
      const x = world[k * 2] - x0, z = world[k * 2 + 1] - z0;
      const out = x * h.nx + z * h.nz;
      if (out >= 0 || Math.abs(x * h.nz - z * h.nx) > h.half + 0.5) continue;
      const spine = clamp(crumple.outline[k * 2 + 1], -car.hl + car.hw, car.hl - car.hw) * 0.5;
      if ((spine * s - x0) * h.nx + (spine * c - z0) * h.nz <= 0) continue;
      this.add(k, world[k * 2], world[k * 2 + 1], h.nx, h.nz, -out, { hole: h });
    }
  }

  /** A post, the corner of a wall or the corner of a car. */
  private meetDisc(px: number, pz: number, r: number, extra: Partial<Contact>) {
    const { car, world } = this;
    const x = px - car.x, z = pz - car.z;
    const speed = Math.hypot(car.vx, car.vz) || 1;
    let best = Infinity, least = Infinity, bx = 0, bz = 0, bk = 0;
    let inside = true;
    for (let k = 0; k < OUTLINE; k++) {
      const m = (k + 1) % OUTLINE;
      const ax = world[k * 2], az = world[k * 2 + 1];
      const ex = world[m * 2] - ax, ez = world[m * 2 + 1] - az;
      const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      const qx = ax + ex * t, qz = az + ez * t;
      const d = (x - qx) ** 2 + (z - qz) ** 2;
      if (ex * (z - az) - ez * (x - ax) > 0) inside = false;
      // A deep post came in against the motion, even where another side of the car is closer by now.
      const l = Math.hypot(ex, ez) || 1;
      const against = Math.max(0, (car.vx * ez - car.vz * ex) / (l * speed)) * Math.min(speed, 25) * 0.035;
      const cost = Math.sqrt(d) - against;
      if (cost < least) {
        least = cost;
        best = d;
        bx = qx;
        bz = qz;
        bk = t < 0.5 ? k : m;
      }
    }
    // Dented outlines are not convex; a point close to the spine is inside whatever the edges say.
    if (!inside && best > 0.0004) {
      let cross = false;
      for (let k = 0; k < OUTLINE; k++) {
        const m = (k + 1) % OUTLINE;
        const az = world[k * 2 + 1], bz2 = world[m * 2 + 1];
        if (az > z !== bz2 > z && x < ((world[m * 2] - world[k * 2]) * (z - az)) / (bz2 - az) + world[k * 2]) cross = !cross;
      }
      inside = cross;
    }
    const d = Math.sqrt(best);
    const depth = inside ? r + d : r - d;
    if (depth <= 0) return;
    let nx = inside ? x - bx : bx - x, nz = inside ? z - bz : bz - z;
    const l = Math.hypot(nx, nz);
    // Right on the outline the direction is lost: push against the motion.
    if (l < 0.02) [nx, nz] = [-car.vx / speed, -car.vz / speed];
    else [nx, nz] = [nx / l, nz / l];
    this.add(bk, bx, bz, nx, nz, depth, { width: NARROW, radius: 0.2 + r * 0.5, ...extra });
  }

  private meetCar(o: Body & { bruises: Bruises }) {
    const { car, world } = this;
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    const b = o.bruises;
    const front = o.hl - b[0] * 0.55, rear = o.hl - b[1] * 0.55, left = o.hw - b[2] * 0.3, right = o.hw - b[3] * 0.3;
    const bx = o.x - car.x, bz = o.z - car.z;
    // Speed of the car as the other one sees it decides through which side it came in.
    const vx = car.vx - o.vx, vz = car.vz - o.vz;
    const va = vx * s + vz * c, vl = vx * c - vz * s;
    for (let k = 0; k < OUTLINE; k++) {
      const x = world[k * 2] - bx, z = world[k * 2 + 1] - bz;
      const along = x * s + z * c, across = x * c - z * s;
      const f = front - along, r = rear + along, l = left - across, e = right + across;
      if (f <= 0 || r <= 0 || l <= 0 || e <= 0) continue;
      const cost = (d: number, into: number) => d - clamp(into, 0, 20) * 0.02;
      const sides = [cost(f, -va), cost(r, va), cost(l, -vl), cost(e, vl)];
      const m = sides.indexOf(Math.min(...sides));
      const depth = [f, r, l, e][m];
      const [nx, nz] = m === 0 ? [s, c] : m === 1 ? [-s, -c] : m === 2 ? [c, -s] : [-c, s];
      this.add(k, world[k * 2], world[k * 2 + 1], nx, nz, depth, { kind: 'car', other: o, radius: 0.3 });
    }
    for (const [f, l] of [[front, left], [front, -right], [-rear, -right], [-rear, left]])
      this.meetDisc(o.x + s * f + c * l, o.z + c * f - s * l, 0.06, { kind: 'car', other: o, width: NARROW });
  }

  /** How far the bodywork has already been folded at a contact, along the push. */
  private crushed(k: Contact, s: number, c: number) {
    this.crumple.sample(k.lx, BUMPER_Y, k.lz, this.d);
    return Math.max(0, this.d.x * (k.nx * c - k.nz * s) + this.d.z * (k.nx * s + k.nz * c));
  }

  private solve(dt: number, s: number, c: number) {
    const { car, contacts, impact, crumple, scene } = this;
    const inertia = (car.mass * (car.hl * car.hl + car.hw * car.hw)) / 3;
    const v0x = car.vx, v0z = car.vz;
    // Points on the same face share its load.
    const faces = new Map<number | object, number>();
    const keyOf = (k: Contact) => k.other ?? (k.post >= 0 ? -1 - k.post : k.wall);
    for (const k of contacts) faces.set(keyOf(k), (faces.get(keyOf(k)) ?? 0) + 1);
    contacts.sort((a, b) => b.depth - a.depth);
    let shiftX = 0, shiftZ = 0, folded = false, fx = 0, fz = 0;
    for (const k of contacts) {
      const { nx, nz, ox, oz, other } = k;
      const closing = () => {
        let vx = car.vx + car.yawRate * oz, vz = car.vz - car.yawRate * ox;
        if (other) {
          const bx = ox + car.x - other.x, bz = oz + car.z - other.z;
          vx -= other.vx + other.yawRate * bz;
          vz -= other.vz - other.yawRate * bx;
        }
        return -(vx * nx + vz * nz);
      };
      const vn = closing();
      const arm = oz * nx - ox * nz;
      let ease = 1 / car.mass + (arm * arm) / inertia;
      let armB = 0, inB = 1;
      if (other) {
        armB = (oz + car.z - other.z) * nx - (ox + car.x - other.x) * nz;
        inB = (other.mass * (other.hl * other.hl + other.hw * other.hw)) / 3;
        ease += 1 / other.mass + (armB * armB) / inB;
      }
      if (vn > 0 && vn > impact.strength) {
        Object.assign(impact, { strength: vn, x: car.x + ox, z: car.z + oz, nx, nz, kind: k.kind, wall: null, post: k.post });
        this.worst = k;
      }
      if (other) this.struck.set(other, Math.max(vn, this.struck.get(other) ?? 0));
      const c0 = this.crushed(k, s, c);
      // Counts what is still to be folded in this step, so that nothing is fast enough to slip through.
      const reach = c0 + Math.max(0, k.depth - SPRING) * (other ? 0.5 : 1);
      const end = Math.abs(nx * s + nz * c);
      const strong = SIDE + (1 - SIDE) * clamp((end - 0.4) / 0.4, 0, 1);
      const limit = CRUSH_MAX * (end > 0.7 ? 1 : 0.48);
      let force = reach >= limit ? Infinity : crushForce(reach) * k.width * strong;
      const wanted = Math.max(0, (vn * 1.04) / ease);
      // Something weaker than the car gives way first.
      const leaning = k.kind === 'wall' && !k.hole && vn < (k.hold < MASONRY ? SHOPFRONT_FROM : MASONRY_FROM);
      const hold = k.hold === Infinity || leaning ? Infinity : k.post >= 0 ? k.hold : k.hold * k.width;
      let gave = false;
      if (wanted > hold * dt && force > hold) {
        force = hold;
        gave = true;
      }
      const j = Math.min(wanted, force * dt);
      const folding = wanted > force * dt && !gave;
      if (j > 0) {
        car.vx += (nx * j) / car.mass;
        car.vz += (nz * j) / car.mass;
        car.yawRate = clamp(car.yawRate + (j * arm) / inertia, -6, 6);
        if (other) {
          other.vx -= (nx * j) / other.mass;
          other.vz -= (nz * j) / other.mass;
          other.yawRate = clamp(other.yawRate - (j * armB) / inB, -6, 6);
        }
        // Metal scraping along the surface.
        const tx = -nz, tz = nx;
        let vt = (car.vx + car.yawRate * oz) * tx + (car.vz - car.yawRate * ox) * tz;
        if (other) vt -= other.vx * tx + other.vz * tz;
        const f = clamp(vt * car.mass * 0.5, -j * 0.3, j * 0.3);
        car.vx -= (tx * f) / car.mass;
        car.vz -= (tz * f) / car.mass;
        const at = oz * tx - ox * tz;
        car.yawRate = clamp(car.yawRate - (f * at) / inertia, -6, 6);
        if (other) {
          other.vx += (tx * f) / other.mass;
          other.vz += (tz * f) / other.mass;
        }
      }
      if (gave) {
        // The car folds as far as the push that breaks the other side can fold it.
        if (k.post >= 0) {
          const until = clamp((hold / (k.width * strong) - CRUSH_A) / CRUSH_B, 0, limit);
          const lx = nx * c - nz * s, lz = nx * s + nz * c;
          if (until > c0 + 0.02) {
            crumple.press(k.lx, BUMPER_Y, k.lz, lx, 0, lz, until - c0, k.radius);
            fx += lx;
            fz += lz;
            folded = true;
          }
        }
        this.yieldTo(k, vn * dt, dt);
        continue;
      }
      const over = k.depth - SPRING;
      if (folding && over > 0) {
        const share = other ? 0.5 : 1;
        // The part that is already in, less what earlier contacts of this step pressed.
        const fresh = this.crushed(k, s, c) - c0;
        const lx = nx * c - nz * s, lz = nx * s + nz * c;
        crumple.press(k.lx, BUMPER_Y, k.lz, lx, 0, lz, Math.max(0, Math.min(over * share, limit - c0) - Math.max(0, fresh)), k.radius);
        fx += lx;
        fz += lz;
        folded = true;
        if (other) this.dent(other, ox + car.x, oz + car.z, (over * 0.5) / (faces.get(other) ?? 1) + over * 0.12);
      } else {
        // Held: move the car out.
        const m = (other ? other.mass / (car.mass + other.mass) : 1) * Math.min(k.depth, 0.5) * (reach >= limit ? 0.8 : vn > 0.5 ? 0.35 : 0.5);
        const had = shiftX * nx + shiftZ * nz;
        if (m > had) {
          shiftX += nx * (m - had);
          shiftZ += nz * (m - had);
        }
        if (other) {
          const o = (car.mass / (car.mass + other.mass)) * Math.min(k.depth, 0.5) * 0.3 / (faces.get(other) ?? 1);
          other.x -= nx * o;
          other.z -= nz * o;
        }
      }
    }
    if (folded) {
      const l = Math.hypot(fx, fz) || 1;
      crumple.settle(fx / l, 0, fz / l);
    }
    // While metal is still folding the car is on its way in, not out.
    if (!folded) {
      car.x += shiftX;
      car.z += shiftZ;
    }
    if (impact.strength > 0 && this.worst!.wall >= 0 && this.worst!.kind === 'wall') impact.wall = scene.wallAt(this.worst!.wall, impact.x, impact.z, impact.nx, impact.nz);
    this.jerk = Math.hypot(car.vx - v0x, car.vz - v0z);
    const lim = scene.half - car.hw;
    car.x = clamp(car.x, -lim, lim);
    car.z = clamp(car.z, -lim, lim);
  }
  private worst: Contact | null = null;

  /** What was hit starts to give: a post cracks at its foot, a wall breaks inwards. */
  private yieldTo(k: Contact, way: number, dt: number) {
    const { car, scene } = this;
    if (k.post >= 0) {
      const bent = (this.give.get(k.post) ?? 0) + Math.max(way, 0.5 * dt);
      this.give.set(k.post, bent);
      const { rule } = scene.post(k.post);
      // Fibres and welds stretch before they part.
      if (bent > 0.05) {
        this.give.delete(k.post);
        scene.snap(k.post, car.vx, car.vz, false);
        // The foot of the post is swept along; the rest of its mass is met as a loose body.
        const m = (rule?.mass ?? 0) * 0.12;
        const keep = car.mass / (car.mass + m);
        car.vx *= keep;
        car.vz *= keep;
      }
      return;
    }
    let { hole } = k;
    if (!hole) hole = scene.holeAt(car.x + k.ox + k.nx * k.depth, car.z + k.oz + k.nz * k.depth, k.nx, k.nz);
    if (!hole) {
      hole = scene.breach(k.wall, car.x + k.ox, car.z + k.oz, k.nx, k.nz, k.hold < MASONRY ? 1.7 : Math.abs(k.nx * Math.sin(car.yaw) + k.nz * Math.cos(car.yaw)) > 0.7 ? 1.25 : 1.6);
      // Too short a wall to hold a hole stays up.
      if (!hole) {
        car.x += k.nx * k.depth * 0.5;
        car.z += k.nz * k.depth * 0.5;
        const vn = Math.max(0, -(car.vx * k.nx + car.vz * k.nz));
        car.vx += k.nx * vn;
        car.vz += k.nz * vn;
        return;
      }
      this.breaches.push(hole);
    }
    hole.depth = Math.min(hole.limit, Math.max(hole.depth, -((car.x + k.ox - hole.x) * hole.nx + (car.z + k.oz - hole.z) * hole.nz) - 0.01));
  }

  private dent(o: Obb & { bruises: Bruises }, x: number, z: number, depth: number) {
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    const dx = x - o.x, dz = z - o.z;
    const along = (dx * s + dz * c) / o.hl, across = (dx * c - dz * s) / o.hw;
    const end = Math.abs(along) > Math.abs(across) * 0.92;
    const side = end ? (along > 0 ? 0 : 1) : across > 0 ? 2 : 3;
    o.bruises[side] = clamp(o.bruises[side] + depth / (end ? 0.55 : 0.32), 0, 1);
  }
}
