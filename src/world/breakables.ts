import * as THREE from 'three';
import type { InstanceField, Placement } from '../engine/instancing';
import { RigidPanel } from '../vehicles/damage';
import type { BrokenPost, CollisionWorld, PostKind } from './collision';
import { floorAt } from './floor';

export interface Rule {
  /** Speed in m/s that breaks it, for a 1500 kg car. */
  hold: number;
  /** Speed the car loses when it does. */
  cost: number;
  /** The most crush it can do to a car, as a speed. Thin things give way before the bodywork does. */
  bite: number;
  radius: number;
}
export const POST_RULES: Record<PostKind, Rule> = {
  lamp: { hold: 6.5, cost: 2.2, bite: 11, radius: 0.13 },
  signal: { hold: 7, cost: 2.6, bite: 12, radius: 0.16 },
  tree: { hold: 13, cost: 7.5, bite: 30, radius: 0.2 },
  bollard: { hold: 4.5, cost: 0.9, bite: 6, radius: 0.09 },
  hydrant: { hold: 3.5, cost: 1, bite: 6, radius: 0.16 },
  bin: { hold: 0.6, cost: 0.25, bite: 3, radius: 0.27 },
  bench: { hold: 1.2, cost: 0.6, bite: 4, radius: 0.35 },
};

/** Half extents of the box that stands in for each prop once it is loose. */
const SHAPE = (american: boolean): Record<Exclude<PostKind, 'tree'>, [number, number, number]> => ({
  lamp: [0.12, american ? 4.15 : 3.4, 0.12], signal: [0.14, american ? 3.05 : 1.75, 0.14], bollard: [0.09, 0.47, 0.09],
  hydrant: [0.16, 0.38, 0.16], bin: [0.29, 0.5, 0.29], bench: [0.85, 0.44, 0.26],
});

interface Loose {
  field: InstanceField;
  index: number;
  item: Placement;
  body?: RigidPanel;
  /** Middle of the body in the prop's own units. */
  middle: THREE.Vector3;
  /** Trees hinge at the root instead of flying. */
  fall?: { axis: THREE.Vector3; angle: number; rate: number; height: number };
  scale: THREE.Vector3;
}
export interface Snapped {
  kind: PostKind;
  item: Placement;
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Street furniture that has been knocked over, and everything still moving because of it. */
export class Breakables {
  private owner = new Map<number, { field: InstanceField; index: number; kind: PostKind }>();
  private active: Loose[] = [];
  private shape: ReturnType<typeof SHAPE>;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();

  constructor(private world: CollisionWorld, american: boolean) {
    this.shape = SHAPE(american);
  }

  /** Tie the collision posts of a field to its instances. */
  register(field: InstanceField, kind: PostKind) {
    field.items.forEach((it, index) => {
      if (it.post !== undefined) this.owner.set(it.post, { field, index, kind });
    });
  }

  /** Start the fall of everything that was hit since the last call. */
  collect(): Snapped[] {
    const out: Snapped[] = [];
    for (const hit of this.world.broken) {
      const o = this.owner.get(hit.id);
      if (!o) continue;
      const item = o.field.items[o.index];
      out.push({ kind: o.kind, item, x: item.x, z: item.z, vx: hit.vx, vz: hit.vz });
      this.active.push(this.topple(o.field, o.index, item, o.kind, hit));
    }
    this.world.broken.length = 0;
    return out;
  }

  private topple(field: InstanceField, index: number, item: Placement, kind: PostKind, hit: BrokenPost): Loose {
    const scale = new THREE.Vector3(item.sx, item.sy, item.sx);
    const speed = Math.hypot(hit.vx, hit.vz) || 1;
    const dx = hit.vx / speed, dz = hit.vz / speed;
    item.pose = new THREE.Matrix4();
    if (kind === 'tree') return { field, index, item, scale, middle: new THREE.Vector3(), fall: { axis: new THREE.Vector3(dz, 0, -dx), angle: 0.02, rate: 0.25 + speed * 0.025, height: 5.5 * item.sy } };
    const [hx, hy, hz] = this.shape[kind];
    const half = new THREE.Vector3(hx * item.sx, hy * item.sy, hz * item.sx);
    const body = new RigidPanel(new THREE.Vector3(item.x, item.y + half.y + 0.03, item.z), half, new THREE.Vector3());
    body.q.setFromAxisAngle(UP, item.yaw);
    // Struck at bumper height: tall poles are swept off their feet, low things fly ahead of the car.
    const share = kind === 'lamp' || kind === 'signal' ? 0.3 : 0.95;
    body.strike(new THREE.Vector3(0, 0.45 - half.y, 0), new THREE.Vector3(hit.vx * share, 0.5 + speed * (half.y < 1 ? 0.16 : 0.02), hit.vz * share));
    return { field, index, item, scale, body, middle: new THREE.Vector3(0, half.y / item.sy, 0) };
  }

  /** Let something that hangs on a wall fall off it. */
  drop(field: InstanceField, index: number, half: THREE.Vector3, middle: THREE.Vector3, velocity: THREE.Vector3) {
    const item = field.items[index];
    const scale = new THREE.Vector3(item.sx, item.sy, item.sx);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, item.yaw);
    const body = new RigidPanel(middle.clone().multiply(scale).applyQuaternion(q).add(this.p.set(item.x, item.y, item.z)), half, new THREE.Vector3());
    body.q.copy(q);
    // One bracket lets go before the other.
    body.strike(new THREE.Vector3(half.x * 0.5, half.y, 0), velocity);
    item.pose = new THREE.Matrix4();
    this.active.push({ field, index, item, scale, body, middle });
  }

  update(dt: number) {
    if (!this.active.length || dt <= 0) return;
    const n = Math.max(1, Math.ceil(dt * 90));
    this.active = this.active.filter((o) => {
      const pose = o.item.pose!;
      let done: boolean;
      if (o.fall) {
        const f = o.fall;
        // A falling rod, slowed as the crown pushes through the air, that settles on its branches.
        f.rate += ((1.5 * 9.81) / f.height) * Math.sin(f.angle) * dt;
        f.rate *= 1 - 0.35 * dt;
        f.angle += f.rate * dt;
        done = false;
        if (f.angle > REST) {
          f.angle = REST;
          f.rate *= -0.22;
          done = Math.abs(f.rate) < 0.08;
        }
        this.q.setFromAxisAngle(f.axis, f.angle).multiply(this.q2.setFromAxisAngle(UP, o.item.yaw));
        pose.compose(this.p.set(o.item.x, floorAt(o.item.x, o.item.z) + o.item.y, o.item.z), this.q, o.scale);
      } else {
        const b = o.body!;
        for (let i = 0; i < n && !b.asleep; i++) b.step(dt / n, this.world);
        done = b.asleep;
        pose.compose(b.pos, b.q, o.scale).multiply(this.m.makeTranslation(-o.middle.x, -o.middle.y, -o.middle.z));
      }
      o.field.refresh(o.index);
      return !done;
    });
  }
  private q2 = new THREE.Quaternion();
}
const REST = 1.38;
const UP = new THREE.Vector3(0, 1, 0);
