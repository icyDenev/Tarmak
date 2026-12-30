import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityById, QUALITY, type CarConfig, type CityConfig, type ModeId, type QualityConfig, type QualityId, type TimeId, WEATHER, type WeatherId } from './config';
import { CameraRig } from './engine/cameraRig';
import { View } from './engine/cull';
import { BounceField } from './engine/bounceField';
import { type BounceLight, disposeBounce, loadBounce, useBounce } from './engine/bounce';
import { cityUniforms, POLICE_LIGHTS } from './engine/cityMaterial';
import { warmUp } from './engine/warm';
import { makeRain, Particles, TyreMarks } from './engine/effects';
import { Breaches } from './engine/breach';
import { WallScars } from './engine/scars';
import { Scrap, type ScrapKind } from './engine/scrap';
import { Smoke } from './engine/smoke';
import { TyreSmoke, type Solid } from './engine/tyreSmoke';
import { Spray, WaterSheets } from './engine/spray';
import { Ripples, TraceField, TraceLog, traceUniforms } from './engine/traces';
import { makeSnowfall, overcastGrade, withWeather } from './engine/weather';
import { Shards } from './engine/shards';
import type { Pipeline } from './engine/pipeline';
import { applyTime, EnvironmentMaker, makeSky, TIMES } from './engine/sky';
import { CarRays } from './engine/rays';
import { NO_REFLECT } from './engine/reflection';
import { drivingFocus, Track } from './engine/lens';
import { type Hero, shadowUniforms, SunShadow } from './engine/sunShadow';
import { makeConeMesh, setCone } from './engine/volumetrics';
import { Session, startOn } from './gameplay/session';
import { clamp01, damp, makeRng, pick } from './util';
import { getCarModel, getStreetModels, PARTS } from './vehicles/carFormat';
import { Fleet, MODEL_BODY, randomModel } from './vehicles/fleet';
import type { DriveInput } from './vehicles/physics';
import { PlayerCar } from './vehicles/playerCar';
import { SmokingTyres } from './vehicles/tyreHeat';
import { Weathering } from './vehicles/weathering';
import type { Snapped } from './world/breakables';
import { WheelWork } from './vehicles/wheelwork';
import { City } from './world/city';
import type { Hole } from './world/collision';
import { floorAt } from './world/floor';
import { groundAt, groundNormal, groundPose, lightDeck, standAt } from './world/terrain';
import { Leaves } from './world/timber';
import type { CityMap } from './world/osmLoader';
import { makePropMaterial, part } from './world/propModels';

const RED = new THREE.Color(1, 0.05, 0.04);
const BLUE = new THREE.Color(0.08, 0.22, 1);
const PARKED_COLORS = ['#c9ccd0', '#8a9097', '#16181c', '#e9eaea', '#5b1a1c', '#1d3557', '#3f4a42', '#6e5f50'].map((c) => new THREE.Color(c));

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

/** The city scene for one run: connects the simulation with everything that is drawn. */
export class Game {
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  city!: City;
  session!: Session;
  private playerCar!: PlayerCar;
  private fleet!: Fleet;
  private rays!: CarRays;
  private marks!: TyreMarks;
  private particles!: Particles;
  private shards!: Shards;
  private rain: THREE.LineSegments | null = null;
  private sky = makeSky();
  private sun = new THREE.DirectionalLight();
  private policeCones = makeConeMesh(20, 0.1);
  private spotCone = makeConeMesh(1, 0.03);
  private heli: THREE.Group;
  private rotor: THREE.Mesh;
  private heliMat = makePropMaterial();
  private scars = new WallScars();
  private breaches!: Breaches;
  private scrap!: Scrap;
  private smoke = new Smoke();
  /** Null where the graphics chip cannot draw to the kind of picture it needs. */
  private tyreSmoke: TyreSmoke | null = null;
  private tyres = new SmokingTyres();
  private policeTyres = new WeakMap<object, SmokingTyres>();
  private leaves = new Leaves(floorAt);
  private spray!: Spray;
  private sheets = new WaterSheets();
  private traces: TraceField[] = [];
  private ripples: Ripples | null = null;
  private work!: WheelWork;
  private flakes: THREE.Points | null = null;
  private weather: WeatherId = 'clear';
  readonly weathering = new Weathering();
  private env: EnvironmentMaker;
  private bounce: BounceLight | null = null;
  private hero: Hero = { meshes: [], at: new THREE.Vector3(), radius: 0, scattered: false };
  private shadow: SunShadow;
  private q: QualityConfig;
  private view = new View();
  /** The player's car, followed for motion blur, and 0..1 how much the camera is at rest. */
  private carTrack = new Track();
  private still = 0;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  time: TimeId = 'night';

