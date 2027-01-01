import * as THREE from 'three';
import { cityById, QUALITY, type CarConfig, type CityConfig, type ModeId, type QualityConfig, type QualityId, type TimeId, WEATHER, type WeatherId } from '../config';
import { CameraRig } from '../engine/cameraRig';
import { View } from '../engine/cull';
import { BounceField } from '../engine/bounceField';
import { type BounceLight, disposeBounce, loadBounce, useBounce } from '../engine/bounce';
import { cityUniforms } from '../engine/cityMaterial';
import { Empties, splitMaterials } from '../engine/twins';
import { warmUp } from '../engine/warm';
import { makeRain } from '../engine/effects';
import { ShaderSet } from '../engine/shaderSet';
import { traceUniforms } from '../engine/traces';
import { makeSnowfall, overcastGrade, withWeather } from '../engine/weather';
import type { Pipeline } from '../engine/pipeline';
import { applyTime, EnvironmentMaker, makeSky, TIMES } from '../engine/sky';
import { CarRays } from '../engine/rays';
import { beginFrame } from '../engine/frameWork';
import { NO_REFLECT } from '../engine/reflection';
import { drivingFocus, Track } from '../engine/lens';
import { type Hero, shadowUniforms, SunShadow } from '../engine/sunShadow';
import { Session, startOn } from '../gameplay/session';
import { clamp01, damp, makeRng, pick, span, span3 } from '../util';
import { getCarModel, getStreetModels } from '../vehicles/carFormat';
import type { DriveInput } from '../vehicles/physics';
import { MODEL_BODY, randomModel } from '../vehicles/fleet';
import { PlayerCar } from '../vehicles/playerCar';
import { City } from '../world/city';
import { groundAt, groundNormal, groundPose, lightDeck, standAt } from '../world/terrain';
import type { CityMap } from '../world/osmLoader';
import { CarFx } from './carFx';
import { Effects } from './effects';
import { FleetView } from './fleetView';
import type { Stage } from './stage';
import { StreetFx } from './streetFx';

const PARKED_COLORS = ['#c9ccd0', '#8a9097', '#16181c', '#e9eaea', '#5b1a1c', '#1d3557', '#3f4a42', '#6e5f50'].map((c) => new THREE.Color(c));

/** Metres up to which houses show in a wet street. */
const MIRROR_REACH = 300;

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

/** The city scene for one run: connects the simulation with everything that is drawn. */
export class Game implements Stage {
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  city!: City;
  session!: Session;
  playerCar!: PlayerCar;
  rays!: CarRays;
  private rain: THREE.LineSegments | null = null;
  private sky = makeSky();
  readonly sun = new THREE.DirectionalLight();
  readonly effects = new Effects();
  private cars: FleetView;
  private streetFx: StreetFx;
  private carFx: CarFx;
  readonly shaders = new ShaderSet();
  private flakes: THREE.Points | null = null;
  weather: WeatherId = 'clear';
  private env: EnvironmentMaker;
  private bounce: BounceLight | null = null;
  private hero: Hero = { meshes: [], at: new THREE.Vector3(), radius: 0, scattered: false };
  private shadow: SunShadow;
  q: QualityConfig;
  readonly view = new View();
  /** The player's car, followed for motion blur, and 0..1 how much the camera is at rest. */
  private carTrack = new Track();
  private still = 0;
  private copies: Empties | null = null;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  time: TimeId = 'night';

  private constructor(readonly pipeline: Pipeline, readonly cityConfig: CityConfig, readonly car: CarConfig, q: QualityConfig) {
    this.q = q;
    this.rig = new CameraRig(pipeline.camera);
    this.env = new EnvironmentMaker(pipeline.renderer);
    this.scene.add(this.sky, this.sun, this.sun.target);
    // Once per frame is enough, not once for each of its pictures.
    this.scene.matrixWorldAutoUpdate = false;
    this.shadow = new SunShadow(pipeline.renderer, this.hero);
    // It has everything the renderer asks for; only the declared type is narrower.
    this.sun.shadow = this.shadow as unknown as THREE.DirectionalLightShadow;
    this.cars = new FleetView(this);
    this.carFx = new CarFx(this);
    this.streetFx = new StreetFx(this, (x, z) => this.carFx.burstPipe(x, z));
    this.scene.add(this.cars.heli);
  }

