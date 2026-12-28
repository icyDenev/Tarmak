import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { carById } from '../src/config';
import { modelFromScene, PARTS, ZONES } from '../src/vehicles/carFormat';
import { CrashSolver } from '../src/vehicles/crash';
import { CarDamage } from '../src/vehicles/damage';
import { HEALTHY, Vehicle } from '../src/vehicles/physics';
import { CollisionWorld, CRUSH_MAX, type PostRule } from '../src/world/collision';
import { treeRule } from '../src/world/timber';
import { parseModel } from './parseModel';

const cfg = carById('norda');
const model = modelFromScene((await parseModel(cfg.id)).scene);
const idle = { steer: 0, throttle: 0, brake: 0, handbrake: false };
const STEP = 1 / 120;

/** Let the car run at `speed` into whatever `build` puts in front of it, for `seconds`. */
function crash(speed: number, build: (w: CollisionWorld) => void, { seconds = 1.5, x = 0, car = cfg, drive = idle, m = model } = {}) {
  const world = new CollisionWorld(300);
  build(world);
  const v = new Vehicle({ ...car, wheelbase: car.body.wheelbase, length: car.body.length, width: car.body.width });
  const d = new CarDamage(m, v.hl, v.hw, () => 0.5);
  const s = new CrashSolver(v, d.crumple, world);
  v.place(x, 0, 0);
  v.vz = speed;
  let top = 0, peak = 0, steps = 0, back = 0;
  const holes: number[] = [];
  for (let i = 0; i < seconds * 120; i++) {
    v.step(drive, STEP);
    s.step(STEP, []);
    if (s.impact.strength > 1.2) {
      steps++;
      d.assess(s.impact.strength, s.jerk);
      v.handicap = d.handling();
    }
    if (d.run(STEP, 0, v.speed)) v.handicap = d.handling();
    holes.push(...s.breaches.map((h) => h.half));
    top = Math.max(top, s.impact.strength);
    peak = Math.max(peak, s.jerk / STEP);
    back = Math.max(back, -v.vz);
    if (![v.x, v.z, v.vx, v.vz, v.yaw].every(Number.isFinite)) throw new Error('lost');
  }
  return { v, d, world, top, peak, steps, back, holes, crush: crushOf(d) };
}
const crushOf = (d: CarDamage) => Math.max(...[-0.6, -0.3, 0, 0.3, 0.6].map((x) => -d.crumple.sample(x, 0.52, d.hl - 0.05, new THREE.Vector3()).z));
const concrete = (w: CollisionWorld) => w.addSegment(-20, 8, 20, 8);
const brick = (w: CollisionWorld) => {
  w.tag = -1;
  concrete(w);
  w.tag = 0;
};
const window = (w: CollisionWorld) => {
  w.tag = -2;
  concrete(w);
  w.tag = 0;
};
const post = (rule: PostRule | null, x = 0) => (w: CollisionWorld) => void w.addPost(x, 8, rule?.radius ?? 0.3, rule);
const state = (d: CarDamage, id: (typeof PARTS)[number]) => d.panels[PARTS.indexOf(id)].state;

if (process.env.TABLE) it('table', () => {
  const row = (name: string, r: ReturnType<typeof crash>) => process.stderr.write([name.padEnd(22), 'crush', r.crush.toFixed(2), 'g', (r.peak / 9.81).toFixed(0), 'steps', r.steps, 'back', r.back.toFixed(1), 'v', r.v.vz.toFixed(1), 'z', r.v.z.toFixed(1), 'yaw', r.v.yaw.toFixed(2), 'eng', r.d.engine.toFixed(2), 'rad', r.d.radiator.toFixed(2), 'wheels', r.d.wheels.map((w) => (w.gone ? 'G' : w.broken ? 'B' : w.flat ? 'f' : '.') + w.hurt.toFixed(2)).join(' '), 'panels', r.d.panels.filter((p) => p.state !== 'fixed').map((p) => p.id + (p.state === 'gone' ? '!' : '')).join(), 'zones', [...r.d.zones].join(''), 'snap', r.world.broken.length, 'holes', r.holes.join()].join(' ') + '\n');
  for (const k of [10, 20, 30, 50, 70, 100, 150]) row(`concrete ${k}`, crash(k / 3.6, concrete));
  for (const k of [30, 50, 80, 120]) row(`brick ${k}`, crash(k / 3.6, brick));
  for (const k of [15, 30, 50]) row(`shop ${k}`, crash(k / 3.6, window));
  for (const k of [15, 30, 50, 80]) row(`pole centre ${k}`, crash(k / 3.6, post(null)));
  for (const k of [30, 50, 80]) row(`pole corner ${k}`, crash(k / 3.6, post(null), { x: -0.75 }));
  for (const t of [0.1, 0.15, 0.2, 0.25, 0.3, 0.4]) for (const k of [30, 60, 100]) row(`tree ${t} ${k}`, crash(k / 3.6, post(treeRule(t, 7))));
}, 60000);

