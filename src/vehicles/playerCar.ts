import * as THREE from 'three';
import type { CarConfig } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import { groundPose } from '../world/terrain';
import type { CollisionWorld } from '../world/collision';
import { ZONES, type CarModel } from './carFormat';
import { carUniforms, makeCarDepth, makeCarMaterial, makeGlassMaterial } from './carMaterial';
import { pressDent, RigidPanel, type CarDamage, type Dent } from './damage';
import type { Vehicle } from './physics';
import type { Weathering } from './weathering';

/** Vertices bent per frame. A big crash is spread over a few frames so that none of them stalls. */
const PER_FRAME = 14000;

interface Shell {
  geo: THREE.BufferGeometry;
  pos: THREE.BufferAttribute;
  nor: THREE.BufferAttribute;
  wear: THREE.BufferAttribute;
  restPos: Float32Array;
  restNor: Float32Array;
  info: Uint8Array;
}

/** A copy of shared geometry whose vertices may be moved. */
function shell(src: THREE.BufferGeometry): Shell {
  const geo = new THREE.BufferGeometry();
  const restPos = src.getAttribute('position').array as Float32Array;
  const restNor = src.getAttribute('normal').array as Float32Array;
  const pos = new THREE.BufferAttribute(restPos.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const nor = new THREE.BufferAttribute(restNor.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const wear = new THREE.BufferAttribute(new Uint8Array(pos.count), 1).setUsage(THREE.DynamicDrawUsage);
  const info = src.getAttribute('aInfo') as THREE.BufferAttribute;
  geo.setAttribute('position', pos);
  geo.setAttribute('normal', nor);
  geo.setAttribute('aWear', wear);
  geo.setAttribute('aInfo', info);
  geo.setIndex(src.index);
  return { geo, pos, nor, wear, restPos, restNor, info: info.array as Uint8Array };
}

/**
 * The hero car: clearcoat paint, a real cabin behind the glass, wheels that spin and steer, and panels
 * that bend, swing open and tear off. The body, the glass, the wheels and the calipers are one draw each.
 */
export class PlayerCar {
  readonly root = new THREE.Group();
  /** Body parts that pitch and roll on the suspension. */
  readonly body = new THREE.Group();
  readonly beams = makeConeMesh(2, 0.05);
  readonly uniforms = carUniforms();
  private paint: THREE.MeshPhysicalMaterial;
  private shells: Shell[];
  private wheels: THREE.InstancedMesh;
  private calipers: THREE.InstancedMesh;
  private spin = 0;
  private steer = 0;
  private trash: { dispose(): void }[] = [];
  private work: { dent: Dent; shell: number; at: number }[] = [];
  private version = 0;
  private lostWheel: { index: number; body: RigidPanel } | null = null;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private lastF = 0;

  constructor(readonly config: CarConfig, readonly model: CarModel, color: string) {
    const u = this.uniforms;
    u.uDark.value = model.interior ? 0 : 1;
    u.uToWorld.value = this.body.matrixWorld;
    u.uHubs.value.set(model.hubs[0].y, model.hubs[0].z, model.hubs[2].z, config.body.wheelRadius);
    this.paint = makeCarMaterial(u);
    const glass = makeGlassMaterial(u);
    const depth = makeCarDepth(u);
    this.setColor(color);
    this.shells = [shell(model.body), shell(model.glass)];
    this.shells.forEach((s, i) => {
      const mesh = new THREE.Mesh(s.geo, i ? glass : this.paint);
      mesh.castShadow = i === 0;
      mesh.receiveShadow = i === 0;
      mesh.customDepthMaterial = depth;
      // Torn-off panels are drawn by the same mesh, far outside its own box.
      mesh.frustumCulled = false;
      mesh.renderOrder = i;
      this.body.add(mesh);
    });
    const spinning = (src: THREE.BufferGeometry) => {
      const g = src.clone();
      g.setAttribute('aWear', new THREE.BufferAttribute(new Uint8Array(g.getAttribute('position').count), 1));
      const im = new THREE.InstancedMesh(g, this.paint, 4);
      im.frustumCulled = false;
      im.customDepthMaterial = depth;
      this.root.add(im);
      this.trash.push(g, im);
      return im;
    };
    this.wheels = spinning(model.wheel);
    this.wheels.castShadow = this.wheels.receiveShadow = true;
    this.calipers = spinning(model.caliper);
    this.root.add(this.body);
    this.trash.push(...this.shells.map((s) => s.geo), this.paint, glass, depth, this.beams, this.beams.geometry, this.beams.material as THREE.Material);
    this.pose(0, 0, 0, 0, 0);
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
      this.v.copy(h);
      if (hurt) {
        this.v.y -= Math.abs(hurt.camber) * 0.08;
        this.v.x -= hurt.camber * 0.2;
      }
      // Lean and steer, then flip the right-hand wheels so the rim faces out, then spin about the axle.
      this.q.setFromEuler(this.e.set(0, (i < 2 ? -steer : 0) - (hurt?.camber ?? 0) * 0.5, hurt?.camber ?? 0, 'YZX'));
      this.m.compose(this.v, this.q, hurt?.gone && this.lostWheel?.index !== i ? ZERO : ONE);
      this.m.multiply(this.m2.makeRotationY(side));
      this.calipers.setMatrixAt(i, this.m);
      this.wheels.setMatrixAt(i, this.m.multiply(this.m2.makeRotationX(side ? -spin : spin)));
    });
    this.wheels.instanceMatrix.needsUpdate = this.calipers.instanceMatrix.needsUpdate = true;
  }

  /** Follow the physics body and drive the lights. */
  update(v: Vehicle, dt: number, night: number, damage: CarDamage, world?: CollisionWorld) {
    const { wheelbase, width } = this.config.body;
    this.root.position.set(v.x, groundPose(v.x, v.z, v.yaw, wheelbase / 2, width / 2, this.root.quaternion) - v.ground.sink, v.z);
    this.spin += (v.forwardSpeed / this.config.body.wheelRadius) * dt * (v.handbrake ? 0.15 : 1);
    this.steer += (v.steerAngle - this.steer) * Math.min(1, dt * 18);
    // A missing wheel drops its corner of the car.
    const gone = damage.wheels.findIndex((w) => w.gone);
    const drop = gone < 0 ? 0 : 0.045;
    this.pose(this.spin, this.steer, v.pitch + (gone < 0 ? 0 : gone < 2 ? drop : -drop), v.roll + (gone < 0 ? 0 : gone % 2 ? drop : -drop) * 1.2, v.heave - drop, damage);
    this.root.updateMatrixWorld();
    this.applyDamage(v, dt, damage, world);

    this.paint.envMapIntensity = 1.25 + night * 1.6;
    const lit = [damage.zones[ZONES.indexOf('headL')] < 0.5, damage.zones[ZONES.indexOf('headR')] < 0.5];
    const lights = night > 0.2 ? 1 : 0;
    this.setLights(lights, v.braking);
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

  private applyDamage(v: Vehicle, dt: number, damage: CarDamage, world?: CollisionWorld) {
    if (this.version !== damage.version) this.restore(damage.version);
    const speed = v.speed;
    const along = dt > 0 ? clampAcc((v.forwardSpeed - this.lastF) / dt) : 0;
    this.lastF = v.forwardSpeed;
    // Turning left (positive yaw rate) throws things to the right.
    damage.update(dt, Math.max(0, v.forwardSpeed), along, clampAcc(v.yawRate * v.forwardSpeed));
    for (const dent of damage.dents) this.shells.forEach((_, i) => this.work.push({ dent, shell: i, at: 0 }));
    damage.dents.length = 0;
    this.bend();
    this.uniforms.uZone.value.set(damage.zones);
    damage.cracks.forEach((c, i) => this.uniforms.uCrack.value[i].copy(c));

    const missing = damage.panels.reduce((n, p) => n + (p.state === 'gone' ? 1 : p.state === 'loose' ? 0.6 : 0), 0);
    this.uniforms.uOpen.value = Math.min(1, missing);
    const inv = this.m2.copy(this.body.matrixWorld).invert();
    damage.panels.forEach((p, i) => {
      const out = this.uniforms.uPart.value[i];
      const box = this.model.parts[i];
      if (p.state === 'fixed') out.identity();
      else if (p.state === 'loose') {
        if (p.hinge === 'none') out.makeRotationZ(0.03).setPosition(box.center.x > 0 ? 0.02 : -0.02, -0.02, 0);
        else {
          out.makeTranslation(p.pivot.x, p.pivot.y, p.pivot.z).multiply(this.m.makeRotationAxis(p.axis, p.angle));
          out.multiply(this.m.makeTranslation(-p.pivot.x, -p.pivot.y, -p.pivot.z));
        }
      } else {
        if (!p.body) {
          // Leaves with the car's speed, thrown outwards.
          const pos = box.center.clone().applyMatrix4(out).applyMatrix4(this.body.matrixWorld);
          const away = this.d.set(box.center.x, 0, box.center.z).normalize().transformDirection(this.body.matrixWorld);
          p.body = new RigidPanel(pos, box.half, new THREE.Vector3(v.vx * 0.85 + away.x * 2.2, 1.4 + Math.random() * 2 + speed * 0.06, v.vz * 0.85 + away.z * 2.2));
          p.body.q.setFromRotationMatrix(this.m.multiplyMatrices(this.body.matrixWorld, out));
          p.body.w.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9);
        }
        this.fly(p.body, v, dt, world);
        out.compose(p.body.pos, p.body.q, ONE).premultiply(inv).multiply(this.m.makeTranslation(-box.center.x, -box.center.y, -box.center.z));
      }
    });

    const w = damage.wheels.findIndex((x) => x.gone);
    if (w >= 0) {
      if (this.lostWheel?.index !== w) {
        const pos = this.model.hubs[w].clone().applyMatrix4(this.root.matrixWorld);
        const r = this.config.body.wheelRadius;
        const side = this.d.set(this.model.hubs[w].x > 0 ? 1 : -1, 0, 0).transformDirection(this.root.matrixWorld);
        this.lostWheel = { index: w, body: new RigidPanel(pos, new THREE.Vector3(0.13, r * 0.8, r * 0.8), new THREE.Vector3(v.vx + side.x * 3, 2.5, v.vz + side.z * 3)) };
        this.lostWheel.body.q.setFromRotationMatrix(this.root.matrixWorld);
        this.lostWheel.body.w.copy(side).multiplyScalar(speed / r);
      }
      const b = this.lostWheel.body;
      this.fly(b, v, dt, world);
      this.m.compose(b.pos, b.q, ONE).premultiply(this.m2.copy(this.root.matrixWorld).invert());
      this.wheels.setMatrixAt(w, this.m);
    }
  }

  private fly(b: RigidPanel, v: Vehicle, dt: number, world?: CollisionWorld) {
    const n = Math.max(1, Math.ceil(dt / (1 / 90)));
    for (let i = 0; i < n && !b.asleep; i++) b.step(dt / n, world);
    // Run over one's own bumper and it gets kicked along.
    if (b.pos.y < 0.5 && v.speed > 2) {
      const dx = b.pos.x - v.x, dz = b.pos.z - v.z;
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
      if (Math.abs(dx * s + dz * c) < v.hl && Math.abs(dx * c - dz * s) < v.hw && (b.v.x - v.vx) ** 2 + (b.v.z - v.vz) ** 2 > 4) b.kick(v.vx, v.vz);
    }
  }

  /** Press queued dents into the metal, a slice at a time. */
  private bend() {
    let budget = PER_FRAME;
    while (budget > 0 && this.work.length) {
      const job = this.work[0];
      const s = this.shells[job.shell];
      const end = Math.min(s.pos.count, job.at + budget);
      if (pressDent(job.dent, s.pos.array as Float32Array, s.nor.array as Float32Array, s.restPos, s.info, s.wear.array as Uint8Array, job.at, end)) this.touch(s, job.at, end);
      budget -= end - job.at;
      job.at = end;
      if (end === s.pos.count) this.work.shift();
    }
  }

  private touch(s: Shell, from: number, to: number) {
    for (const a of [s.pos, s.nor, s.wear]) {
      a.addUpdateRange(from * a.itemSize, (to - from) * a.itemSize);
      a.needsUpdate = true;
    }
  }

  private restore(version: number) {
    this.version = version;
    this.work.length = 0;
    this.lostWheel = null;
    for (const s of this.shells) {
      (s.pos.array as Float32Array).set(s.restPos);
      (s.nor.array as Float32Array).set(s.restNor);
      (s.wear.array as Uint8Array).fill(0);
      this.touch(s, 0, s.pos.count);
    }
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
const clampAcc = (a: number) => Math.max(-14, Math.min(14, a));
const ONE = new THREE.Vector3(1, 1, 1);
const ZERO = new THREE.Vector3(1e-6, 1e-6, 1e-6);
const WARM = new THREE.Color(1, 0.93, 0.8);
