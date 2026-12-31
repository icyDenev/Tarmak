import { clamp } from '../util';
import type { Bounds } from './osmLoader';

/** An oriented box on the ground: centre, heading (forward = (sin, cos)), half length and half width. */
export interface Obb {
  /** Height of the ground or bridge it stands on. Things far above or below each other never meet. */
  h?: number;
  x: number;
  z: number;
  yaw: number;
  hl: number;
  hw: number;
}

export interface Body extends Obb {
  vx: number;
  vz: number;
  yawRate: number;
  mass: number;
}

function corners(b: Obb, out: number[]) {
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  let i = 0;
  for (const [f, r] of CORNERS) {
    out[i++] = b.x + s * b.hl * f + c * b.hw * r;
    out[i++] = b.z + c * b.hl * f - s * b.hw * r;
  }
  return out;
}
const CORNERS = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const ca: number[] = new Array(8).fill(0);
const cb: number[] = new Array(8).fill(0);

function pointSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

export interface Contact {
  /** Unit normal pointing from a to b. */
  nx: number;
  nz: number;
  depth: number;
  x: number;
  z: number;
}
/** Contact of the last `obbOverlap`, and so of the last `collideBodies` that returned a speed. */
export const contact: Contact = { nx: 0, nz: 0, depth: 0, x: 0, z: 0 };

/** Separating-axis overlap test. Returns a shared Contact object, or null. */
export function obbOverlap(a: Obb, b: Obb): Contact | null {
  if (!sameFloor(a, b)) return null;
  const rr = Math.hypot(a.hl, a.hw) + Math.hypot(b.hl, b.hw);
  if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > rr * rr) return null;
  corners(a, ca);
  corners(b, cb);
  let depth = Infinity;
  for (const yaw of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    let ax = Math.sin(yaw);
    let az = Math.cos(yaw);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let i = 0; i < 8; i += 2) {
      const p = ca[i] * ax + ca[i + 1] * az;
      const q = cb[i] * ax + cb[i + 1] * az;
      a0 = Math.min(a0, p); a1 = Math.max(a1, p);
      b0 = Math.min(b0, q); b1 = Math.max(b1, q);
    }
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return null;
    if (o < depth) {
      depth = o;
      if ((b.x - a.x) * ax + (b.z - a.z) * az < 0) [ax, az] = [-ax, -az];
      contact.nx = ax;
      contact.nz = az;
    }
  }
  // Contact point: average of the corners of each box that lie inside the other.
  let n = 0;
  contact.x = contact.z = 0;
  const add = (c: number[], o: Obb) => {
    const s = Math.sin(o.yaw);
    const k = Math.cos(o.yaw);
    for (let i = 0; i < 8; i += 2) {
      const dx = c[i] - o.x;
      const dz = c[i + 1] - o.z;
      if (Math.abs(dx * s + dz * k) <= o.hl + 0.02 && Math.abs(dx * k - dz * s) <= o.hw + 0.02) {
        contact.x += c[i];
        contact.z += c[i + 1];
        n++;
      }
    }
  };
  add(ca, b);
  add(cb, a);
  if (n) {
    contact.x /= n;
    contact.z /= n;
  } else {
    contact.x = (a.x + b.x) / 2;
    contact.z = (a.z + b.z) / 2;
  }
  contact.depth = depth;
  return contact;
}

/** Shortest surface-to-surface distance between two oriented boxes, in metres. 0 when they touch or overlap. */
export function obbDistance(a: Obb, b: Obb): number {
  if (!sameFloor(a, b)) return Infinity;
  if (obbOverlap(a, b)) return 0;
  corners(a, ca);
  corners(b, cb);
  let best = Infinity;
  for (let i = 0; i < 8; i += 2)
    for (let j = 0; j < 8; j += 2) {
      const k = (j + 2) % 8;
      best = Math.min(best,
        pointSeg(ca[i], ca[i + 1], cb[j], cb[j + 1], cb[k], cb[k + 1]),
        pointSeg(cb[i], cb[i + 1], ca[j], ca[j + 1], ca[k], ca[k + 1]));
    }
  return best;
}

