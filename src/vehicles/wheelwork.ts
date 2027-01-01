import * as THREE from 'three';
import type { WeatherConfig } from '../config';
import { largestDrop, treadThrow, type Blunt } from '../engine/airborne';
import type { Fading, Ripples, TraceLog } from '../engine/traces';
import type { Matter, Spray, WaterSheets } from '../engine/spray';
import { clamp, smoothstep } from '../util';
import { floorAt } from '../world/floor';
import { puddleAt, PUDDLE_DEPTH } from '../world/puddles';
import type { Footings, Surface } from '../world/surfaces';
import { groundNormal } from '../world/terrain';
import { aquaplaning, displaced, rutDrag, sinkage, SNOW, snowRut, SOIL, stand, waterDrag, type Soil, type Wheel } from './footing';
import type { Vehicle } from './physics';

/** What this needs to know about any car that is not the player's. */
export interface Passing { x: number; z: number; yaw: number; hl: number; hw: number; vx: number; vz: number }

interface Track { x: number; z: number; rolled: number }
interface Contact extends Track {
  deep: number;
  owed: Record<string, number>;
  /** Water and dirt still clinging to the tread, 0..1. */
  water: number;
  soil: number;
}
interface Jet { x: number; y: number; z: number; left: number; owed: number }

const V = new THREE.Vector3();
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Where tyres meet water, snow, sand and grass. For every wheel this works out what it stands in, what it
 * throws up, which mark it leaves, and what all that does to the driving.
 */
export class WheelWork {
  /** Water thrown over the player's car right now, 0..1. */
  soak = 0;
  /** What the player's car stands on, by the middle of the car. */
  surface: Surface = 'paved';
  clock = 0;
  private wheels: Contact[] = [0, 1, 2, 3].map(() => ({ x: NaN, z: NaN, rolled: 0, deep: 0, owed: {}, water: 0, soil: 0 }));
  private tracks = new WeakMap<Passing, { l: Track[]; owed: Record<string, number> }>();
  private jets: Jet[] = [];
  private stains = 0;

  constructor(
    private map: Footings, private log: TraceLog, private ripples: Ripples | null, private spray: Spray, private sheets: WaterSheets,
    private noise: THREE.DataTexture, private clearance: (x: number, z: number) => number, private w: WeatherConfig, private richness: number,
  ) {}

  /** How fast marks vanish: film closes in seconds, prints dry in a minute, ruts fill as snow falls or rain washes them. */
  get fading(): Fading {
    const { rain, snow } = this.w;
    return { rut: rain ? 1 / 400 : snow ? 1 / 1500 : 0, berm: rain ? 1 / 150 : snow ? 1 / 1500 : 0, film: 1 / 2.4, wet: rain ? 1 / 4 : 1 / 75 };
  }

  /** A broken hydrant starts to spout. */
  burst(x: number, z: number) {
    this.jets.push({ x, y: floorAt(x, z), z, left: 45, owed: 0 });
  }

  private depthAt(x: number, z: number, clear: number) {
    let d = 0;
    if (this.w.rain) d = PUDDLE_DEPTH * puddleAt(this.noise, x, z, -clear, groundNormal(x, z, V).y);
    for (const j of this.jets) {
      const r = Math.hypot(j.x - x, j.z - z), wide = 1.5 + 3.5 * smoothstep(0, 12, 45 - j.left);
      if (r < wide) d = Math.max(d, 0.012 * (1 - r / wide));
    }
    return d;
  }

  /** Emit `perSecond` things on average, whatever the frame rate. */
  private often(owed: Record<string, number>, key: string, perSecond: number, dt: number, fn: () => void) {
    let n = Math.min(24, (owed[key] ?? Math.random()) + perSecond * this.richness * dt);
    for (; n >= 1; n--) fn();
    owed[key] = n;
  }

