import * as THREE from 'three';
import { QUALITY, type QualityId, WEATHER } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import { NO_REFLECT } from '../engine/reflection';
import { Spray, WaterSheets } from '../engine/spray';
import { Ripples, TraceField, TraceLog, traceUniforms } from '../engine/traces';
import { type Solid, TyreSmoke } from '../engine/tyreSmoke';
import type { GameEvent } from '../gameplay/session';
import { Drips } from '../mechanics/drips';
import { mount, type Mounted } from '../mechanics/mount';
import { emptyMech, readMech } from '../mechanics/state';
import { PARTS } from '../vehicles/carFormat';
import { SmokingTyres } from '../vehicles/tyreHeat';
import { Weathering } from '../vehicles/weathering';
import { WheelWork } from '../vehicles/wheelwork';
import { floorAt } from '../world/floor';
import { groundAt } from '../world/terrain';
import type { Stage } from './stage';

/** What cars throw off, leak, smoke and leave on the ground. */
export class CarFx {
  readonly weathering = new Weathering();
  /** Null where the graphics chip cannot draw to the kind of picture it needs. */
  private tyreSmoke: TyreSmoke | null = null;
  private tyres = new SmokingTyres();
  private policeTyres = new WeakMap<object, SmokingTyres>();
  private sheets = new WaterSheets();
  private spray!: Spray;
  private traces: TraceField[] = [];
  private ripples: Ripples | null = null;
  private work!: WheelWork;
  private mech = emptyMech();
  private mounted: Mounted | null = null;
  private drips = new Drips();
  private d = new THREE.Vector3();

  constructor(private stage: Stage) {}

  /** Once the city and the car are there. */
  fill() {
    const { pipeline, scene, city, q, weather } = this.stage;
    this.mounted = mount(this.stage.session, this.stage.car);
    this.drips.mesh.layers.set(NO_REFLECT);
    scene.add(this.drips.mesh);
    this.spray = new Spray(q.spray);
    for (const m of [this.spray.mesh, this.sheets.mesh]) {
      m.layers.set(NO_REFLECT);
      scene.add(m);
    }
    const type = pipeline.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const log = new TraceLog(16384);
    this.traces = [new TraceField(log, 44, q.traces, type, false), new TraceField(log, 320, q.traces > 600 ? 1024 : 512, type, true)];
    // Waves go below zero, so they need a format that can.
    if (q.waves && pipeline.hdr && WEATHER[weather].rain) this.ripples = new Ripples(24, q.waves, type);
    traceUniforms.uTraceFine.value.y = q.relief;
    this.work = new WheelWork(city, log, this.ripples, this.spray, this.sheets, cityUniforms.uNoise.value as THREE.DataTexture, (x, z) => city.map.graph.clearance(x, z, 8), WEATHER[weather], q.spray / 1500);
  }

  /** Build what is only drawn to pictures of its own. */
  prepare() {
    for (const t of [...this.traces, this.ripples]) t?.prepare(this.stage.pipeline.renderer);
  }

  /** Called when a drive starts and when the graphics setting changes. */
  useSmoke(id: QualityId) {
    this.stage.playerCar.setDetail(id);
    const { pipeline: { renderer, camera, volumetrics, hdr }, session, sun } = this.stage;
    this.tyreSmoke?.dispose();
    this.tyreSmoke = volumetrics.fog = hdr ? new TyreSmoke(QUALITY[id].smoke) : null;
    this.tyreSmoke?.prepare(renderer, session.player, sun, camera.position);
  }

  /** Smoke takes smaller steps on phones that fall behind while there is some. */
  easeSmoke(fps: number) {
    const s = this.tyreSmoke;
    if (s?.active && fps < 42) s.thrift = Math.min(2, s.thrift + 1);
  }

  burstPipe(x: number, z: number) {
    this.work.burst(x, z);
  }

  /** 0..1, how much rubber sticks to what is under the wheels. */
  get dry() {
    return this.work.surface === 'paved' ? (1 - 0.7 * cityUniforms.uWet.value) * (1 - cityUniforms.uSnow.value) : 0;
  }

