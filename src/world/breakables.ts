import * as THREE from 'three';
import { BUMPER, holds, PROP_MATERIAL, type PropBreak, type PropHit } from '../contracts/propBreak';
import type { InstanceField, Placement } from '../engine/instancing';
import type { BrokenPost, CollisionWorld, PostKind, PostRule } from './collision';
import { BENCH_SLATS, benchPiece, footing } from './props/models';
import { type LooseThings, RigidBody } from './loose';
import { BrokenTrees, SNAP_AT } from './timber';

/** Strength in newtons, mass in kilograms, radius in metres. Trees are worked out one by one, from their trunks. */
export const POST_RULES: Record<Exclude<PostKind, 'tree'>, PostRule> = {
  lamp: { strength: 145e3, mass: 110, radius: 0.13 },
  signal: { strength: 175e3, mass: 150, radius: 0.16 },
  bollard: { strength: 105e3, mass: 22, radius: 0.09, height: 0.94 },
  hydrant: { strength: 80e3, mass: 70, radius: 0.16, height: 0.76 },
  bin: { strength: 3e3, mass: 24, radius: 0.27, height: 1 },
  bench: { strength: 11e3, mass: 48, radius: 0.35, height: 0.88 },
};

/** Half extents of the box that stands in for each prop once it is loose. */
const SHAPE = (american: boolean): Record<Exclude<PostKind, 'tree'>, [number, number, number]> => ({
  lamp: [0.12, american ? 4.15 : 3.4, 0.12], signal: [0.14, american ? 3.05 : 1.75, 0.14], bollard: [0.09, 0.47, 0.09],
  hydrant: [0.16, 0.38, 0.16], bin: [0.29, 0.5, 0.29], bench: [0.85, 0.44, 0.26],
});

