import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityById, QUALITY, type CarConfig, type CityConfig, type ModeId, type QualityId, type TimeId, WEATHER, type WeatherId } from './config';
import { CameraRig } from './engine/cameraRig';
import { cityUniforms, POLICE_LIGHTS } from './engine/cityMaterial';
import { makeRain, Particles, TyreMarks } from './engine/effects';
import { WallScars } from './engine/scars';
import { Splashes, type SplashKind } from './engine/splash';
import { makeSnowfall, overcastGrade, withWeather } from './engine/weather';
import { Shards } from './engine/shards';
import type { Pipeline } from './engine/pipeline';
import { applyTime, EnvironmentMaker, makeSky, TIMES } from './engine/sky';
import { NO_REFLECT } from './engine/reflection';
import { makeConeMesh, setCone } from './engine/volumetrics';
import { Session } from './gameplay/session';
import { makeRng, pick } from './util';
import { getCarModel, getStreetModels, PARTS } from './vehicles/carFormat';
import { Fleet, randomModel } from './vehicles/fleet';
import type { DriveInput } from './vehicles/physics';
import { PlayerCar } from './vehicles/playerCar';
import { Weathering } from './vehicles/weathering';
import { City } from './world/city';
import { puddleAt } from './world/puddles';
import { floorAt } from './world/floor';
import { groundAt, groundNormal } from './world/terrain';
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
  private splashes!: Splashes;
  private flakes: THREE.Points | null = null;
  private weather: WeatherId = 'clear';
  readonly weathering = new Weathering();
  private env: EnvironmentMaker;
  private shadowSize = 0;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  time: TimeId = 'night';

  private constructor(private pipeline: Pipeline, readonly cityConfig: CityConfig, readonly car: CarConfig) {
    this.rig = new CameraRig(pipeline.camera);
    this.env = new EnvironmentMaker(pipeline.renderer);
    this.scene.add(this.sky, this.sun, this.sun.target);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.25;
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
    const g = new Game(pipeline, cityConfig, car);
    progress(0.35, 'Laying the streets');
    await nextFrame();
    g.city = new City(map, cityConfig, q, pipeline.reflection);
    g.scene.add(g.city.group);
    progress(0.7, 'Parking the traffic');
    await nextFrame();
    const [model, street] = await Promise.all([getCarModel(car), getStreetModels()]);
    g.session = new Session(g.city, cityConfig, car, model, mode, q);
    g.fleet = new Fleet(street);
    g.playerCar = new PlayerCar(car, model, color);
    g.marks = new TyreMarks();
    g.particles = new Particles();
    g.shards = new Shards();
    g.scene.add(g.shards.mesh, g.scars.mesh, g.fleet.group, g.playerCar.root, g.marks.mesh, g.particles.points);
    if (WEATHER[weather].rain) {
      g.rain = makeRain(q.rain);
      g.rain.layers.set(NO_REFLECT);
      g.scene.add(g.rain);
    }
    g.particles.points.layers.set(NO_REFLECT);
    const rng = makeRng(314);
    for (const p of g.city.parked) {
      const taxi = rng() < cityConfig.taxiShare * 0.25;
      const r = rng();
      p.model = taxi ? 'taxi' : randomModel(r, true);
      p.color = taxi ? new THREE.Color(cityConfig.taxi) : pick(rng, PARKED_COLORS);
    }
    g.shadowSize = q.shadow;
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
    g.splashes = new Splashes(quality === 'low' ? 160 : 360);
    g.splashes.mesh.layers.set(NO_REFLECT);
    g.scene.add(g.splashes.mesh);
    g.setTime(time);
    pipeline.grade.set(overcastGrade(cityConfig.grade, WEATHER[weather].overcast * 0.7));
    g.rig.snap(g.session.player);
    progress(0.88, 'Switching on the lights');
    await nextFrame();
    g.update(1 / 60, 1 / 60, { steer: 0, throttle: 0, brake: 0, handbrake: false });
    g.render(1 / 60);
    return g;
  }

  setTime(id: TimeId) {
    this.time = id;
    const t = withWeather(TIMES[id], this.weather);
    applyTime(t, cityById(this.cityConfig.id));
    this.scene.environment = this.env.make(t.night, cityUniforms.uLampColor.value);
    this.scene.environmentIntensity = t.ambient;
    this.sun.color.copy(t.sun);
    this.sun.intensity = t.sunPower;
    const casts = this.shadowSize > 0 && t.night < 0.9;
    this.sun.castShadow = casts;
    if (casts && this.sun.shadow.mapSize.x !== this.shadowSize) {
      this.sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.pipeline.setBloom(t.bloom);
    this.pipeline.volumetrics.shaftColor.copy(t.sun).multiplyScalar(t.night > 0.9 ? 0.035 : t.night > 0.2 ? 0.5 : 0.12);
    if (this.rain) this.rain.visible = WEATHER[this.weather].rain > 0;
  }

  setQuality(id: QualityId) {
    this.shadowSize = QUALITY[id].shadow;
    this.setTime(this.time);
  }

  /** `dt` is game time (slowed when busted); `real` is wall-clock time. */
  update(dt: number, real: number, input: DriveInput) {
    const { session, fleet, city, car } = this;
    const v = session.player;
    session.update(dt, input);
    cityUniforms.uTime.value += dt;
    const time = cityUniforms.uTime.value;
    const night = cityUniforms.uNight.value;
    for (const e of session.events)
      if (e.type === 'impact') {
        this.rig.bump(e.strength);
        if (e.strength > 4 && !e.wall) this.particles.sparks(e.x, e.z, e.strength);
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
      }

    this.scatter();
    this.dropStreetFurniture(dt);
    this.playerCar.update(v, dt, night, session.damage, city.world);
    this.weatherCar(dt);
    this.shards.update(dt);
    this.rig.update(dt, real, v, car.body, city.world, session.busted.busted);
    const inside = this.rig.mode !== 0 && !session.busted.busted;
    this.playerCar.root.visible = !inside;
    const cam = this.pipeline.camera;
    city.update(cam.position, session.time);

    fleet.begin();
    if (!inside) fleet.addShadow(v.x, v.z, v.yaw, car.body.length, car.body.width);
    city.parked.forEach((p) => {
      if (p.gone) return;
      const dx = p.x - cam.position.x, dz = p.z - cam.position.z;
      const d = Math.hypot(dx, dz);
      // Far cars grow into place, so that none pops up.
      if (d < 150) fleet.add(p.model!, p.x, p.z, p.yaw, p.color!, 0, 0, 0, 0, 0, 0, undefined, Math.min(1, (150 - d) / 20));
    });
    for (const t of session.traffic.cars) fleet.add(t.model, t.x, t.z, t.yaw, t.color, t.braking, 1, t.spin, t.phase, 0, 0, t.bruises);
    for (const u of session.police.units) fleet.add(u.model, u.car.x, u.car.z, u.car.yaw, WHITE, u.car.braking ? 1 : 0, 2, u.spin, u.phase, u.car.pitch, u.car.roll, u.car.bruises);
    fleet.end();

    this.updatePoliceLights(time);
    this.updateHelicopter(dt);
    const track = car.body.width * 0.42, rear = car.body.wheelbase / 2;
    this.marks.update(v, track, rear, WEATHER[this.weather].snow);
    const h = this.pipeline.renderer.domElement.height;
    this.particles.update(dt, v, track, rear + 0.2, Math.max(cityUniforms.uWet.value, cityUniforms.uSnow.value), h / (2 * Math.tan((cam.fov * Math.PI) / 360)));

    // The sun follows the car; snapping to texels keeps shadow edges still.
    const range = 95;
    const texel = (range * 2) / Math.max(1, this.shadowSize);
    // The steps run along the shadow map's own axes, as seen from the sun.
    const sunDir = cityUniforms.uSunDir.value;
    const right = this.v.set(0, 1, 0).cross(sunDir).normalize();
    const up = this.d.crossVectors(sunDir, right);
    const at = this.sun.target.position.set(v.x + Math.sin(v.yaw) * 45, groundAt(v.x, v.z), v.z + Math.cos(v.yaw) * 45);
    const [r, u] = [at.dot(right), at.dot(up)];
    at.addScaledVector(right, Math.round(r / texel) * texel - r).addScaledVector(up, Math.round(u / texel) * texel - u);
    this.sun.position.copy(at).addScaledVector(sunDir, 420);
    const sc = this.sun.shadow.camera;
    if (sc.right !== range) {
      sc.left = sc.bottom = -range;
      sc.right = sc.top = range;
      sc.near = 10;
      sc.far = 800;
      sc.updateProjectionMatrix();
    }
  }

  /** Throw up whatever the wheels run through, and let it settle on the car. */
  private weatherCar(dt: number) {
    const { city, splashes, weathering } = this;
    const v = this.session.player;
    const w = WEATHER[this.weather];
    const noise = cityUniforms.uNoise.value as THREE.DataTexture;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const track = v.hw * 0.86, axle = this.car.body.wheelbase / 2;
    const pace = Math.min(v.speed, 45);
    if ((this.sinceLook += dt) > 0.25) {
      this.sinceLook = 0;
      this.offroad = city.offroad(v.x, v.z);
    }
    let soak = 0;
    const throwUp = (kind: SplashKind, perSecond: number, k: number, x: number, z: number, side: number, out: number, up: number, keep: number, size: number, life: number) => {
      this.owed[k] = Math.min(8, this.owed[k] + perSecond * dt);
      for (; this.owed[k] >= 1; this.owed[k]--) {
        const a = 0.6 + Math.random() * 0.8, b = 0.5 + Math.random();
        splashes.add(kind, x, 0.08 + floorAt(x, z), z, v.vx * keep + c * side * out * a, up * b, v.vz * keep - s * side * out * a, size * (0.6 + 0.8 * Math.random()), life * (0.7 + 0.6 * Math.random()));
      }
    };
    for (let k = 0; k < 4; k++) {
      // +1 is the car's left.
      const side = k % 2 ? -1 : 1, f = k < 2 ? axle : -axle;
      const x = v.x + s * f + c * side * track, z = v.z + c * f - s * side * track;
      const depth = w.rain && pace > 2.5 && !this.offroad ? puddleAt(noise, x, z, -city.map.graph.clearance(x, z, 8), groundNormal(x, z, this.d).y) : 0;
      if (depth > 0.05) {
        // Front wheels part the water into a sheet; the rear ones run through what is left.
        const lead = k < 2 ? 1 : 0.45;
        const wave = depth * lead * Math.min(1, pace / 16);
        if (depth > this.wasDeep[k] + 0.25) this.owed[k] += 7 * wave;
        throwUp('water', (10 + pace * 2.6) * wave, k, x, z, side, 1.2 + pace * 0.24, 1.3 + pace * 0.13, 0.42, 0.5 + pace * 0.022, 0.75);
        soak = Math.max(soak, wave);
      } else if (this.offroad && pace > 3) throwUp(w.snow ? 'snow' : 'mud', (k < 2 ? 3 : 9) * Math.min(1.5, pace / 14) * (1 + v.skid), k, x, z, side, 0.9, 1.6 + pace * 0.07, 0.35, 0.28, 0.6);
      else if (w.snow && pace > 3) throwUp('snow', (k < 2 ? 5 : 11) * Math.min(1.4, pace / 18) * (1 + v.skid * 2), k, x, z, side, 0.8 + v.skid * 2, 0.9 + pace * 0.05, 0.5, 0.5, 0.75);
      else if (w.rain && k > 1 && pace > 6) throwUp('water', pace * 0.4, k, x, z, side, 0.5, 1 + pace * 0.05, 0.55, 0.4, 0.5);
      this.wasDeep[k] = depth;
    }
    // Broken hydrants.
    this.jets = this.jets.filter((j) => {
      j.left -= dt;
      const power = Math.min(1, j.left / 6);
      for (j.owed += 60 * dt; j.owed >= 1; j.owed--) splashes.add('water', j.x, j.y + 0.2, j.z, (Math.random() - 0.5) * 2.2, (12 + Math.random() * 5) * power, (Math.random() - 0.5) * 2.2, 0.8, 1.7);
      if (Math.hypot(j.x - v.x, j.z - v.z) < 3.5) soak = Math.max(soak, 0.8);
      return j.left > 0;
    });
    splashes.update();
    weathering.update(dt, { rain: w.rain, snow: w.snow, road: w.rain ? 1 : w.snow ? 0.8 : 0, speed: v.speed, offroad: this.offroad, splash: soak });
    this.playerCar.setGrime(weathering, v.speed);
    if (this.flakes) {
      const cam = this.pipeline.camera;
      (this.flakes.material as THREE.ShaderMaterial).uniforms.uScale.value = this.pipeline.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    }
  }
  private owed = [0, 0, 0, 0];
  private wasDeep = [0, 0, 0, 0];
  private sinceLook = 1;
  private offroad = false;
  private jets: { x: number; y: number; z: number; left: number; owed: number }[] = [];

  private dropStreetFurniture(dt: number) {
    const { city, shards } = this;
    for (const s of city.breakThings(dt)) {
      if (s.kind === 'tree') shards.burst(s.x, s.item.y + 3.6, s.z, s.vx * 0.2, s.vz * 0.2, 45, 'leaf');
      else if (s.kind === 'hydrant') this.jets.push({ x: s.x, y: floorAt(s.x, s.z), z: s.z, left: 45, owed: 0 });
      else if (s.kind === 'lamp' || s.kind === 'signal') {
        this.particles.sparks(s.x, s.z, 10);
        shards.burst(s.x, s.item.y + 0.6, s.z, s.vx * 0.5, s.vz * 0.5, 8, 'plastic');
      }
    }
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
      if (e.type === 'wheel') continue;
      const at = e.type === 'glass' ? e.at : damage.model.parts[PARTS.indexOf(e.id)].center;
      const x = v.x + at.x * c + at.z * s, z = v.z - at.x * s + at.z * c;
      const y = groundAt(x, z) + at.y;
      if (e.type === 'panel') this.shards.burst(x, y, z, v.vx, v.vz, 9, 'paint', this.playerCar.uniforms.uPaint.value);
      else if (e.id === 'windshield') this.shards.burst(x, y, z, v.vx, v.vz, 8, 'glass');
      else this.shards.burst(x, y, z, v.vx, v.vz, e.id.startsWith('tail') ? 10 : e.id.startsWith('head') ? 12 : 34, e.id.startsWith('tail') ? 'red' : 'glass');
    }
    damage.events.length = 0;
  }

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
      slot.set(e.u.car.x, groundAt(e.u.car.x, e.u.car.z) + 1.9, e.u.car.z, 1.9 * quick * (0.35 + 0.65 * cityUniforms.uNight.value));
      cityUniforms.uPoliceColor.value[i].copy(t < 0.5 ? RED : BLUE);
    }
    for (const { u, d } of near.slice(0, 10)) {
      if (d > 160) break;
      const a = time * 7.5 + u.phase * 6.28;
      const y = groundAt(u.car.x, u.car.z) + (u.suv ? 1.95 : 1.62);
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

  render(dt: number) {
    const cam = this.pipeline.camera.position;
    const { reflection } = this.pipeline;
    const v = this.session.player;
    const wetRoad = cityUniforms.uWet.value >= 0.2;
    const water = wetRoad ? null : this.city.nearWater(cam.x, cam.z, 240);
    reflection.idle = !wetRoad && water === null;
    // A wet street mirrors along its own slope; on dry days the only mirror is the water.
    if (wetRoad) reflection.setMirror(this.v.set(v.x, groundAt(v.x, v.z), v.z), groundNormal(v.x, v.z, this.d));
    else if (water !== null) reflection.setMirror(this.v.set(0, water, 0), this.d.set(0, 1, 0));
    // On dry days only open water mirrors, and traffic is never close enough to show in it.
    const unseen = [this.city.ground, this.marks.mesh];
    this.pipeline.render(this.scene, dt, cityUniforms.uWet.value < 0.2 ? [...unseen, this.fleet.group] : unseen);
  }

  dispose() {
    this.city.dispose();
    this.env.dispose();
    this.fleet.dispose();
    this.playerCar.dispose();
    this.marks.dispose();
    this.particles.dispose();
    this.shards.dispose();
    this.scars.dispose();
    this.splashes.dispose();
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
    this.sun.shadow.map?.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const SPOT = new THREE.Color(0.85, 0.93, 1);
