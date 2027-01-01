import * as THREE from 'three';
import type { CarConfig, QualityId } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import { setRaySteps } from '../engine/rays';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import { groundPose } from '../world/terrain';
import { hullPoints, type LooseThings, RigidBody } from '../world/loose';
import { CAR_SHAPES, type CarModel, type CarShape, PARTS, ZONES } from './carFormat';
import { carUniforms, makeCarDepth, makeCarMaterial, makeGlassMaterial } from './carMaterial';
import { type CarDamage, softness } from './damage';
import type { FittedCar } from '../mechanics/fitting';
import type { Slot } from '../mechanics/parts';
import { UnderSkin } from '../mechanics/underSkin';
import type { Vehicle } from './physics';
import type { Weathering } from './weathering';

/**
 * The hero car: clearcoat paint, a real cabin behind the glass, wheels that spin and steer, and panels
 * that bend, swing open and tear off. The body, the glass, the wheels and the calipers are one draw each.
 */
export class PlayerCar {
  readonly root = new THREE.Group();
  /** The parts that throw a shadow. */
  readonly casters: THREE.Object3D[] = [];
  /** Body parts that pitch and roll on the suspension. */
  readonly body = new THREE.Group();
  readonly beams = makeConeMesh(2, 0.05);
  readonly uniforms = carUniforms();
  private paint: THREE.MeshPhysicalMaterial;
  private glass: THREE.MeshPhysicalMaterial;
  private wheels: THREE.InstancedMesh;
  private calipers: THREE.InstancedMesh;
  private spin = 0;
  private steer = 0;
  private trash: { dispose(): void }[] = [];
  private shell: THREE.Mesh[] = [];
  private readonly shapes: Record<CarShape, THREE.BufferGeometry>;
  private version = 0;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private lastF = 0;
  /** Engine, axles and springs. Null for a car whose mechanics nobody has asked for. */
  private insides: UnderSkin | null = null;
  private seenThrough = false;
  /** Pose of every wheel without its spin. */
  private readonly hubs = [0, 1, 2, 3].map(() => new THREE.Matrix4());

  constructor(readonly config: CarConfig | FittedCar, readonly model: CarModel, color: string) {
    const u = this.uniforms;
    u.uToWorld.value = this.body.matrixWorld;
    u.uHubs.value.set(model.hubs[0].y, model.hubs[0].z, model.hubs[2].z, config.body.wheelRadius);
    this.paint = makeCarMaterial(u, model.skin);
    const glass = this.glass = makeGlassMaterial(u, !!model.skin);
    const depth = makeCarDepth(u);
    this.setColor(color);
    // Shapes of its own over the shared corners, so that this car can be lighter than the one in the garage.
    const own = this.shapes = Object.fromEntries(CAR_SHAPES.map((k) => [k, shared(model[k])])) as Record<CarShape, THREE.BufferGeometry>;
    [own.body, own.glass].forEach((geo, i) => {
      const mesh = new THREE.Mesh(geo, i ? glass : this.paint);
      if (!i) this.casters.push(mesh);
      mesh.castShadow = i === 0;
      mesh.receiveShadow = i === 0;
      mesh.customDepthMaterial = depth;
      // Torn-off panels are drawn by the same mesh, far outside its own box.
      mesh.frustumCulled = false;
      mesh.renderOrder = i;
      this.body.add(mesh);
      this.shell.push(mesh);
    });
    const spinning = (src: THREE.BufferGeometry) => {
      const im = new THREE.InstancedMesh(src, this.paint, 4);
      im.frustumCulled = false;
      im.customDepthMaterial = depth;
      this.root.add(im);
      this.trash.push(im);
      return im;
    };
    this.wheels = spinning(own.wheel);
    this.wheels.castShadow = this.wheels.receiveShadow = true;
    this.casters.push(this.wheels);
    this.calipers = spinning(own.caliper);
    this.root.add(this.body);
    this.trash.push(this.paint, glass, depth, this.beams, this.beams.geometry, this.beams.material as THREE.Material);
    if ('mech' in config) this.fitInsides(config);
    this.pose(0, 0, 0, 0, 0);
  }