describe('crushing', () => {
  it('leaves no mark at walking pace', () => {
    const r = crash(2, concrete, { seconds: 5 });
    expect(r.crush).toBeLessThan(0.02);
    expect(r.d.panels.every((p) => p.state === 'fixed')).toBe(true);
  });
  it('folds deeper the faster the car is, as far as crash tests show', () => {
    const [slow, town, fast] = [30, 56, 90].map((k) => crash(k / 3.6, concrete).crush);
    expect(slow).toBeGreaterThan(0.08);
    expect(slow).toBeLessThan(0.3);
    // A 56 km/h barrier test takes about half a metre.
    expect(town).toBeGreaterThan(0.32);
    expect(town).toBeLessThan(0.65);
    expect(fast).toBeGreaterThan(town);
    expect(fast).toBeLessThan(CRUSH_MAX + 0.05);
  });
  it('goes deeper into a pole than into a wall', () => {
    expect(crash(12, post(null)).crush).toBeGreaterThan(crash(12, concrete).crush * 1.3);
  });
  it('hardly bounces, and nothing gets through a wall or a thick tree at any speed', () => {
    for (const speed of [8, 20, 35, 55, 80]) for (const build of [concrete, post(null), post(treeRule(0.5, 9))]) {
      const r = crash(speed, build);
      expect(r.v.z).toBeLessThan(8);
      // Real cars keep about a tenth of their speed.
      expect(r.back).toBeLessThan(Math.max(2.5, speed * 0.12));
    }
  });
  it('spins the car when only a corner is caught', () => {
    // How far one hit turns the car jumps about with a few centimetres of offset, so look at several.
    const turns = [-0.6, -0.65, -0.7, -0.75, -0.8].map((x) => crash(20, post(null), { x }).v.yaw);
    expect(turns.reduce((sum, t) => sum + t, 0) / turns.length).toBeGreaterThan(0.2);
  });
  it('shares the blow with another car', () => {
    const world = new CollisionWorld(300);
    const make = () => new Vehicle({ ...cfg, wheelbase: 2.7, length: cfg.body.length, width: cfg.body.width });
    const a = make(), b = make();
    b.place(0, 9, 0);
    a.vz = 18;
    const d = new CarDamage(model, a.hl, a.hw, () => 0.5);
    const s = new CrashSolver(a, d.crumple, world);
    for (let i = 0; i < 120; i++) {
      a.step(idle, STEP);
      b.step(idle, STEP);
      s.step(STEP, [b]);
    }
    expect(b.vz).toBeGreaterThan(5);
    expect(a.vz).toBeLessThan(10);
    expect(a.vz).toBeLessThanOrEqual(b.vz + 0.5);
    expect(b.bruises[1]).toBeGreaterThan(0.15);
    expect(crushOf(d)).toBeGreaterThan(0.08);
  });
});