/** Push two bodies apart and exchange momentum. Returns the closing speed at the contact, in m/s. */
export function collideBodies(a: Body, b: Body, restitution = 0.18): number {
  const c = obbOverlap(a, b);
  if (!c) return 0;
  const { nx, nz } = c;
  const ima = 1 / a.mass;
  const imb = 1 / b.mass;
  const sum = ima + imb;
  const push = Math.min(c.depth, 0.6) * 0.8;
  a.x -= nx * push * (ima / sum);
  a.z -= nz * push * (ima / sum);
  b.x += nx * push * (imb / sum);
  b.z += nz * push * (imb / sum);
  const rax = c.x - a.x, raz = c.z - a.z, rbx = c.x - b.x, rbz = c.z - b.z;
  // yaw is measured from +z towards +x, so a positive yaw rate moves a point (rx, rz) by (rz, -rx).
  const vx = b.vx + b.yawRate * rbz - a.vx - a.yawRate * raz;
  const vz = b.vz - b.yawRate * rbx - a.vz + a.yawRate * rax;
  const vn = vx * nx + vz * nz;
  if (vn >= 0) return 0;
  const ia = (a.mass * (a.hl * a.hl + a.hw * a.hw)) / 3;
  const ib = (b.mass * (b.hl * b.hl + b.hw * b.hw)) / 3;
  const ta = raz * nx - rax * nz;
  const tb = rbz * nx - rbx * nz;
  const j = (-(1 + restitution) * vn) / (sum + (ta * ta) / ia + (tb * tb) / ib);
  a.vx -= j * nx * ima;
  a.vz -= j * nz * ima;
  a.yawRate -= (j * ta) / ia;
  b.vx += j * nx * imb;
  b.vz += j * nz * imb;
  b.yawRate += (j * tb) / ib;
  a.yawRate = clamp(a.yawRate, -5, 5);
  b.yawRate = clamp(b.yawRate, -5, 5);
  return -vn;
}

export type PostKind = 'lamp' | 'signal' | 'tree' | 'bollard' | 'hydrant' | 'bin' | 'bench';
export interface PostRule {
  /** Force in newtons that snaps it, struck at bumper height. */
  strength: number;
  /** Kilograms that have to be set moving when it does. */
  mass: number;
  radius: number;
  /** Metres it stands tall, where a car could go over it. */
  height?: number;
}
export interface BrokenPost {
  id: number;
  /** The car already lost the speed that this cost, so the loose piece need not take it again. */
  paid: boolean;
  /** Velocity of the car at the contact. */
  vx: number;
  vz: number;
  /** Newton-seconds that it takes to bring the post to that velocity. */
  impulse: number;
}

const CELL = 24;

/**
 * How a car's structure resists, per metre of width: a force to start folding it, and more the deeper it
 * is folded. These are the terms of the crash-reconstruction formula F = A + B * C, for an ordinary car.
 */
export const CRUSH_A = 58e3;
export const CRUSH_B = 640e3;
/** Width of structure that a pole engages, in metres. */
export const NARROW = 0.55;
/** Crush at which the engine block meets the firewall, and at which nothing more folds. */
export const ENGINE_AT = 0.62;
export const CRUSH_MAX = 1.05;
/** Force in newtons per metre of width at a depth of crush. */
export const crushForce = (c: number) => CRUSH_A + CRUSH_B * c + Math.max(0, c - ENGINE_AT) * CRUSH_B * 2.2;
/** Energy in joules per metre of width that folding the car that far takes. */
export const crushEnergy = (c: number) => CRUSH_A * c + CRUSH_B * c * c * 0.5 + Math.max(0, c - ENGINE_AT) ** 2 * CRUSH_B * 1.1;
/** Speed at which a car of this mass can push a post hard enough to snap it. */
export function speedToSnap(strength: number, mass: number) {
  let c = 0;
  while (c < CRUSH_MAX && crushForce(c) * NARROW < strength) c += 0.01;
  return c >= CRUSH_MAX ? Infinity : Math.sqrt((2 * crushEnergy(c) * NARROW) / mass) + Math.min(1, strength / 9e4) * 0.8;
}

