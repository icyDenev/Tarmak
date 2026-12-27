import * as THREE from 'three';
import { clamp, smoothstep } from '../util';
import type { CollisionWorld } from '../world/collision';
import { floorAt } from '../world/floor';
import { PARTS, ZONES, type CarModel, type PartId, type ZoneId } from './carFormat';

export type HitKind = 'post' | 'wall' | 'car';

/** One blow, in the car's own space. */
export interface Dent {
  /** Where the obstacle first met the car's outline. */
  p: THREE.Vector3;
  /** Unit direction of the push, into the car. */
  n: THREE.Vector3;
  /** How far the skin is driven in at the centre, in metres. */
  depth: number;
  /** Half-width of the dent, in metres. Poles are narrow, walls are wide. */
  radius: number;
  seed: number;
}

export type PartState = 'fixed' | 'loose' | 'gone';
type HingeKind = 'up' | 'door' | 'sag' | 'none';

export interface Panel {
  id: PartId;
  state: PartState;
  hurt: number;
  /** Damage at which it comes loose, and at which it tears off. */
  loosen: number;
  tear: number;
  hinge: HingeKind;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  spin: number;
  max: number;
  body: RigidPanel | null;
}

const G = 9.81;

/** A torn-off panel: a box that tumbles, slides and comes to rest. */
export class RigidPanel {
  readonly q = new THREE.Quaternion();
  readonly w = new THREE.Vector3();
  asleep = false;
  private inv: THREE.Vector3;
  private r = new THREE.Vector3();
  private vp = new THREE.Vector3();
  private j = new THREE.Vector3();
  private t = new THREE.Vector3();
  private dq = new THREE.Quaternion();
  private qi = new THREE.Quaternion();
  private still = 0;

  constructor(readonly pos: THREE.Vector3, readonly half: THREE.Vector3, readonly v: THREE.Vector3) {
    const h = half.clone().max(new THREE.Vector3(0.05, 0.05, 0.05));
    // Inverse inertia of a solid box with unit mass.
    this.inv = new THREE.Vector3(3 / (h.y * h.y + h.z * h.z), 3 / (h.x * h.x + h.z * h.z), 3 / (h.x * h.x + h.y * h.y));
  }

  /** World-space inverse inertia times a vector. */
  private turn(v: THREE.Vector3) {
    this.qi.copy(this.q).conjugate();
    return v.applyQuaternion(this.qi).multiply(this.inv).applyQuaternion(this.q);
  }

  private push(j: THREE.Vector3, r: THREE.Vector3) {
    this.v.add(j);
    this.w.add(this.turn(this.t.copy(r).cross(j)));
  }

  step(dt: number, world?: CollisionWorld) {
    if (this.asleep) return;
    this.v.y -= G * dt;
    // Sheet metal catches the air.
    this.v.multiplyScalar(1 - Math.min(0.5, 0.012 * this.v.length() * dt * 3));
    this.w.multiplyScalar(1 - 0.35 * dt);
    if (this.w.lengthSq() > 900) this.w.setLength(30);
    this.pos.addScaledVector(this.v, dt);
    this.dq.set(this.w.x * dt * 0.5, this.w.y * dt * 0.5, this.w.z * dt * 0.5, 0).multiply(this.q);
    this.q.set(this.q.x + this.dq.x, this.q.y + this.dq.y, this.q.z + this.dq.z, this.q.w + this.dq.w).normalize();

    if (world && this.v.x * this.v.x + this.v.z * this.v.z > 0.5) {
      const d = world.distance(this.pos.x, this.pos.z, 0.35);
      if (d < 0.25) {
        this.pos.x -= this.v.x * dt * 1.5;
        this.pos.z -= this.v.z * dt * 1.5;
        this.v.x *= -0.3;
        this.v.z *= -0.3;
      }
    }

    let touching = 0;
    let deep = 0;
    for (let c = 0; c < 8; c++) {
      this.r.set(c & 1 ? this.half.x : -this.half.x, c & 2 ? this.half.y : -this.half.y, c & 4 ? this.half.z : -this.half.z).applyQuaternion(this.q);
      const gap = this.pos.y + this.r.y - floorAt(this.pos.x + this.r.x, this.pos.z + this.r.z);
      if (gap > 0) continue;
      touching++;
      deep = Math.max(deep, -gap);
      this.vp.copy(this.w).cross(this.r).add(this.v);
      if (this.vp.y >= 0) continue;
      const k = (n: THREE.Vector3) => {
        this.t.copy(this.r).cross(n);
        const a = this.t.clone();
        return 1 / (1 + a.dot(this.turn(this.t)));
      };
      const bounce = this.vp.y < -1.2 ? 0.28 : 0;
      const jn = -(1 + bounce) * this.vp.y * k(UP);
      const slide = Math.hypot(this.vp.x, this.vp.z);
      this.push(this.j.set(0, jn, 0), this.r);
      if (slide > 1e-3) {
        const dir = new THREE.Vector3(this.vp.x / slide, 0, this.vp.z / slide);
        const jt = Math.min(0.42 * jn, slide * k(dir));
        this.push(this.j.copy(dir).multiplyScalar(-jt), this.r);
      }
    }
    this.pos.y += deep * 0.6;
    this.still = touching && this.v.lengthSq() < 0.05 && this.w.lengthSq() < 0.12 ? this.still + dt : 0;
    if (this.still > 0.4) this.asleep = true;
  }

