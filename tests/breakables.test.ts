import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { oneShape } from '../src/contracts/lodSet';
import { InstanceField, type Placement } from '../src/engine/instancing';
import { Vehicle } from '../src/vehicles/physics';
import { Breakables, POST_RULES } from '../src/world/breakables';
import { CollisionWorld, type PostKind, speedToSnap } from '../src/world/collision';
import { housePlan, pictureOf, shopOpen } from '../src/world/facade/interiors';
import { hullPoints, LooseThings, RigidBody } from '../src/world/loose';
import { cutTree, treeRule } from '../src/world/timber';

const spec = { topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 };
const idle = { steer: 0, throttle: 0, brake: 0, handbrake: false };
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A plain trunk with a ball for a crown, standing in for the real tree models. */
function treeModel() {
  const parts = [new THREE.CylinderGeometry(0.11, 0.18, 3.6, 7, 1, true).translate(0, 1.8, 0), new THREE.SphereGeometry(2.4, 8, 6).translate(0, 5.6, 0)].map((g) => g.toNonIndexed());
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const size = k === 'uv' ? 2 : 3;
    g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(parts.flatMap((p) => [...p.getAttribute(k).array])), size));
  }
  return g;
}

/** Drive at a prop in the way and run the world for `seconds`. */
function crash(kind: PostKind, speed: number, seconds = 8, trunk = 0.2) {
  const world = new CollisionWorld(300);
  const rule = kind === 'tree' ? treeRule(trunk, 7) : POST_RULES[kind];
  const item: Placement = { x: 0.2, y: 0, z: 10, yaw: 0, sx: 1, sy: 1, state: kind === 'tree' ? 1 : undefined, post: world.addPost(0.2, 10, rule.radius, rule) };
  const geo = treeModel();
  geo.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
  const field = new InstanceField(oneShape(geo, 4), new THREE.MeshBasicMaterial(), [item], 100);
  field.update(0, 0);
  const loose = new LooseThings(world);
  const things = new Breakables(world, loose, true);
  things.register(field, kind);
  const v = new Vehicle(spec);
  v.vz = speed;
  let hits = 0;
  let after = NaN;
  for (let i = 0; i < seconds * 120; i++) {
    v.step(idle, 1 / 120);
    world.resolve(v);
    if (world.broken.length && Number.isNaN(after)) after = v.vz;
    hits += things.collect().length;
    loose.step(1 / 120, [v]);
    if (i % 2 === 0) things.update(1 / 60);
  }
  return { v, item, hits, after, world, loose, body: loose.bodies[0] };
}

describe('street furniture', () => {
  it.each(['lamp', 'signal', 'bin', 'bench', 'hydrant', 'bollard'] as const)('a %s gives way, once, and ends up lying on the ground', (kind) => {
    const r = crash(kind, 18, 20);
    expect(r.hits).toBe(1);
    expect(r.v.z).toBeGreaterThan(14);
    expect(r.after).toBeGreaterThan(18 - 5);
    expect(r.body.asleep).toBe(true);
    expect(Math.abs(r.body.gap)).toBeLessThan(0.03);
    expect(r.body.highest).toBeLessThan(kind === 'signal' || kind === 'lamp' ? 0.7 : 1.15);
  });
  it('can be hit again once it has fallen', () => {
    const r = crash('lamp', 18, 20);
    const at = r.body.pos.clone();
    r.v.place(at.x, at.z - 12, 0);
    r.v.vz = 14;
    for (let i = 0; i < 240; i++) {
      r.v.step(idle, 1 / 120);
      r.loose.step(1 / 120, [r.v]);
    }
    expect(r.body.pos.distanceTo(at)).toBeGreaterThan(0.12);
  });
});