  /** Give the car the mechanical parts of `car`, or swap them. */
  fitInsides(car: FittedCar) {
    if (this.insides) this.insides.fit(car);
    else {
      this.insides = new UnderSkin(this.model, this.config.body.length / 2, this.uniforms, car);
      this.body.add(this.insides.mesh);
      this.trash.push(this.insides);
    }
  }

  /**
   * In the garage: look through the bodywork at the parts of `car`, pulled apart by `explode` (0..1), with one kind of part pointed out.
   * Null puts the bodywork back.
   */
  xray(car: FittedCar | null, explode = 0, lit: Slot | null = null) {
    if (car) this.fitInsides(car);
    const { insides } = this;
    if (!insides) return;
    insides.explode = explode;
    insides.lit = lit;
    if (this.seenThrough === !!car) return;
    this.seenThrough = !!car;
    for (const m of this.shell) m.visible = !car;
    insides.xray(!!car, this.body);
  }

  /** Keep the parts in the garage turning. Call it on every frame while the car is looked through. */
  idle(dt: number) {
    if (!this.insides || !this.seenThrough) return;
    this.body.updateMatrix();
    this.insides.pose(this.body.matrix, this.hubs, 110, 1.2, dt);
  }

  /** Draw fewer triangles on the lower graphics settings. Dents carry over, because the corners stay the same. */
  setDetail(quality: QualityId) {
    const list = quality === 'high' ? undefined : this.model.lighter?.[quality];
    for (const k of CAR_SHAPES) this.shapes[k].setIndex(list?.[k] ?? this.model[k].index);
    if ('mech' in this.config) this.insides?.fit(this.config as FittedCar, { low: 0.5, medium: 0.75, high: 1 }[quality]);
  }

  /** Steps of the rays that show the street in paint and glass. */
  setRays(steps: number) {
    for (const m of [this.paint, this.glass]) setRaySteps(m, steps);
  }

  setColor(c: string) {
    this.uniforms.uPaint.value.set(c);
    // Seat inserts pick up a deep shade of the paint; on grey cars they turn tan.
    const a = this.uniforms.uAccent.value.set(c);
    const hsl = a.getHSL({ h: 0, s: 0, l: 0 });
    if (hsl.s < 0.25) a.set('#5a3a22');
    else a.setHSL(hsl.h, hsl.s * 0.85, Math.min(0.2, hsl.l * 0.55));
  }

  /** Suspension pose: wheel spin and steer angles in radians, body pitch, roll and heave. */
  pose(spin: number, steer: number, pitch: number, roll: number, heave: number, damage?: CarDamage) {
    this.body.rotation.set(pitch, 0, roll);
    this.body.position.y = heave;
    this.model.hubs.forEach((h, i) => {
      const side = i % 2 ? Math.PI : 0;
      const hurt = damage?.wheels[i];
      if (hurt && damage) {
        // The hub goes where the metal around it went, and the wheel folds under the arch when its arm breaks.
        damage.crumple.moved(h, this.v);
        this.v.y = h.y - softness(hurt) * 0.035 + this.travel[i];
        if (hurt.broken) this.v.x -= Math.sign(h.x) * 0.06;
      } else this.v.copy(h);
      const lock = damage && i < 2 && damage.wheels[i].broken ? 0.3 : 1;
      // Lean and steer, then flip the right-hand wheels so the rim faces out, then spin about the axle.
      this.q.setFromEuler(this.e.set(0, (i < 2 ? -steer * lock : 0) - (hurt?.toe ?? 0), hurt?.camber ?? 0, 'YZX'));
      this.m.compose(this.v, this.q, ONE);
      this.hubs[i].copy(this.m);
      this.m.scale(hurt?.gone ? ZERO : this.model.wheelScale?.[i] ?? ONE);
      this.m.multiply(this.m2.makeRotationY(side));
      this.calipers.setMatrixAt(i, this.m);
      this.wheels.setMatrixAt(i, this.m.multiply(this.m2.makeRotationX((side ? -spin : spin) * (hurt?.broken ? 0 : 1))));
    });
    this.wheels.instanceMatrix.needsUpdate = this.calipers.instanceMatrix.needsUpdate = true;
  }