  /** A blow at `r` from the centre that would give a free point there the velocity `v`. */
  strike(r: THREE.Vector3, v: THREE.Vector3) {
    this.push(v, r);
  }

  /** Knocked by something that drives over it. */
  kick(vx: number, vz: number) {
    this.asleep = false;
    this.still = 0;
    this.v.set(vx * 0.75, 1 + Math.hypot(vx, vz) * 0.12, vz * 0.75);
    this.w.set(vz * 0.35, (vx - vz) * 0.1, -vx * 0.35);
  }
}
const UP = new THREE.Vector3(0, 1, 0);

/** [loosen, tear, hinge, how far it can swing]. Damage is measured in metres of crush. */
const RULES: Record<PartId, [number, number, HingeKind, number]> = {
  body: [9, 9, 'none', 0], roof: [9, 9, 'none', 0],
  hood: [0.2, 0.62, 'up', 0.95], hatch: [0.22, 0.7, 'up', 0.7],
  bumperF: [0.13, 0.4, 'sag', 0.16], bumperR: [0.13, 0.4, 'sag', 0.16],
  fenderFL: [0.24, 0.5, 'none', 0], fenderFR: [0.24, 0.5, 'none', 0], quarterL: [0.4, 0.85, 'none', 0], quarterR: [0.4, 0.85, 'none', 0],
  doorL: [0.16, 0.5, 'door', 1.15], doorR: [0.16, 0.5, 'door', 1.15], mirrorL: [0.05, 0.07, 'none', 0], mirrorR: [0.05, 0.07, 'none', 0],
};
/** Crush at which a pane or lamp cracks, and at which it falls out. Windscreens are laminated and stay in. */
const BRITTLE: Partial<Record<ZoneId, [number, number]>> = {
  windshield: [0.1, 9], winL: [0.09, 0.1], winR: [0.09, 0.1], sideL: [0.09, 0.1], sideR: [0.09, 0.1], rear: [0.12, 0.13],
  headL: [0.05, 9], headR: [0.05, 9], tailL: [0.05, 9], tailR: [0.05, 9],
};

export type DamageEvent = { type: 'panel'; id: PartId } | { type: 'glass'; id: ZoneId; at: THREE.Vector3 } | { type: 'wheel'; index: number };

/** What a run has done to a car: dents, broken panes, loose and lost panels, bent wheels. */
export class CarDamage {
  readonly panels: Panel[];
  /** 0 whole, 1 cracked or dead, 2 gone. */
  readonly zones = new Float32Array(ZONES.length);
  readonly cracks = ZONES.map(() => new THREE.Vector3());
  /** Camber of each bent wheel in radians, and whether it is still there. */
  readonly wheels = [0, 1, 2, 3].map(() => ({ hurt: 0, camber: 0, gone: false }));
  /** Dents not yet pressed into the mesh. */
  readonly dents: Dent[] = [];
  readonly events: DamageEvent[] = [];
  /** Total crush at the front, which is where the engine's cooling is. */
  front = 0;
  /** Bumped by a repair, so that views know to start again from the clean mesh. */
  version = 0;
  private rest = 0;
  private lastStrength = 0;