  /** Marks on the road, tyre smoke and sparks behind the car. */
  trail(dt: number) {
    const { car, session: { player: v }, effects: { marks, particles }, pipeline: { camera, renderer } } = this.stage;
    const { dry } = this;
    const track = car.body.width * 0.42, rear = car.body.wheelbase / 2;
    marks.update(v, track, rear, dry);
    this.smokeTyres(dt, dry);
    particles.update(dt, v, track, rear + 0.2, this.tyreSmoke ? 0 : dry, renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));
  }

  impact(e: Extract<GameEvent, { type: 'impact' }>) {
    const { session: { player: v }, effects: { particles, scrap, shards } } = this.stage;
    if (e.strength > 4 && !e.wall) particles.sparks(e.x, e.z, e.strength);
    if (e.strength > 9) {
      // Clips, brackets and bits of grille come off whatever was hit.
      const y = 0.55 + floorAt(e.x, e.z), n = Math.min(7, e.strength * 0.35);
      scrap.spray('trim', n, e.x, y, e.z, v.before[0] * 0.5 + e.nx * 2, v.before[1] * 0.5 + e.nz * 2, 6, 3, 0.35, 1);
      scrap.spray('metal', n * 0.4, e.x, y, e.z, v.before[0] * 0.5, v.before[1] * 0.5, 5, 2.5, 0.5, 1);
    }
    if (e.kind === 'car' && e.strength > 5) {
      shards.burst(e.x, 0.6 + floorAt(e.x, e.z), e.z, v.vx * 0.6, v.vz * 0.6, Math.min(16, e.strength), 'plastic');
      if (e.strength > 9) shards.burst(e.x, 0.8 + floorAt(e.x, e.z), e.z, v.vx * 0.6, v.vz * 0.6, 12, 'glass');
    }
  }

  /** Warm the tyres that slide, the player's and those of the closest police cars. */
  private smokeTyres(dt: number, dry: number) {
    if (!this.tyreSmoke) return;
    this.sinceSmoke += dt;
    const { player: v, police, damage } = this.stage.session;
    const upright = !v.free || this.d.set(0, 1, 0).applyQuaternion(v.free.quaternion).y > 0.6;
    this.tyres.update(dt, v, this.stage.car.body.wheelbase / 2, dry, (i) => upright && !damage.wheels[i].gone);
    this.plumes = [...this.tyres.plumes];
    for (const u of police.units) {
      if (Math.hypot(u.car.x - v.x, u.car.z - v.z) > 22) continue;
      let t = this.policeTyres.get(u);
      if (!t) this.policeTyres.set(u, (t = new SmokingTyres()));
      t.update(dt, u.car, u.car.hl * 0.6, dry, () => true);
      this.plumes.push(...t.plumes);
    }
  }
  private plumes: SmokingTyres['plumes'] = [];
  /** Game time that the smoke has yet to live through. */
  private sinceSmoke = 0;

  /** Move the smoke on the graphics chip: the closest cars push it about. */
  drawSmoke() {
    const { player: v, traffic, police } = this.stage.session;
    const near = (o: Solid) => Math.abs(o.x - v.x) + Math.abs(o.z - v.z);
    const others = [...traffic.cars, ...police.units.map((u) => u.car)].filter((o) => near(o) < 16).sort((a, b) => near(a) - near(b));
    this.tyreSmoke?.update(this.stage.pipeline.renderer, this.sinceSmoke, this.plumes, [v, ...others], this.stage.car.body.wheelbase / 2, this.stage.sun, this.stage.pipeline.camera.position);
    this.sinceSmoke = 0;
  }

  /** Let the wheels work the ground, and what they throw up settle on the car. */
  weatherCar(dt: number) {
    const { weathering, work } = this;
    const { player: v, traffic, police } = this.stage.session;
    const w = WEATHER[this.stage.weather];
    const around = function* () {
      yield* traffic.cars;
      for (const u of police.units) yield u.car;
    };
    work.update(dt, v, this.stage.car.body.wheelbase, 0.2 + 0.03 * (this.stage.car.body.wheelRadius - 0.33) / 0.065, around());
    weathering.update(dt, { rain: w.rain, snow: w.snow, road: w.rain ? 1 : w.snow ? 0.8 : 0, speed: v.speed, offroad: work.surface !== 'paved' && !w.snow, splash: work.soak });
    this.stage.playerCar.setGrime(weathering, v.speed);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    cityUniforms.uTail.value.set(v.x - s * v.hl, groundAt(v.x, v.z) + 0.75, v.z - c * v.hl, cityUniforms.uNight.value * (v.braking ? 0.7 : 0.12));
  }

  /** Bring the ruts, prints and waves around the car up to date on the graphics card. */
  drawTraces(dt: number) {
    const { player: v } = this.stage.session;
    const r = this.stage.pipeline.renderer;
    const look = this.stage.rig.heading;
    const s = Math.sin(look), c = Math.cos(look);
    // The window reaches further ahead of the camera than behind it.
    this.traces.forEach((t, i) => t.update(r, v.x + s * (i ? 30 : 9), v.z + c * (i ? 30 : 9), dt, this.work.clock, this.work.fading));
    this.ripples?.update(r, v.x - s * 2, v.z - c * 2, dt);
  }

  /** Glass, lens and trim fragments for whatever broke this frame. */
  scatter() {
    const { damage, player: v } = this.stage.session;
    const { shards } = this.stage.effects;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    for (const e of damage.events) {
      if (e.type === 'fault') {
        this.stage.session.events.push(e);
        continue;
      }
      if (e.type === 'wheel') continue;
      const at = e.type === 'glass' ? e.at : damage.model.parts[PARTS.indexOf(e.id)].center;
      const x = v.x + at.x * c + at.z * s, z = v.z - at.x * s + at.z * c;
      const y = groundAt(x, z) + at.y;
      if (e.type === 'panel' && e.id.startsWith('lamp')) shards.burst(x, y, z, v.vx, v.vz, 10, e.id.startsWith('lampR') ? 'red' : 'glass');
      else if (e.type === 'panel') shards.burst(x, y, z, v.vx, v.vz, 9, 'paint', this.stage.playerCar.uniforms.uPaint.value);
      else if (e.id.startsWith('head') || e.id.startsWith('tail')) {
        const tail = e.id.startsWith('tail');
        shards.burst(x, y, z, v.vx, v.vz, tail ? 10 : 12, tail ? 'red' : 'glass');
      } else if (e.id === 'windshield') shards.burst(x, y, z, v.vx, v.vz, 8, 'glass');
      else shards.burst(x, y, z, v.vx, v.vz, 34, 'glass');
    }
    damage.events.length = 0;
  }

  /** Steam, smoke and sparks from what has failed on the player's car, and from wrecks. */
  failures(dt: number) {
    const { player: v, damage: d, traffic, police } = this.stage.session;
    const { smoke, particles } = this.stage.effects;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const owe = (k: number, rate: number) => {
      this.puffs[k] = Math.min(3, this.puffs[k] + rate * dt);
      if (this.puffs[k] < 1) return false;
      this.puffs[k]--;
      return true;
    };
    this.mounted?.sync();
    const { parts, coolant } = readMech(this.mech, d, v);
    // Everything comes out where the broken part is, also while the car lies on its side.
    const where = (at: THREE.Vector3) => {
      if (v.free) return this.d.copy(at).applyQuaternion(v.free.quaternion).add(v.free.position);
      const x = v.x + at.x * c + at.z * s, z = v.z - at.x * s + at.z * c;
      return this.d.set(x, groundAt(x, z, v.h) + at.y, z);
    };
    const leak = parts.radiator.health < 1 && coolant > 0 ? 3 + (1 - parts.radiator.health) * 9 : 0;
    const { health: engine, heat } = parts.engine;
    const boil = heat! > 112 && engine > 0 ? 7 : 0;
    const r = () => Math.random() - 0.5;
    if (owe(0, leak + boil)) {
      const { x, y, z } = where(parts.radiator.at);
      smoke.puff(x + r() * 0.7, y, z + r() * 0.5, v.vx * 0.75 + r(), 1.3 + Math.random(), v.vz * 0.75 + r(), 1.4 + Math.random() * 1.2, 1.9, 0.34, 0.9);
    }
    if (owe(1, engine < 0.45 ? (engine <= 0 ? 3.5 : 6) : 0)) {
      const { x, y, z } = where(parts.engine.at);
      smoke.puff(x + r() * 0.5, y + 0.1, z + r() * 0.5, v.vx * 0.75, 1 + Math.random(), v.vz * 0.75, 2 + Math.random() * 1.5, 2.2, 0.3, 0.13);
    }
    // Coolant runs out green, oil from a cracked engine or gearbox dark.
    const drip = (k: number, rate: number, at: THREE.Vector3, oil: boolean) => {
      if (!owe(k, rate)) return;
      const { x, y, z } = where(at);
      const floor = floorAt(x, z);
      if (Math.abs(y - floor) < 2.5) this.drips.add(x + r() * 0.3, floor, z + r() * 0.3, oil, v.speed);
    };
    const fast = 1 + Math.min(v.speed, 20) * 0.3;
    drip(2, parts.radiator.health < 1 && coolant > 0.02 ? 0.7 * fast : 0, parts.radiator.at, false);
    drip(3, engine < 0.7 ? (1 - engine) * 0.5 * fast : 0, parts.engine.at, true);
    drip(4, parts.gearbox.health < 0.6 ? 0.35 * fast : 0, parts.gearbox.at, true);
    this.drips.update(dt);
    // Bare metal on the road.
    if (v.speed > 3) d.wheels.forEach((w, i) => {
      if (!w.broken || Math.random() > dt * 14) return;
      const h = d.model.hubs[i];
      particles.sparks(v.x + h.x * c + h.z * s, v.z - h.x * s + h.z * c, 1.5);
    });
    // Other cars with a crushed nose steam for a while as well.
    for (const o of [...traffic.cars, ...police.units.map((u) => u.car)]) {
      if (o.bruises[0] < 0.55 || Math.abs(o.x - v.x) + Math.abs(o.z - v.z) > 60 || Math.random() > dt * 4) continue;
      const f = o.hl - 0.6, ox = o.x + Math.sin(o.yaw) * f, oz = o.z + Math.cos(o.yaw) * f;
      smoke.puff(ox + r(), groundAt(ox, oz, o.h) + 0.9, oz + r(), o.vx * 0.7, 1.2, o.vz * 0.7, 2, 1.8, 0.28, 0.85);
    }
    smoke.update(dt, this.stage.pipeline.renderer.domElement.height / (2 * Math.tan((this.stage.pipeline.camera.fov * Math.PI) / 360)));
  }
  private puffs = [0, 0, 0, 0, 0];

  dispose() {
    this.tyreSmoke?.dispose();
    this.stage.pipeline.volumetrics.fog = null;
    this.spray.dispose();
    this.drips.dispose();
    this.sheets.dispose();
    for (const t of this.traces) t.dispose();
    this.ripples?.dispose();
  }
}
