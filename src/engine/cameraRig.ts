import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '../util';
import { groundAt, groundSlope } from '../world/terrain';
import type { Vehicle } from '../vehicles/physics';
import type { CarBody } from '../config';
import type { CollisionWorld } from '../world/collision';
import { LookAround } from './lookAround';

export const CAMERA_NAMES = ['Chase', 'Hood', 'Bumper'];

const TURN = new THREE.Quaternion(), EULER = new THREE.Euler();

/** Chase, hood and bumper views, plus the slow orbit used when the player is busted. */
export class CameraRig {
  mode = 0;
  /** Where the player has turned the view, on top of what each camera does by itself. */
  readonly look = new LookAround();
  private yaw = 0;
  private dist = 6.2;
  private shake = 0;
  private orbit = 0;
  /** Height of the ground under the car, eased so crests do not jerk the view. */
  private ground = 0;
  private target = new THREE.Vector3();
  /** How much of the camera's distance is left on the ground once it has climbed above the car. */
  private flat = 1;
  private lastPortrait = false;

  constructor(private cam: THREE.PerspectiveCamera) {}

  /** How far this frame's camera was shaken off its path. */
  readonly jolt = new THREE.Vector3();
  /** The view has jumped to a new place since this was last set to false. */
  cut = true;
  private shown = '';

  /** Distance from the camera to the car. */
  get distance() {
    return this.dist;
  }

  /** Direction the view faces, whichever camera is on. */
  heading = 0;

  snap(v: Vehicle) {
    this.yaw = this.heading = v.yaw;
    this.look.reset();
    this.orbit = 0;
    this.cut = true;
    this.ground = groundAt(v.x, v.z, v.h);
  }
  bump(strength: number) {
    this.shake = Math.min(1, this.shake + strength * 0.06);
  }