  constructor(readonly model: CarModel, readonly hl: number, readonly hw: number, private rng: () => number = Math.random) {
    this.panels = PARTS.map((id, i): Panel => {
      const { center: c, half: h } = model.parts[i];
      const [loosen, tear, hinge, max] = RULES[id];
      const left = c.x >= 0 ? 1 : -1;
      // Bonnets are hinged at the windscreen, boots at the rear window, doors at their front edge.
      const pivot = hinge === 'up' ? new THREE.Vector3(0, c.y + h.y, id === 'hood' ? c.z - h.z : c.z + h.z)
        : hinge === 'door' ? new THREE.Vector3(c.x + left * h.x, c.y, c.z + h.z)
          : new THREE.Vector3(c.x - h.x * 0.9, c.y + h.y * 0.5, c.z);
      const axis = hinge === 'up' ? new THREE.Vector3(id === 'hood' ? -1 : 1, 0, 0) : hinge === 'door' ? new THREE.Vector3(0, left, 0) : new THREE.Vector3(0, 0, -1);
      return { id, state: 'fixed', hurt: 0, loosen, tear, hinge, pivot, axis, angle: 0, spin: 0, max, body: null };
    });
  }

  /** Nothing has happened yet. */
  get clean() {
    return this.version === 0 && this.front === 0 && this.lastStrength === 0;
  }

  /**
   * Take a blow. `x`, `z` is the contact and `nx`, `nz` the push on the car, both in the car's own space;
   * `speed` is the closing speed in m/s.
   */
  hit(x: number, z: number, nx: number, nz: number, speed: number, kind: HitKind) {
    if (speed < 2.4) return;
    // One crash touches for many steps; only the first contact, or a harder one, counts.
    if (this.rest > 0 && speed < this.lastStrength * 1.15) return;
    this.rest = 0.16;
    this.lastStrength = speed;
    const { hl, hw } = this;
    // Slide the contact back out to the car's outline.
    x = clamp(x, -hw, hw);
    z = clamp(z, -hl, hl);
    const tx = Math.abs(nx) > 1e-4 ? (nx > 0 ? x + hw : x - hw) / nx : Infinity;
    const tz = Math.abs(nz) > 1e-4 ? (nz > 0 ? z + hl : z - hl) / nz : Infinity;
    const t = Math.max(0, Math.min(tx, tz));
    const square = Math.max(Math.abs(nx), Math.abs(nz));
    const depth = clamp((speed - 2) * (kind === 'post' ? 0.034 : kind === 'wall' ? 0.026 : 0.021), 0.012, 0.46);
    const dent: Dent = {
      p: new THREE.Vector3(x - nx * t, 0.52, z - nz * t), n: new THREE.Vector3(nx, 0, nz), depth,
      radius: kind === 'post' ? 0.24 + depth * 0.25 : kind === 'wall' ? 0.55 + 0.75 * smoothstep(0.85, 1, square) : 0.62, seed: this.rng() * 50,
    };
    this.dents.push(dent);
    if (nz < -0.5) this.front += depth;

    for (const p of this.panels) {
      if (p.state === 'gone') continue;
      const i = PARTS.indexOf(p.id);
      const near = reach(dent, this.model.parts[i].center, this.model.parts[i].half);
      if (near < 0.03) continue;
      p.hurt += depth * near;
      if (p.hurt > p.tear) this.tear(p);
      else if (p.hurt > p.loosen && p.state === 'fixed') {
        p.state = 'loose';
        p.spin = p.hinge === 'up' ? 1.5 + speed * 0.12 : 1.2;
      }
    }
    for (const [i, id] of ZONES.entries()) {
      const rule = BRITTLE[id];
      const b = this.model.zones[i];
      if (!rule || this.zones[i] > 1 || !b.half.x) continue;
      // The whole shell rings, so glass breaks further from the blow than metal does.
      const near = Math.max(reach(dent, b.center, b.half), id.startsWith('w') || id.startsWith('s') || id === 'rear' ? 0.32 : 0) * depth;
      const was = this.zones[i];
      this.zones[i] = Math.max(was, near > rule[1] ? 2 : near > rule[0] ? 1 : 0);
      if (this.zones[i] === was) continue;
      if (was === 0) this.cracks[i].set(clamp(dent.p.x, b.center.x - b.half.x * 0.7, b.center.x + b.half.x * 0.7), b.center.y - b.half.y * 0.3 * this.rng(), b.center.z);
      this.events.push({ type: 'glass', id, at: b.center.clone() });
    }
    this.model.hubs.forEach((h, i) => {
      const w = this.wheels[i];
      if (w.gone) return;
      const d = Math.hypot(h.x - dent.p.x, h.z - dent.p.z);
      if (d > 0.85) return;
      w.hurt += depth * (1 - d / 1.1);
      w.camber = clamp((w.hurt - 0.08) * 0.8, 0, 0.3) * (h.x > 0 ? 1 : -1);
      // At most one wheel comes off, so the car can always limp on.
      if (w.hurt > 0.46 && !this.wheels.some((o) => o.gone)) {
        w.gone = true;
        this.events.push({ type: 'wheel', index: i });
      }
    });
  }