  update(dt: number, v: Vehicle, wheelbase: number, tyre: number, others: Iterable<Passing>) {
    this.clock += dt;
    this.soak = 0;
    this.surface = this.map.at(v.x, v.z);
    this.drive(dt, v, wheelbase, tyre);
    const air: Blunt[] = [{ x: v.x, z: v.z, yaw: v.yaw, vx: v.vx, vz: v.vz, speed: v.speed, hl: v.hl, hw: v.hw, ground: floorAt(v.x, v.z) }];
    if (this.w.rain || this.w.snow)
      for (const o of others) {
        const d = Math.hypot(o.x - v.x, o.z - v.z);
        if (d > 55) continue;
        const speed = Math.hypot(o.vx, o.vz);
        this.pass(dt, o, speed, d);
        if (d < 25 && speed > 5 && air.length < 4) air.push({ x: o.x, z: o.z, yaw: o.yaw, vx: o.vx, vz: o.vz, speed, hl: o.hl, hw: o.hw, ground: floorAt(o.x, o.z) });
      }
    this.spout(dt, v);
    this.spray.update(dt, air);
    this.sheets.update();
    this.settle(dt);
  }

  private drive(dt: number, v: Vehicle, wheelbase: number, tyre: number) {
    const { w, log, spray, sheets } = this;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const track = v.hw * 0.84, axle = wheelbase / 2;
    const speed = v.speed, pace = Math.min(speed, 60);
    const stood: Wheel[] = [];
    let sink = 0, loose = 0;
    for (let k = 0; k < 4; k++) {
      const front = k < 2, side = k % 2 ? -1 : 1, f = front ? axle : -axle;
      const x = v.x + s * f + c * side * track, z = v.z + c * f - s * side * track;
      const at = this.wheels[k];
      const surface = this.map.at(x, z);
      const wetGround = w.rain > 0;
      const clear = (w.rain || w.snow) && surface === 'paved' ? this.clearance(x, z) : 9;
      const depth = surface === 'paved' ? this.depthAt(x, z, clear) : 0;
      // Snow in the lanes has been driven on before.
      const fresh = w.snow ? (surface === 'paved' && clear < -0.6 ? 0.4 : 1) : 0;
      const soil: Soil | null = w.snow || surface === 'paved' ? null : surface === 'sand' ? (wetGround ? SOIL.wetSand : SOIL.drySand) : wetGround ? SOIL.wetTurf : SOIL.turf;

      // What it does to the car.
      const rolling = smoothstep(0.2, 3, speed);
      let grip = 1, drag = 0;
      if (soil) {
        const z0 = sinkage(soil);
        // Spinning wheels dig themselves in.
        const dig = 1 + 0.5 * v.skid;
        loose += 0.25;
        grip = soil.grip / w.grip;
        drag = rutDrag(soil, z0, tyre) * dig;
        sink += (z0 * 0.6) / 4;
      } else if (fresh) {
        grip = fresh > 0.9 ? 0.88 : 1;
        drag = tyre * snowRut(SNOW.depth) * 2.2e4 * fresh;
        sink += (snowRut(SNOW.depth) * 0.6 * fresh) / 4;
      }
      if (depth > 0) {
        // Front wheels clear the way for the rear ones.
        const left = depth * (front ? 1 : 0.5);
        grip *= aquaplaning(left, speed);
        drag += waterDrag(tyre, left, Math.min(speed, 40));
      }
      stood.push({ side: side * track, grip, drag: drag * rolling });

      // The mark it leaves.
      const dx = x - at.x, dz = z - at.z, gone = Math.hypot(dx, dz);
      if (!(gone < 6)) Object.assign(at, { x, z });
      else if (gone > 0.22 + pace * 0.018) {
        const soaked = depth > 0.002;
        at.water = soaked ? 1 : at.water * Math.exp(-gone / 14);
        at.soil = soil ? 1 : at.soil * Math.exp(-gone / 11);
        if (soil || fresh) log.add(at.x, at.z, x, z, tyre / 2 * (1 + 0.45 * v.skid), { rut: soil ? (surface === 'sand' ? 1 : wetGround ? 1 : 0.4) : 1, berm: soil && surface === 'grass' ? 0.35 : 0.85 }, this.clock, at.rolled);
        else {
          const wet = w.rain ? 0 : at.water, dirt = at.soil * 0.75;
          if (w.rain || wet > 0.04 || dirt > 0.04) log.add(at.x, at.z, x, z, tyre / 2, { film: w.rain ? 1 : 0, wet, berm: -dirt }, this.clock, at.rolled);
        }
        if (this.ripples && depth > 0.002) this.ripples.push(at.x, at.z, x, z, tyre / 2, Math.min(0.02, depth * 0.55));
        at.x = x;
        at.z = z;
        at.rolled += gone;
      }

      // What it throws up.
      const outX = c * side, outZ = -s * side;
      const edgeX = x + outX * tyre * 0.6, edgeZ = z + outZ * tyre * 0.6;
      const y = floorAt(x, z);
      const throwUp = (m: Matter, out: number, up: number, along: number, size: number, life: number, opacity = 1, far = 0, high = 0.06) =>
        spray.add(m, edgeX - s * far + outX * rand(-0.1, 0.1), y + high, edgeZ - c * far + outZ * rand(-0.1, 0.1), v.vx * along + outX * out + rand(-0.5, 0.5), up, v.vz * along + outZ * out + rand(-0.5, 0.5), size, life, opacity);

      // A curtain from standing water. The front tyre throws nearly all of it.
      const share = front ? 1 : 0.4;
      const wave = clamp(depth / PUDDLE_DEPTH, 0, 1) * share * smoothstep(1.5, 9, pace);
      const jet = Math.min(0.5 * pace, 11.5) * (0.55 + 0.45 * wave);
      const launch = (row: number, out: THREE.Vector3) => {
        const a = at.rolled + gone;
        const lift = (0.14 + 0.92 * row) * (1 + 0.1 * Math.sin(a * 0.9 + k * 2) + 0.05 * Math.sin(a * 2.3 + k));
        const push = jet * (1 - 0.28 * row) * (1 + 0.08 * Math.sin(a * 1.3 + k * 5 + row * 2) + 0.05 * Math.sin(a * 4.7 + row * 5));
        const o = push * Math.cos(lift);
        out.set(outX * o + v.vx * 0.3, push * Math.sin(lift), outZ * o + v.vz * 0.3);
      };
      sheets.add(k, edgeX, y + 0.03, edgeZ, at.rolled + gone, wave > 0.06 ? Math.min(1, 0.35 + wave) : 0, launch);
      if (wave > 0.03) {
        const litres = displaced(tyre, depth * share, pace) * 1000;
        const hit = depth > at.deep + 0.006 ? 3 : 1;
        // Faster water is torn into finer drops.
        const fine = clamp(largestDrop(jet) / 0.006, 0.25, 1);
        this.often(at.owed, 'sheet', Math.min(230, 20 + litres * 4) * hit, dt, () => {
          launch(Math.random() ** 0.8, V);
          const q = rand(0.7, 1.12);
          spray.add('drops', edgeX, y + 0.05, edgeZ, V.x * q + rand(-0.4, 0.4), V.y * q + rand(0, 0.5), V.z * q + rand(-0.4, 0.4), rand(0.2, 0.5) * (1.4 - 0.4 * fine), rand(0.9, 1.6), rand(0.5, 1));
        });
        this.often(at.owed, 'veil', (6 + pace * 1.6) * wave, dt, () => {
          launch(rand(0.3, 0.9), V);
          spray.add('mist', edgeX, y + 0.25, edgeZ, V.x * 0.55, V.y * 0.6, V.z * 0.55, rand(0.5, 1), rand(0.7, 1.4), 1);
        });
        this.soak = Math.max(this.soak, wave);
      }
      at.deep = depth;

      // A tyre on loose or wet ground: tread lets go of what it picked up, just behind the contact.
      const spin = !front && v.throttle > 0.2 ? v.skid * 7 * v.throttle : 0;
      const tread = speed + spin;
      if (tread > 2 && speed + spin > 1) {
        const off = (a: number) => treadThrow(speed, tread, a);
        const kick = clamp(tread / 16, 0, 1.6) * (1 + v.skid);
        if (surface === 'paved' && w.rain) {
          this.often(at.owed, 'film', Math.max(0, tread - 5) * (front ? 1 : 2.5), dt, () => {
            const t = off(rand(0.12, 0.55));
            throwUp('drops', rand(-0.3, 1.1), Math.min(4, t.up * 0.55), clamp(t.along / Math.max(1, speed), -0.3, 1) * 0.8 + 0.12, rand(0.25, 0.45), rand(0.4, 0.8), 0.6, tyre, 0.08);
          });
          // The finest part never lands: it hangs in the car's wake as fog.
          this.often(at.owed, 'fog', 17 * clamp(speed / 20, 0, 1.7) ** 2.2 * (front ? 0.25 : 1), dt, () =>
            throwUp('mist', rand(-0.5, 0.9), rand(0.6, 2.2), 0.5, rand(0.55, 1), rand(1, 2.1), 1, rand(0.2, 0.7), rand(0.25, 0.6)));
        } else if (fresh) {
          this.often(at.owed, 'snow', 62 * kick * fresh * (front ? 0.8 : 1.3), dt, () => {
            const t = off(rand(0.08, 0.5));
            throwUp('flakes', rand(0, 0.14) * pace + 0.2, Math.min(5.5, t.up * 0.75) + 0.3, clamp(t.along / Math.max(1, speed), -0.5, 1) * 0.8 + 0.15, rand(0.2, 0.45), rand(0.6, 1.3), rand(0.5, 1), 0.1, 0.05);
          });
          this.often(at.owed, 'powder', 46 * kick * (0.35 + 0.65 * fresh) * (front ? 0.35 : 1), dt, () =>
            throwUp('powder', rand(-0.3, 0.12 * pace), rand(0.5, 0.8 + 0.12 * pace), 0.45, rand(0.45, 0.8), rand(1.1, 2.6), 1, rand(0.1, 0.5), 0.15));
        } else if (surface === 'sand') {
          this.often(at.owed, 'sand', 85 * kick * (front ? 0.7 : 1.4), dt, () => {
            const t = off(rand(0.1, 0.6));
            throwUp(wetGround ? 'mud' : 'grains', rand(0, 0.12) * pace + 0.15, Math.min(6, t.up * 0.8) + 0.3, clamp(t.along / Math.max(1, speed), -0.6, 1) * 0.8 + 0.12, rand(0.18, 0.4), rand(0.7, 1.3), rand(0.5, 1), 0.1, 0.05);
          });
          if (!wetGround) this.often(at.owed, 'dust', 32 * kick * (front ? 0.35 : 1), dt, () => throwUp('dust', rand(-0.3, 0.1 * pace), rand(0.4, 0.6 + 0.1 * pace), 0.4, rand(0.45, 0.8), rand(1.4, 3), 1, rand(0.1, 0.4), 0.15));
        } else if (surface === 'grass') {
          this.often(at.owed, 'turf', (wetGround ? 60 : 12) * kick * (front ? 0.6 : 1.3) * (0.6 + v.skid), dt, () => {
            const t = off(rand(0.15, 0.7));
            throwUp('mud', rand(-0.2, 0.9), Math.min(5, t.up * 0.55) + 0.3, clamp(t.along / Math.max(1, speed), -0.6, 1) * 0.75 + 0.1, rand(0.14, 0.32), rand(0.7, 1.3), rand(0.5, 1), 0.1, 0.05);
          });
          if (!wetGround) this.often(at.owed, 'dust', 3.5 * kick * (front ? 0.3 : 1), dt, () => throwUp('dust', rand(-0.2, 0.6), rand(0.2, 0.7), 0.4, rand(0.4, 0.7), rand(1, 2), 0.8, 0.2, 0.15));
        }
      }
    }
    const { grip, drag, tug } = stand(stood, v.mass, v.hl * 2, v.hw * 2);
    Object.assign(v.ground, { grip, drag, tug: tug * smoothstep(2, 6, speed), loose });
    v.ground.sink += (sink - v.ground.sink) * Math.min(1, dt * 7);
  }