  update(dt: number, real: number, v: Vehicle, body: CarBody, world: CollisionWorld, busted: boolean) {
    const { cam, look } = this;
    const speed = v.speed;
    const shown = busted ? 'busted' : CAMERA_NAMES[this.mode];
    if (shown !== this.shown) this.cut = true;
    this.shown = shown;
    look.update(real, speed);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    this.shake = damp(this.shake, 0, 5, real);
    this.ground = damp(this.ground, groundAt(v.x, v.z, v.h), 16, dt);
    const g = this.ground;
    const hill = groundSlope(v.x, v.z, v.h);
    const climb = hill.x * s + hill.z * c;
    const portrait = cam.aspect < 1;
    let fov: number;
    if (busted) {
      look.reset();
      this.orbit += real * 0.42;
      const a = v.yaw + 2.4 + this.orbit;
      this.heading = a + Math.PI;
      const r = 6.4 + Math.sin(this.orbit * 0.6) * 0.8;
      cam.position.set(v.x + Math.sin(a) * r, 0, v.z + Math.cos(a) * r);
      cam.position.y = Math.max(g, groundAt(cam.position.x, cam.position.z)) + 1.5 + Math.sin(this.orbit * 0.5) * 0.5;
      cam.lookAt(v.x, g + 0.75, v.z);
      fov = portrait ? 66 : 46;
    } else if (this.mode === 0) {
      // Follow the direction of travel a little, so drifts show the side of the car.
      const travel = speed > 4 && v.forwardSpeed > 0 ? Math.atan2(v.vx, v.vz) : v.yaw;
      const goal = v.yaw + clamp(wrapAngle(travel - v.yaw), -0.5, 0.5) * 0.55;
      this.yaw += wrapAngle(goal - this.yaw) * (1 - Math.exp(-6.5 * dt));
      const want = ((portrait ? 7.4 : 5.5) + body.length * 0.16 + clamp(speed / 60, 0, 1) * 1.1) * look.zoom;
      const h = body.height + (portrait ? 1.35 : 0.72);
      this.heading = this.yaw + look.yaw;
      const bs = Math.sin(this.heading), bc = Math.cos(this.heading);
      const rise = hill.x * bs + hill.z * bc;
      // Lamp posts and parked cars slide past too quickly to dodge while the view swings round; buildings still count.
      const solid = look.active ? (x: number, z: number) => world.distanceToBuilding(x, z, 0.45) : (x: number, z: number) => world.distance(x, z, 0.45);
      // Pull in when a wall is behind the car.
      let room = want;
      for (let d = 2.4; d <= want * this.flat; d += 0.6)
        if (solid(v.x - bs * d, v.z - bc * d) < 0.4) {
          room = Math.max(2.2, (d - 0.6) / this.flat);
          break;
        }
      this.dist = room < this.dist ? damp(this.dist, room, look.active ? 30 : 14, real) : damp(this.dist, room, look.held ? 8 : 3, real);
      cam.position.set(v.x - bs * this.dist, 0, v.z - bc * this.dist);
      // Sit back along the slope, but never closer to the ground behind than a bonnet's height.
      cam.position.y = Math.max(g - rise * this.dist * 0.7 + h + this.dist * 0.06, groundAt(cam.position.x, cam.position.z) + 0.9);
      // Tip the camera and its view together around the car. Once it is down at the car's own height, only the view goes on up.
      const pivot = g + body.height * 0.72;
      const up = cam.position.y - pivot;
      const tilt = Math.atan2(rise * 4 - up, this.dist + 5) + look.pitch;
      const e0 = Math.atan2(up, this.dist);
      const e = clamp(e0 - look.pitch, Math.min(e0, 0.02), 1.42);
      const reach = Math.hypot(up, this.dist);
      this.flat = Math.cos(e) / Math.cos(e0);
      const x = v.x - bs * reach * Math.cos(e), z = v.z - bc * reach * Math.cos(e);
      cam.position.set(x, Math.max(pivot + reach * Math.sin(e), groundAt(x, z) + 0.9), z);
      this.face(this.heading, tilt);
      fov = (portrait ? 70 : 56) + clamp(speed / 70, 0, 1) * 17;
    } else {
      const hood = this.mode === 1;
      const f = hood ? body.cowl.z - 0.2 : body.length / 2 + 0.12;
      const y = hood ? body.cowl.y + 0.36 : 0.62;
      const base = groundAt(v.x, v.z, v.h) + y;
      cam.position.set(v.x + s * f, base + climb * f + v.heave, v.z + c * f);
      this.heading = v.yaw + look.yaw;
      // The car's own nodding tips the view ahead, and the other way behind.
      const along = Math.cos(look.yaw);
      const rise = hill.x * Math.sin(this.heading) + hill.z * Math.cos(this.heading);
      this.face(this.heading, Math.atan2(rise * 40 - climb * f - v.heave - 1.2 - v.pitch * 20 * along, 40 - f) + look.pitch);
      cam.rotateZ(v.roll * -0.5 * along);
      if (v.free) {
        // Thrown about in a crash, the driver goes with the car.
        cam.position.set(0, y, f).applyQuaternion(v.free.quaternion).add(v.free.position);
        cam.position.y = Math.max(cam.position.y, groundAt(cam.position.x, cam.position.z) + 0.25);
        cam.quaternion.copy(v.free.quaternion).multiply(TURN.setFromEuler(EULER.set(look.pitch, Math.PI + look.yaw, 0, 'YXZ')));
      }
      fov = (portrait ? 78 : 64) + clamp(speed / 70, 0, 1) * 14;
    }
    const k = this.shake * 0.12 + clamp((speed - 45) / 60, 0, 1) * 0.008;
    this.jolt.set(0, 0, 0);
    if (k > 0.001) cam.position.add(this.jolt.set((Math.random() - 0.5) * k, (Math.random() - 0.5) * k, 0));
    if (portrait !== this.lastPortrait) cam.fov = fov;
    this.lastPortrait = portrait;
    cam.fov = lerp(cam.fov, fov, 1 - Math.exp(-4 * real));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  private face(heading: number, tilt: number) {
    const { cam, target } = this;
    tilt = clamp(tilt, -1.5, 1.5);
    target.set(Math.sin(heading) * Math.cos(tilt), Math.sin(tilt), Math.cos(heading) * Math.cos(tilt)).add(cam.position);
    cam.lookAt(target);
  }
}