  private tear(p: Panel) {
    p.state = 'gone';
    this.events.push({ type: 'panel', id: p.id });
    // Whatever hangs on the panel goes with it.
    if (p.id === 'doorL' || p.id === 'doorR') {
      const m = this.panels[PARTS.indexOf(p.id === 'doorL' ? 'mirrorL' : 'mirrorR')];
      if (m.state !== 'gone') this.tear(m);
    }
  }

  /** Swing loose panels. `along` and `across` are the car's accelerations in m/s², across positive to its left. */
  update(dt: number, speed: number, along: number, across: number) {
    this.rest = Math.max(0, this.rest - dt);
    for (const p of this.panels) {
      if (p.state !== 'loose' || p.hinge === 'none') continue;
      let push: number;
      if (p.hinge === 'up') {
        // Wind lifts a bonnet from its front edge and presses a boot lid shut.
        const wind = p.id === 'hood' ? speed * speed * 0.012 : speed * speed * -0.004;
        push = wind + Math.sin(p.angle * 40 + speed) * Math.min(3, speed * 0.1) - 7 * Math.cos(p.angle) - along * 0.4;
        if (p.id === 'hood' && speed > 38 && p.angle > 0.8) this.tear(p);
      } else if (p.hinge === 'door') push = -across * (p.id === 'doorL' ? 1 : -1) * 0.9 + along * 0.8 - speed * 0.35 * p.angle;
      else push = (p.max - p.angle) * 60 + Math.sin(speed * 3 + p.angle * 90) * Math.min(6, speed * 0.3);
      p.spin += push * dt;
      p.spin *= 1 - Math.min(0.5, 1.6 * dt);
      p.angle += p.spin * dt;
      const lo = p.hinge === 'up' ? 0.05 : p.hinge === 'door' ? 0.03 : 0;
      if (p.angle < lo || p.angle > p.max) {
        p.angle = clamp(p.angle, lo, p.max);
        p.spin *= -0.25;
      }
    }
  }

  /** How the damage drives: a pull to one side (-1..1 of steering) and a share of the power. */
  handling() {
    let pull = 0;
    let drag = 0;
    this.wheels.forEach((w, i) => {
      const front = i < 2 ? 1 : 0.4;
      const bent = w.gone ? 0.2 : Math.abs(w.camber) * 0.35;
      pull += (i % 2 ? 1 : -1) * bent * front;
      drag += w.gone ? 0.22 : Math.abs(w.camber) * 0.25;
    });
    return { pull: clamp(pull, -0.25, 0.25), power: clamp(1 - drag - Math.max(0, this.front - 0.5) * 0.2, 0.6, 1) };
  }

  repair() {
    this.version++;
    this.front = 0;
    this.dents.length = 0;
    this.events.length = 0;
    this.zones.fill(0);
    for (const w of this.wheels) Object.assign(w, { hurt: 0, camber: 0, gone: false });
    for (const p of this.panels) Object.assign(p, { state: 'fixed', hurt: 0, angle: 0, spin: 0, body: null });
  }
}

const q = new THREE.Vector3();
/** 0..1, how much of a dent lands on a box. */
function reach(d: Dent, c: THREE.Vector3, h: THREE.Vector3) {
  q.copy(d.p).sub(c);
  q.set(q.x - clamp(q.x, -h.x, h.x), (q.y - clamp(q.y, -h.y, h.y)) * 0.6, q.z - clamp(q.z, -h.z, h.z));
  const s = Math.max(0, -q.dot(d.n));
  const lat = Math.sqrt(Math.max(0, q.lengthSq() - s * s));
  return Math.exp(-s / (0.18 + d.depth * 1.1)) * Math.exp(-((lat / (d.radius + 0.1)) ** 2));
}

// ---- pressing dents into a mesh -------------------------------------------------------------------