  /** Follow the physics body and drive the lights. */
  update(v: Vehicle, dt: number, night: number, damage: CarDamage, loose?: LooseThings) {
    const { wheelbase, width } = this.config.body;
    this.root.position.set(v.x, groundPose(v.x, v.z, v.yaw, wheelbase / 2, width / 2, this.root.quaternion, v.h) - v.ground.sink, v.z);
    this.settle(v, dt);
    this.spin += (v.forwardSpeed / this.config.body.wheelRadius) * dt * (v.handbrake ? 0.15 : 1);
    this.steer += (v.steerAngle - this.steer) * Math.min(1, dt * 18);
    // Every corner stands as high as what is left under it.
    const [fl, fr, rl, rr] = [0, 1, 2, 3].map((i) => (v.free ? 0 : damage.sunk(i)));
    this.sag[0] += ((fl + fr - rl - rr) / 2 / wheelbase - this.sag[0]) * Math.min(1, dt * 14);
    this.sag[1] += ((fr + rr - fl - rl) / 2 / (width * 0.8) - this.sag[1]) * Math.min(1, dt * 14);
    this.sag[2] += ((fl + fr + rl + rr) / 4 - this.sag[2]) * Math.min(1, dt * 14);
    [0, 1, 2, 3].forEach((i) => (this.travel[i] = v.free ? v.free.travel[i] + damage.sunk(i) : this.travel[i] * Math.exp(-dt * 14)));
    this.pose(this.spin, this.steer, v.pitch + this.sag[0], v.roll + this.sag[1], v.heave - this.sag[2], damage);
    this.root.updateMatrixWorld();
    this.applyDamage(v, dt, damage, loose);
    if (this.insides) {
      const bared = (this.insides.mesh.visible = UnderSkin.bared(damage, !!v.free && this.d.set(0, 1, 0).applyQuaternion(v.free.quaternion).y < 0.5));
      if (bared) this.insides.pose(this.body.matrix, this.hubs, damage.engine > 0 ? v.rpm : 0, v.forwardSpeed / this.config.body.wheelRadius, dt, damage);
    }

    this.paint.envMapIntensity = 1.25 + night * 1.6;
    const lit = [damage.zones[ZONES.indexOf('headL')] < 0.5, damage.zones[ZONES.indexOf('headR')] < 0.5];
    const lights = night > 0.2 && damage.battery > 0 ? 1 : 0;
    this.setLights(lights, v.braking && damage.battery > 0);
    const working = Number(lit[0]) + Number(lit[1]);
    cityUniforms.uHeadPower.value = lights * (0.5 + 0.5 * night) * [0, 0.55, 1][working] * (1 - 0.5 * cityUniforms.uSnow.value); // white ground throws back far more light
    const dir = cityUniforms.uHeadDir.value.set(0, -0.045, 1).normalize().applyQuaternion(this.root.quaternion);
    const lamps = this.model.headlights.filter((_, i) => lit[i]);
    this.v.set(0, 0, 0);
    for (const l of lamps) this.v.addScaledVector(l, 1 / lamps.length);
    cityUniforms.uHeadPos.value.copy(this.v).applyMatrix4(this.root.matrixWorld);
    this.beams.count = lights ? lamps.length : 0;
    if (this.beams.count) {
      lamps.forEach((p, i) => setCone(this.beams, i, this.v.copy(p).applyMatrix4(this.root.matrixWorld), this.d.copy(dir), 17, 3.4, WARM, 0.32 * night));
      this.beams.instanceMatrix.needsUpdate = true;
      this.beams.instanceColor!.needsUpdate = true;
    }
  }