describe('what fails', () => {
  it('gives a part that is only glass a shape to fall with', () => {
    const body = model.body.clone(), info = body.getAttribute('aInfo'), hood = PARTS.indexOf('hood');
    for (let i = 0; i < info.count; i++) if (info.getX(i) === hood) info.setX(i, 0);
    const { half, points } = new CarDamage({ ...model, body }, cfg.body.length / 2, cfg.body.width / 2).shape(hood);
    expect(points).toHaveLength(24);
    expect(half.distanceTo(model.parts[hood].half)).toBeLessThan(0.01);
  });
  it('loses the bumper and lamps before anything mechanical', () => {
    const r = crash(50 / 3.6, concrete);
    expect(state(r.d, 'bumperF')).not.toBe('fixed');
    expect(state(r.d, 'bumperR')).toBe('fixed');
    expect(r.d.zones[ZONES.indexOf('headL')]).toBeGreaterThan(0);
    expect(r.d.zones[ZONES.indexOf('tailL')]).toBe(0);
    expect(r.d.engine).toBeGreaterThan(0.5);
  });
  it('kills the car in a motorway-speed crash, and it no longer drives', () => {
    const r = crash(100 / 3.6, concrete);
    expect(r.d.handling().dead).toBe(true);
    const at = r.v.z;
    for (let i = 0; i < 240; i++) r.v.step({ ...idle, brake: 1 }, STEP);
    expect(Math.abs(r.v.z - at)).toBeLessThan(0.2);
  });
  it('bends or breaks the wheel on the side that was hit', () => {
    const { wheels } = crash(60 / 3.6, post(null), { x: -0.75 }).d;
    expect(wheels[0].flat).toBe(true);
    expect(wheels[1].flat).toBe(false);
    expect(wheels[2].flat).toBe(false);
  });
  it('overheats and then seizes with a holed radiator, not at once', () => {
    const d = new CarDamage(model, 2.3, 0.95, () => 0.5);
    d.radiator = 0.3;
    let hot = 0, dead = 0;
    for (let t = 0; t < 400 && !dead; t += 0.1) {
      d.run(0.1, 0.7, 20);
      if (!hot && d.heat > 118) hot = t;
      if (d.engine <= 0) dead = t;
    }
    expect(hot).toBeGreaterThan(8);
    expect(hot).toBeLessThan(60);
    expect(dead).toBeGreaterThan(hot + 10);
    expect(dead).toBeLessThan(150);
  });
  it('is all undone by a repair', () => {
    const { d } = crash(90 / 3.6, post(null), { x: -0.75 });
    d.repair();
    expect(d.handling()).toEqual(HEALTHY);
    expect(d.panels.every((p) => p.state === 'fixed')).toBe(true);
    expect([...d.zones].every((z) => z === 0)).toBe(true);
    expect(d.crumple.d.every((x) => x === 0)).toBe(true);
  });
});

describe('walls and trees', () => {
  it('a brick wall holds in town traffic and is breached at speed', () => {
    expect(crash(40 / 3.6, brick).holes).toHaveLength(0);
    const r = crash(100 / 3.6, brick);
    expect(r.holes).toHaveLength(1);
    expect(r.v.z).toBeLessThan(8);
  });
  it('a shop window gives way without hurting the car much', () => {
    const r = crash(30 / 3.6, window, { seconds: 0.85 });
    expect(r.holes).toHaveLength(1);
    expect(r.crush).toBeLessThan(0.05);
  });
  it('the room behind a shop window is not endless', () => {
    expect(crash(60 / 3.6, window, { seconds: 3 }).v.z).toBeLessThan(9.5);
  });
});

describe('damage on soft or slippery ground', () => {
  /** Speed after pulling away and how far the car turns, on `ground` with or without damage. */
  const run = (ground: { grip: number; drag: number }, hurt: boolean) => {
    const make = () => {
      const v = new Vehicle({ ...cfg, wheelbase: cfg.body.wheelbase, length: cfg.body.length, width: cfg.body.width });
      Object.assign(v.ground, ground);
      if (hurt) v.handicap = { ...HEALTHY, grip: 0.7, power: 0.6, drag: 1.5, lock: 0.6 };
      return v;
    };
    const go = make(), turn = make();
    turn.vz = 20;
    for (let i = 0; i < 180; i++) {
      go.step({ ...idle, throttle: 1 }, STEP);
      turn.step({ ...idle, throttle: 0.3, steer: 0.7 }, STEP);
    }
    return { fast: go.speed, turned: Math.abs(turn.yaw) };
  };
  it('adds up, and still leaves a car that can move', () => {
    const road = { grip: 1, drag: 0 }, sand = { grip: 0.6, drag: 2 };
    const [fine, hurt, soft, both] = [run(road, false), run(road, true), run(sand, false), run(sand, true)];
    expect(both.fast).toBeLessThan(Math.min(hurt.fast, soft.fast));
    expect(both.turned).toBeLessThan(Math.min(hurt.turned, soft.turned) + 0.01);
    expect(Math.max(hurt.fast, soft.fast)).toBeLessThan(fine.fast);
    expect(both.fast).toBeGreaterThan(0.5);
  });
});
