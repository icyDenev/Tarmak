import { clamp, damp, wrapAngle } from '../util';

/** How far the view tips, in radians: almost straight down at the car, and up to the rooftops. */
const DOWN = -1.2, UP = 1.25;
const ZOOM_IN = 0.6, ZOOM_OUT = 2.6;
/** The view swings back behind a moving car this long after the last touch, in seconds. */
const REST = 2.2;
/** Below this speed, in m/s, the view stays where the player left it. */
const ROLLING = 4;

/** Where the player has turned the view to, relative to straight ahead. All the way round, with no stop. */
export class LookAround {
  /** Radians, positive to the left as for a car's heading. */
  yaw = 0;
  /** Radians, positive upwards. */
  pitch = 0;
  /** Multiplies the distance of the chase camera. */
  zoom = 1;
  /** True while a finger, the mouse or a key is turning the view. */
  held = false;
  private goalYaw = 0;
  private goalPitch = 0;
  private goalZoom = 1;
  private idle = 0;

  /** True while the view is away from straight ahead. */
  get active() {
    return this.held || Math.abs(this.yaw) > 0.02 || Math.abs(this.pitch) > 0.02;
  }

  /** Turn by this many radians: positive looks right, and up. */
  turn(right: number, up: number) {
    this.goalYaw -= right;
    this.goalPitch = clamp(this.goalPitch + up, DOWN, UP);
    this.idle = 0;
  }
  /** Above 1 moves the camera away. */
  zoomBy(factor: number) {
    this.goalZoom = clamp(this.goalZoom * factor, ZOOM_IN, ZOOM_OUT);
  }
  /** Ease back to straight ahead, the short way round. */
  recenter() {
    this.unwind();
    this.goalYaw = this.goalPitch = 0;
    this.goalZoom = 1;
  }
  /** Straight ahead at once. */
  reset() {
    this.yaw = this.pitch = this.goalYaw = this.goalPitch = this.idle = 0;
    this.zoom = this.goalZoom = 1;
    this.held = false;
  }

  /** Take out whole turns, which cannot be seen, so that the way back is never more than half of one. */
  private unwind() {
    const turns = this.goalYaw - wrapAngle(this.goalYaw);
    this.goalYaw -= turns;
    this.yaw -= turns;
  }

  update(dt: number, speed: number) {
    this.idle = this.held ? 0 : this.idle + dt;
    if (this.idle > REST && speed > ROLLING) {
      this.unwind();
      this.goalYaw = damp(this.goalYaw, 0, 3, dt);
      this.goalPitch = damp(this.goalPitch, 0, 3, dt);
    }
    this.yaw = damp(this.yaw, this.goalYaw, 22, dt);
    this.pitch = damp(this.pitch, this.goalPitch, 22, dt);
    this.zoom = damp(this.zoom, this.goalZoom, 12, dt);
  }
}