  private readonly sag = [0, 0, 0];
  private readonly travel = [0, 0, 0, 0];
  /** What is left of the pose of a crash after it is over: the car sinks back onto its wheels. */
  private readonly rest = { on: false, position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

  /** While a crash throws the car about, it is drawn where the crash has put it. */
  private settle(v: Vehicle, dt: number) {
    const { root, rest } = this;
    if (v.free) {
      rest.position.copy(v.free.position).sub(root.position);
      rest.quaternion.copy(root.quaternion).invert().multiply(v.free.quaternion);
      rest.on = true;
    } else if (rest.on) {
      const keep = Math.exp(-dt * 7);
      // Put back on the road somewhere else, there is nothing to sink back from.
      if (rest.position.lengthSq() > 1) rest.quaternion.identity();
      rest.position.multiplyScalar(rest.position.lengthSq() > 1 ? 0 : keep);
      rest.quaternion.slerp(UPRIGHT, 1 - keep);
      rest.on = rest.position.lengthSq() > 1e-7 || Math.abs(rest.quaternion.w) < 0.999999;
    } else return;
    root.position.add(rest.position);
    root.quaternion.multiply(rest.quaternion);
  }


  private applyDamage(v: Vehicle, dt: number, damage: CarDamage, loose?: LooseThings) {
    const { uniforms: u, model } = this;
    if (this.version !== damage.version) {
      this.version = damage.version;
      for (const b of this.lost) loose?.remove(b);
      this.lost.length = 0;
    }
    const along = dt > 0 ? clampAcc((v.forwardSpeed - this.lastF) / dt) : 0;
    this.lastF = v.forwardSpeed;
    // Turning left (positive yaw rate) throws things to the right.
    damage.update(dt, Math.max(0, v.forwardSpeed), along, clampAcc(v.yawRate * v.forwardSpeed));
    const { crumple } = damage;
    crumple.upload();
    u.uCrumple.value = crumple.texture;
    u.uTorn.value = crumple.torn;
    u.uCrumpleLo.value = crumple.lo;
    u.uCrumpleSpan.value = crumple.span;
    u.uSlot.value = crumple.slots;
    u.uHurt.value = crumple.touched ? 1 : 0;
    u.uZone.value.set(damage.zones);
    damage.cracks.forEach((c, i) => u.uCrack.value[i].copy(c));

    const missing = damage.panels.reduce((n, p) => n + (p.state === 'gone' ? 1 : p.state === 'loose' ? 0.6 : 0), 0);
    u.uOpen.value = Math.min(1, missing);
    const inv = this.m2.copy(this.body.matrixWorld).invert();
    damage.panels.forEach((p, i) => {
      const out = u.uPart.value[i];
      if (p.state === 'fixed') out.identity();
      else if (p.state === 'loose') {
        crumple.moved(p.pivot, this.v);
        out.makeTranslation(this.v.x, this.v.y, this.v.z).multiply(this.m.makeRotationAxis(p.axis, p.angle)).multiply(this.m.makeTranslation(-this.v.x, -this.v.y, -this.v.z));
      } else {
        // Without the simulation there is nowhere to fly to.
        if (!p.body && loose) this.throwPanel(i, v, damage, loose);
        if (p.body) out.compose(p.body.pos, p.body.q, ONE).premultiply(inv).multiply(this.m.makeTranslation(-this.middles[i].x, -this.middles[i].y, -this.middles[i].z));
      }
    });

    damage.wheels.forEach((w, i) => {
      if (!w.gone) return;
      if (!w.body && loose) {
        crumple.moved(model.hubs[i], this.v).applyMatrix4(this.root.matrixWorld);
        const r = this.config.body.wheelRadius;
        const side = this.d.set(model.hubs[i].x > 0 ? 1 : -1, 0, 0).transformDirection(this.root.matrixWorld);
        // A tyre is round and springy: a ring of points lets it roll away.
        const ring: number[] = [];
        for (let k = 0; k < 14; k++) for (const x of [-0.1, 0.1]) ring.push(x, Math.cos((k / 14) * 6.283) * r, Math.sin((k / 14) * 6.283) * r);
        w.body = new RigidBody(this.v.clone(), new THREE.Vector3(0.11, r, r), new THREE.Vector3(v.vx * 0.9 + side.x * 2.4, 1.2 + v.speed * 0.05, v.vz * 0.9 + side.z * 2.4), 21, new Float32Array(ring), 0.004, 0.65, 0.5);
        w.body.q.setFromRotationMatrix(this.m.extractRotation(this.root.matrixWorld));
        // Positive spin about the axle rolls it forwards.
        w.body.w.set(1, 0, 0).transformDirection(this.root.matrixWorld).multiplyScalar(v.forwardSpeed / r);
        loose.add(w.body);
        this.lost.push(w.body);
      }
      if (!w.body) return;
      this.m.compose(w.body.pos, w.body.q, model.wheelScale?.[i] ?? ONE).premultiply(this.m2.copy(this.root.matrixWorld).invert());
      if (i % 2) this.m.multiply(this.m2.makeRotationY(Math.PI));
      this.wheels.setMatrixAt(i, this.m);
    });
  }
  /** Middle of each torn-off panel on the car, and everything the car has lost. */
  private readonly middles: THREE.Vector3[] = PARTS.map(() => new THREE.Vector3());
  private readonly lost: RigidBody[] = [];

  private throwPanel(i: number, v: Vehicle, damage: CarDamage, loose: LooseThings) {
    const p = damage.panels[i];
    const { center, half, points } = damage.shape(i);
    this.middles[i].copy(center);
    const out = this.uniforms.uPart.value[i];
    const pos = center.clone().applyMatrix4(out).applyMatrix4(this.body.matrixWorld);
    // Keeps the speed the car had before the crash, and is flung away from it.
    const away = this.d.set(center.x, 0, center.z).normalize().transformDirection(this.body.matrixWorld);
    const fling = 1.2 + Math.random() * 1.8;
    const [px, pz] = v.before;
    const mass = Math.max(0.8, 26 * half.y * half.z + 22 * half.x * half.z + 14 * half.x * half.y);
    p.body = new RigidBody(pos, half, new THREE.Vector3((v.vx + px) * 0.45 + away.x * fling, 0.8 + Math.random() * 1.6 + Math.hypot(px, pz) * 0.05, (v.vz + pz) * 0.45 + away.z * fling), mass, hullPoints(points), 0.05, 0.42, 0.2);
    p.body.q.setFromRotationMatrix(this.m.multiplyMatrices(this.body.matrixWorld, out));
    p.body.w.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 8);
    loose.add(p.body);
    this.lost.push(p.body);
  }

  /** Show what the weather has done to the car. */
  setGrime(w: Weathering, speed: number) {
    this.uniforms.uGrime.value.set(w.wet, w.dirt, w.snow, Math.min(1, speed / 40));
  }

  setLights(on: number, braking: boolean) {
    this.uniforms.uLamps.value.set(on ? 9 : 0.25, braking ? 8 : on ? 1.6 : 0.05);
  }

  dispose() {
    for (const t of this.trash) t.dispose();
    this.root.removeFromParent();
    this.beams.removeFromParent();
  }
}
/** Another shape over the same corners. Nothing to throw away: the corners and triangles belong to the model. */
function shared(g: THREE.BufferGeometry) {
  const out = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) out.setAttribute(k, a);
  return out.setIndex(g.index);
}
const clampAcc = (a: number) => Math.max(-14, Math.min(14, a));
const UPRIGHT = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);
const ZERO = new THREE.Vector3(1e-6, 1e-6, 1e-6);
const WARM = new THREE.Color(1, 0.93, 0.8);