/** What lies behind a stretch of building wall that starts and ends with a segment. */
export interface Interior {
  /** The room behind each bay, from the segment's start. Equal neighbours are one room. See `pictureOf`. */
  rooms: readonly number[];
  /** Where along its picture a room begins, in metres. */
  slide: number;
  /** A shop that is closed for the night. */
  closed?: boolean;
}
/** The room that a hole opens into. */
export interface HoleRoom {
  picture: number;
  /** Metres from the middle of the hole to the side walls, seen from the street. */
  left: number;
  right: number;
  /** Metres along the picture at the middle of the hole, and metres of picture per metre of wall. */
  at: number;
  scale: number;
  closed: boolean;
}
/** Width of a bay in the pictures. */
const PICTURE_BAY = 3.2;

/** A hole that a car has punched into a wall. */
export interface Hole {
  x: number;
  z: number;
  /** Outward normal of the wall. */
  nx: number;
  nz: number;
  half: number;
  height: number;
  /** How far in a car can get. */
  depth: number;
  limit: number;
  shop: boolean;
  /** Null where nothing is known about the building. */
  room: HoleRoom | null;
  seed: number;
  /** Set until the drawing has caught up with a change. */
  fresh: boolean;
}
export const MAX_HOLES = 8;

/** The building wall behind a contact. */
export interface WallHit {
  /** Outward normal. */
  nx: number;
  nz: number;
  /** Wall left on either side of the contact, along (-nz, nx) and (nz, -nx). */
  left: number;
  right: number;
  shop: boolean;
}

/** The room behind a point of a wall, wide enough for the whole hole to open into it. */
function roomAt({ rooms, slide, closed = false }: Interior, along: number, len: number, half: number): HoleRoom {
  const bay = len / rooms.length;
  const k = clamp(Math.floor(along / bay), 0, rooms.length - 1);
  let from = k, to = k + 1;
  while (from > 0 && rooms[from - 1] === rooms[k]) from--;
  while (to < rooms.length && rooms[to] === rooms[k]) to++;
  const scale = PICTURE_BAY / bay;
  return {
    picture: rooms[k],
    left: Math.max(along - from * bay, half + 0.2),
    right: Math.max(to * bay - along, half + 0.2),
    at: slide + (along - from * bay) * scale,
    scale,
    closed,
  };
}

/** Walls and posts of one tile, as plain data. */
export interface Solids {
  segs: Float32Array;
  tags: number[];
  interiors: (Interior | null)[];
  los: number[];
  his: number[];
  posts: Float32Array;
  rules: (PostRule | null)[];
  postLo: number[];
  postHi: number[];
}
/** Where they ended up in the world that took them in. */
export interface Adopted {
  segs: number[];
  posts: number[];
}
/** Headroom that a car needs. */
const ROOF = 2;
/** Whether two bodies are on the same floor. */
export const sameFloor = (a: { h?: number }, b: { h?: number }) => !(Math.abs((a.h ?? NaN) - (b.h ?? NaN)) > 3);

