import * as THREE from 'three';
import { clamp } from '../util';
import { type Body, type CollisionWorld, crushForce, type Hole } from '../world/collision';
import { floorAt } from '../world/floor';
import { groundPose } from '../world/terrain';
import type { Bruises } from './bruises';
import type { Impact } from './crash';
import { BX, BY, SoftBody } from './softbody';
import type { DriveInput, Vehicle } from './physics';

type Other = Body & { bruises: Bruises; top?: number };

/** Steps of the frame per step of the game. */
const FINE = 8;
/** Newtons per metre that a masonry wall and a shop window take before they give way. */
export const MASONRY = 330e3, SHOPFRONT = 9e3;
/** How far something has to be pushed in before it breaks, in metres. */
const CRACK = 0.05;
/** Friction of bare metal on road and walls. */
const SCRAPE = 0.45;
/** Suspension: how far it is pressed together when the car stands still, and damping in Ns/m. */
const STANDING = 0.07, DAMPER = 3400;

/** A flat face that one frame point may touch in this step. */
interface Face {
  node: number;
  nx: number; ny: number; nz: number;
  /** Distance of the face from the world's origin along the normal, and its speed. */
  off: number;
  drift: number;
  /** Newtons after which it gives. */
  hold: number;
  wall: number;
  hole: Hole | null;
  other: Other | null;
  side: number;
}
/** Something upright and narrow that can come in between the frame points. */
interface Pole {
  x: number; z: number; r: number;
  vx: number; vz: number;
  top: number;
  hold: number;
  post: number;
  wall: number;
  other: Other | null;
  deep: number;
}

export interface CrashReport {
  impact: Impact;
  struck: Map<object, number>;
  breaches: Hole[];
}

/**
 * Runs the player's car as a soft body from the first hard touch until it is back on its wheels and has
 * calmed down. Walls, posts, trees, other cars and the road push on the frame points; four springs with
 * tyres carry it.
 */