  /** Marks and spray of other cars: the same things in broader strokes. */
  private pass(dt: number, o: Passing, speed: number, far: number) {
    const { w, log, spray } = this;
    let t = this.tracks.get(o);
    if (!t) this.tracks.set(o, (t = { l: [0, 1].map(() => ({ x: NaN, z: NaN, rolled: 0 })), owed: {} }));
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    for (const k of [0, 1]) {
      const side = k ? -1 : 1, l = t.l[k];
      const x = o.x - s * o.hl * 0.6 + c * side * o.hw * 0.82, z = o.z - c * o.hl * 0.6 - s * side * o.hw * 0.82;
      const gone = Math.hypot(x - l.x, z - l.z);
      if (!(gone < 6)) Object.assign(l, { x, z });
      else if (gone > 0.8 + speed * 0.02) {
        if (far < 34) log.add(l.x, l.z, x, z, 0.1, w.snow ? { rut: 0.9, berm: 0.5 } : { film: 0.9 }, this.clock, l.rolled);
        Object.assign(l, { x, z, rolled: l.rolled + gone });
      }
      if (speed < 4 || far > 45) continue;
      const near = far < 25 ? 1 : 0.6;
      const depth = w.rain ? puddleAt(this.noise, x, z, 3, groundNormal(x, z, V).y) : 0;
      const y = floorAt(x, z);
      const send = (m: Matter, out: number, up: number, along: number, size: number, life: number, opacity: number) =>
        spray.add(m, x, y + 0.15, z, o.vx * along + c * side * out, up, o.vz * along - s * side * out, size, life, opacity);
      if (w.rain) {
        this.often(t.owed, `d${k}`, (speed * 0.5 + depth * speed * 3) * near, dt, () => send('drops', rand(0, 0.5 + depth * speed * 0.4), rand(0.5, 1.2 + depth * speed * 0.25), 0.5, rand(0.15, 0.32), rand(0.5, 1), 0.6));
        this.often(t.owed, `m${k}`, 5 * (speed / 14) ** 2 * near, dt, () => send('mist', rand(-0.4, 0.6), rand(0.5, 1.4), 0.5, rand(0.5, 0.9), rand(0.8, 1.6), 1));
      } else {
        this.often(t.owed, `d${k}`, speed * 0.6 * near, dt, () => send('flakes', rand(0, 1), rand(0.5, 1.6), 0.55, rand(0.12, 0.28), rand(0.5, 1), 0.6));
        this.often(t.owed, `m${k}`, 5 * (speed / 14) * near, dt, () => send('powder', rand(-0.3, 0.6), rand(0.3, 1), 0.45, rand(0.45, 0.8), rand(1, 2), 0.8));
      }
    }
  }

