import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { InstanceField, type Placement } from '../src/engine/instancing';
import { Vehicle } from '../src/vehicles/physics';
import { Breakables, POST_RULES } from '../src/world/breakables';
import { CollisionWorld, type PostKind } from '../src/world/collision';

const spec = { topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 };
const idle = { steer: 0, throttle: 0, brake: 0, handbrake: false };

/** Drive at a prop in the way and run the world for `seconds`. */
function crash(kind: PostKind, speed: number, seconds = 8) {
  const world = new CollisionWorld(300);
  const item: Placement = { x: 0.2, y: 0, z: 10, yaw: 0, sx: 1, sy: 1, post: world.addPost(0.2, 10, POST_RULES[kind].radius, POST_RULES[kind]) };
  const field = new InstanceField(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), [item], 100, 4);
  field.update(0, 0);
  const things = new Breakables(world, true);
  things.register(field, kind);
  const v = new Vehicle(spec);
  v.vz = speed;
  let impact = 0;
  let hits = 0;
  let after = NaN;
  for (let i = 0; i < seconds * 120; i++) {
    v.step(idle, 1 / 120);
    impact = Math.max(impact, world.resolve(v));
    hits += things.collect().length;
    if (hits && Number.isNaN(after)) after = v.forwardSpeed && v.vz;
    if (i % 2 === 0) things.update(1 / 60);
  }
  return { v, item, impact, hits, after, world, matrix: item.pose };
}

describe('street furniture', () => {
  it.each(['lamp', 'signal', 'bin', 'bench', 'hydrant', 'bollard'] as const)('a %s gives way, once, and ends up lying on the ground', (kind) => {
    const r = crash(kind, 18, 14);
    expect(r.hits).toBe(1);
    expect(r.v.z).toBeGreaterThan(14);
    expect(r.after).toBeGreaterThan(18 - POST_RULES[kind].cost - 2);
    const p = new THREE.Vector3().setFromMatrixPosition(r.matrix!);
    const top = new THREE.Vector3(0, 1, 0).applyMatrix4(r.matrix!);
    expect(Math.min(p.y, top.y)).toBeGreaterThan(-0.4);
    expect(Math.max(p.y, top.y)).toBeLessThan(1.5);
  });
  it('a tree stops a slow car and falls to a fast one', () => {
    const slow = crash('tree', 9);
    expect(slow.hits).toBe(0);
    expect(slow.v.z).toBeLessThan(10);
    const fast = crash('tree', 25);
    expect(fast.hits).toBe(1);
    expect(fast.after).toBeLessThan(19);
    // Fallen away from the car, trunk near the ground.
    const crown = new THREE.Vector3(0, 5, 0).applyMatrix4(fast.matrix!);
    expect(crown.z).toBeGreaterThan(14);
    expect(crown.y).toBeLessThan(1.6);
  });
  it('a heavier car knocks down what a light one cannot', () => {
    const w = new CollisionWorld(300);
    w.addPost(0, 3.2, 0.2, POST_RULES.tree);
    const suv = new Vehicle({ ...spec, mass: 2700 });
    suv.vz = 10.5;
    for (let i = 0; i < 60; i++) {
      suv.step(idle, 1 / 120);
      w.resolve(suv);
    }
    expect(w.broken).toHaveLength(1);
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
});
