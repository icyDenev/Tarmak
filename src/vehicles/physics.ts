import type { Quaternion, Vector3 } from 'three';
import type { Body } from '../world/collision';
import { groundAt, groundSlope } from '../world/terrain';
import { clamp, damp, lerp } from '../util';
import { unhurt } from './bruises';

export interface DriveInput {
  /** -1 (left) .. 1 (right) */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
}

export interface VehicleSpec {
  topKmh: number;
  accel: number;
  brake: number;
  grip: number;
  drift: number;
  mass: number;
  redline: number;
  gears: number;
  wheelbase: number;
  length: number;
  width: number;
}

/** What damage does to the driving. */
export interface Handicap {
  /** Steady pull to one side, in steering, -1..1. */
  pull: number;
  /** Share of the engine's force that reaches the road. */
  power: number;
  /** Constant braking from things that drag, m/s². */
  drag: number;
  /** Share of the grip that is left. */
  grip: number;
  /** Share of the steering lock that is left. */
  lock: number;
  /** The engine is dead. */
  dead: boolean;
}
export const HEALTHY: Readonly<Handicap> = { pull: 0, power: 1, drag: 0, grip: 1, lock: 1, dead: false };

/** What turns the wheels and holds the body up, worked out part by part. Only the player's car has it; the others make do with the sums below. */
export interface Insides {
  step(v: Vehicle, input: DriveInput, dt: number): void;
  /** Grip under the wheels compared with dry asphalt. */
  grip(v: Vehicle): number;
  /** m/s² from the engine and from the brakes, rad/s² from wheels that push unevenly. */
  readonly push: number;
  readonly slow: number;
  readonly turn: number;
  /** Share of the grip at the front and the rear. */
  readonly front: number;
  readonly rear: number;
  /** Newtons at a wheel, how fast it turns in rad/s, and how far its spring is pressed in, in metres. */
  force(wheel: number): number;
  spin(wheel: number): number;
  travel(wheel: number): number;
  readonly rpm: number;
  readonly gear: number;
  readonly shift: number;
  /** How much faster than the road the driven wheels turn, as a share. */
  readonly slip: number;
  readonly pitch: number;
  readonly roll: number;
  readonly heave: number;
  /** Steering lock compared with the car as it came, and air resistance in 1/m. */
  readonly lock: number;
  readonly air: number;
  /** A blow to the body, in rad/s. */
  kick(pitch: number, roll: number): void;
}

const G = 9.81;
/** Physics always advances in steps of this size, whatever the frame rate. */
export const STEP = 1 / 120;
/** What slows a car with a worked-out engine off the pedals, on top of that engine, in m/s². */
const COAST = 1.5;

/**
 * Arcade-sim car, simulated from above with gravity pulling along the slope of the road: a bicycle model whose cornering is limited by tyre grip, with
 * separate front and rear behaviour under the handbrake.
 */
export class Vehicle implements Body {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  yawRate = 0;
  hl: number;
  hw: number;
  mass: number;
  /** Height of the road under it, which tells a bridge from what lies below. */
  h = 0;
  /** Signed speed along the car's nose, m/s. */
  forwardSpeed = 0;
  /** Sideways slip speed, m/s, positive to the right. */
  slip = 0;
  steerAngle = 0;
  braking = false;
  reversing = false;
  handbrake = false;
  gear = 1;
  rpm = 900;
  /** Seconds left in the current gear change; the engine does not pull meanwhile. */
  shift = 0;
  throttle = 0;
  /** 0..1, how hard the tyres are sliding. */
  skid = 0;
  pitch = 0;
  roll = 0;
  heave = 0;
  /** What crash damage does to the driving. */
  handicap: Handicap = { ...HEALTHY };
  /** 0..1 just after a hard blow, while the tyres have lost their hold and the body rocks. */
  shock = 0;
  /** Velocity a moment ago, for things that tear off in a crash and keep going. */
  readonly before: [number, number] = [0, 0];
  /** Height of the roof and the bonnet, for things that land on them. */
  top = 1.42;
  bonnet = 0.95;
  /** Grip of the road in this weather compared with dry asphalt. */
  road = 1;
  /** What the wheels stand in: grip on top of `road`, extra deceleration (m/s2), turning pull from uneven drag (rad/s2), how deep they have sunk (m), and 0..1 how much of it is earth, sand or snow. */
  readonly ground = { grip: 1, drag: 0, tug: 0, sink: 0, loose: 0 };
  insides: Insides | null = null;
  /** Where the car is while a crash runs it as a soft body, off its wheels and free to turn over, with the travel of each wheel. */
  free: { position: Vector3; quaternion: Quaternion; travel: number[] } | null = null;
  /** Dents of cars drawn by the fleet; the player's own damage is kept in detail elsewhere. */
  readonly bruises = unhurt();
  private pitchV = 0;
  private rollV = 0;
  private lastForward = 0;

