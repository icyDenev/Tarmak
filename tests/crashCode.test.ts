import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carById } from '../src/config';
import { SOURCE } from '../src/vehicles/crashCode';
import { parseModel } from './parseModel';

const cfg = carById('norda');
const STEP = 1 / 120;
const gas = { steer: 0, throttle: 0.6, brake: 0, handbrake: false };
const reverse = { steer: 0, throttle: 0, brake: 1, handbrake: false };

/** Crash into a wall `far` metres from the middle of the map at `speed`, then back off. Modules are loaded afresh, to pick a build of the compiled code. */
async function crash(speed: number, far = 0, x = 0) {
  vi.resetModules();
  const [{ modelFromScene }, { CrashSolver }, { CarDamage }, { Vehicle }, { CollisionWorld }, { SoftBody }, { SoftCrash }] = await Promise.all([
    import('../src/vehicles/carFormat'), import('../src/vehicles/crash'), import('../src/vehicles/damage'), import('../src/vehicles/physics'),
    import('../src/world/collision'), import('../src/vehicles/softbody'), import('../src/vehicles/softcrash'),
  ]);
  const world = new CollisionWorld(2000);
  if (x) world.addPost(far, far + 8, 0.3);
  else world.addSegment(far - 20, far + 8, far + 20, far + 8);
  const v = new Vehicle({ ...cfg, wheelbase: cfg.body.wheelbase, length: cfg.body.length, width: cfg.body.width });
  const model = modelFromScene((await parseModel(cfg.id)).scene);
  const d = new CarDamage(model, v.hl, v.hw, () => 0.5);
  const soft = new SoftCrash(v, new SoftBody(model, d.crumple, cfg.mass), world, cfg.body.wheelRadius, (i) => d.sunk(i), (i) => d.wheels[i].gone);
  const s = new CrashSolver(v, d.crumple, world, soft);
  v.place(far + x, far, 0);
  v.vz = speed;
  const run = (seconds: number, input: typeof gas) => {
    let on = 0;
    for (let i = 0; i < seconds * 120; i++) {
      if (!soft.active) v.step(input, STEP);
      s.step(STEP, [], input);
      if (s.impact.strength > 1.2 || soft.body.folding > 0.3) {
        d.assess(s.impact.strength, s.jerk);
        v.handicap = d.handling();
      }
      if (d.run(STEP, 0, v.speed)) v.handicap = d.handling();
      if (soft.active && !soft.asleep) on++;
    }
    return on / (seconds * 120);
  };
  run(1.5, { ...gas, throttle: 0 });
  return { v, d, soft, run, z: v.z - far, crush: -Math.min(...Array.from({ length: d.crumple.d.length / 4 }, (_, i) => d.crumple.d[i * 4 + 2])) };
}

describe('compiled crash code', () => {
  afterEach(() => vi.restoreAllMocks());

  it('was built from the source that is here', () => {
    // If this fails: npm run crash:build
    expect(createHash('sha256').update(readFileSync('scripts/crash/crash.c')).update(readFileSync('scripts/crash/drive.h')).digest('hex')).toBe(SOURCE);
  });
  it('gives the same crash in browsers without SIMD', async () => {
    const fast = await crash(18);
    vi.spyOn(WebAssembly, 'validate').mockReturnValue(false);
    const plain = await crash(18);
    expect(plain.crush).toBeCloseTo(fast.crush, 1);
    expect(plain.z).toBeCloseTo(fast.z, 0);
  });
  it('gives the same crash far from the middle of the map', async () => {
    const [here, there] = [await crash(18), await crash(18, 1500)];
    expect(there.crush).toBeCloseTo(here.crush, 1);
    expect(there.z).toBeCloseTo(here.z, 0);
  });
});

describe('after a crash', () => {
  it('stops the heavy sums once a car with a broken wheel is on the road again', async () => {
    const r = await crash(14, 0, -0.75);
    expect(r.d.wheels.some((w) => w.broken)).toBe(true);
    r.run(1.5, reverse);
    expect(r.run(2, reverse)).toBeLessThan(0.1);
    expect(r.v.speed).toBeGreaterThan(1);
  });
  it('stops them too while the car pushes against a wall', async () => {
    const r = await crash(12);
    r.run(2, gas);
    expect(r.run(2, gas)).toBeLessThan(0.1);
  });
});