describe('trees', () => {
  it('break or hold depending on the trunk', () => {
    expect(speedToSnap(treeRule(0.1, 6).strength, 1500)).toBeLessThan(4);
    const young = speedToSnap(treeRule(0.2, 7).strength, 1500) * 3.6;
    expect(young).toBeGreaterThan(12);
    expect(young).toBeLessThan(35);
    const grown = speedToSnap(treeRule(0.3, 9).strength, 1500) * 3.6;
    expect(grown).toBeGreaterThan(40);
    expect(speedToSnap(treeRule(0.45, 10).strength, 1500)).toBe(Infinity);
  });
  it('a thick one stops the car dead', () => {
    const r = crash('tree', 25, 3, 0.5);
    expect(r.hits).toBe(0);
    expect(r.v.z).toBeLessThan(10);
  });
  it('a young one snaps, falls and comes to rest on the ground', () => {
    const r = crash('tree', 20, 25, 0.18);
    expect(r.hits).toBe(1);
    expect(r.body.asleep).toBe(true);
    expect(Math.abs(r.body.gap)).toBeLessThan(0.03);
    // Lying, not standing.
    expect(v3(0, 1, 0).applyQuaternion(r.body.q).y).toBeLessThan(0.6);
  });
  it('are cut into a stump and a top without losing any height', () => {
    const { stump, top } = cutTree(treeModel());
    stump.computeBoundingBox();
    top.computeBoundingBox();
    expect(stump.boundingBox!.max.y).toBeLessThan(0.95);
    expect(stump.boundingBox!.min.y).toBeCloseTo(0);
    expect(top.boundingBox!.max.y).toBeCloseTo(8, 0);
    expect(top.boundingBox!.min.y).toBeGreaterThan(0);
  });
});

describe('loose parts', () => {
  const panel = () => new RigidBody(v3(0, 1, 0), v3(0.9, 0.25, 0.3), v3(14, 3, 6), 12);
  it('tumble, stay above the road and come to rest on it', () => {
    for (let n = 0; n < 30; n++) {
      const p = panel();
      p.w.set(Math.sin(n) * 9, Math.cos(n * 2) * 7, Math.sin(n * 3) * 9);
      for (let i = 0; i < 120 * 15; i++) {
        p.step(1 / 120);
        expect(p.lowest).toBeGreaterThan(-0.3);
      }
      expect(p.asleep).toBe(true);
      expect(Math.abs(p.gap)).toBeLessThan(0.02);
      expect(p.pos.y).toBeLessThan(0.95);
      expect(p.pos.x).toBeLessThan(60);
    }
  });
  it('lie on their real shape, not on a box around it', () => {
    // An L-shaped cloud: its box has corners where there is no metal.
    const cloud: number[] = [];
    for (let i = 0; i <= 10; i++) cloud.push(i * 0.1 - 0.5, -0.3, 0, -0.5, i * 0.06 - 0.3, 0.02);
    const b = new RigidBody(v3(0, 1, 0), v3(0.5, 0.3, 0.05), v3(0, 0, 0), 5, hullPoints(new Float32Array(cloud)));
    b.w.set(3, 1, 2);
    for (let i = 0; i < 120 * 15; i++) b.step(1 / 120);
    expect(b.asleep).toBe(true);
    let low = Infinity;
    for (let i = 0; i < cloud.length; i += 3) low = Math.min(low, v3(cloud[i], cloud[i + 1], cloud[i + 2]).applyQuaternion(b.q).y + b.pos.y);
    expect(Math.abs(low)).toBeLessThan(0.02);
  });
  it('never hang in the air after lying on a car that drives away', () => {
    const w = new CollisionWorld(300);
    const loose = new LooseThings(w);
    const v = new Vehicle(spec);
    const b = loose.add(new RigidBody(v3(0, 1.8, 0), v3(0.4, 0.05, 0.3), v3(0, 0, 0), 8));
    for (let i = 0; i < 240; i++) loose.step(1 / 120, [v]);
    expect(b.pos.y).toBeGreaterThan(1.3);
    for (let i = 0; i < 1200; i++) {
      v.step({ ...idle, throttle: 1 }, 1 / 120);
      loose.step(1 / 120, [v]);
    }
    expect(b.lowest).toBeLessThan(0.05);
  });
  it('share momentum with a car: a wheel flies, a trunk stops', () => {
    const hit = (mass: number) => {
      const w = new CollisionWorld(300);
      const loose = new LooseThings(w);
      loose.add(new RigidBody(v3(0, 0.36, 6), v3(0.8, 0.35, 0.35), v3(0, 0, 0), mass));
      const v = new Vehicle(spec);
      v.vz = 15;
      let max = 0;
      for (let i = 0; i < 120; i++) {
        v.step(idle, 1 / 120);
        loose.step(1 / 120, [v]);
        max = Math.max(max, loose.bodies[0].v.z);
      }
      return { car: v.vz, max };
    };
    expect(hit(20).max).toBeGreaterThan(12);
    expect(hit(20).car).toBeGreaterThan(12);
    expect(hit(900).car).toBeLessThan(10);
  });
});