  constructor(readonly spec: VehicleSpec) {
    this.hl = spec.length / 2;
    this.hw = spec.width / 2;
    this.mass = spec.mass;
  }

  /** Grip under the wheels compared with dry asphalt: weather, ground and tyres. */
  get footing() {
    return this.insides ? this.insides.grip(this) : this.road * this.ground.grip;
  }
  get speed() {
    return Math.hypot(this.vx, this.vz);
  }
  get speedKmh() {
    return this.speed * 3.6;
  }

  /** Stand it somewhere, on the bridge at height `h` if there is one, and else on the land. */
  place(x: number, z: number, yaw: number, h = -1e4) {
    this.x = x;
    this.z = z;
    this.h = groundAt(x, z, h);
    this.yaw = yaw;
    this.vx = this.vz = this.yawRate = this.forwardSpeed = this.slip = 0;
    this.pitch = this.roll = this.pitchV = this.rollV = this.lastForward = 0;
    this.gear = 1;
    this.shock = this.before[0] = this.before[1] = 0;
    this.free = null;
  }

  /** Read the pedals and the wheel without moving the car, for a crash that moves it. Accelerations in m/s². */
  pedals(input: DriveInput, dt: number) {
    const { handicap, spec, ground } = this;
    this.recall(dt);
    const { insides } = this;
    const drive = this.engineForce(input, this.forwardSpeed, dt);
    const abs = Math.abs(this.forwardSpeed);
    const lock = lerp(0.62, 0.085, clamp(abs / 52, 0, 1) ** 0.62) * handicap.lock * (insides?.lock ?? 1);
    this.steerAngle = damp(this.steerAngle, clamp(input.steer + handicap.pull * Math.min(1, abs / 6), -1, 1) * lock, 13, dt);
    this.updateEngine(this.forwardSpeed, spec.topKmh / 3.6, dt);
    this.lastForward = this.forwardSpeed;
    const foot = insides ? insides.slow : this.braking ? spec.brake * (input.handbrake && input.brake < 0.05 ? 0.42 : clamp(input.brake, 0, 1)) : 0;
    return { drive, brake: foot + handicap.drag + ground.drag + (this.throttle < 0.05 ? 1.2 : 0) };
  }

  private recall(dt: number) {
    this.shock = Math.max(0, this.shock - dt * 1.3);
    const keep = Math.exp(-dt * 6);
    this.before[0] = this.vx + (this.before[0] - this.vx) * keep;
    this.before[1] = this.vz + (this.before[1] - this.vz) * keep;
  }