interface Moving {
  body: RigidBody;
  /** Middle of the body in the model's own units. */
  middle: THREE.Vector3;
  scale: THREE.Vector3;
  field: InstanceField;
  index: number;
  /** Place among the felled trees. */
  slot?: number;
  show(pose: THREE.Matrix4): void;
  pose: THREE.Matrix4;
  resting: boolean;
}
/** Something still standing that was hit and swings. */
interface Swaying {
  field: InstanceField;
  index: number;
  kind: PostKind;
  axis: THREE.Vector3;
  /** Angle now, its rate, and the angle it will stay at. */
  angle: number;
  rate: number;
  bent: number;
}
export interface Snapped {
  kind: PostKind;
  item: Placement;
  x: number;
  z: number;
  vx: number;
  vz: number;
  how: PropBreak;
  /** Made of stone or concrete. */
  stone?: boolean;
  /** Newton-seconds that it took. */
  impulse: number;
  /** Middle height and radius of a tree's crown, in metres. */
  crown?: { y: number; r: number };
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** Copies of one part that came off something: what flies has a body, what stays does not. The oldest go first. */
class Pieces {
  readonly mesh: THREE.InstancedMesh;
  private bodies: (RigidBody | null)[];
  private scale: THREE.Vector3[] = [];
  private head = 0;
  private m = new THREE.Matrix4();
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, private keep: number, private loose: LooseThings) {
    this.mesh = new THREE.InstancedMesh(geometry, material, keep);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.userData.share = 'props';
    this.bodies = Array(keep).fill(null);
  }
  add(pose: THREE.Matrix4, body: RigidBody | null = null, scale = ONE) {
    const i = this.head, old = this.bodies[i];
    this.head = (this.head + 1) % this.keep;
    if (old) this.loose.remove(old);
    this.bodies[i] = body && this.loose.add(body);
    this.scale[i] = scale;
    this.mesh.setMatrixAt(i, pose);
    this.mesh.count = Math.max(this.mesh.count, i + 1);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  update() {
    let moved = false;
    for (let i = 0; i < this.mesh.count; i++) {
      const b = this.bodies[i];
      if (!b || b.asleep) continue;
      this.mesh.setMatrixAt(i, this.m.compose(b.pos, b.q, this.scale[i]));
      moved = true;
    }
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
const ONE = new THREE.Vector3(1, 1, 1);

/** Street furniture and trees that have been hit, and everything still moving because of it. */
export class Breakables {
  readonly group = new THREE.Group();
  private owner = new Map<number, { field: InstanceField; index: number; kind: PostKind }>();
  private moving: Moving[] = [];
  private swaying: Swaying[] = [];
  private timber = new Map<InstanceField, BrokenTrees>();
  private shape: ReturnType<typeof SHAPE>;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private p = new THREE.Vector3();

  constructor(private world: CollisionWorld, private loose: LooseThings, private american: boolean) {
    this.shape = SHAPE(american);
  }

  /** Tie the collision posts of a field to its instances. */
  register(field: InstanceField, kind: PostKind, indices: Iterable<number> = field.items.keys()) {
    this.kinds.set(field, kind);
    for (const index of indices) {
      const item = field.items[index];
      // Which lamps are out is told to both of their shapes.
      if (kind === 'lamp') item.state ??= 0;
      if (item.post !== undefined) this.owner.set(item.post, { field, index, kind });
    }
  }
  /** The part of the city that these belong to is being taken away. Call this before the field lets go of them. */
  forget(field: InstanceField, indices: number[]) {
    const gone = new Set(indices);
    for (const i of indices) {
      const { post } = field.items[i];
      if (post !== undefined) this.owner.delete(post);
    }
    const lost = (o: { field: InstanceField; index: number }) => o.field === field && gone.has(o.index);
    this.swaying = this.swaying.filter((s) => !lost(s));
    this.moving = this.moving.filter((o) => {
      if (!lost(o)) return true;
      this.loose.remove(o.body);
      if (o.slot !== undefined) this.timber.get(field)?.hide(o.slot);
      return false;
    });
  }
  private kinds = new Map<InstanceField, PostKind>();
  private parts: Record<'footing' | 'slat' | 'end', Pieces> | null = null;
  private pieces(material: THREE.Material) {
    if (!this.parts) {
      const { loose } = this;
      this.parts = { footing: new Pieces(footing(), material, 12, loose), slat: new Pieces(benchPiece.slat(), material, 40, loose), end: new Pieces(benchPiece.end(), material, 10, loose) };
      for (const p of Object.values(this.parts)) this.group.add(p.mesh);
    }
    return this.parts;
  }

  /** Start the fall of everything that was broken since the last call. */
  collect(): Snapped[] {
    const out: Snapped[] = [];
    for (const hit of this.world.broken) {
      const o = this.owner.get(hit.id);
      if (!o) continue;
      const item = o.field.items[o.index];
      item.down = true;
      if (o.kind === 'lamp') item.state = 3;
      this.swaying = this.swaying.filter((s) => s.field !== o.field || s.index !== o.index);
      const crown = o.kind === 'tree' ? this.fell(o.field, o.index, item, hit) : this.topple(o.field, o.index, item, o.kind, hit);
      out.push({ kind: o.kind, item, x: item.x, z: item.z, vx: hit.vx, vz: hit.vz, how: 'break', stone: this.american && o.kind === 'bollard', impulse: hit.impulse, crown });
    }
    this.world.broken.length = 0;
    return out;
  }

  /** A prop was hit and held. */
  shake({ post: id, nx, nz, speed, impulse }: PropHit): Snapped | null {
    const o = this.owner.get(id);
    if (!o || o.field.items[o.index].down) return null;
    const item = o.field.items[o.index];
    const { rule } = this.world.post(id);
    // Thin things whip, thick trunks barely move. Metal stays bent.
    const soft = Math.min(1, 1.6e5 / Math.max(3e4, rule?.strength === Infinity ? 1.2e6 : (rule?.strength ?? 1e6)));
    const old = this.swaying.find((s) => s.field === o.field && s.index === o.index);
    const s: Swaying = old ?? { field: o.field, index: o.index, kind: o.kind, axis: new THREE.Vector3(nz, 0, -nx), angle: 0, rate: 0, bent: item.lean ?? 0 };
    s.rate += speed * 0.035 * soft;
    if (rule && rule.strength !== Infinity) s.bent = Math.min(0.3, s.bent + speed * 0.006 * soft);
    item.lean = s.bent;
    if (!old) this.swaying.push(s);
    return { kind: o.kind, item, x: item.x, z: item.z, vx: nx * speed, vz: nz * speed, how: holds(this.american && o.kind === 'bollard' ? 'stone' : PROP_MATERIAL[o.kind]), impulse, crown: o.kind === 'tree' ? this.crownOf(o.field, item) : undefined };
  }

  /** Cut a tree of every kind now, so that the first one to be hit does not hold up the game. */
  prepare() {
    for (const [field, kind] of this.kinds) {
      if (kind === 'tree') this.trees(field);
      else if (kind === 'lamp' || kind === 'bench') this.pieces(field.mesh.material as THREE.Material);
    }
  }

  private trees(field: InstanceField) {
    let t = this.timber.get(field);
    if (!t) {
      t = new BrokenTrees(field.mesh.geometry, field.mesh.material as THREE.Material);
      this.timber.set(field, t);
      this.group.add(t.group);
    }
    return t;
  }
  private crownOf(field: InstanceField, item: Placement) {
    const c = this.trees(field).crown;
    return { y: c.y * item.sy, r: c.r * item.sx };
  }

  /** Snap a tree: the stump stays, the rest falls with the weight of its crown. */
  private fell(field: InstanceField, index: number, item: Placement, hit: BrokenPost) {
    const t = this.trees(field);
    const slot = t.add(item);
    item.pose = HIDDEN;
    field.refresh(index);
    const { sx, sy } = item;
    const { crown } = t;
    const r = Math.max(0.05, 0.17 * sx * (item.state ?? 1));
    const foot = SNAP_AT * sy, tip = (crown.y + crown.h) * sy, cy = crown.y * sy;
    // The heavy trunk pulls the middle below the crown.
    const mid = foot + (cy - foot) * 0.72;
    const pts: number[] = [];
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      pts.push(x * r, foot - mid, z * r);
      // Outer twigs fold away; the boughs inside them carry the weight.
      for (const [y, k] of [[-0.5, 0.42], [0.1, 0.55], [0.65, 0.36]]) pts.push((x * 0.92 + z * 0.38) * crown.r * sx * k, cy - mid + y * crown.h * sy, (z * 0.92 - x * 0.38) * crown.r * sx * k);
    }
    pts.push(0, tip - mid, 0);
    const mass = this.world.post(item.post!).rule?.mass ?? 150;
    const body = new RigidBody(new THREE.Vector3(item.x, item.y + mid, item.z), new THREE.Vector3(r, mid - foot, r), new THREE.Vector3(), mass, new Float32Array(pts), 0.035, 0.75, 0.04);
    body.q.setFromAxisAngle(UP, item.yaw);
    // The foot is knocked away from under the crown.
    const speed = Math.hypot(hit.vx, hit.vz);
    body.strike(new THREE.Vector3(0, foot - mid, 0), new THREE.Vector3(hit.vx * 0.75, 0.4 + speed * 0.03, hit.vz * 0.75));
    body.leafy = true;
    this.loose.add(body);
    this.moving.push({ body, middle: new THREE.Vector3(0, mid / sy, 0), scale: new THREE.Vector3(sx, sy, sx), field, index, slot, show: (m) => t.move(slot, m), pose: new THREE.Matrix4(), resting: false });
    return { y: cy, r: crown.r * sx };
  }

  private topple(field: InstanceField, index: number, item: Placement, kind: Exclude<PostKind, 'tree'>, hit: BrokenPost) {
    const speed = Math.hypot(hit.vx, hit.vz) || 1;
    if (kind === 'bench') return this.scatter(field, index, item, hit, speed);
    // A lamp shears off its bolts, which stay in the ground.
    if (kind === 'lamp') this.pieces(field.mesh.material as THREE.Material).footing.add(new THREE.Matrix4().makeRotationY(item.yaw).setPosition(item.x, item.y - 0.03, item.z));
    const [hx, hy, hz] = this.shape[kind];
    const half = new THREE.Vector3(hx * item.sx, (item.tall ? 4.65 : hy) * item.sy, hz * item.sx);
    const rule = POST_RULES[kind];
    const body = new RigidBody(new THREE.Vector3(item.x, item.y + half.y + 0.03, item.z), half, new THREE.Vector3(), rule.mass, undefined, 0.01, 0.5, kind === 'bin' ? 0.35 : 0.2);
    body.q.setFromAxisAngle(UP, item.yaw);
    // Struck at bumper height: tall poles are swept off their feet, low things fly ahead of the car.
    const share = kind === 'lamp' || kind === 'signal' ? 0.9 : 0.95;
    body.strike(new THREE.Vector3(0, BUMPER - half.y, 0), new THREE.Vector3(hit.vx * share, 0.5 + speed * (half.y < 1 ? 0.12 : 0.02), hit.vz * share));
    this.follow(field, index, item, body, new THREE.Vector3(0, half.y / item.sy, 0));
    return undefined;
  }

  /** A bench goes to pieces: two iron ends and the slats, some of them snapped in two. */
  private scatter(field: InstanceField, index: number, item: Placement, hit: BrokenPost, speed: number) {
    const { slat, end } = this.pieces(field.mesh.material as THREE.Material);
    item.pose = HIDDEN;
    field.refresh(index);
    const turn = this.q.setFromAxisAngle(UP, item.yaw).clone(), side = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
    const fly = (to: Pieces, x: number, y: number, z: number, tilt: number, half: THREE.Vector3, mass: number, scale: THREE.Vector3) => {
      const at = new THREE.Vector3(x, y, z).applyQuaternion(turn).add(this.p.set(item.x, item.y, item.z));
      const b = new RigidBody(at, half, new THREE.Vector3(), mass, undefined, 0.006, 0.55, 0.12);
      b.q.copy(turn).multiply(this.q2.setFromAxisAngle(AHEAD, tilt));
      // What the bumper meets goes with the car; the rest is left to fall, and the ends are thrown apart.
      const share = 0.35 + 0.55 * Math.random(), out = (x + (Math.random() - 0.5) * 0.6) * speed * 0.12;
      b.strike(new THREE.Vector3((Math.random() - 0.5) * half.x, -half.y, 0), new THREE.Vector3(hit.vx * share + side.x * out, 0.8 + speed * 0.1 * Math.random(), hit.vz * share + side.z * out));
      to.add(this.m.compose(b.pos, b.q, scale), b, scale);
    };
    for (const s of [-1, 1]) fly(end, s * 0.72, 0.46, 0, 0, new THREE.Vector3(0.04, 0.45, 0.3), 12, ONE);
    BENCH_SLATS.forEach(([y, z, tilt], i) => {
      const at = (i * 0.37 + speed) % 1 < 0.55 ? 0.35 + 0.3 * Math.random() : 0;
      for (const [from, to] of at ? [[0, at], [at, 1]] : [[0, 1]]) fly(slat, ((from + to) / 2 - 0.5) * 1.7, y + 0.02, z, tilt, new THREE.Vector3((to - from) * 0.85, 0.021, 0.044), 3 * (to - from), new THREE.Vector3((to - from) * 1.7, 1, 1));
    });
    return undefined;
  }

  private follow(field: InstanceField, index: number, item: Placement, body: RigidBody, middle: THREE.Vector3) {
    item.pose = new THREE.Matrix4();
    this.loose.add(body);
    this.moving.push({ body, middle, scale: new THREE.Vector3(item.sx, item.sy, item.sx), field, index, show: () => field.refresh(index), pose: item.pose, resting: false });
  }

  /** Let something that hangs on a wall fall off it. */
  drop(field: InstanceField, index: number, half: THREE.Vector3, middle: THREE.Vector3, velocity: THREE.Vector3) {
    const item = field.items[index];
    const scale = new THREE.Vector3(item.sx, item.sy, item.sx);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, item.yaw);
    const body = new RigidBody(middle.clone().multiply(scale).applyQuaternion(q).add(this.p.set(item.x, item.y, item.z)), half, new THREE.Vector3(), 35 * half.x);
    body.q.copy(q);
    // One bracket lets go before the other.
    body.strike(new THREE.Vector3(half.x * 0.5, half.y, 0), velocity);
    this.follow(field, index, item, body, middle);
  }

  update(dt: number) {
    if (this.parts) for (const p of Object.values(this.parts)) p.update();
    for (const o of this.moving) {
      // Whatever lies still can be hit again, and then it moves again.
      if (o.body.asleep && o.resting) continue;
      o.resting = o.body.asleep;
      o.pose.compose(o.body.pos, o.body.q, o.scale).multiply(this.m.makeTranslation(-o.middle.x, -o.middle.y, -o.middle.z));
      o.show(o.pose);
    }
    if (dt <= 0 || !this.swaying.length) return;
    this.swaying = this.swaying.filter((s) => {
      const item = s.field.items[s.index];
      const stiff = s.kind === 'tree' ? 60 : 160;
      const n = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < n; i++) {
        s.rate += (-(s.angle - s.bent) * stiff - s.rate * 2.6) * (dt / n);
        s.angle += s.rate * (dt / n);
      }
      item.pose ??= new THREE.Matrix4();
      const size = new THREE.Vector3(item.sx, item.sy, item.sz ?? item.sx);
      if (s.kind === 'tree') item.pose.compose(this.p.set(item.x, item.y, item.z), this.q.setFromAxisAngle(s.axis, s.angle).multiply(this.q2.setFromAxisAngle(UP, item.yaw)), size);
      else {
        // The foot is bolted down, so it stays flat and the pole leans out of it.
        const lean = Math.tan(s.angle);
        item.pose.compose(this.p.set(0, 0, 0), this.q.setFromAxisAngle(UP, item.yaw), size);
        item.pose.premultiply(this.m.set(1, -s.axis.z * lean, 0, item.x, 0, Math.cos(s.angle), 0, item.y, 0, s.axis.x * lean, 1, item.z, 0, 0, 0, 1));
      }
      s.field.refresh(s.index);
      return Math.abs(s.rate) + Math.abs(s.angle - s.bent) > 0.002;
    });
  }

  dispose() {
    for (const t of this.timber.values()) t.dispose();
    if (this.parts) for (const p of Object.values(this.parts)) p.dispose();
    this.group.removeFromParent();
  }
}
const UP = new THREE.Vector3(0, 1, 0), AHEAD = new THREE.Vector3(1, 0, 0);