  static async create(pipeline: Pipeline, map: CityMap, cityConfig: CityConfig, car: CarConfig, color: string, mode: ModeId, time: TimeId, weather: WeatherId, quality: QualityId, progress: (f: number, label: string) => void): Promise<Game> {
    const q = QUALITY[quality];
    const g = new Game(pipeline, cityConfig, car, q);
    progress(0.35, 'Laying the streets');
    await nextFrame();
    g.city = new City(map, cityConfig, q, pipeline.reflection, pipeline.renderer);
    g.scene.add(g.city.group);
    g.effects.open(g.city);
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
    g.cars.fill(street);
    g.playerCar = new PlayerCar(car, model, color);
    g.playerCar.setRays(q.rays);
    g.rays = new CarRays(cityConfig.litWindows, pipeline.hdr);
    g.city.watch(g.rays);
    g.rays.setSize(q.panorama);
    g.rays.fill(pipeline.renderer, g.session.player.x, g.session.player.z);
    g.hero.meshes = g.playerCar.casters;
    g.hero.radius = span3(car.body.length, car.body.width, car.body.height) / 2 + 0.4;
    g.effects.fill(g.city.loose);
    g.scene.add(...g.effects.objects, g.fleet.group, g.playerCar.root);
    if (WEATHER[weather].rain) {
      g.rain = makeRain(q.rain);
      g.rain.layers.set(NO_REFLECT);
      g.scene.add(g.rain);
    }
    pipeline.camera.far = q.viewDistance + 400;
    pipeline.volumetrics.lights.add(g.city.coneMesh, g.playerCar.beams, g.cars.policeCones, g.cars.spotCone);
    g.weather = weather;
    g.session.grip = WEATHER[weather].grip;
    g.carFx.weathering.settle(WEATHER[weather].rain, WEATHER[weather].snow);
    if (WEATHER[weather].snow) {
      g.flakes = makeSnowfall(Math.max(700, q.rain * 4));
      g.flakes.layers.set(NO_REFLECT);
      g.scene.add(g.flakes);
    }
    g.carFx.fill();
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
    g.carFx.useSmoke(quality);
    g.city.breakables.prepare();
    g.effects.scrap.prepare();
    g.carFx.prepare();
    for (const t of [pipeline.volumetrics, pipeline.lens]) t.prepare(pipeline.renderer);
    g.scene.add(g.shaders.group);
    splitMaterials([g.scene]);
    g.copies = new Empties(g.scene);
    g.warm();
    g.shaders.group.removeFromParent();
    g.render(0);
    return g;
  }

  /** Draw everything once, seen or not, so that no shader has to be built while driving. */
  private warm() {
    const { pipeline, scene, shadow } = this;
    // At night there are no shadows, but day may come.
    const resting = !shadow.autoUpdate;
    shadow.autoUpdate = true;
    if (resting) shadow.aim(pipeline.camera, this.session.player.h, cityUniforms.uSunDir.value, this.q.shadowReach || 1);
    // The mirror and the shadow map have shaders of their own, which they only get right in their second picture.
    warmUp([scene, pipeline.volumetrics.lights], () => {
      for (let i = 0; i < 2; i++) pipeline.render(scene, 0, [this.city.ground, this.effects.marks.mesh]);
    });
    if (!resting) return;
    shadow.autoUpdate = false;
    shadow.invalidate();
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
    // At night the map is left alone but stays in the shaders, which would all have to be built anew without it.
    this.sun.castShadow = q.shadow > 0;
    shadow.autoUpdate = casts;
    if (q.shadow && (shadow.mapSize.x !== q.shadow || shadow.cascades !== q.cascades)) {
      shadow.divide(q.cascades);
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
    this.carFx.useSmoke(id);
  }

  /** Called with the frame rate every two seconds. */
  easeSmoke(fps: number) {
    this.carFx.easeSmoke(fps);
  }

  /** `dt` is game time (slowed when busted); `real` is wall-clock time. */
  update(dt: number, real: number, input: DriveInput) {
    beginFrame();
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
        this.carFx.impact(e);
        this.streetFx.impact(e);
      } else if (e.type === 'breach') this.streetFx.crumbleWall(e.hole, e.speed);

    this.carFx.scatter();
    this.streetFx.update(dt);
    this.playerCar.update(v, dt, night, session.damage, city.loose);
    this.hero.at.copy(this.playerCar.root.position).y += car.body.height / 2;
    this.hero.scattered = session.damage.panels.some((p) => p.state === 'gone');
    this.carFx.weatherCar(dt);
    this.scaleFlakes();
    this.effects.shards.update(dt);
    this.effects.breaches.update(city.world.holes);
    this.carFx.failures(dt);
    this.rig.update(dt, real, v, car.body, city.world, session.busted.busted);
    const inside = this.rig.mode !== 0 && !session.busted.busted;
    this.playerCar.root.visible = !inside;
    const cam = this.pipeline.camera;
    this.focus(real);
    city.update(cam.position, session.time);

    this.cars.update(dt, time);
    this.carFx.trail(dt);

    this.sun.position.copy(this.sun.target.position).addScaledVector(cityUniforms.uSunDir.value, 420);
  }