  private constructor(private pipeline: Pipeline, readonly cityConfig: CityConfig, readonly car: CarConfig, q: QualityConfig) {
    this.q = q;
    this.rig = new CameraRig(pipeline.camera);
    this.env = new EnvironmentMaker(pipeline.renderer);
    this.scene.add(this.sky, this.sun, this.sun.target);
    this.shadow = new SunShadow(pipeline.renderer, this.hero);
    // It has everything the renderer asks for; only the declared type is narrower.
    this.sun.shadow = this.shadow as unknown as THREE.DirectionalLightShadow;
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const body = new THREE.Mesh(mergeGeometries([
      part(new THREE.SphereGeometry(1, 16, 12).scale(1.05, 1.1, 2.1), '#101a2e'), part(new THREE.SphereGeometry(0.93, 14, 10).scale(1.03, 0.95, 1.1).translate(0, 0.12, 1.15), '#06080c', 0, 1),
      part(new THREE.CylinderGeometry(0.16, 0.36, 5, 8).rotateX(-Math.PI / 2).translate(0, 0.35, -4), '#101a2e'), part(box(0.1, 1.5, 0.8, 0, 0.95, -6.3), '#e6e8ea'),
      part(box(0.12, 0.1, 3.4, 0.95, -1.5, 0.2), '#2a2d31'), part(box(0.12, 0.1, 3.4, -0.95, -1.5, 0.2), '#2a2d31'), part(box(2, 0.08, 0.08, 0, -1.2, 0.9), '#2a2d31'), part(box(2, 0.08, 0.08, 0, -1.2, -0.6), '#2a2d31'),
      part(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 8).translate(0, 1.35, 0), '#2a2d31'),
    ]), this.heliMat);
    this.rotor = new THREE.Mesh(mergeGeometries([part(box(0.28, 0.04, 10.5, 0, 1.7, 0), '#17191c'), part(box(10.5, 0.04, 0.28, 0, 1.7, 0), '#17191c')]), this.heliMat);
    this.heli = new THREE.Group();
    this.heli.add(body, this.rotor);
    this.heli.visible = false;
    this.scene.add(this.heli);
  }

  static async create(pipeline: Pipeline, map: CityMap, cityConfig: CityConfig, car: CarConfig, color: string, mode: ModeId, time: TimeId, weather: WeatherId, quality: QualityId, progress: (f: number, label: string) => void): Promise<Game> {
    const q = QUALITY[quality];
    const g = new Game(pipeline, cityConfig, car, q);
    progress(0.35, 'Laying the streets');
    await nextFrame();
    g.city = new City(map, cityConfig, q, pipeline.reflection);
    g.scene.add(g.city.group);
    g.breaches = new Breaches(g.city.facade);
    const rng = makeRng(314);
    g.city.dressParked = (p) => {
      const taxi = rng() < cityConfig.taxiShare * 0.25;
      const r = rng();
      p.model = taxi ? 'taxi' : randomModel(r, true);
      p.color = taxi ? new THREE.Color(cityConfig.taxi) : pick(rng, PARKED_COLORS);
    };
    g.city.parked.forEach(g.city.dressParked);
    const start = startOn(map.graph) ?? { x: 0, z: 0 };
    await g.city.load(start.x, start.z, (f) => progress(0.35 + 0.35 * f, 'Raising the houses'));
    progress(0.7, 'Parking the traffic');
    await nextFrame();
    const [model, street, bounce] = await Promise.all([getCarModel(car), getStreetModels(), loadBounce(cityConfig.id)]);
    g.bounce = bounce;
    g.session = new Session(g.city, cityConfig, car, model, mode, q);
    g.fleet = new Fleet(street);
    g.playerCar = new PlayerCar(car, model, color);
    g.playerCar.setRays(q.rays);
    g.rays = new CarRays(cityConfig.litWindows, pipeline.hdr);
    g.city.watch(g.rays);
    g.rays.setSize(q.panorama);
    g.rays.fill(pipeline.renderer, g.session.player.x, g.session.player.z);
    g.hero.meshes = g.playerCar.casters;
    g.hero.radius = Math.hypot(car.body.length, car.body.width, car.body.height) / 2 + 0.4;
    g.marks = new TyreMarks();
    g.particles = new Particles();
    g.shards = new Shards();
    g.scrap = new Scrap(g.city.loose);
    g.smoke.points.layers.set(NO_REFLECT);
    for (const o of [g.scrap.group, g.leaves.mesh, g.breaches.mesh]) o.traverse((c) => c.layers.set(NO_REFLECT));
    g.scene.add(g.scrap.group, g.smoke.points, g.leaves.mesh, g.breaches.mesh, g.shards.mesh, g.scars.mesh, g.fleet.group, g.playerCar.root, g.marks.mesh, g.particles.points);
    if (WEATHER[weather].rain) {
      g.rain = makeRain(q.rain);
      g.rain.layers.set(NO_REFLECT);
      g.scene.add(g.rain);
    }
    g.particles.points.layers.set(NO_REFLECT);
    pipeline.camera.far = q.viewDistance + 400;
    pipeline.volumetrics.lights.add(g.city.coneMesh, g.playerCar.beams, g.policeCones, g.spotCone);
    g.weather = weather;
    g.session.grip = WEATHER[weather].grip;
    g.weathering.settle(WEATHER[weather].rain, WEATHER[weather].snow);
    if (WEATHER[weather].snow) {
      g.flakes = makeSnowfall(Math.max(700, q.rain * 4));
      g.flakes.layers.set(NO_REFLECT);
      g.scene.add(g.flakes);
    }
    g.spray = new Spray(q.spray);
    for (const m of [g.spray.mesh, g.sheets.mesh]) {
      m.layers.set(NO_REFLECT);
      g.scene.add(m);
    }
    const type = pipeline.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const log = new TraceLog(16384);
    g.traces = [new TraceField(log, 44, q.traces, type, false), new TraceField(log, 320, q.traces > 600 ? 1024 : 512, type, true)];
    // Waves go below zero, so they need a format that can.
    if (q.waves && pipeline.hdr && WEATHER[weather].rain) g.ripples = new Ripples(24, q.waves, type);
    traceUniforms.uTraceFine.value.y = q.relief;
    g.work = new WheelWork(g.city, log, g.ripples, g.spray, g.sheets, cityUniforms.uNoise.value as THREE.DataTexture, (x, z) => map.graph.clearance(x, z, 8), WEATHER[weather], q.spray / 1500);
    g.setTime(time);
    if (bounce instanceof BounceField) await bounce.fill(pipeline.renderer, g.session.player.x, g.session.player.z);
    pipeline.grade.set(overcastGrade(cityConfig.grade, WEATHER[weather].overcast * 0.7));
    g.rig.snap(g.session.player);
    progress(0.88, 'Switching on the lights');
    await nextFrame();
    g.update(1 / 60, 1 / 60, { steer: 0, throttle: 0, brake: 0, handbrake: false });
    g.render(1 / 60);
    progress(0.94, 'Warming up the engine');
    await nextFrame();
    g.useSmoke(quality);
    g.city.breakables.prepare();
    g.scrap.prepare();
    for (const t of [...g.traces, g.ripples, pipeline.volumetrics, pipeline.lens]) t?.prepare(pipeline.renderer);
    // The mirror and the shadow map have shaders of their own, which they only get right in their second picture.
    warmUp([g.scene, pipeline.volumetrics.lights], () => {
      for (let i = 0; i < 2; i++) pipeline.render(g.scene, 0, g.unmirrored);
    });
    g.render(0);
    return g;
  }

  setTime(id: TimeId) {
    this.time = id;
    const t = withWeather(TIMES[id], this.weather);
    applyTime(t, cityById(this.cityConfig.id));
    useBounce(this.bounce, id);
    this.scene.environment = this.env.make(t.night, cityUniforms.uLampColor.value);
    this.scene.environmentIntensity = t.ambient;
    this.sun.color.copy(t.sun);
    this.sun.intensity = t.sunPower;
    const { shadow, q } = this;
    const casts = q.shadow > 0 && t.night < 0.9;
    this.sun.castShadow = casts;
    if (casts && shadow.mapSize.x !== q.shadow) {
      shadow.mapSize.set(q.shadow, q.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    shadow.invalidate();
    shadowUniforms.uShadowSoft.value = q.shadowSoft ? 1 : 0;
    this.pipeline.setBloom(t.bloom);
    this.pipeline.volumetrics.shaftColor.copy(t.sun).multiplyScalar(t.night > 0.9 ? 0.035 : t.night > 0.2 ? 0.5 : 0.12);
    if (this.rain) this.rain.visible = WEATHER[this.weather].rain > 0;
  }

  setQuality(id: QualityId) {
    this.playerCar.setRays(QUALITY[id].rays);
    this.rays.setSize(QUALITY[id].panorama);
    this.q = QUALITY[id];
    traceUniforms.uTraceFine.value.y = QUALITY[id].relief;
    this.setTime(this.time);
    this.useSmoke(id);
  }

  private useSmoke(id: QualityId) {
    const { renderer, camera, volumetrics, hdr } = this.pipeline;
    this.tyreSmoke?.dispose();
    this.tyreSmoke = volumetrics.fog = hdr ? new TyreSmoke(QUALITY[id].smoke) : null;
    this.tyreSmoke?.prepare(renderer, this.session.player, this.sun, camera.position);
  }

  /** Called with the frame rate every two seconds: smoke takes smaller steps on phones that fall behind while there is some. */
  easeSmoke(fps: number) {
    const s = this.tyreSmoke;
    if (s?.active && fps < 42) s.thrift = Math.min(2, s.thrift + 1);
  }

  /** `dt` is game time (slowed when busted); `real` is wall-clock time. */
  update(dt: number, real: number, input: DriveInput) {
    const { session, city, car } = this;
    const v = session.player;
    if (real > 0) this.slow = dt / real;
    session.view = this.rig.heading;
    session.update(dt, input);
    standAt(v.h);
    lightDeck(v.x, v.z);
    cityUniforms.uTime.value += dt;
    const time = cityUniforms.uTime.value;
    const night = cityUniforms.uNight.value;
    for (const e of session.events)
      if (e.type === 'impact') {
        this.rig.bump(e.strength);
        if (e.strength > 4 && !e.wall) this.particles.sparks(e.x, e.z, e.strength);
        if (e.kind === 'post' && e.post >= 0) this.rustle(city.breakables.shake(e.post, -e.nx, -e.nz, e.strength), e.strength);
        if (e.strength > 9) {
          // Clips, brackets and bits of grille come off whatever was hit.
          const y = 0.55 + floorAt(e.x, e.z), n = Math.min(7, e.strength * 0.35);
          this.scrap.spray('trim', n, e.x, y, e.z, v.before[0] * 0.5 + e.nx * 2, v.before[1] * 0.5 + e.nz * 2, 6, 3, 0.35, 1);
          this.scrap.spray('metal', n * 0.4, e.x, y, e.z, v.before[0] * 0.5, v.before[1] * 0.5, 5, 2.5, 0.5, 1);
        }
        if (e.kind === 'car' && e.strength > 5) {
          this.shards.burst(e.x, 0.6 + floorAt(e.x, e.z), e.z, v.vx * 0.6, v.vz * 0.6, Math.min(16, e.strength), 'plastic');
          if (e.strength > 9) this.shards.burst(e.x, 0.8 + floorAt(e.x, e.z), e.z, v.vx * 0.6, v.vz * 0.6, 12, 'glass');
        }
        if (e.wall && e.strength > 5) {
          const { nx, nz, shop } = e.wall;
          this.scars.add(e.x, floorAt(e.x, e.z), e.z, e.wall, e.strength);
          this.shards.burst(e.x, floorAt(e.x, e.z) + 0.8, e.z, nx * 3, nz * 3, Math.min(40, e.strength * 2.2), shop ? 'glass' : 'rubble');
          city.dropSigns(e.x, e.z, nx, nz, e.strength);
          this.particles.dust(e.x, e.z, e.strength);
        }
      } else if (e.type === 'breach') this.crumbleWall(e.hole, e.speed);

    this.scatter();
    this.dropStreetFurniture(dt);
    this.playerCar.update(v, dt, night, session.damage, city.loose);
    this.hero.at.copy(this.playerCar.root.position).y += car.body.height / 2;
    this.hero.scattered = session.damage.panels.some((p) => p.state === 'gone');
    this.weatherCar(dt);
    this.shards.update(dt);
    this.breaches.update(city.world.holes);
    this.failures(dt);
    this.rig.update(dt, real, v, car.body, city.world, session.busted.busted);
    const inside = this.rig.mode !== 0 && !session.busted.busted;
    this.playerCar.root.visible = !inside;
    const cam = this.pipeline.camera;
    this.focus(real);
    city.update(cam.position, session.time);
    if (this.bounce instanceof BounceField) this.bounce.follow(this.pipeline.renderer, cam.position.x, cam.position.z, dt);

    this.updatePoliceLights(time);
    this.updateHelicopter(dt);
    const track = car.body.width * 0.42, rear = car.body.wheelbase / 2;
    const dry = this.work.surface === 'paved' ? (1 - 0.7 * cityUniforms.uWet.value) * (1 - cityUniforms.uSnow.value) : 0;
    this.marks.update(v, track, rear, dry);
    const h = this.pipeline.renderer.domElement.height;
    this.smokeTyres(dt, dry);
    this.particles.update(dt, v, track, rear + 0.2, this.tyreSmoke ? 0 : dry, h / (2 * Math.tan((cam.fov * Math.PI) / 360)));

    this.sun.position.copy(this.sun.target.position).addScaledVector(cityUniforms.uSunDir.value, 420);
  }

  /** Tell the lens what is sharp and what moves. `real` is wall-clock time, because that is what the eye sees. */
  private focus(real: number) {
    const { rig, session, car } = this;
    const { lens } = this.pipeline;
    const v = session.player, { busted } = session.busted, cut = rig.cut;
    rig.cut = false;
    // While a finger swings the view round, a full streak would only smear what the player is looking for.
    lens.follow(rig.jolt, real, cut, rig.look.held ? 0.35 : 1);
    this.still = damp(this.still, clamp01((4 - v.speed) / 3), 1.6, real);
    // Someone who is being chased needs to see who is coming.
    const calm = session.police.units.length ? 0.25 : 1;
    lens.aim(busted ? { near: 3.4, far: 9.5, blur: 0.009 } : drivingFocus(rig.mode ? 0 : this.still * calm, rig.distance, car.body.length), real, cut);

    const { root, body } = this.playerCar;
    body.matrixWorld.decompose(this.v, this.quat, this.d);
    this.carTrack.to(this.v, this.quat, real);
    if (root.visible) this.moves(this.v, this.quat, car.body, 0, this.carTrack.vel, this.carTrack.turn);
    if (real <= 0) return;
    const cam = this.pipeline.camera.position;
    const slow = this.slow;
    const near = [...session.traffic.cars.map((c) => ({ c, id: c.model, lift: 0 })), ...session.police.units.map((u) => ({ c: u.car, id: u.model, lift: 0.3 }))]
      .map((e) => ({ ...e, d: Math.hypot(e.c.x - cam.x, e.c.z - cam.z) })).filter((e) => e.d < 120 && Math.abs(e.c.vx) + Math.abs(e.c.vz) + Math.abs(e.c.yawRate) > 0.1).sort((a, b) => a.d - b.d);
    for (const { c, id, lift } of near) {
      const b = MODEL_BODY[id];
      this.v.set(c.x, groundPose(c.x, c.z, c.yaw, b.wheelbase / 2, b.width / 2, this.quat), c.z);
      const f = this.d.set(0, 0, 1).applyQuaternion(this.quat);
      // Uphill and downhill, a car also climbs.
      const along = c.vx * f.x + c.vz * f.z;
      this.speed.set(c.vx, along * f.y, c.vz).multiplyScalar(slow);
      this.moves(this.v, this.quat, b, lift, this.speed, this.d.set(0, c.yawRate * slow, 0));
    }
  }
  private moves(pos: THREE.Vector3, quat: THREE.Quaternion, b: CarConfig['body'], lift: number, vel: THREE.Vector3, turn: THREE.Vector3) {
    // From just above the road, which is not to move with the car, to the roof.
    const top = b.height * 1.04 + lift, foot = 0.07;
    this.mid.set(0, (top + foot) / 2, 0).applyQuaternion(quat).add(pos);
    this.pipeline.lens.mover(this.box.compose(this.mid, quat, this.half.set(b.width / 2 + 0.14, (top - foot) / 2, b.length / 2 + 0.12)), pos, quat, vel, turn);
  }
  private quat = new THREE.Quaternion();
  private mid = new THREE.Vector3();
  private half = new THREE.Vector3();
  private speed = new THREE.Vector3();
  private box = new THREE.Matrix4();
  /** Game time per second of real time. */
  private slow = 1;

  /** Warm the tyres that slide, the player's and those of the closest police cars. */
  private smokeTyres(dt: number, dry: number) {
    if (!this.tyreSmoke) return;
    this.sinceSmoke += dt;
    const { player: v, police, damage } = this.session;
    const upright = !v.free || this.d.set(0, 1, 0).applyQuaternion(v.free.quaternion).y > 0.6;
    this.tyres.update(dt, v, this.car.body.wheelbase / 2, dry, (i) => upright && !damage.wheels[i].gone);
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
  private drawSmoke() {
    const { player: v, traffic, police } = this.session;
    const near = (o: Solid) => Math.abs(o.x - v.x) + Math.abs(o.z - v.z);
    const others = [...traffic.cars, ...police.units.map((u) => u.car)].filter((o) => near(o) < 16).sort((a, b) => near(a) - near(b));
    this.tyreSmoke?.update(this.pipeline.renderer, this.sinceSmoke, this.plumes, [v, ...others], this.car.body.wheelbase / 2, this.sun, this.pipeline.camera.position);
    this.sinceSmoke = 0;
  }

  /** Let the wheels work the ground, and what they throw up settle on the car. */
  private weatherCar(dt: number) {
    const { weathering, work } = this;
    const { player: v, traffic, police } = this.session;
    const w = WEATHER[this.weather];
    const around = function* () {
      yield* traffic.cars;
      for (const u of police.units) yield u.car;
    };
    work.update(dt, v, this.car.body.wheelbase, 0.2 + 0.03 * (this.car.body.wheelRadius - 0.33) / 0.065, around());
    weathering.update(dt, { rain: w.rain, snow: w.snow, road: w.rain ? 1 : w.snow ? 0.8 : 0, speed: v.speed, offroad: work.surface !== 'paved' && !w.snow, splash: work.soak });
    this.playerCar.setGrime(weathering, v.speed);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    cityUniforms.uTail.value.set(v.x - s * v.hl, groundAt(v.x, v.z) + 0.75, v.z - c * v.hl, cityUniforms.uNight.value * (v.braking ? 0.7 : 0.12));
    if (this.flakes) {
      const cam = this.pipeline.camera;
      (this.flakes.material as THREE.ShaderMaterial).uniforms.uScale.value = this.pipeline.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    }
  }

  /** Bring the ruts, prints and waves around the car up to date on the graphics card. */
  private drawTraces(dt: number) {
    const { player: v } = this.session;
    const r = this.pipeline.renderer;
    const look = this.rig.heading;
    const s = Math.sin(look), c = Math.cos(look);
    // The window reaches further ahead of the camera than behind it.
    this.traces.forEach((t, i) => t.update(r, v.x + s * (i ? 30 : 9), v.z + c * (i ? 30 : 9), dt, this.work.clock, this.work.fading));
    this.ripples?.update(r, v.x - s * 2, v.z - c * 2, dt);
  }

  private dropStreetFurniture(dt: number) {
    const { city, shards } = this;
    for (const s of city.breakThings(dt)) {
      if (s.kind === 'tree' || s.kind === 'lamp') this.rays.spoil(s.x, s.z);
      if (s.kind === 'tree') {
        this.rustle(s, Math.hypot(s.vx, s.vz) * 1.4);
        const y = s.item.y + 0.5;
        this.scrap.spray('splinter', 9, s.x, y, s.z, s.vx * 0.35, s.vz * 0.35, 4, 3.5, 0.5, 1.3);
      }
      else if (s.kind === 'hydrant') this.work.burst(s.x, s.z);
      else if (s.kind === 'lamp' || s.kind === 'signal') {
        this.particles.sparks(s.x, s.z, 10);
        shards.burst(s.x, s.item.y + 0.6, s.z, s.vx * 0.5, s.vz * 0.5, 8, 'plastic');
      }
    }
    // Crowns shed leaves when they land or are driven through.
    for (const r of city.loose.rustled) {
      const { pos, half, v } = r.body;
      this.d.set(0, half.y * 0.45, 0).applyQuaternion(r.body.q).add(pos);
      this.leaves.burst(this.d.x, this.d.y, this.d.z, 1.6, Math.min(34, r.speed * 4), v.x * 0.4, v.z * 0.4);
    }
    city.loose.rustled.length = 0;
    this.scrap.update();
    this.leaves.update(dt, this.session.player);
    for (const p of city.lightPatches) {
      const t = new THREE.CanvasTexture(p.canvas);
      t.flipY = false;
      t.generateMipmaps = false;
      this.pipeline.renderer.copyTextureToTexture(t, cityUniforms.uLampMap.value!, null, new THREE.Vector2(p.x, p.y));
      t.dispose();
    }
    city.lightPatches.length = 0;
  }

  /** Glass, lens and trim fragments for whatever broke this frame. */
  private scatter() {
    const { damage, player: v } = this.session;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    for (const e of damage.events) {
      if (e.type === 'fault') {
        this.session.events.push(e);
        continue;
      }
      if (e.type === 'wheel') continue;
      const at = e.type === 'glass' ? e.at : damage.model.parts[PARTS.indexOf(e.id)].center;
      const x = v.x + at.x * c + at.z * s, z = v.z - at.x * s + at.z * c;
      const y = groundAt(x, z) + at.y;
      if (e.type === 'panel' && e.id.startsWith('lamp')) this.shards.burst(x, y, z, v.vx, v.vz, 10, e.id.startsWith('lampR') ? 'red' : 'glass');
      else if (e.type === 'panel') this.shards.burst(x, y, z, v.vx, v.vz, 9, 'paint', this.playerCar.uniforms.uPaint.value);
      else if (e.id.startsWith('head') || e.id.startsWith('tail')) {
        const tail = e.id.startsWith('tail');
        this.shards.burst(x, y, z, v.vx, v.vz, tail ? 10 : 12, tail ? 'red' : 'glass');
      } else if (e.id === 'windshield') this.shards.burst(x, y, z, v.vx, v.vz, 8, 'glass');
      else this.shards.burst(x, y, z, v.vx, v.vz, 34, 'glass');
    }
    damage.events.length = 0;
  }

  /** Leaves and twigs from a tree that was hit. */
  private rustle(s: Snapped | null, strength: number) {
    if (!s?.crown || strength < 3) return;
    const { x, z, item, crown } = s;
    const palm = this.cityConfig.tree === 'palm';
    const y = item.y + crown.y;
    this.leaves.burst(x, y, z, crown.r * 0.75, Math.min(palm ? 12 : 110, strength * 5), s.vx * 0.08, s.vz * 0.08, item.color);
    for (let n = Math.min(5, Math.floor(strength / 4)); n > 0; n--) {
      const a = Math.random() * 6.283, r = crown.r * (0.3 + Math.random() * 0.5);
      this.scrap.add('branch', x + Math.cos(a) * r, y - crown.r * 0.3 * Math.random(), z + Math.sin(a) * r, Math.cos(a) * 1.2, 0, Math.sin(a) * 1.2, 0.7 + Math.random() * 0.8);
    }
  }

  /** Bricks and plaster, or a shop window, come down around the hole. */
  private crumbleWall(h: Hole, speed: number) {
    const y = floorAt(h.x, h.z);
    const { scrap } = this;
    const along = () => (Math.random() - 0.5) * 2 * h.half;
    const at = (o: number, lift: number, kind: ScrapKind, size: number, out: number) => scrap.add(kind, h.x + h.nz * o + h.nx * 0.25, y + lift, h.z - h.nx * o + h.nz * 0.25, h.nx * out + (Math.random() - 0.5) * 2, Math.random() * 1.2, h.nz * out + (Math.random() - 0.5) * 2, size);
    if (h.shop) {
      for (let n = 0; n < 20; n++) at(along(), 0.5 + Math.random() * h.height, 'pane', 0.3 + Math.random() * 0.55, 1 + Math.random() * 2.5);
      for (let n = 0; n < 3; n++) this.shards.burst(h.x + h.nz * along(), y + 0.6 + n * 0.6, h.z - h.nx * along(), h.nx * 2, h.nz * 2, 40, 'glass');
    } else {
      for (let n = 0; n < Math.min(32, 12 + speed); n++) at(along(), 0.3 + Math.random() * h.height, 'brick', 0.8 + Math.random() * 0.5, 0.6 + Math.random() * 3);
      for (let n = 0; n < 7; n++) at(along() * 0.8, h.height * (0.5 + Math.random() * 0.5), 'masonry', 0.6 + Math.random() * 0.6, 0.6 + Math.random() * 1.4);
      this.shards.burst(h.x, y + 0.8, h.z, h.nx * 3, h.nz * 3, 50, 'rubble');
    }
    for (let n = 0; n < (h.shop ? 6 : 20); n++) this.smoke.puff(h.x + h.nz * along(), y + Math.random() * h.height, h.z - h.nx * along(), h.nx * (1 + Math.random() * 3), 0.6 + Math.random(), h.nz * (1 + Math.random() * 3), 2 + Math.random() * 2.5, 3.2, 0.42, 0.62);
  }

  /** Steam, smoke and sparks from what has failed on the player's car, and from wrecks. */
  private failures(dt: number) {
    const { player: v, damage: d, traffic, police } = this.session;
    const { smoke } = this;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const owe = (k: number, rate: number) => {
      this.puffs[k] = Math.min(3, this.puffs[k] + rate * dt);
      if (this.puffs[k] < 1) return false;
      this.puffs[k]--;
      return true;
    };
    const nose = v.hl - 0.55;
    const leak = d.radiator < 1 && d.coolant > 0 ? 3 + (1 - d.radiator) * 9 : 0;
    const boil = d.heat > 112 && d.engine > 0 ? 7 : 0;
    const x = v.x + s * nose, z = v.z + c * nose, y = groundAt(x, z) + v.bonnet;
    const r = () => Math.random() - 0.5;
    if (owe(0, leak + boil)) smoke.puff(x + r(), y - 0.05, z + r(), v.vx * 0.75 + r(), 1.3 + Math.random(), v.vz * 0.75 + r(), 1.4 + Math.random() * 1.2, 1.9, 0.34, 0.9);
    if (owe(1, d.engine < 0.45 ? (d.engine <= 0 ? 3.5 : 6) : 0)) smoke.puff(x + r() * 0.6, y - 0.05, z + r() * 0.6, v.vx * 0.75, 1 + Math.random(), v.vz * 0.75, 2 + Math.random() * 1.5, 2.2, 0.3, 0.13);
    // Bare metal on the road.
    if (v.speed > 3) d.wheels.forEach((w, i) => {
      if (!w.broken || Math.random() > dt * 14) return;
      const h = d.model.hubs[i];
      this.particles.sparks(v.x + h.x * c + h.z * s, v.z - h.x * s + h.z * c, 1.5);
    });
    // Other cars with a crushed nose steam for a while as well.
    for (const o of [...traffic.cars, ...police.units.map((u) => u.car)]) {
      if (o.bruises[0] < 0.55 || Math.abs(o.x - v.x) + Math.abs(o.z - v.z) > 60 || Math.random() > dt * 4) continue;
      const f = o.hl - 0.6, ox = o.x + Math.sin(o.yaw) * f, oz = o.z + Math.cos(o.yaw) * f;
      smoke.puff(ox + r(), groundAt(ox, oz, o.h) + 0.9, oz + r(), o.vx * 0.7, 1.2, o.vz * 0.7, 2, 1.8, 0.28, 0.85);
    }
    smoke.update(dt, this.pipeline.renderer.domElement.height / (2 * Math.tan((this.pipeline.camera.fov * Math.PI) / 360)));
  }
  private puffs = [0, 0];

  private updatePoliceLights(time: number) {
    const { x, z } = this.session.player;
    const near = this.session.police.units.map((u) => ({ u, d: Math.hypot(u.car.x - x, u.car.z - z) })).sort((a, b) => a.d - b.d);
    const mesh = this.policeCones;
    let n = 0;
    for (let i = 0; i < POLICE_LIGHTS; i++) {
      const slot = cityUniforms.uPolice.value[i];
      const e = near[i];
      if (!e || e.d > 130) {
        slot.w = 0;
        continue;
      }
      const t = (time * 2.1 + e.u.phase) % 1;
      const quick = (t * 6) % 1 > 0.35 ? 1 : 0.25;
      slot.set(e.u.car.x, groundAt(e.u.car.x, e.u.car.z, e.u.car.h) + 1.9, e.u.car.z, 1.9 * quick * (0.35 + 0.65 * cityUniforms.uNight.value));
      cityUniforms.uPoliceColor.value[i].copy(t < 0.5 ? RED : BLUE);
    }
    for (const { u, d } of near.slice(0, 10)) {
      if (d > 160) break;
      const a = time * 7.5 + u.phase * 6.28;
      const y = groundAt(u.car.x, u.car.z, u.car.h) + (u.suv ? 1.95 : 1.62);
      for (const k of [0, 1]) {
        const b = a + k * Math.PI;
        this.v.set(u.car.x, y, u.car.z);
        this.d.set(Math.sin(b), -0.03, Math.cos(b)).normalize();
        setCone(mesh, n++, this.v, this.d, 8.5, 1.7, k ? BLUE : RED, 0.5 * (0.25 + 0.75 * cityUniforms.uNight.value));
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }

  private updateHelicopter(dt: number) {
    const h = this.session.police.heli;
    this.heli.visible = h.active;
    cityUniforms.uSpot.value.w = 0;
    this.spotCone.count = 0;
    if (!h.active) return;
    const hy = h.y + groundAt(h.x, h.z);
    this.heli.position.set(h.x, hy, h.z);
    this.heli.rotation.set(h.tilt, h.yaw, 0, 'YXZ');
    this.rotor.rotation.y += dt * 27;
    const k = 0.25 + 0.75 * cityUniforms.uNight.value;
    cityUniforms.uSpot.value.set(h.spotX, 0, h.spotZ, 2.6 * k);
    this.v.set(h.x, hy - 1.3, h.z);
    this.d.set(h.spotX - h.x, groundAt(h.spotX, h.spotZ) - hy + 1.3, h.spotZ - h.z);
    const len = this.d.length();
    setCone(this.spotCone, 0, this.v, this.d.normalize(), len * 1.25, 7 * 1.25, SPOT, 0.55 * k);
    this.spotCone.count = 1;
    this.spotCone.instanceMatrix.needsUpdate = true;
    this.spotCone.instanceColor!.needsUpdate = true;
  }

  /** List the cars that can be seen. */
  private drawFleet() {
    const { session, fleet, city, car, rays } = this;
    rays.begin();
    const v = session.player, cam = this.pipeline.camera;
    fleet.begin(this.view);
    if (this.playerCar.root.visible) fleet.addShadow(v.x, v.z, v.yaw, car.body.length, car.body.width, v.h);
    city.parked.forEach((p) => {
      if (p.gone) return;
      if (Math.abs(p.x - v.x) + Math.abs(p.z - v.z) < 60) rays.add(p.x, p.z, p.yaw, MODEL_BODY[p.model!], p.color!, false);
      const dx = p.x - cam.position.x, dz = p.z - cam.position.z;
      const d = Math.hypot(dx, dz);
      // Far cars grow into place, so that none pops up.
      if (d < 150) fleet.add(p.model!, p.x, p.z, p.yaw, p.color!, 0, 0, 0, 0, 0, 0, undefined, Math.min(1, (150 - d) / 20));
    });
    for (const t of session.traffic.cars) rays.add(t.x, t.z, t.yaw, MODEL_BODY[t.model], t.color, true, t.h);
    for (const u of session.police.units) rays.add(u.car.x, u.car.z, u.car.yaw, MODEL_BODY[u.model], POLICE_PAINT, true, u.car.h);
    for (const t of session.traffic.cars) fleet.add(t.model, t.x, t.z, t.yaw, t.color, t.braking, 1, t.spin, t.phase, 0, 0, t.bruises, 1, t.h);
    for (const u of session.police.units) fleet.add(u.model, u.car.x, u.car.z, u.car.yaw, WHITE, u.car.braking ? 1 : 0, 2, u.spin, u.phase, u.car.pitch, u.car.roll, u.car.bruises, 1, u.car.h);
    fleet.end();
  }

  /** Never drawn into the mirror image: the ground reads that image, and a texture cannot be read while it is drawn to. */
  private get unmirrored() {
    return [this.city.ground, this.marks.mesh];
  }

  render(dt: number) {
    this.drawTraces(dt);
    this.drawSmoke();
    const cam = this.pipeline.camera.position;
    const { reflection } = this.pipeline;
    const v = this.session.player;
    const wetRoad = cityUniforms.uWet.value >= 0.2;
    const water = wetRoad ? null : this.city.nearWater(cam.x, cam.z, 240);
    reflection.idle = !wetRoad && water === null;
    // A wet street mirrors along its own slope; on dry days the only mirror is the water.
    if (wetRoad) reflection.setMirror(this.v.set(v.x, groundAt(v.x, v.z), v.z), groundNormal(v.x, v.z, this.d));
    else if (water !== null) reflection.setMirror(this.v.set(0, water, 0), this.d.set(0, 1, 0));
    this.view.update(this.pipeline.camera, this.pipeline.mirror, this.sun.castShadow ? this.shadow.aim(this.pipeline.camera, groundAt(v.x, v.z), cityUniforms.uSunDir.value, this.q.shadowReach) : null);
    shadowUniforms.uCascadeOn.value = 1;
    this.city.cull(this.view);
    this.drawFleet();
    this.rays.render(this.pipeline.renderer, v, this.sun, this.playerCar.root.visible);
    // On dry days only open water mirrors, and traffic is never close enough to show in it.
    this.pipeline.render(this.scene, dt, cityUniforms.uWet.value < 0.2 ? [...this.unmirrored, this.fleet.group] : this.unmirrored);
  }

  dispose() {
    this.city.dispose();
    this.env.dispose();
    useBounce(null);
    if (this.bounce) disposeBounce(this.bounce);
    this.fleet.dispose();
    this.playerCar.dispose();
    this.rays.dispose();
    this.session.damage.crumple.dispose();
    this.marks.dispose();
    this.particles.dispose();
    this.shards.dispose();
    this.scars.dispose();
    this.breaches.dispose();
    this.scrap.dispose();
    this.smoke.dispose();
    this.tyreSmoke?.dispose();
    this.pipeline.volumetrics.fog = null;
    this.leaves.dispose();
    this.spray.dispose();
    this.sheets.dispose();
    for (const t of this.traces) t.dispose();
    this.ripples?.dispose();
    if (this.flakes) {
      this.flakes.geometry.dispose();
      (this.flakes.material as THREE.Material).dispose();
    }
    this.rain?.geometry.dispose();
    (this.rain?.material as THREE.Material | undefined)?.dispose();
    for (const m of [this.policeCones, this.spotCone]) {
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    this.heliMat.dispose();
    shadowUniforms.uCascadeOn.value = 0;
    this.shadow.map?.depthTexture?.dispose();
    this.shadow.map?.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
  }
}
const WHITE = new THREE.Color(1, 1, 1);
/** Black and white, as rays see a patrol car from afar. */
const POLICE_PAINT = new THREE.Color(0.3, 0.3, 0.32);
const SPOT = new THREE.Color(0.85, 0.93, 1);