  private spout(dt: number, v: Vehicle) {
    this.jets = this.jets.filter((j) => {
      j.left -= dt;
      const power = Math.min(1, j.left / 6);
      for (j.owed += 110 * Math.max(0.5, this.richness) * dt; j.owed >= 1; j.owed--) {
        // A solid column at first, which the air tears open on its way up.
        const a = Math.random() * 6.283, r = Math.random() ** 2 * 1.2, up = rand(10.5, 13) * power;
        this.spray.add('drops', j.x, j.y + 0.25, j.z, Math.cos(a) * r, up, Math.sin(a) * r, rand(0.18, 0.35), 3.2, 0.75);
        if (Math.random() < 0.12) this.spray.add('mist', j.x + rand(-0.3, 0.3), j.y + rand(1, 5) * power, j.z + rand(-0.3, 0.3), Math.cos(a), up * 0.25, Math.sin(a), 0.8, 1.8, 1);
      }
      if (Math.hypot(j.x - v.x, j.z - v.z) < 3.5) this.soak = Math.max(this.soak, 0.8);
      return j.left > 0;
    });
  }

  /** What falls back leaves its own small marks. */
  private settle(dt: number) {
    this.stains = Math.min(6, this.stains + 45 * dt);
    for (const l of this.spray.landed) {
      if (this.w.rain && l.matter === 'drops') {
        if (this.ripples && Math.random() < 0.5) this.ripples.push(l.x, l.z, l.x, l.z, 0.06, 0.003);
        continue;
      }
      if (this.stains < 1 || Math.random() < 0.4) continue;
      this.stains--;
      if (l.matter === 'drops') this.log.add(l.x, l.z, l.x, l.z, 0.2 + l.size * 0.6, { wet: 0.95 }, this.clock, 0, true);
      else if (l.matter !== 'mist') this.log.add(l.x, l.z, l.x, l.z, rand(0.05, 0.16), { berm: 0.4 }, this.clock, 0, true);
    }
  }
}