  /** Work the pedals. Returns the push of the engine in m/s², negative in reverse. */
  private engineForce(input: DriveInput, vf: number, dt: number) {
    const { spec, handicap, insides } = this;
    const road = this.footing;
    const top = spec.topKmh / 3.6;
    const abs = Math.abs(vf);
    // The brake pedal becomes reverse once the car has almost stopped.
    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    this.reversing = brake > 0.05 && throttle < 0.05 && vf < 0.6;
    this.braking = (brake > 0.05 && !this.reversing) || (input.handbrake && abs > 1);
    this.handbrake = input.handbrake;
    this.throttle = handicap.dead ? 0 : this.reversing ? brake * 0.6 : throttle;

    if (insides) {
      insides.step(this, input, dt);
      return insides.push;
    }
    this.shift = Math.max(0, this.shift - dt);
    if (handicap.dead) return 0;
    if (this.reversing) return vf > -11 ? -spec.accel * 0.55 * brake * handicap.power : 0;
    if (throttle <= 0) return 0;
    // Strong launch, then power falls away towards top speed.
    const k = clamp(vf / top, 0, 1);
    let drive = vf < 0 ? spec.accel * 1.2 : spec.accel * (1 - k ** 1.7) * (0.82 + 0.18 * Math.min(1, abs / 8));
    if (this.shift > 0) drive *= 0.25;
    return Math.min(drive * throttle * handicap.power, spec.grip * road * handicap.grip * G);
  }

  step(input: DriveInput, dt: number) {
    const { spec, handicap, ground, insides } = this;
    const road = this.footing;
    this.recall(dt);
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let vf = this.vx * sin + this.vz * cos;
    let vs = -this.vx * cos + this.vz * sin;
    const top = spec.topKmh / 3.6;
    const abs = Math.abs(vf);

    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const drive = this.engineForce(input, vf, dt);
    let decel = handicap.drag * Math.min(1, abs / 2) + 0.12 + (insides?.air ?? 0.0009 * 0.35) * vf * vf;
    // An engine that is worked out holds the car back by itself.
    if (throttle < 0.05 && !this.reversing) decel += insides ? COAST : 1.9;
    if (insides) decel += insides.slow;
    else if (this.braking) decel += spec.brake * road * (input.handbrake && brake < 0.05 ? 0.42 : brake);
    decel += ground.drag;
    if (!insides && throttle > 0.05 && vf < -0.5) decel += spec.brake;
    const hill = groundSlope(this.x, this.z, this.h);
    const pull = -G * (hill.x * sin + hill.z * cos);
    vf += (drive + pull) * dt;
    const stop = decel * dt;
    vf = Math.abs(vf) <= stop && Math.abs(drive) < 0.05 ? 0 : vf - Math.sign(vf) * Math.min(stop, Math.abs(vf));

    // Steering: less lock at speed, quick to respond.
    const lock = lerp(0.62, 0.085, clamp(abs / 52, 0, 1) ** 0.62) * handicap.lock * (insides?.lock ?? 1);
    this.steerAngle = damp(this.steerAngle, clamp(input.steer + handicap.pull * Math.min(1, abs / 6), -1, 1) * lock, 13, dt);
    const slide = input.handbrake && abs > 4 ? 1 : 0;
    const power = clamp((throttle - 0.6) / 0.4, 0, 1) * spec.drift * clamp(Math.abs(input.steer) * 1.4 - 0.4, 0, 1) * clamp(abs / 12, 0, 1);
    const grip = spec.grip * road * handicap.grip * G;

    // Turning right lowers the yaw angle.
    let want = (-vf * Math.tan(this.steerAngle)) / spec.wheelbase;
    const limit = (grip * (insides?.front ?? 1) * (1 + slide * (0.55 + spec.drift * 0.5) + power * 0.25)) / Math.max(abs, 3);
    const over = Math.max(0, Math.abs(want) - limit);
    want = clamp(want, -limit, limit);
    this.yawRate = damp(this.yawRate, want, lerp(slide ? 4.2 : 8.5, 1.1, this.shock), dt) + (ground.tug + (insides?.turn ?? 0)) * dt;

    // Sideways grip pulls the slip back to zero, but only as hard as the tyres can.
    const rear = grip * (insides?.rear ?? 1) * (1 - slide * (0.58 + spec.drift * 0.18) - power * 0.38);
    const hold = clamp(-vs * (slide ? 3 : 9), -rear, rear) * (1 - 0.35 * this.shock);
    vs += hold * dt;
    const sliding = Math.abs(vs);
    // Sideways slides scrub off speed.
    vf -= Math.sign(vf) * Math.min(Math.abs(vf), sliding * 0.16 * dt * 3);

    const yaw = this.yaw + this.yawRate * dt;
    // Velocity keeps its direction in the world while the body turns; grip has already acted.
    this.vx = vf * sin - vs * cos;
    this.vz = vf * cos + vs * sin;
    this.yaw = yaw;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.forwardSpeed = vf;
    this.slip = vs;

    const locked = this.braking && brake > 0.85 && abs > 9 ? 0.35 : 0;
    const spin = insides ? clamp(insides.slip - 0.06, 0, 0.12) * 4 : throttle > 0.9 && abs < 7 && spec.accel > 8 ? 0.4 : 0;
    this.skid = damp(this.skid, clamp((sliding - 1.6) / 6 + (over > 0.25 ? 0.25 : 0) + locked + spin + (slide ? 0.3 : 0), 0, 1), 10, dt);

    this.updateEngine(vf, top, dt);
    this.updateBody(vf, dt);
  }