/** Solid scenery: wall segments and round posts, in a uniform grid. */
export class CollisionWorld {
  private segs: number[] = [];
  private posts: number[] = [];
  private rules: (PostRule | null)[] = [];
  private tags: number[] = [];
  /** Tag given to the segments added next: 0 plain, -1 building, -2 shopfront, n + 1 for the parked car with index n. */
  tag = 0;
  /** What lies behind the segments added next. */
  interior: Interior | null = null;
  private interiors: (Interior | null)[] = [];
  /** Posts knocked down since the owner last looked. */
  readonly broken: BrokenPost[] = [];
  /** Parked cars that were hit hard enough to move. */
  readonly woken: number[] = [];
  private segGrid = new Map<number, number[]>();
  private postGrid = new Map<number, number[]>();
  private stamp: number[] = [];
  private tick = 0;
  /** Holes in walls, oldest replaced first. */
  readonly holes: Hole[] = [];
  private nextHole = 0;
  /** Where and how `resolve` last found its strongest contact. The normal points at the body. */
  readonly last = { x: 0, z: 0, nx: 0, nz: 0, post: false, wall: null as WallHit | null };

  /** Heights between which the walls and posts added next stand. */
  lo = -Infinity;
  hi = Infinity;
  private los: number[] = [];
  private his: number[] = [];
  private postLo: number[] = [];
  private postHi: number[] = [];
  /** Height that questions are asked from; whatever ends below it or starts above a car's roof is not there. */
  level = NaN;
  readonly bounds: Bounds;

  /** Walled in by a square of this half-size, or by any other rectangle; null builds loose parts for `adopt`. */
  constructor(around: number | Bounds | null) {
    this.bounds = typeof around === 'number' ? [-around, -around, around, around] : around ?? [-1e6, -1e6, 1e6, 1e6];
    if (!around) return;
    const [x0, z0, x1, z1] = this.bounds;
    this.addSegment(x0, z0, x1, z0);
    this.addSegment(x1, z0, x1, z1);
    this.addSegment(x1, z1, x0, z1);
    this.addSegment(x0, z1, x0, z0);
  }

  /** Nobody leaves the map. */
  keepIn(b: { x: number; z: number; hw: number }) {
    const [x0, z0, x1, z1] = this.bounds;
    b.x = clamp(b.x, x0 + b.hw, x1 - b.hw);
    b.z = clamp(b.z, z0 + b.hw, z1 - b.hw);
  }

