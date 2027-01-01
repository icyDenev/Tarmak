import * as THREE from 'three';
import { clamp } from '../util';
import { type Body, type CollisionWorld, crushForce, type Hole } from '../world/collision';
import { floorAt } from '../world/floor';
import { groundPose } from '../world/terrain';
import type { Bruises } from './bruises';
import type { Impact } from './crash';
import { BX, BY, FACE, MAX_FACES, MAX_OTHERS, MAX_POLES, OTHER, POLE, S, SoftBody, WHEEL } from './softbody';
import type { DriveInput, Vehicle } from './physics';

type Other = Body & { bruises: Bruises; top?: number };

/** Steps of the frame per step of the game. */
const FINE = 8;
/** Newtons per metre that a masonry wall and a shop window take before they give way. */
export const MASONRY = 330e3, SHOPFRONT = 9e3;
/** How far something has to be pushed in before it breaks, in metres. */
const CRACK = 0.05;
/** A corner of the car that has sunk this far, in metres, has a broken wheel. */
const BROKEN = 0.06;
/** Order of the numbers of a face in crash.c: a flat face that one frame point may touch in this step. */
const F = { nx: 0, ny: 1, nz: 2, off: 3, drift: 4, hold: 5, node: 6, other: 7, wall: 8 } as const;
/** The same for a pole: something upright and narrow that can come in between the frame points. */
const P = { x: 0, z: 1, r: 2, vx: 3, vz: 4, top: 5, hold: 6, deep: 7, post: 8, wall: 9, other: 10 } as const;
/** What the compiled code need not know about a face. */
interface Touch {
  hole: Hole | null;
  other: Other | null;
  /** Side of the other car, or -1 for its top. */
  side: number;
}
const KINDS = ['wall', 'post', 'car'] as const;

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
  /** Set while the step is the last one before the next picture. */
  shown = true;
  /** Seconds the car has been lying on its side or roof. */
  overturned = 0;
  /** Speed taken out of the car in the last step. */
  jerk = 0;
  /** Bodywork that grinds along the road: where, and how fast. */
  readonly grind = { x: 0, z: 0, speed: 0 };
  /** Set while nothing moves any more, to save the work. */
  asleep = false;
  /** What the faces in the memory of the compiled code belong to, and how many poles are in there. */
  private touches: Touch[] = [];
  private poles = 0;
  /** Cars within reach, in the order the compiled code has them. */
  private close: Other[] = [];
  private walls: number[] = [];
  private posts: number[] = [];
  private seg = [0, 0, 0, 0];
  /** Walls that are too short to hold a hole. */
  private solid = new Set<number>();
  private calm = 0;
  private still = 0;
  private wrote = { x: 0, z: 0, vx: 0, vz: 0, turn: 0 };
  private load = [0, 0, 0, 0];
  private at = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private before = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), travel: [0, 0, 0, 0] };

  /** `sunk` says how far a corner of the car has dropped because its wheel is damaged. */
  constructor(readonly car: Vehicle, readonly body: SoftBody, private scene: CollisionWorld, private radius: number, private sunk: (wheel: number) => number, private lost: (wheel: number) => boolean) {}

  /** Take over at the moment before the touch: the car has already moved for `dt` seconds. */
  start(dt: number) {
    const { car, body, pose } = this;
    car.x -= car.vx * dt;
    car.z -= car.vz * dt;
    this.solid.clear();
    const { wheelbase, width } = car.spec;
    const y = groundPose(car.x, car.z, car.yaw, wheelbase / 2, width / 2, pose.quaternion, car.h);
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
    const { car, body, wrote, close, before } = this;
    // Whatever else has pushed the car since the last step.
    const dv = Math.abs(car.vx - wrote.vx) + Math.abs(car.vz - wrote.vz);
    close.length = 0;
    let fastest = 0;
    for (const o of others) if (o !== car && Math.hypot(o.x - car.x, o.z - car.z) < 9 && close.length < MAX_OTHERS) {
      close.push(o);
      fastest = Math.max(fastest, Math.hypot(o.vx, o.vz));
    }
    if (this.asleep) {
      car.pedals(input, dt);
      if (dv < 0.05 && !this.driven(input) && fastest <= 0.3) {
        this.overturned += body.up.y < 0.45 ? dt : 0;
        return;
      }
      this.asleep = false;
      this.still = 0;
    }
    body.nudge(car.x - wrote.x, car.z - wrote.z, car.vx - wrote.vx, car.vz - wrote.vz, car.yawRate - wrote.turn);
    body.recenter();
    body.motion();
    before.copy(body.speed);
    const pedals = car.pedals(input, dt);
    this.gather(dt, close);
    this.load4(pedals, before.length() + fastest);
    body.run.step(dt, FINE, this.touches.length, this.poles);
    body.frame();
    body.motion();
    this.jerk = before.sub(body.speed).length();
    this.report(out);
    // The dents are looked at once a picture, and by the damage model after a blow.
    if (this.shown || out.impact.strength > 1.2 || body.folding > 0.3) body.follow();
    this.yield(out);
    this.publish(dt);
    this.judge(dt, input);
  }

  /** Tell the compiled code about the wheels, the pedals and the cars nearby. `cap` is the speed at which things can meet. */
  private load4(pedals: { drive: number; brake: number }, cap: number) {
    const { body, car, at, close } = this;
    const { f, base, start4: { wheels, others, state } } = body;
    f[state + S.quarter] = car.mass / 4;
    f[state + S.grip] = car.spec.grip * car.footing * car.handicap.grip;
    f[state + S.brake] = pedals.brake * car.mass * 0.25;
    f[state + S.cap] = cap;
    for (let i = 0; i < 4; i++) {
      body.hub(i, at);
      const k = wheels + i * WHEEL, steer = i < 2 ? -car.steerAngle : 0;
      f[k] = this.radius - this.sunk(i);
      f[k + 1] = floorAt(at.x, at.z) - base.y;
      f[k + 2] = Math.sin(steer);
      f[k + 3] = Math.cos(steer);
      f[k + 4] = car.insides ? car.insides.force(i) : i > 1 ? (pedals.drive * car.mass) / 2 : 0;
      f[k + 5] = this.lost(i) ? 1 : 0;
    }
    close.forEach((o, i) => {
      const k = others + i * OTHER;
      f[k] = o.x - base.x;
      f[k + 1] = o.z - base.z;
      f[k + 2] = o.vx;
      f[k + 3] = o.vz;
      f[k + 4] = o.yawRate;
      f[k + 5] = o.mass;
      f[k + 6] = (o.mass * (o.hl * o.hl + o.hw * o.hw)) / 3;
      f[k + 7] = 0;
    });
  }

  /** Read what the step has done to the wheels, to the cars nearby, and how hard the worst touch was. */
  private report(out: CrashReport) {
    const { body, close } = this;
    const { f, i: whole, base, start4: { wheels, others, state } } = body;
    for (let i = 0; i < 4; i++) {
      this.load[i] = f[wheels + i * WHEEL + 6];
      this.pose.travel[i] = f[wheels + i * WHEEL + 7];
    }
    close.forEach((o, i) => {
      const k = others + i * OTHER;
      // A car that was not touched keeps its speed to the last digit.
      if (f[k + 2] !== Math.fround(o.vx)) o.vx = f[k + 2];
      if (f[k + 3] !== Math.fround(o.vz)) o.vz = f[k + 3];
      if (f[k + 4] !== Math.fround(o.yawRate)) o.yawRate = f[k + 4];
      if (f[k + 7] > 0) out.struck.set(o, Math.max(f[k + 7], out.struck.get(o) ?? 0));
    });
    body.folding = f[state + S.folding];
    this.grind.speed = f[state + S.grindSpeed];
    this.grind.x = f[state + S.grindX] + base.x;
    this.grind.z = f[state + S.grindZ] + base.z;
    this.hitWall = whole[state + S.wall];
    const strength = f[state + S.strength];
    if (strength > out.impact.strength) Object.assign(out.impact, { strength, x: f[state + S.x] + base.x, z: f[state + S.z] + base.z, nx: f[state + S.nx], nz: f[state + S.nz], kind: KINDS[whole[state + S.kind]], post: whole[state + S.post], wall: null });
  }

  /** Tell the compiled code about a face that the point `node` may touch. `off` is its distance from the middle of the map along the normal. */
  private face(node: number, nx: number, ny: number, nz: number, off: number, drift: number, hold: number, wall: number, hole: Hole | null, other = -1, side = 0) {
    const { touches, body: { f, i, base, start4 } } = this;
    if (touches.length === MAX_FACES) return;
    const k = start4.faces + touches.length * FACE;
    f[k + F.nx] = nx;
    f[k + F.ny] = ny;
    f[k + F.nz] = nz;
    f[k + F.off] = off - (base.x * nx + base.y * ny + base.z * nz);
    f[k + F.drift] = drift;
    f[k + F.hold] = hold;
    i[k + F.node] = node;
    i[k + F.other] = other;
    i[k + F.wall] = wall;
    touches.push({ hole, other: other < 0 ? null : this.close[other], side });
  }
  private pole(x: number, z: number, r: number, vx: number, vz: number, top: number, hold: number, post: number, wall: number, other: number) {
    if (this.poles === MAX_POLES) return;
    const { f, i, base, start4 } = this.body;
    const k = start4.poles + this.poles++ * POLE;
    f[k + P.x] = x - base.x;
    f[k + P.z] = z - base.z;
    f[k + P.r] = r;
    f[k + P.vx] = vx;
    f[k + P.vz] = vz;
    f[k + P.top] = top - base.y;
    f[k + P.hold] = hold;
    f[k + P.deep] = 0;
    i[k + P.post] = post;
    i[k + P.wall] = wall;
    i[k + P.other] = other;
  }

  /** Everything the car could touch within this step. */
  private gather(dt: number, others: readonly Other[]) {
    const { body, scene, car } = this;
    const { px, py, pz, base, skin, origin, ahead, up, restZ } = body;
    this.touches.length = this.poles = 0;
    const speed = body.speed.length();
    const margin = 0.06 + speed * dt * 1.5;
    const reach = Math.hypot(car.hl, car.hw) + 0.5 + speed * dt;
    scene.near(origin.x, origin.z, reach, this.walls, this.posts);
    for (const n of skin) body.ground[n] = floorAt(base.x + px[n], base.z + pz[n]) - base.y;
    const floor = floorAt(origin.x, origin.z);
    const spine = (n: number, out: THREE.Vector3) => out.copy(origin).addScaledVector(up, 0.5).addScaledVector(ahead, clamp(restZ[n], -car.hl + car.hw, car.hl - car.hw) * 0.5);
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
        const x = base.x + px[n], z = base.z + pz[n];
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
        if (tag < 0 && base.y + py[n] - floor < (shop ? 2.5 : 1.75)) {
          const hole = scene.holeAt(hx, hz, nx, nz);
          if (hole) {
            if (hole.depth < hole.limit) this.face(n, nx, 0, nz, off - hole.depth, 0, hold * across, i, hole);
            continue;
          }
          if (d < -0.3) {
            // Deep inside a hole and touching its edge: slide back sideways instead of being spat out.
            const h = scene.holes.find((o) => o.nx * nx + o.nz * nz > 0.9 && Math.abs((hx - o.x) * o.nx + (hz - o.z) * o.nz) < 0.3 && Math.abs((hx - o.x) * o.nz - (hz - o.z) * o.nx) < o.half + 0.8);
            if (h && -d <= h.depth + 0.1) {
              const f = -Math.sign((x - h.x) * h.nz - (z - h.z) * h.nx);
              this.face(n, h.nz * f, 0, -h.nx * f, (h.x * h.nz - h.z * h.nx) * f - h.half, 0, Infinity, i, null);
              continue;
            }
          }
        }
        this.face(n, nx, 0, nz, off, 0, hold * across, i, null);
      }
      if (tag <= 0) for (const [x, z] of [[x0, z0], [x1, z1]])
        if (Math.hypot(x - origin.x, z - origin.z) < reach) this.pole(x, z, 0.03, 0, 0, Infinity, Infinity, -1, i, -1);
    }
    // Rubble, a counter or the next room stop whatever has gone through a wall.
    for (const h of scene.holes) {
      if (Math.abs(h.x - origin.x) + Math.abs(h.z - origin.z) > 9) continue;
      const off = h.x * h.nx + h.z * h.nz - h.limit;
      if (origin.x * h.nx + origin.z * h.nz < off) continue;
      if (Math.abs((origin.x - h.x) * h.nz - (origin.z - h.z) * h.nx) < h.half) this.arrest(h.nx, h.nz, origin.x * h.nx + origin.z * h.nz - off, dt);
      for (const n of skin) {
        const x = base.x + px[n], z = base.z + pz[n];
        if (x * h.nx + z * h.nz - off > margin || Math.abs((x - h.x) * h.nz - (z - h.z) * h.nx) > h.half + 0.5) continue;
        this.face(n, h.nx, 0, h.nz, off, 0, Infinity, -1, h);
      }
    }
    for (const id of this.posts) {
      const q = scene.post(id);
      const far = Math.hypot(origin.x - q.x, origin.z - q.z);
      if (far > reach + q.r) continue;
      if (far > 0.01) this.arrest((origin.x - q.x) / far, (origin.z - q.z) / far, far - q.r, dt);
      this.pole(q.x, q.z, q.r, 0, 0, q.rule?.height ? floorAt(q.x, q.z) + q.rule.height : Infinity, q.rule?.strength ?? Infinity, id, -1, -1);
    }
    others.forEach((o, i) => this.gatherCar(o, i, margin));
  }

  /**
   * Something that never gives is `far` from the middle of the car, against the push `nx`, `nz`. By the time it
   * gets to the seats the car is as flat as it can be, and all of it stops.
   */
  private arrest(nx: number, nz: number, far: number, dt: number) {
    const { ahead, speed, run } = this.body;
    if (far < 0) return;
    const solid = 0.45 + 0.4 * (nx * ahead.x + nz * ahead.z) ** 2;
    const share = clamp((solid - (speed.x * nx + speed.z * nz) * dt - far) / 0.4, 0, 1);
    if (share) run.arrest(nx, nz, share);
  }

  private gatherCar(o: Other, index: number, margin: number) {
    const { body } = this;
    const { px, py, pz, vx: ux, vy: uy, vz: uz, base, skin } = body;
    if (Math.hypot(o.x - body.origin.x, o.z - body.origin.z) > Math.hypot(o.hl, o.hw) + 3.4) return;
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    const b = o.bruises, y0 = floorAt(o.x, o.z), roof = o.top ?? 1.42;
    const reach = [o.hl - b[0] * 0.55, o.hl - b[1] * 0.55, o.hw - b[2] * 0.3, o.hw - b[3] * 0.3];
    for (const n of skin) {
      const dx = base.x + px[n] - o.x, dz = base.z + pz[n] - o.z, y = base.y + py[n] - y0;
      const along = dx * s + dz * c, across = dx * c - dz * s;
      const gaps = [reach[0] - along, reach[1] + along, reach[2] - across, reach[3] + across];
      if (Math.min(...gaps) < -margin) continue;
      // The bonnet and boot are lower than the cabin, so a car can ride up on them.
      const top = Math.abs(along) > o.hl * 0.55 ? roof * 0.66 : roof;
      if (y > top + 0.05 || y < 0.1) continue;
      const vx = ux[n] - o.vx, vz = uz[n] - o.vz;
      const into = [-(vx * s + vz * c), vx * s + vz * c, -(vx * c - vz * s), vx * c - vz * s];
      let side = 0;
      for (let q = 1; q < 4; q++) if (gaps[q] - clamp(into[q], 0, 20) * 0.02 < gaps[side] - clamp(into[side], 0, 20) * 0.02) side = q;
      if (top - y < Math.max(0.12, gaps[side] * 0.5) && uy[n] < 0.5) {
        this.face(n, 0, 1, 0, y0 + top, 0, 9e3, -1, null, index, -1);
        continue;
      }
      const [nx, nz] = side === 0 ? [s, c] : side === 1 ? [-s, -c] : side === 2 ? [c, -s] : [-c, s];
      const crushed = side < 2 ? b[side] * 0.55 : b[side] * 0.3;
      const share = side < 2 ? 0.3 : 0.36;
      this.face(n, nx, 0, nz, o.x * nx + o.z * nz + reach[side], (o.vx + o.yawRate * dz) * nx + (o.vz - o.yawRate * dx) * nz,
        (crushForce(crushed) * share * (side < 2 ? 1 : 0.6)) / 2, -1, null, index, side);
    }
    for (const [f, l] of [[reach[0], reach[2]], [reach[0], -reach[3]], [-reach[1], -reach[3]], [-reach[1], reach[2]]]) {
      const x = s * f + c * l, z = c * f - s * l;
      this.pole(o.x + x, o.z + z, 0.02, o.vx + o.yawRate * z, o.vz - o.yawRate * x, y0 + roof * 0.66, 60e3, -1, -1, index);
    }
  }

  private hitWall = -1;

  /** Walls crack, posts snap and other cars dent where they were pushed in too far. */
  private yield(out: CrashReport) {
    const { body, car, scene, touches } = this;
    const { f, i, px, py, pz, vx, vz, base, start4 } = body;
    /** How far the point of a face has gone past it. */
    const past = (k: number) => {
      const n = i[k + F.node];
      return f[k + F.off] - (px[n] * f[k + F.nx] + py[n] * f[k + F.ny] + pz[n] * f[k + F.nz]);
    };
    const dents = new Map<Other, number[]>();
    const cracks = new Map<number, { x: number; z: number; n: number; vn: number; deep: number; nx: number; nz: number; hold: number }>();
    touches.forEach(({ hole, other, side }, t) => {
      const k = start4.faces + t * FACE;
      const deep = past(k);
      if (deep <= 0) return;
      if (other) {
        if (side < 0) return;
        const d = dents.get(other) ?? [0, 0, 0, 0];
        d[side] = Math.max(d[side], deep);
        dents.set(other, d);
      } else if (f[k + F.hold] < Infinity) {
        if (hole) hole.depth = Math.min(hole.limit, hole.depth + deep);
        else if (deep > CRACK) {
          const n = i[k + F.node], x = base.x + px[n], z = base.z + pz[n], nx = f[k + F.nx], nz = f[k + F.nz], wall = i[k + F.wall];
          if (scene.holeAt(x, z, nx, nz)) return;
          const c = cracks.get(wall) ?? { x: 0, z: 0, n: 0, vn: 0, deep: 0, nx, nz, hold: f[k + F.hold] };
          c.x += x;
          c.z += z;
          c.n++;
          c.vn = Math.max(c.vn, -(vx[n] * nx + vz[n] * nz));
          c.deep = Math.max(c.deep, deep);
          cracks.set(wall, c);
        }
      }
    });
    for (const [wall, { x, z, n, vn, deep, nx, nz, hold }] of cracks) {
      const shop = hold < MASONRY / 30;
      // A car that only leans on a wall does not go through it.
      const hole = vn > (shop ? 2 : 3) ? scene.breach(wall, x / n, z / n, nx, nz, shop ? 1.7 : Math.abs(nx * body.ahead.x + nz * body.ahead.z) > 0.7 ? 1.25 : 1.6) : null;
      if (hole) {
        hole.depth = Math.max(hole.depth, deep);
        out.breaches.push(hole);
        continue;
      }
      if (vn > 3) this.solid.add(wall);
      for (let t = 0; t < touches.length; t++) {
        const k = start4.faces + t * FACE;
        // The edges of its holes face another way.
        if (i[k + F.wall] !== wall || f[k + F.nx] !== nx || f[k + F.nz] !== nz) continue;
        const gap = -past(k), q = i[k + F.node];
        if (gap >= 0) continue;
        px[q] -= nx * gap;
        pz[q] -= nz * gap;
        const into = Math.min(0, vx[q] * nx + vz[q] * nz);
        vx[q] -= nx * into;
        vz[q] -= nz * into;
      }
    }
    for (const [o, d] of dents) d.forEach((deep, side) => {
      o.bruises[side] = clamp(o.bruises[side] + Math.min(deep, 0.2) / (side < 2 ? 0.55 : 0.3), 0, 1);
    });
    for (let t = 0; t < this.poles; t++) {
      const k = start4.poles + t * POLE, post = i[k + P.post];
      if (post < 0 || f[k + P.hold] === Infinity || f[k + P.deep] < CRACK + f[k + P.r] * 0.3) continue;
      const { rule } = scene.post(post);
      scene.snap(post, body.speed.x, body.speed.z, false);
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
    car.x = origin.x;
    car.z = origin.z;
    this.scene.keepIn(car);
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

  /** Do the pedals do anything? Not while the driven wheels hang in the air or are gone. */
  private driven(input: DriveInput) {
    return (input.throttle >= 0.05 || input.brake >= 0.05) && this.load[2] + this.load[3] > 0;
  }

  /** Is the crash over? */
  private judge(dt: number, input: DriveInput) {
    const { body } = this;
    const { up, spin, speed } = body;
    // A broken wheel hangs loose and may never press on the road again. A corner can stay in the air too, when the body
    // is bent or the wheel across from it is gone.
    let hurt = 0, down = 0;
    for (let i = 0; i < 4; i++) {
      if (this.lost(i) || this.sunk(i) >= BROKEN) hurt++;
      if (this.load[i] > 150) down++;
    }
    const standing = down >= Math.min(hurt ? 2 : 3, 4 - hurt);
    const tilt = Math.hypot(spin.x, spin.z);
    // Metal that is squeezed against something keeps trembling, but a car that goes nowhere is not being crushed.
    const folding = body.folding >= 0.35 && (speed.length() > 0.5 || spin.length() > 0.5);
    this.calm = standing && up.y > 0.94 && tilt < 0.7 && Math.abs(speed.y) < 0.6 && !folding ? this.calm + dt : 0;
    if (this.calm > 0.3) {
      this.stop();
      return;
    }
    this.overturned = up.y < 0.45 && speed.length() < 1.5 ? this.overturned + dt : 0;
    this.still = speed.length() < 0.06 && spin.length() < 0.06 && !this.driven(input) ? this.still + dt : 0;
    if (this.still > 0.8) {
      this.asleep = true;
      body.folding = 0;
    }
  }
}