describe('parked cars', () => {
  it('stay put when brushed, wake when rammed, and stop being walls', () => {
    const w = new CollisionWorld(300);
    w.tag = 1;
    w.addBox({ x: 0, z: 8, yaw: Math.PI / 2, hl: 2.15, hw: 0.88 });
    w.tag = 0;
    const v = new Vehicle(spec);
    v.vz = 15;
    for (let i = 0; i < 60 && !w.woken.length; i++) {
      v.step(idle, 1 / 120);
      expect(w.resolve(v)).toBe(0);
    }
    expect(w.woken).toEqual([0]);
    expect(v.vz).toBeGreaterThan(13);
    w.release(0);
    expect(w.distance(0, 8 - 0.88, 2)).toBe(2);
  });
});

describe('building walls', () => {
  it('report how much wall there is either side of a hit', () => {
    const w = new CollisionWorld(300);
    w.tag = -2;
    // Runs so that the outside faces the car.
    w.addSegment(8, 10, -2, 10);
    w.tag = 0;
    const v = new Vehicle(spec);
    v.vz = 12;
    let hit = 0;
    for (let i = 0; i < 120 && !hit; i++) {
      v.step(idle, 1 / 120);
      hit = w.resolve(v);
    }
    const wall = w.last.wall!;
    expect(wall.shop).toBe(true);
    expect(wall.nz).toBeCloseTo(-1);
    // Facing out of the wall (towards -z), right is (nz, -nx) = -x.
    expect(wall.right).toBeCloseTo(2, 1);
    expect(wall.left).toBeCloseTo(8, 1);
  });
  it('keep a hole inside their own ends', () => {
    const w = new CollisionWorld(300);
    w.tag = -1;
    w.addSegment(8, 10, -2, 10);
    w.tag = 0;
    const h = w.breach(16, -1.8, 10, 0, -1, 1.2)!;
    expect(h.x - h.half).toBeGreaterThan(-2);
    expect(w.holeAt(h.x, 10, 0, -1)).toBe(h);
    expect(w.holeAt(h.x + 3, 10, 0, -1)).toBeNull();
    expect(w.breach(16, 3, 10, 0, -1, 9)!.half).toBeLessThan(5);
  });
});

describe('rooms behind broken walls', () => {
  const shopfront = () => {
    const w = new CollisionWorld(300);
    w.tag = -2;
    w.interior = { rooms: [pictureOf('cafe'), pictureOf('cafe'), pictureOf('clothes')], slide: 3.2 };
    w.addSegment(9, 10, 0, 10);
    w.tag = 0;
    return w;
  };
  it('are the ones that stand at that place', () => {
    const cafe = shopfront().breach(16, 6, 10, 0, -1, 1)!.room!;
    expect(cafe.picture).toBe(pictureOf('cafe'));
    // Three metres from the wall's start, in a room of two bays.
    expect(cafe.left).toBeCloseTo(3);
    expect(cafe.right).toBeCloseTo(3);
    expect(cafe.at).toBeCloseTo(3.2 + (3 * 3.2) / 3);
    expect(shopfront().breach(16, 1.5, 10, 0, -1, 1)!.room!.picture).toBe(pictureOf('clothes'));
  });
  it('stay on their wall when the hit comes from beyond its corner', () => {
    for (const x of [-4, 13]) {
      const h = shopfront().breach(16, x, 10.8, 0, -1, 1.2)!;
      expect(h.z).toBeCloseTo(10);
      expect(h.x - h.half).toBeGreaterThan(0);
      expect(h.x + h.half).toBeLessThan(9);
    }
  });
  it('do not open towards a car that is already indoors', () => {
    expect(shopfront().breach(16, 5, 10, 0, 1, 1)).toBeNull();
  });
  it('suit the building', () => {
    const wall = Array.from({ length: 9 }, () => 'groundWindow' as const);
    const flat = housePlan('flats', [...wall, 'entryAlu', ...wall], 7);
    expect(flat).toHaveLength(19);
    expect(flat[9]).toBe(pictureOf('hall'));
    expect(new Set(flat).size).toBeGreaterThan(2);
    expect(flat.every((r) => r < 0)).toBe(true);
    expect(new Set(housePlan('church', wall, 7))).toEqual(new Set([pictureOf('church')]));
    expect(housePlan('garage', [], 1)).toEqual([pictureOf('workshop')]);
  });
  it('leave some shops closed at night', () => {
    const open = Array.from({ length: 400 }, (_, i) => shopOpen(i)).filter(Boolean).length / 400;
    expect(open).toBeGreaterThan(0.65);
    expect(open).toBeLessThan(0.9);
  });
});