  /** The other cars. */
  get fleet() {
    return this.cars.fleet;
  }

  private scaleFlakes() {
    if (!this.flakes) return;
    const { camera, renderer } = this.pipeline;
    (this.flakes.material as THREE.ShaderMaterial).uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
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
    const { near } = this;
    let n = 0;
    const consider = (c: Game['near'][number]['c'], id: keyof typeof MODEL_BODY, lift: number) => {
      const d = span(c.x - cam.x, c.z - cam.z);
      if (d >= 120 || Math.abs(c.vx) + Math.abs(c.vz) + Math.abs(c.yawRate) <= 0.1) return;
      const e = (near[n++] ??= { c, id, lift, d });
      e.c = c;
      e.id = id;
      e.lift = lift;
      e.d = d;
    };
    for (const c of session.traffic.cars) consider(c, c.model, 0);
    for (const u of session.police.units) consider(u.car, u.model, 0.3);
    near.length = n;
    near.sort((a, b) => a.d - b.d);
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
  /** Moving cars around the camera, closest first. Kept from picture to picture. */
  private near: { c: { x: number; z: number; yaw: number; vx: number; vz: number; yawRate: number }; id: keyof typeof MODEL_BODY; lift: number; d: number }[] = [];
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

  /** Not drawn into the mirror image. The ground never is: it reads that image, and a texture cannot be read while it is drawn to. */
  private hidden: THREE.Object3D[] = [];

  render(dt: number) {
    this.carFx.drawTraces(dt);
    this.carFx.drawSmoke();
    const cam = this.pipeline.camera.position;
    const { reflection } = this.pipeline;
    const v = this.session.player;
    const wetRoad = cityUniforms.uWet.value >= 0.2;
    const water = wetRoad ? null : this.city.nearWater(cam.x, cam.z, 240);
    reflection.idle = !wetRoad && water === null;
    // A wet street mirrors along its own slope; on dry days the only mirror is the water.
    if (wetRoad) reflection.setMirror(this.v.set(v.x, groundAt(v.x, v.z), v.z), groundNormal(v.x, v.z, this.d));
    else if (water !== null) reflection.setMirror(this.v.set(0, water, 0), this.d.set(0, 1, 0));
    this.view.update(this.pipeline.camera, this.pipeline.mirror, this.shadow.autoUpdate ? this.shadow.aim(this.pipeline.camera, groundAt(v.x, v.z), cityUniforms.uSunDir.value, this.q.shadowReach) : null);
    shadowUniforms.uCascadeOn.value = 1;
    if (!this.shadow.autoUpdate) shadowUniforms.uShadowFade.value.set(-2, -1);
    this.city.cull(this.view);
    this.cars.draw();
    this.rays.render(this.pipeline.renderer, v, this.sun, this.playerCar.root.visible);
    const { hidden } = this;
    hidden.length = 0;
    hidden.push(this.city.ground, this.effects.marks.mesh);
    // On dry days only open water mirrors, and traffic is never close enough to show in it. A wet street smears what is
    // far away beyond recognition, but water shows the houses on the other shore.
    if (wetRoad) for (const o of this.city.housesBeyond(cam, MIRROR_REACH)) hidden.push(o);
    else hidden.push(this.fleet.group);
    this.copies?.hide();
    this.scene.updateMatrixWorld();
    this.pipeline.render(this.scene, dt, hidden);
    // What can wait gets what is left of this frame.
    if (this.bounce instanceof BounceField) this.bounce.follow(this.pipeline.renderer, cam.x, cam.z, dt);
    this.city.build();
  }

  dispose() {
    this.city.dispose();
    this.env.dispose();
    useBounce(null);
    if (this.bounce) disposeBounce(this.bounce);
    this.cars.dispose();
    this.playerCar.dispose();
    this.rays.dispose();
    this.session.damage.crumple.dispose();
    this.effects.dispose();
    this.carFx.dispose();
    if (this.flakes) {
      this.flakes.geometry.dispose();
      (this.flakes.material as THREE.Material).dispose();
    }
    this.rain?.geometry.dispose();
    (this.rain?.material as THREE.Material | undefined)?.dispose();
    shadowUniforms.uCascadeOn.value = 0;
    this.shadow.map?.depthTexture?.dispose();
    this.shadow.map?.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
  }
}