  private updateEngine(vf: number, top: number, dt: number) {
    const { spec, insides } = this;
    if (insides) {
      this.rpm = insides.rpm;
      this.shift = insides.shift;
      this.gear = Math.max(1, insides.gear);
      return;
    }
    const abs = Math.abs(vf);
    // Gear tops are spaced progressively up to the car's top speed.
    const gearTop = (g: number) => top * 1.02 * ((g + 0.35) / (spec.gears + 0.35)) ** 1.12;
    if (vf < -0.5) this.gear = 1;
    else {
      if (this.gear < spec.gears && abs > gearTop(this.gear) * 0.95 && this.shift === 0) {
        this.gear++;
        this.shift = 0.17;
      } else if (this.gear > 1 && abs < gearTop(this.gear - 1) * 0.62) {
        this.gear--;
        this.shift = 0.08;
      }
    }
    const idle = 850;
    let rpm = idle + (spec.redline - idle) * clamp(abs / gearTop(this.gear), 0, 1.02);
    if (abs < 6) rpm = Math.max(rpm, idle + this.throttle * spec.redline * 0.32);
    this.rpm = damp(this.rpm, this.handicap.dead ? 0 : rpm, this.handicap.dead ? 2.5 : this.shift > 0 ? 22 : 12, dt);
  }

  /** Spring-damper body motion from the accelerations the car feels. */
  private updateBody(vf: number, dt: number) {
    const { insides } = this;
    if (insides) {
      this.pitch = insides.pitch;
      this.roll = insides.roll;
      this.heave = insides.heave;
      return;
    }
    const hard = 1 + this.shock * 4;
    const along = clamp((vf - this.lastForward) / dt, -16 * hard, 14 * hard);
    this.lastForward = vf;
    const across = clamp(this.yawRate * vf, -16, 16);
    this.pitchV += (-along * 0.0032 - this.pitch) * 95 * dt - this.pitchV * 9 * dt;
    // Positive roll lifts the left side, so the body leans out of the turn.
    this.rollV += (across * 0.0048 - this.roll) * 85 * dt - this.rollV * 8 * dt;
    this.pitch = clamp(this.pitch + this.pitchV * dt, -0.07 * hard ** 0.6, 0.07 * hard ** 0.6);
    this.roll = clamp(this.roll + this.rollV * dt, -0.09 * hard ** 0.6, 0.09 * hard ** 0.6);
    this.heave = -Math.abs(this.roll) * 0.25;
  }

  /** Short jolt after an impact. */
  jolt(strength: number) {
    this.shock = Math.max(this.shock, clamp((strength - 1.5) / 9, 0, 1));
    const pitch = clamp(strength * 0.05, 0, 0.6), roll = (Math.random() - 0.5) * clamp(strength * 0.1, 0, 1);
    if (this.insides) this.insides.kick(pitch, roll);
    this.pitchV += pitch;
    this.rollV += roll;
  }
}