  /** Everything added so far, to be handed to another world. */
  pack(): Solids {
    return { segs: new Float32Array(this.segs), tags: this.tags, interiors: this.interiors, los: this.los, his: this.his, posts: new Float32Array(this.posts), rules: this.rules, postLo: this.postLo, postHi: this.postHi };
  }
  /** Rows of `segs` and of `posts` that are free again. */
  private spareSegs: number[] = [];
  private sparePosts: number[] = [];
  /** Take in the walls and posts of a tile. `car` gives the new index of each parked car. */
  adopt(s: Solids, car: (index: number) => number): Adopted {
    const segs: number[] = [], posts: number[] = [];
    for (let i = 0; i < s.tags.length; i++) {
      this.tag = s.tags[i] > 0 ? car(s.tags[i] - 1) + 1 : s.tags[i];
      this.interior = s.interiors[i];
      this.lo = s.los[i];
      this.hi = s.his[i];
      segs.push(this.addSegment(s.segs[i * 4], s.segs[i * 4 + 1], s.segs[i * 4 + 2], s.segs[i * 4 + 3]));
    }
    this.tag = 0;
    this.interior = null;
    for (let i = 0; i < s.rules.length; i++) {
      this.lo = s.postLo[i];
      this.hi = s.postHi[i];
      posts.push(this.addPost(s.posts[i * 3], s.posts[i * 3 + 1], s.posts[i * 3 + 2], s.rules[i]));
    }
    this.lo = -Infinity;
    this.hi = Infinity;
    return { segs, posts };
  }
  /** Take a tile out again. */
  drop({ segs, posts }: Adopted) {
    const gone = new Set(segs), cells = new Set<number>();
    for (const id of segs) this.cellsOf(id, (c) => cells.add(c));
    for (const c of cells) {
      const list = this.segGrid.get(c)?.filter((id) => !gone.has(id));
      if (list?.length) this.segGrid.set(c, list);
      else this.segGrid.delete(c);
    }
    const lost = new Set(posts);
    for (const c of new Set(posts.map((id) => this.postCell[id]))) {
      const list = this.postGrid.get(c)?.filter((id) => !lost.has(id));
      if (list?.length) this.postGrid.set(c, list);
      else this.postGrid.delete(c);
    }
    for (const id of segs) this.interiors[id] = null;
    this.spareSegs.push(...segs);
    this.sparePosts.push(...posts);
  }
  private postCell: number[] = [];
  private cellsOf(id: number, visit: (cell: number) => void) {
    const [x0, z0, x1, z1] = this.segs.slice(id * 4, id * 4 + 4);
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / (CELL / 3)));
    let last = NaN;
    for (let i = 0; i <= n; i++) {
      const c = this.cell(Math.floor((x0 + ((x1 - x0) * i) / n) / CELL), Math.floor((z0 + ((z1 - z0) * i) / n) / CELL));
      if (c !== last) visit(c);
      last = c;
    }
  }

  private cell(cx: number, cz: number) {
    return (cx + 2048) * 4096 + cz + 2048;
  }

  addSegment(x0: number, z0: number, x1: number, z1: number) {
    const id = this.spareSegs.pop() ?? this.tags.length;
    this.segs[id * 4] = x0;
    this.segs[id * 4 + 1] = z0;
    this.segs[id * 4 + 2] = x1;
    this.segs[id * 4 + 3] = z1;
    this.tags[id] = this.tag;
    this.stamp[id] = 0;
    this.interiors[id] = this.tag < 0 ? this.interior : null;
    this.los[id] = this.lo;
    this.his[id] = this.hi;
    this.cellsOf(id, (c) => {
      const list = this.segGrid.get(c);
      if (list) list.push(id);
      else this.segGrid.set(c, [id]);
    });
    return id;
  }

  addBox(b: Obb) {
    const c = corners(b, []);
    for (let i = 0; i < 8; i += 2) this.addSegment(c[i], c[i + 1], c[(i + 2) % 8], c[(i + 3) % 8]);
  }

  /** Take a parked car out of the solid scenery. */
  release(car: number) {
    this.tags.forEach((t, i) => {
      if (t === car + 1) this.segs.fill(1e6, i * 4, i * 4 + 4);
    });
  }

  /** `rule` says how it breaks; without one it never does. Returns the post's id. */
  addPost(x: number, z: number, r: number, rule: PostRule | null = null) {
    const id = this.sparePosts.pop() ?? this.rules.length;
    this.posts[id * 3] = x;
    this.posts[id * 3 + 1] = z;
    this.posts[id * 3 + 2] = r;
    this.rules[id] = rule;
    this.postLo[id] = this.lo;
    this.postHi[id] = this.hi;
    const c = (this.postCell[id] = this.cell(Math.floor(x / CELL), Math.floor(z / CELL)));
    const list = this.postGrid.get(c);
    if (list) list.push(id);
    else this.postGrid.set(c, [id]);
    return id;
  }

  private each(x: number, z: number, r: number, seg: (i: number) => void, post?: (i: number) => void) {
    const { level } = this;
    this.tick++;
    // Segments are rasterised by sampling, so look one third of a cell further than the radius.
    const m = r + CELL / 3;
    for (let cx = Math.floor((x - m) / CELL); cx <= Math.floor((x + m) / CELL); cx++)
      for (let cz = Math.floor((z - m) / CELL); cz <= Math.floor((z + m) / CELL); cz++) {
        const c = this.cell(cx, cz);
        for (const i of this.segGrid.get(c) ?? []) {
          if (this.stamp[i] === this.tick) continue;
          this.stamp[i] = this.tick;
          // Comparisons with NaN are false: without a height, everything counts.
          if (level > this.his[i] || level + ROOF < this.los[i]) continue;
          seg(i * 4);
        }
        if (post) for (const i of this.postGrid.get(c) ?? []) if (!(level > this.postHi[i] || level + ROOF < this.postLo[i])) post(i * 3);
      }
  }

  /**
   * Resolve a body against the scenery. The body is covered by three circles along its length.
   * Returns the strongest impact speed, in m/s.
   */
  resolve(b: Body): number {
    if (b.h !== undefined) this.level = b.h;
    const s = Math.sin(b.yaw);
    const c = Math.cos(b.yaw);
    const r = b.hw;
    const reach = b.hl - r;
    let impact = 0;
    const hit = (ox: number, oz: number, nx: number, nz: number, depth: number, soft: number, post: boolean, wall = -1) => {
      b.x += nx * depth;
      b.z += nz * depth;
      const vx = b.vx + b.yawRate * oz;
      const vz = b.vz - b.yawRate * ox;
      const vn = vx * nx + vz * nz;
      if (vn >= 0) return;
      if (-vn > impact) {
        impact = -vn;
        Object.assign(this.last, { x: b.x + ox - nx * r, z: b.z + oz - nz * r, nx, nz, post, wall: wall < 0 ? null : this.wallAt(wall, b.x + ox - nx * r, b.z + oz - nz * r, nx, nz) });
      }
      const inertia = (b.hl * b.hl + b.hw * b.hw) / 3;
      const t = oz * nx - ox * nz;
      const j = (-(1 + soft) * vn) / (1 + (t * t) / inertia);
      b.vx += j * nx;
      b.vz += j * nz;
      b.yawRate = clamp(b.yawRate + (j * t) / inertia, -4, 4);
      // Scraping friction along the wall.
      const tx = -nz, tz = nx;
      const vt = b.vx * tx + b.vz * tz;
      const f = clamp(vt, -j * 0.18, j * 0.18);
      b.vx -= tx * f;
      b.vz -= tz * f;
    };
    const closing = (ox: number, oz: number, nx: number, nz: number) => -((b.vx + b.yawRate * oz) * nx + (b.vz - b.yawRate * ox) * nz);
    for (let k = -1; k <= 1; k++) {
      const ox = s * reach * k;
      const oz = c * reach * k;
      this.each(b.x + ox, b.z + oz, r, (i) => {
        const S = this.segs;
        const dx = S[i + 2] - S[i];
        const dz = S[i + 3] - S[i + 1];
        const px = b.x + ox - S[i];
        const pz = b.z + oz - S[i + 1];
        const t = clamp((px * dx + pz * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const nx = px - dx * t;
        const nz = pz - dz * t;
        const d = Math.hypot(nx, nz);
        if (d >= r || d <= 1e-6) return;
        const tag = this.tags[i / 4];
        if (tag > 0 && closing(ox, oz, nx / d, nz / d) > 0.8) {
          if (!this.woken.includes(tag - 1)) this.woken.push(tag - 1);
          return;
        }
        hit(ox, oz, nx / d, nz / d, r - d, 0.15, false, tag < 0 ? i : -1);
      }, (i) => {
        const nx = b.x + ox - this.posts[i];
        const nz = b.z + oz - this.posts[i + 1];
        const d = Math.hypot(nx, nz);
        const rr = r + this.posts[i + 2];
        if (d >= rr || d <= 1e-6) return;
        const rule = this.rules[i / 3];
        const speed = closing(ox, oz, nx / d, nz / d);
        if (!rule || speed < speedToSnap(rule.strength, b.mass)) {
          // Low things that are only nudged do not stop a car.
          if (!rule || speed > 0.05) hit(ox, oz, nx / d, nz / d, rr - d, 0.05, true);
          return;
        }
        const snap = speedToSnap(rule.strength, b.mass);
        this.snap(i / 3, b.vx, b.vz, true);
        // Energy to fold the car and break the post, then its mass to carry along.
        const loss = speed - Math.sqrt(Math.max(0, speed * speed - snap * snap)) * (b.mass / (b.mass + rule.mass * 0.35));
        b.vx += (nx / d) * loss;
        b.vz += (nz / d) * loss;
        b.yawRate = clamp(b.yawRate + (loss * (oz * nx - ox * nz)) / d / ((b.hl * b.hl + b.hw * b.hw) / 3), -4, 4);
        const bite = Math.min(speed, snap);
        if (bite > impact) {
          impact = bite;
          Object.assign(this.last, { x: this.posts[i], z: this.posts[i + 1], nx: nx / d, nz: nz / d, post: true, wall: null });
        }
      });
    }
    this.keepIn(b);
    return impact;
  }

  // ---- for the crash solver ----------------------------------------------------------------------

  /** Walls (as offsets into `segment`) and posts (as ids) that could touch something within `r`. */
  near(x: number, z: number, r: number, walls: number[], posts: number[]) {
    walls.length = posts.length = 0;
    this.each(x, z, r, (i) => {
      const S = this.segs;
      if (pointSeg(x, z, S[i], S[i + 1], S[i + 2], S[i + 3]) < r) walls.push(i);
    }, (i) => {
      if (Math.hypot(this.posts[i] - x, this.posts[i + 1] - z) < r + this.posts[i + 2]) posts.push(i / 3);
    });
  }
  segment(i: number, out: number[]) {
    for (let k = 0; k < 4; k++) out[k] = this.segs[i + k];
    return this.tags[i / 4];
  }
  post(id: number) {
    return { x: this.posts[id * 3], z: this.posts[id * 3 + 1], r: this.posts[id * 3 + 2], rule: this.rules[id] };
  }
  /** Take a post out of the way and report it broken. */
  snap(id: number, vx: number, vz: number, paid: boolean) {
    this.broken.push({ id, vx, vz, paid, impulse: (this.rules[id]?.mass ?? 0) * Math.hypot(vx, vz) });
    this.posts[id * 3 + 2] = -1e3;
  }
  wake(car: number) {
    if (!this.woken.includes(car)) this.woken.push(car);
  }

  /** The hole at a point of a wall, if there is one. */
  holeAt(x: number, z: number, nx: number, nz: number): Hole | null {
    for (const h of this.holes) {
      const dx = x - h.x, dz = z - h.z;
      if (h.nx * nx + h.nz * nz > 0.9 && Math.abs(dx * h.nx + dz * h.nz) < 0.3 && Math.abs(dx * h.nz - dz * h.nx) < h.half) return h;
    }
    return null;
  }

  /** Break through wall `i` around a point. Returns null where the wall is too short to hold a hole, or was hit from indoors. */
  breach(i: number, x: number, z: number, nx: number, nz: number, half: number): Hole | null {
    const w = this.wallAt(i, x, z, nx, nz);
    half = Math.min(half, (w.left + w.right) / 2 - 0.25);
    if (half < 0.7) return null;
    const S = this.segs;
    const len = w.left + w.right;
    const ux = (S[i + 2] - S[i]) / len, uz = (S[i + 3] - S[i + 1]) / len;
    const inside = this.interiors[i / 4];
    if (inside && ux * w.nz - uz * w.nx < 0) return null;
    // Onto the wall, and far enough from its ends. The point may lie well past them after a slanting hit.
    const along = clamp((x - S[i]) * ux + (z - S[i + 1]) * uz, half + 0.2, len - half - 0.2);
    x = S[i] + ux * along;
    z = S[i + 1] + uz * along;
    const shop = w.shop;
    const h: Hole = { x, z, nx: w.nx, nz: w.nz, half, height: shop ? 2.5 : 1.75, depth: 0.05, limit: shop ? 1.7 : 0.95, shop, room: inside && roomAt(inside, along, len, half), seed: Math.random(), fresh: true };
    this.holes[this.nextHole] = h;
    this.nextHole = (this.nextHole + 1) % MAX_HOLES;
    return h;
  }

  private readonly wallHit = { nx: 0, nz: 0, depth: 0 };
  /** The wall or post that a disc overlaps most, for loose things. */
  nearestWall(x: number, z: number, r: number) {
    let best = 0;
    const out = this.wallHit;
    const test = (px: number, pz: number, room: number) => {
      const dx = x - px, dz = z - pz;
      const d = Math.hypot(dx, dz);
      if (room - d <= best || d < 1e-4) return;
      best = out.depth = room - d;
      out.nx = dx / d;
      out.nz = dz / d;
    };
    this.each(x, z, r, (i) => {
      const S = this.segs;
      const dx = S[i + 2] - S[i], dz = S[i + 3] - S[i + 1];
      const t = clamp(((x - S[i]) * dx + (z - S[i + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      test(S[i] + dx * t, S[i + 1] + dz * t, r);
    }, (i) => test(this.posts[i], this.posts[i + 1], r + this.posts[i + 2]));
    return best > 0 ? out : null;
  }

  wallAt(i: number, x: number, z: number, hx: number, hz: number): WallHit {
    const S = this.segs;
    const len = Math.hypot(S[i + 2] - S[i], S[i + 3] - S[i + 1]) || 1;
    let nx = -(S[i + 3] - S[i + 1]) / len, nz = (S[i + 2] - S[i]) / len;
    const t = clamp((x - S[i]) * nz - (z - S[i + 1]) * nx, 0, len);
    const flip = nx * hx + nz * hz < 0;
    if (flip) {
      nx = -nx;
      nz = -nz;
    }
    return { nx, nz, left: flip ? len - t : t, right: flip ? t : len - t, shop: this.tags[i / 4] === -2 };
  }

  /** True when nothing solid crosses the straight line between two points. */
  clear(x0: number, z0: number, x1: number, z1: number) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(len / CELL));
    let open = true;
    for (let i = 0; i <= steps && open; i++) {
      this.each(x0 + ((x1 - x0) * i) / steps, z0 + ((z1 - z0) * i) / steps, CELL / 2, (k) => {
        if (!open) return;
        const S = this.segs;
        const d = (ax: number, az: number, bx: number, bz: number, px: number, pz: number) => (bx - ax) * (pz - az) - (bz - az) * (px - ax);
        const d1 = d(S[k], S[k + 1], S[k + 2], S[k + 3], x0, z0);
        const d2 = d(S[k], S[k + 1], S[k + 2], S[k + 3], x1, z1);
        const d3 = d(x0, z0, x1, z1, S[k], S[k + 1]);
        const d4 = d(x0, z0, x1, z1, S[k + 2], S[k + 3]);
        if (d1 * d2 < 0 && d3 * d4 < 0) open = false;
      });
    }
    return open;
  }

  /** Distance to the nearest wall of a building, capped at `r`. */
  distanceToBuilding(x: number, z: number, r: number) {
    let best = r;
    this.each(x, z, r, (i) => {
      const S = this.segs;
      if (this.tags[i / 4] < 0) best = Math.min(best, pointSeg(x, z, S[i], S[i + 1], S[i + 2], S[i + 3]));
    });
    return best;
  }

  /** Distance to the nearest solid thing, capped at `r`. */
  distance(x: number, z: number, r: number) {
    let best = r;
    this.each(x, z, r, (i) => {
      const S = this.segs;
      best = Math.min(best, pointSeg(x, z, S[i], S[i + 1], S[i + 2], S[i + 3]));
    }, (i) => {
      best = Math.min(best, Math.hypot(x - this.posts[i], z - this.posts[i + 1]) - this.posts[i + 2]);
    });
    return best;
  }
}
