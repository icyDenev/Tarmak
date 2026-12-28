import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../src/config';
import { CameraRig } from '../src/engine/cameraRig';
import { LookAround } from '../src/engine/lookAround';
import { Vehicle } from '../src/vehicles/physics';
import { inSight } from '../src/vehicles/traffic';
import { CollisionWorld } from '../src/world/collision';

const run = (look: LookAround, seconds: number, speed = 0) => {
  for (let t = 0; t < seconds; t += 1 / 60) look.update(1 / 60, speed);
};

describe('looking around', () => {
  it('turns all the way round without a stop', () => {
    const look = new LookAround();
    for (let i = 0; i < 40; i++) look.turn(0.5, 0);
    run(look, 2);
    expect(look.yaw).toBeCloseTo(-20, 2);
  });
  it('stays put while the car stands, and returns once it drives', () => {
    const look = new LookAround();
    look.turn(2, 0.4);
    run(look, 20, 0);
    expect(look.yaw).toBeCloseTo(-2, 3);
    run(look, 5, 15);
    expect(look.active).toBe(false);
  });
  it('never returns under a finger that holds it', () => {
    const look = new LookAround();
    look.turn(2, 0);
    look.held = true;
    run(look, 20, 15);
    expect(look.yaw).toBeCloseTo(-2, 3);
  });
  it('comes back the short way round', () => {
    const look = new LookAround();
    look.turn(Math.PI * 4 + 0.5, 0);
    run(look, 1);
    look.recenter();
    expect(look.yaw).toBeCloseTo(-0.5, 2);
    run(look, 1);
    expect(look.yaw).toBeCloseTo(0, 3);
  });
  it('knows what lies in sight behind the car', () => {
    expect(inSight(0, -100, 0, 0, 0.2)).toBe(false);
    expect(inSight(0, -100, 0, Math.PI, 0.2)).toBe(true);
    expect(inSight(0, 100, 0, Math.PI, 0.2)).toBe(true);
  });
});

describe('camera', () => {
  const car = CARS[0];
  const setup = (mode: number) => {
    const cam = new THREE.PerspectiveCamera(60, 2, 0.25, 1000);
    const rig = new CameraRig(cam);
    rig.mode = mode;
    const v = new Vehicle({ ...car, wheelbase: car.body.wheelbase, length: car.body.length, width: car.body.width });
    v.place(0, 0, 0);
    rig.snap(v);
    const world = new CollisionWorld(500);
    const settle = () => {
      for (let i = 0; i < 240; i++) rig.update(1 / 60, 1 / 60, v, car.body, world, false);
      return cam.getWorldDirection(new THREE.Vector3());
    };
    return { cam, rig, world, settle };
  };
  it.each([0, 1, 2])('looks the way it was turned (camera %i)', (mode) => {
    const { rig, settle } = setup(mode);
    expect(settle().z).toBeGreaterThan(0.9);
    rig.look.turn(Math.PI / 2, 0);
    expect(settle().x).toBeLessThan(-0.9);
    rig.look.turn(Math.PI / 2, 0);
    expect(settle().z).toBeLessThan(-0.9);
    rig.look.turn(0, 9);
    expect(settle().y).toBeGreaterThan(0.8);
    rig.look.turn(0, -9);
    expect(settle().y).toBeLessThan(-0.8);
  });
  it('rises above the car, and never sinks into the ground', () => {
    const { cam, rig, settle } = setup(0);
    rig.look.turn(0, -9);
    settle();
    expect(cam.position.y).toBeGreaterThan(5);
    rig.look.turn(0, 9);
    settle();
    expect(cam.position.y).toBeGreaterThan(0.85);
    expect(cam.position.z).toBeLessThan(-4);
  });
  it('stays on this side of a building', () => {
    const { cam, rig, world, settle } = setup(0);
    world.tag = -1;
    world.addSegment(4, -50, 4, 50);
    rig.look.turn(Math.PI / 2, 0);
    settle();
    expect(cam.position.x).toBeGreaterThan(1.5);
    expect(cam.position.x).toBeLessThan(4);
  });
});