export class SoftCrash {
  active = false;
  /** Seconds the car has been lying on its side or roof. */
  overturned = 0;
  /** Speed taken out of the car in the last step. */
  jerk = 0;
  /** Bodywork that grinds along the road: where, and how fast. */
  readonly grind = { x: 0, z: 0, speed: 0 };
  /** Set while nothing moves any more, to save the work. */
  asleep = false;
  private faces: Face[] = [];
  private poles: Pole[] = [];
  private walls: number[] = [];
  private posts: number[] = [];
  private seg = [0, 0, 0, 0];
  private ground: Float64Array;
  /** Walls that are too short to hold a hole. */
  private solid = new Set<number>();
  private calm = 0;
  private still = 0;
  private wrote = { x: 0, z: 0, vx: 0, vz: 0, turn: 0 };
  private wheelFloor = [0, 0, 0, 0];
  private load = [0, 0, 0, 0];
  private at = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private side = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), travel: [0, 0, 0, 0] };

  /** `sunk` says how far a corner of the car has dropped because its wheel is damaged. */
  constructor(readonly car: Vehicle, readonly body: SoftBody, private scene: CollisionWorld, private radius: number, private sunk: (wheel: number) => number, private lost: (wheel: number) => boolean) {
    this.ground = new Float64Array(body.count);
  }

  /** Take over at the moment before the touch: the car has already moved for `dt` seconds. */
  start(dt: number) {
    const { car, body, pose } = this;
    car.x -= car.vx * dt;
    car.z -= car.vz * dt;
    this.solid.clear();
    const { wheelbase, width } = car.spec;
    const y = groundPose(car.x, car.z, car.yaw, wheelbase / 2, width / 2, pose.quaternion);
    // The body already leans on its springs, and sits low over a broken wheel.
    const [fl, fr, rl, rr] = [0, 1, 2, 3].map((i) => this.sunk(i));
    pose.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(car.pitch + (fl + fr - rl - rr) / 2 / wheelbase, 0, car.roll + (fr + rr - fl - rl) / 2 / (width * 0.8))));
    pose.position.set(car.x, y + car.heave - car.ground.sink - (fl + fr + rl + rr) / 4, car.z);
    car.pitch = car.roll = car.heave = 0;
    body.start(pose.position, pose.quaternion, this.vel.set(car.vx, 0, car.vz), car.yawRate);
    this.active = true;
    this.asleep = false;
    this.calm = this.still = this.overturned = 0;
    this.remember();
  }
  stop() {
    this.active = this.asleep = false;
    this.overturned = 0;
    this.car.free = null;
  }

  step(dt: number, others: readonly Other[], input: DriveInput, out: CrashReport) {
    const { car, body, wrote } = this;
    // Whatever else has pushed the car since the last step.
    const dv = Math.abs(car.vx - wrote.vx) + Math.abs(car.vz - wrote.vz);
    const close = others.filter((o) => Math.hypot(o.x - car.x, o.z - car.z) < 9);
    if (this.asleep) {
      if (dv < 0.05 && input.throttle < 0.05 && input.brake < 0.05 && !close.some((o) => Math.hypot(o.vx, o.vz) > 0.3)) {
        this.overturned += body.up.y < 0.45 ? dt : 0;
        return;
      }
      this.asleep = false;
      this.still = 0;
    }
    body.nudge(car.x - wrote.x, car.z - wrote.z, car.vx - wrote.vx, car.vz - wrote.vz, car.yawRate - wrote.turn);
    body.motion();
    const before = this.dir.copy(body.speed).clone();
    const pedals = car.pedals(input, dt);
    this.cap = before.length() + Math.max(0, ...close.map((o) => Math.hypot(o.vx, o.vz)));
    this.gather(dt, close);
    body.folding = 0;
    this.grind.speed = 0;
    const h = dt / FINE;
    for (let i = 0; i < FINE; i++) {
      body.flex(h);
      this.roll(h, pedals);
      for (const f of this.faces) this.press(f, h, out);
      for (const p of this.poles) this.wrap(p, h, out);
      this.land(out);
      body.travel(h);
      for (const f of this.faces) f.off += f.drift * h;
      for (const p of this.poles) {
        p.x += p.vx * h;
        p.z += p.vz * h;
      }
    }
    body.frame();
    body.motion();
    body.follow();
    this.jerk = before.sub(body.speed).length();
    this.yield(out);
    this.publish(dt);
    this.judge(dt, input);
  }

  /** Everything the car could touch within this step. */
  private gather(dt: number, others: readonly Other[]) {
    const { body, scene, car } = this;
    const { p, skin, origin, ahead, up, rest } = body;
    this.faces.length = this.poles.length = 0;
    const speed = body.speed.length();
    const margin = 0.06 + speed * dt * 1.5;
    const reach = Math.hypot(car.hl, car.hw) + 0.5 + speed * dt;
    scene.near(origin.x, origin.z, reach, this.walls, this.posts);
    for (const n of skin) this.ground[n] = floorAt(p[n * 3], p[n * 3 + 2]);
    for (let i = 0; i < 4; i++) {
      body.locate(body.hubs[i], this.at, this.vel);
      this.wheelFloor[i] = floorAt(this.at.x, this.at.z);
    }
    const base = floorAt(origin.x, origin.z);
    const spine = (n: number, out: THREE.Vector3) => out.copy(origin).addScaledVector(up, 0.5).addScaledVector(ahead, clamp(rest[n * 3 + 2], -car.hl + car.hw, car.hl - car.hw) * 0.5);
    for (const i of this.walls) {
      const tag = scene.segment(i, this.seg);
      if (tag > 0) {
        scene.wake(tag - 1);
        continue;
      }
      const [x0, z0, x1, z1] = this.seg;
      const ex = x1 - x0, ez = z1 - z0, len = Math.hypot(ex, ez);
      if (len < 1e-3) continue;
      let nx = -ez / len, nz = ex / len;
      if ((origin.x - x0) * nx + (origin.z - z0) * nz < 0) [nx, nz] = [-nx, -nz];
      const off = x0 * nx + z0 * nz;
      if (tag >= 0 || this.solid.has(i)) {
        const u = ((origin.x - x0) * ex + (origin.z - z0) * ez) / (len * len);
        if (u > 0 && u < 1) this.arrest(nx, nz, origin.x * nx + origin.z * nz - off, dt);
      }
      const shop = tag === -2;
      // The load is shared by the points one above the other.
      const hold = tag >= 0 || this.solid.has(i) ? Infinity : (shop ? SHOPFRONT : MASONRY) / (BY - 1);
      for (const n of skin) {
        const x = p[n * 3], z = p[n * 3 + 2];
        const d = x * nx + z * nz - off;
        if (d > margin) continue;
        const a = spine(n, this.at);
        const from = a.x * nx + a.z * nz - off;
        if (from <= 0) continue;
        const t = d < 0 ? from / (from - d) : 1;
        const hx = a.x + (x - a.x) * t, hz = a.z + (z - a.z) * t;
        const u = ((hx - x0) * ex + (hz - z0) * ez) / (len * len);
        if (u < 0 || u > 1) continue;
        const across = Math.abs(nx * ahead.x + nz * ahead.z) > 0.7 ? (car.hw * 2) / BX : (car.hl * 2) / 12;
        const face: Face = { node: n, nx, ny: 0, nz, off, drift: 0, hold: hold * across, wall: i, hole: null, other: null, side: 0 };
        if (tag < 0 && p[n * 3 + 1] - base < (shop ? 2.5 : 1.75)) {
          const hole = scene.holeAt(hx, hz, nx, nz);
          if (hole) {
            if (hole.depth >= hole.limit) continue;
            face.off -= hole.depth;
            face.hole = hole;
          } else if (d < -0.3) {
            // Deep inside a hole and touching its edge: slide back sideways instead of being spat out.
            const h = scene.holes.find((o) => o.nx * nx + o.nz * nz > 0.9 && Math.abs((hx - o.x) * o.nx + (hz - o.z) * o.nz) < 0.3 && Math.abs((hx - o.x) * o.nz - (hz - o.z) * o.nx) < o.half + 0.8);
            if (h && -d <= h.depth + 0.1) {
              const f = -Math.sign((x - h.x) * h.nz - (z - h.z) * h.nx);
              Object.assign(face, { nx: h.nz * f, nz: -h.nx * f, hold: Infinity });
              face.off = h.x * face.nx + h.z * face.nz - h.half;
            }
          }
        }
        this.faces.push(face);
      }
      if (tag <= 0) for (const [x, z] of [[x0, z0], [x1, z1]])
        if (Math.hypot(x - origin.x, z - origin.z) < reach) this.poles.push({ x, z, r: 0.03, vx: 0, vz: 0, top: Infinity, hold: Infinity, post: -1, wall: i, other: null, deep: 0 });
    }
    // Rubble, a counter or the next room stop whatever has gone through a wall.
    for (const h of scene.holes) {
      if (Math.abs(h.x - origin.x) + Math.abs(h.z - origin.z) > 9) continue;
      const off = h.x * h.nx + h.z * h.nz - h.limit;
      if (origin.x * h.nx + origin.z * h.nz < off) continue;
      if (Math.abs((origin.x - h.x) * h.nz - (origin.z - h.z) * h.nx) < h.half) this.arrest(h.nx, h.nz, origin.x * h.nx + origin.z * h.nz - off, dt);
      for (const n of skin) {
        const x = p[n * 3], z = p[n * 3 + 2];
        if (x * h.nx + z * h.nz - off > margin || Math.abs((x - h.x) * h.nz - (z - h.z) * h.nx) > h.half + 0.5) continue;
        this.faces.push({ node: n, nx: h.nx, ny: 0, nz: h.nz, off, drift: 0, hold: Infinity, wall: -1, hole: h, other: null, side: 0 });
      }
    }
    for (const id of this.posts) {
      const q = scene.post(id);
      const far = Math.hypot(origin.x - q.x, origin.z - q.z);
      if (far > reach + q.r) continue;
      if (far > 0.01) this.arrest((origin.x - q.x) / far, (origin.z - q.z) / far, far - q.r, dt);
      this.poles.push({ x: q.x, z: q.z, r: q.r, vx: 0, vz: 0, top: q.rule?.height ? floorAt(q.x, q.z) + q.rule.height : Infinity, hold: q.rule?.strength ?? Infinity, post: id, wall: -1, other: null, deep: 0 });
    }
    for (const o of others) this.gatherCar(o, margin);
  }

  /**
   * Something that never gives is `far` from the middle of the car, against the push `nx`, `nz`. By the time it
   * gets to the seats the car is as flat as it can be, and all of it stops.
   */
  private arrest(nx: number, nz: number, far: number, dt: number) {
    const { v, ahead, speed, count } = this.body;
    if (far < 0) return;
    const solid = 0.45 + 0.65 * (nx * ahead.x + nz * ahead.z) ** 2;
    const share = clamp((solid - (speed.x * nx + speed.z * nz) * dt - far) / 0.4, 0, 1);
    if (!share) return;
    for (let n = 0; n < count * 3; n += 3) {
      const into = Math.min(0, v[n] * nx + v[n + 2] * nz) * share;
      v[n] -= nx * into;
      v[n + 2] -= nz * into;
    }
  }

  private gatherCar(o: Other, margin: number) {
    const { body } = this;
    const { p, v, skin } = body;
    if (Math.hypot(o.x - body.origin.x, o.z - body.origin.z) > Math.hypot(o.hl, o.hw) + 3.4) return;
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    const b = o.bruises, y0 = floorAt(o.x, o.z), roof = o.top ?? 1.42;
    const reach = [o.hl - b[0] * 0.55, o.hl - b[1] * 0.55, o.hw - b[2] * 0.3, o.hw - b[3] * 0.3];
    for (const n of skin) {
      const dx = p[n * 3] - o.x, dz = p[n * 3 + 2] - o.z, y = p[n * 3 + 1] - y0;
      const along = dx * s + dz * c, across = dx * c - dz * s;
      const gaps = [reach[0] - along, reach[1] + along, reach[2] - across, reach[3] + across];
      if (Math.min(...gaps) < -margin) continue;
      // The bonnet and boot are lower than the cabin, so a car can ride up on them.
      const top = Math.abs(along) > o.hl * 0.55 ? roof * 0.66 : roof;
      if (y > top + 0.05 || y < 0.1) continue;
      const vx = v[n * 3] - o.vx, vz = v[n * 3 + 2] - o.vz;
      const into = [-(vx * s + vz * c), vx * s + vz * c, -(vx * c - vz * s), vx * c - vz * s];
      let side = 0;
      for (let q = 1; q < 4; q++) if (gaps[q] - clamp(into[q], 0, 20) * 0.02 < gaps[side] - clamp(into[side], 0, 20) * 0.02) side = q;
      if (top - y < Math.max(0.12, gaps[side] * 0.5) && v[n * 3 + 1] < 0.5) {
        this.faces.push({ node: n, nx: 0, ny: 1, nz: 0, off: y0 + top, drift: 0, hold: 9e3, wall: -1, hole: null, other: o, side: -1 });
        continue;
      }
      const [nx, nz] = side === 0 ? [s, c] : side === 1 ? [-s, -c] : side === 2 ? [c, -s] : [-c, s];
      const crushed = side < 2 ? b[side] * 0.55 : b[side] * 0.3;
      const share = side < 2 ? 0.3 : 0.36;
      this.faces.push({
        node: n, nx, ny: 0, nz, off: o.x * nx + o.z * nz + reach[side],
        drift: (o.vx + o.yawRate * dz) * nx + (o.vz - o.yawRate * dx) * nz,
        hold: (crushForce(crushed) * share * (side < 2 ? 1 : 0.6)) / 2, wall: -1, hole: null, other: o, side,
      });
    }
    for (const [f, l] of [[reach[0], reach[2]], [reach[0], -reach[3]], [-reach[1], -reach[3]], [-reach[1], reach[2]]]) {
      const x = s * f + c * l, z = c * f - s * l;
      this.poles.push({ x: o.x + x, z: o.z + z, r: 0.02, vx: o.vx + o.yawRate * z, vz: o.vz - o.yawRate * x, top: y0 + roof * 0.66, hold: 60e3, post: -1, wall: -1, other: o, deep: 0 });
    }
  }

  private note(vn: number, x: number, z: number, nx: number, nz: number, kind: Impact['kind'], wall: number, post: number, out: CrashReport) {
    const i = out.impact;
    vn = Math.min(vn, this.cap);
    if (vn <= i.strength) return;
    Object.assign(i, { strength: vn, x, z, nx, nz, kind, post, wall: null });
    this.hitWall = kind === 'wall' ? wall : -1;
  }
  private hitWall = -1;
  /** Speed at which things can have met in this step. */
  private cap = 0;

  /** One frame point against a face. */
  private press(f: Face, h: number, out: CrashReport) {
    const { p, v, mass } = this.body;
    const q = f.node * 3;
    const gap = p[q] * f.nx + p[q + 1] * f.ny + p[q + 2] * f.nz - f.off;
    if (gap >= 0) return;
    const vn = v[q] * f.nx + v[q + 1] * f.ny + v[q + 2] * f.nz - f.drift;
    const m = mass[f.node];
    const want = m * (Math.min(1, -gap * 6) - vn);
    if (want <= 0) return;
    const j = Math.min(want, f.hold * h);
    const k = j / m;
    if (-vn > 0.3) {
      this.note(-vn, p[q], p[q + 2], f.nx, f.nz, f.other ? 'car' : 'wall', f.wall, -1, out);
      if (f.other) out.struck.set(f.other, Math.max(-vn, out.struck.get(f.other) ?? 0));
    }
    v[q] += f.nx * k;
    v[q + 1] += f.ny * k;
    v[q + 2] += f.nz * k;
    // Metal drags along whatever it presses on.
    const o = f.other;
    let tx = v[q] - (o ? o.vx : 0), ty = v[q + 1], tz = v[q + 2] - (o ? o.vz : 0);
    const along = tx * f.nx + ty * f.ny + tz * f.nz;
    tx -= along * f.nx;
    ty -= along * f.ny;
    tz -= along * f.nz;
    const slide = Math.hypot(tx, ty, tz);
    const rub = slide > 1e-4 ? Math.min(SCRAPE * k, slide) / slide : 0;
    v[q] -= tx * rub;
    v[q + 1] -= ty * rub;
    v[q + 2] -= tz * rub;
    if (o) this.shove(o, p[q], p[q + 2], -f.nx * j + tx * rub * m, -f.nz * j + tz * rub * m);
  }

  private shove(o: Other, x: number, z: number, jx: number, jz: number) {
    o.vx += jx / o.mass;
    o.vz += jz / o.mass;
    const inertia = (o.mass * (o.hl * o.hl + o.hw * o.hw)) / 3;
    o.yawRate = clamp(o.yawRate + (jx * (z - o.z) - jz * (x - o.x)) / inertia, -6, 6);
  }

  /** A pole against the outline of the car at each level. It dents the car between two frame points. */
  private wrap(f: Pole, h: number, out: CrashReport) {
    const { p, v, mass, rings } = this.body;
    let budget = f.hold * h;
    f.deep = 0;
    for (const ring of rings) {
      let best = Infinity, ea = 0, eb = 0, et = 0, inside = false;
      for (let k = 0, m = ring.length; k < m; k++) {
        const a = ring[k] * 3, b = ring[(k + 1) % m] * 3;
        const ax = p[a] - f.x, az = p[a + 2] - f.z, bx = p[b] - f.x, bz = p[b + 2] - f.z;
        if (az > 0 !== bz > 0 && 0 < ax + ((bx - ax) * -az) / (bz - az)) inside = !inside;
        const ex = bx - ax, ez = bz - az;
        const t = clamp(-(ax * ex + az * ez) / (ex * ex + ez * ez || 1), 0, 1);
        const d = (ax + ex * t) ** 2 + (az + ez * t) ** 2;
        if (d < best) {
          best = d;
          [ea, eb, et] = [a, b, t];
        }
      }
      const d = Math.sqrt(best);
      const depth = inside ? f.r + d : f.r - d;
      if (depth <= 0) continue;
      const s = 1 - et, t = et;
      if (p[ea + 1] * s + p[eb + 1] * t > f.top) continue;
      let nx = p[ea] * s + p[eb] * t - f.x, nz = p[ea + 2] * s + p[eb + 2] * t - f.z;
      const l = Math.hypot(nx, nz);
      if (l < 0.01) {
        // Right on the outline the direction is lost: push against the motion.
        nx = f.vx - this.body.speed.x;
        nz = f.vz - this.body.speed.z;
        const w = Math.hypot(nx, nz) || 1;
        nx /= w;
        nz /= w;
      } else {
        nx /= inside ? -l : l;
        nz /= inside ? -l : l;
      }
      f.deep = Math.max(f.deep, depth);
      const vn = (v[ea] * s + v[eb] * t - f.vx) * nx + (v[ea + 2] * s + v[eb + 2] * t - f.vz) * nz;
      const ia = s / mass[ea / 3], ib = t / mass[eb / 3];
      const ease = s * ia + t * ib;
      const want = (Math.min(1.5, depth * 8) - vn) / ease;
      if (want <= 0) continue;
      const j = Math.min(want, budget);
      budget -= j;
      if (-vn > 0.3) {
        this.note(-vn, f.x, f.z, nx, nz, f.other ? 'car' : f.post >= 0 ? 'post' : 'wall', f.wall, f.post, out);
        if (f.other) out.struck.set(f.other, Math.max(-vn, out.struck.get(f.other) ?? 0));
      }
      // Along the pole and around it.
      const tx = -nz, tz = nx;
      const slip = (v[ea] * s + v[eb] * t - f.vx) * tx + (v[ea + 2] * s + v[eb + 2] * t - f.vz) * tz;
      const g = clamp(-slip / ease, -j * SCRAPE, j * SCRAPE);
      const jx = nx * j + tx * g, jz = nz * j + tz * g;
      v[ea] += jx * ia;
      v[ea + 2] += jz * ia;
      v[eb] += jx * ib;
      v[eb + 2] += jz * ib;
      if (f.other) this.shove(f.other, f.x, f.z, -jx, -jz);
    }
  }

  /** Bodywork on the road. */
  private land(out: CrashReport) {
    const { p, v, skin } = this.body;
    for (const n of skin) {
      const q = n * 3, gap = p[q + 1] - this.ground[n] - 0.02;
      if (gap >= 0) continue;
      const rise = Math.min(1, -gap * 10) - v[q + 1];
      if (rise <= 0) continue;
      if (rise > 2.2) this.note(rise, p[q], p[q + 2], 0, 0, 'wall', -1, -1, out);
      v[q + 1] += rise;
      const slide = Math.hypot(v[q], v[q + 2]);
      if (slide > 1e-4) {
        const k = Math.min(SCRAPE * rise, slide) / slide;
        v[q] -= v[q] * k;
        v[q + 2] -= v[q + 2] * k;
      }
      if (slide > this.grind.speed) Object.assign(this.grind, { x: p[q], z: p[q + 2], speed: slide });
    }
  }

  /** Springs, dampers and tyres. */
  private roll(h: number, pedals: { drive: number; brake: number }) {
    const { body, car, at, vel, dir, side } = this;
    const quarter = car.mass / 4;
    const rate = (quarter * 9.81) / STANDING;
    const { up, ahead, left, hubs } = body;
    const { handicap, spec } = car;
    for (let i = 0; i < 4; i++) {
      this.load[i] = 0;
      this.pose.travel[i] = -0.07;
      if (this.lost(i)) continue;
      body.locate(hubs[i], at, vel);
      const r = this.radius - this.sunk(i);
      const press = r + STANDING - (at.y - this.wheelFloor[i]);
      if (press <= 0) continue;
      this.pose.travel[i] = clamp(press - STANDING, -0.07, 0.09);
      // The bump stop comes in hard at the end of the travel.
      const load = Math.max(0, Math.min(rate * press + Math.max(0, press - 0.15) * rate * 6 - DAMPER * vel.y, 9e4));
      this.load[i] = load;
      // On its side the car rests on the wall of the tyre, which only rubs.
      const upright = clamp(up.y * 1.5, 0, 1);
      const steer = i < 2 ? -car.steerAngle : 0;
      const s = Math.sin(steer), c = Math.cos(steer);
      dir.copy(ahead).multiplyScalar(c).addScaledVector(left, s).setY(0).normalize();
      side.set(dir.z, 0, -dir.x);
      const mu = spec.grip * car.road * car.ground.grip * handicap.grip * (0.6 + 0.4 * upright);
      const vf = vel.x * dir.x + vel.z * dir.z, vs = vel.x * side.x + vel.z * side.z;
      let fs = -vs * quarter * 28;
      let ff = i > 1 ? (pedals.drive * car.mass) / 2 : 0;
      const hold = pedals.brake * car.mass * 0.25 + 60 + (1 - upright) * load * 0.6;
      ff -= clamp(vf * quarter * 28, -hold, hold);
      const f = Math.hypot(fs, ff), most = mu * load;
      if (f > most) {
        fs *= most / f;
        ff *= most / f;
      }
      body.shove(hubs[i], (dir.x * ff + side.x * fs) * h, load * h, (dir.z * ff + side.z * fs) * h);
    }
  }
  /** Walls crack, posts snap and other cars dent where they were pushed in too far. */
  private yield(out: CrashReport) {
    const { body, car, scene } = this;
    const { p, v } = body;
    const dents = new Map<Other, number[]>();
    const cracks = new Map<number, { x: number; z: number; n: number; vn: number; deep: number; face: Face }>();
    for (const f of this.faces) {
      const q = f.node * 3;
      const deep = f.off - (p[q] * f.nx + p[q + 1] * f.ny + p[q + 2] * f.nz);
      if (deep <= 0) continue;
      if (f.other) {
        if (f.side < 0) continue;
        const d = dents.get(f.other) ?? [0, 0, 0, 0];
        d[f.side] = Math.max(d[f.side], deep);
        dents.set(f.other, d);
      } else if (f.hold < Infinity) {
        if (f.hole) f.hole.depth = Math.min(f.hole.limit, f.hole.depth + deep);
        else if (deep > CRACK) {
          if (scene.holeAt(p[q], p[q + 2], f.nx, f.nz)) continue;
          const c = cracks.get(f.wall) ?? { x: 0, z: 0, n: 0, vn: 0, deep: 0, face: f };
          c.x += p[q];
          c.z += p[q + 2];
          c.n++;
          c.vn = Math.max(c.vn, -(v[q] * f.nx + v[q + 2] * f.nz));
          c.deep = Math.max(c.deep, deep);
          cracks.set(f.wall, c);
        }
      }
    }
    for (const [wall, { x, z, n, vn, deep, face: { nx, nz, hold } }] of cracks) {
      const shop = hold < MASONRY / 30;
      // A car that only leans on a wall does not go through it.
      const hole = vn > (shop ? 2 : 3) ? scene.breach(wall, x / n, z / n, nx, nz, shop ? 1.7 : Math.abs(nx * body.ahead.x + nz * body.ahead.z) > 0.7 ? 1.25 : 1.6) : null;
      if (hole) {
        hole.depth = Math.max(hole.depth, deep);
        out.breaches.push(hole);
        continue;
      }
      if (vn > 3) this.solid.add(wall);
      for (const f of this.faces) {
        // The edges of its holes face another way.
        if (f.wall !== wall || f.nx !== nx || f.nz !== nz) continue;
        const q = f.node * 3, gap = p[q] * nx + p[q + 2] * nz - f.off;
        if (gap >= 0) continue;
        p[q] -= nx * gap;
        p[q + 2] -= nz * gap;
        const into = Math.min(0, v[q] * nx + v[q + 2] * nz);
        v[q] -= nx * into;
        v[q + 2] -= nz * into;
      }
    }
    for (const [o, d] of dents) d.forEach((deep, side) => {
      o.bruises[side] = clamp(o.bruises[side] + Math.min(deep, 0.2) / (side < 2 ? 0.55 : 0.3), 0, 1);
    });
    for (const f of this.poles) {
      if (f.post < 0 || f.hold === Infinity || f.deep < CRACK + f.r * 0.3) continue;
      const { rule } = scene.post(f.post);
      scene.snap(f.post, body.speed.x, body.speed.z, false);
      // The foot of the post is swept along; the rest of its mass is met as a loose body.
      const lose = 1 - car.mass / (car.mass + (rule?.mass ?? 0) * 0.12);
      body.nudge(0, 0, -body.speed.x * lose, -body.speed.z * lose, 0);
    }
    if (out.impact.kind === 'wall' && this.hitWall >= 0 && out.impact.strength > 0) out.impact.wall = scene.wallAt(this.hitWall, out.impact.x, out.impact.z, out.impact.nx, out.impact.nz);
  }

  private remember() {
    const { car, wrote } = this;
    Object.assign(wrote, { x: car.x, z: car.z, vx: car.vx, vz: car.vz, turn: car.yawRate });
  }

  /** Let the rest of the game see where the car is. */
  private publish(dt: number) {
    const { car, body, pose } = this;
    const { origin, left, up, ahead, speed, spin } = body;
    pose.position.copy(origin);
    pose.quaternion.setFromRotationMatrix(this.m.makeBasis(left, up, ahead));
    car.free = pose;
    const lim = this.scene.half - car.hw;
    car.x = clamp(origin.x, -lim, lim);
    car.z = clamp(origin.z, -lim, lim);
    // Standing on its nose the car has no heading of its own.
    if (Math.hypot(ahead.x, ahead.z) > 0.3) {
      const yaw = Math.atan2(ahead.x, ahead.z);
      car.yaw += Math.atan2(Math.sin(yaw - car.yaw), Math.cos(yaw - car.yaw));
    }
    car.vx = speed.x;
    car.vz = speed.z;
    car.yawRate = spin.y;
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    car.forwardSpeed = car.vx * s + car.vz * c;
    car.slip = -car.vx * c + car.vz * s;
    const down = this.load.filter((l) => l > 200).length;
    const skid = down < 2 ? 0 : clamp((Math.abs(car.slip) - 1.6) / 6, 0, 1);
    car.skid += (skid - car.skid) * Math.min(1, dt * 10);
    this.remember();
  }

  /** Is the crash over? */
  private judge(dt: number, input: DriveInput) {
    const { body } = this;
    const { up, spin, speed } = body;
    const standing = [0, 1, 2, 3].every((i) => this.lost(i) || this.load[i] > 150);
    const tilt = Math.hypot(spin.x, spin.z);
    this.calm = standing && up.y > 0.94 && tilt < 0.7 && Math.abs(speed.y) < 0.6 && body.folding < 0.35 ? this.calm + dt : 0;
    if (this.calm > 0.3) {
      this.stop();
      return;
    }
    this.overturned = up.y < 0.45 && speed.length() < 1.5 ? this.overturned + dt : 0;
    this.still = speed.length() < 0.06 && spin.length() < 0.06 && input.throttle < 0.05 && input.brake < 0.05 ? this.still + dt : 0;
    if (this.still > 0.8) this.asleep = true;
  }
}
