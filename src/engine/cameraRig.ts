import * as THREE from 'three';
import { clamp, damp, lerp, wrapAngle } from '../util';
import type { Vehicle } from '../vehicles/physics';
import type { CarBody } from '../config';
import type { CollisionWorld } from '../world/collision';

export const CAMERA_NAMES = ['Chase', 'Hood', 'Bumper'];

/** Chase, hood and bumper views, plus the slow orbit used when the player is busted. */
export class CameraRig {
  mode = 0;
  private yaw = 0;
  private dist = 6.2;
  private shake = 0;
  private orbit = 0;
  private look = new THREE.Vector3();
  private lastPortrait = false;

  constructor(private cam: THREE.PerspectiveCamera) {}

  snap(v: Vehicle) {
    this.yaw = v.yaw;
    this.orbit = 0;
  }
  bump(strength: number) {
    this.shake = Math.min(1, this.shake + strength * 0.06);
  }

  update(dt: number, real: number, v: Vehicle, body: CarBody, world: CollisionWorld, busted: boolean) {
    const { cam } = this;
    const speed = v.speed;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    this.shake = damp(this.shake, 0, 5, real);
    const portrait = cam.aspect < 1;
    let fov: number;
    if (busted) {
      this.orbit += real * 0.42;
      const a = v.yaw + 2.4 + this.orbit;
      const r = 6.4 + Math.sin(this.orbit * 0.6) * 0.8;
      cam.position.set(v.x + Math.sin(a) * r, 1.5 + Math.sin(this.orbit * 0.5) * 0.5, v.z + Math.cos(a) * r);
      cam.lookAt(v.x, 0.75, v.z);
      fov = portrait ? 66 : 46;
    } else if (this.mode === 0) {
      // Follow the direction of travel a little, so drifts show the side of the car.
      const travel = speed > 4 && v.forwardSpeed > 0 ? Math.atan2(v.vx, v.vz) : v.yaw;
      const goal = v.yaw + clamp(wrapAngle(travel - v.yaw), -0.5, 0.5) * 0.55;
      this.yaw += wrapAngle(goal - this.yaw) * (1 - Math.exp(-6.5 * dt));
      const want = (portrait ? 7.4 : 5.5) + body.length * 0.16 + clamp(speed / 60, 0, 1) * 1.1;
      const h = body.height + (portrait ? 1.35 : 0.72);
      const bs = Math.sin(this.yaw), bc = Math.cos(this.yaw);
      // Pull in when a wall is behind the car.
      let room = want;
      for (let d = 2.4; d <= want; d += 0.6)
        if (world.distance(v.x - bs * d, v.z - bc * d, 0.45) < 0.4) {
          room = Math.max(2.2, d - 0.6);
          break;
        }
      this.dist = room < this.dist ? damp(this.dist, room, 14, dt) : damp(this.dist, room, 3, dt);
      cam.position.set(v.x - bs * this.dist, h + this.dist * 0.06, v.z - bc * this.dist);
      this.look.set(v.x + bs * 5, body.height * 0.72, v.z + bc * 5);
      cam.lookAt(this.look);
      fov = (portrait ? 70 : 56) + clamp(speed / 70, 0, 1) * 17;
    } else {
      const hood = this.mode === 1;
      const f = hood ? body.belt.z1 - 0.2 : body.length / 2 + 0.12;
      const y = hood ? body.belt.y + 0.36 : 0.62;
      cam.position.set(v.x + s * f, y + v.heave, v.z + c * f);
      this.look.set(v.x + s * 40, y - 1.2 + v.pitch * -20, v.z + c * 40);
      cam.lookAt(this.look);
      cam.rotateZ(v.roll * -0.5);
      fov = (portrait ? 78 : 64) + clamp(speed / 70, 0, 1) * 14;
    }
    const k = this.shake * 0.12 + clamp((speed - 45) / 60, 0, 1) * 0.008;
    if (k > 0.001) {
      cam.position.x += (Math.random() - 0.5) * k;
      cam.position.y += (Math.random() - 0.5) * k;
    }
    if (portrait !== this.lastPortrait) cam.fov = fov;
    this.lastPortrait = portrait;
    cam.fov = lerp(cam.fov, fov, 1 - Math.exp(-4 * real));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