/** Cheap smooth noise in -1..1, good enough for creases. */
const crease = (x: number, y: number, z: number, s: number) =>
  Math.sin(x * 9.1 + s + 1.7 * Math.sin(z * 6.3 + s * 1.3)) * 0.5 + Math.sin(y * 13.7 - z * 8.9 + s * 2.1 + 1.3 * Math.sin(x * 11.3)) * 0.35 + Math.sin((x + y - z) * 23.1 + s * 3.3) * 0.15;

/** How far a dent moves a point along its push (`out[0]`) and up (`out[1]`). */
function press(d: Dent, x: number, y: number, z: number, out: Float64Array) {
  const dx = x - d.p.x, dy = y - d.p.y, dz = z - d.p.z;
  const s = dx * d.n.x + dz * d.n.z;
  const lx = dx * -d.n.z + dz * d.n.x;
  const lat = (lx * lx) / (d.radius * d.radius) + (dy * dy) / 0.55;
  if (lat > 5 || s > 1.9) {
    out[0] = out[1] = 0;
    return;
  }
  const w = Math.exp(-lat) * d.depth;
  // The outside moves the full depth; behind it the structure folds up less and less.
  const deep = Math.exp(-Math.max(0, s) / (0.16 + d.depth * 1.5));
  const c = crease(x, y, z, d.seed);
  const fold = w * deep;
  out[0] = fold * (0.92 + 0.3 * c);
  // Folding metal has to go somewhere: it buckles up and down behind the front edge.
  out[1] = w * 0.3 * crease(z * 1.3, x * 0.8, y, d.seed + 9) * Math.exp(-(((s - 0.35) / 0.4) ** 2));
}

const a = new Float64Array(2), bx = new Float64Array(2), by = new Float64Array(2), bz = new Float64Array(2);
const EPS = 0.012;
export const MAX_CRUSH = 0.55;

/**
 * Apply a dent to vertices `from`..`to`. `wear` (0..255) records where paint has cracked off.
 * Normals follow the surface through the gradient of the displacement. Returns true if anything moved.
 */
export function pressDent(d: Dent, pos: Float32Array, nor: Float32Array, rest: Float32Array, info: Uint8Array, wear: Uint8Array, from: number, to: number): boolean {
  let moved = false;
  for (let i = from; i < to; i++) {
    const k = i * 3;
    const x = pos[k], y = pos[k + 1], z = pos[k + 2];
    press(d, x, y, z, a);
    if (Math.abs(a[0]) < 0.0008 && Math.abs(a[1]) < 0.0008) continue;
    // The cabin is a rigid cell: seats and pillars give far less than the panels around them.
    const surf = info[i * 4 + 1];
    const stiff = surf === 13 || surf === 14 ? 0.2 : info[i * 4] === 0 && y > 0.75 ? 0.45 : 1;
    const nx = pos[k] + d.n.x * a[0] * stiff, ny = Math.max(0.05, y + a[1] * stiff), nz = z + d.n.z * a[0] * stiff;
    const ox = nx - rest[k], oy = ny - rest[k + 1], oz = nz - rest[k + 2];
    const far = Math.hypot(ox, oy, oz);
    const cut = far > MAX_CRUSH ? MAX_CRUSH / far : 1;
    pos[k] = rest[k] + ox * cut;
    pos[k + 1] = rest[k + 1] + oy * cut;
    pos[k + 2] = rest[k + 2] + oz * cut;
    press(d, x + EPS, y, z, bx);
    press(d, x, y + EPS, z, by);
    press(d, x, y, z + EPS, bz);
    // n' = n - (grad f)^T n, the first-order inverse transpose, limited so creases stay believable.
    const g = (stiff * cut) / EPS;
    const u = nor[k] * d.n.x + nor[k + 2] * d.n.z, v = nor[k + 1];
    const lim = (t: number) => clamp(t, -1.1, 1.1);
    const mx = nor[k] - lim(((bx[0] - a[0]) * u + (bx[1] - a[1]) * v) * g);
    const my = nor[k + 1] - lim(((by[0] - a[0]) * u + (by[1] - a[1]) * v) * g);
    const mz = nor[k + 2] - lim(((bz[0] - a[0]) * u + (bz[1] - a[1]) * v) * g);
    const l = Math.hypot(mx, my, mz) || 1;
    nor[k] = mx / l;
    nor[k + 1] = my / l;
    nor[k + 2] = mz / l;
    wear[i] = Math.min(255, wear[i] + Math.max(0, Math.abs(a[0]) - 0.015) * stiff * 620);
    moved = true;
  }
  return moved;
}
