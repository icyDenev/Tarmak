import type { SteeringId } from '../config';
import { clamp } from '../util';
import type { DriveInput } from '../vehicles/physics';
import { TiltController } from './tilt';

export type Action = 'camera' | 'pause' | 'reset' | 'time' | 'units' | 'condition';

const KEYS: Record<string, 'left' | 'right' | 'up' | 'down' | 'hand' | 'lookLeft' | 'lookRight'> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', Space: 'hand',
  KeyQ: 'lookLeft', KeyE: 'lookRight',
};
const ACTIONS: Record<string, Action> = { KeyC: 'camera', Escape: 'pause', KeyP: 'pause', KeyR: 'reset', KeyT: 'time', KeyU: 'units', KeyV: 'condition' };

/** Merges keyboard, touch and tilt in one normalised input. */
export class InputManager {
  readonly tilt = new TiltController();
  mode: SteeringId = 'buttons';
  /** Written by the on-screen controls. */
  readonly touch = { left: false, right: false, throttle: false, brake: false, handbrake: false, wheel: 0 };
  readonly state: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  onAction: (a: Action) => void = () => {};
  /** Keyboard driving is off while menus are open. */
  enabled = false;
  private keys = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey) return;
      if (ACTIONS[e.code] && !e.repeat) this.onAction(ACTIONS[e.code]);
      if (!this.enabled) return;
      const k = KEYS[e.code];
      if (k) {
        this.keys.add(k);
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => KEYS[e.code] && this.keys.delete(KEYS[e.code]));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }

  release() {
    this.keys.clear();
    Object.assign(this.touch, { left: false, right: false, throttle: false, brake: false, handbrake: false, wheel: 0 });
  }

  /** -1 while the keyboard turns the view left, 1 for right. */
  get lookTurn() {
    return (this.keys.has('lookRight') ? 1 : 0) - (this.keys.has('lookLeft') ? 1 : 0);
  }

  update(dt: number): DriveInput {
    const { keys, touch, state } = this;
    const digital = (keys.has('right') || touch.right ? 1 : 0) - (keys.has('left') || touch.left ? 1 : 0);
    let analog: number | null = null;
    if (!digital && this.mode === 'tilt' && this.tilt.active) analog = this.tilt.filter.steer;
    if (!digital && this.mode === 'wheel') analog = touch.wheel;
    if (analog !== null) state.steer = analog;
    else {
      // Ease digital steering in and let it snap back, so a tap is a nudge and a hold is full lock.
      const rate = digital === 0 || Math.sign(digital) !== Math.sign(state.steer) ? 7 : 3.4;
      state.steer = clamp(state.steer + clamp(digital - state.steer, -rate * dt, rate * dt), -1, 1);
    }
    const ease = (v: number, on: boolean) => clamp(v + (on ? 5 : -8) * dt, 0, 1);
    state.throttle = ease(state.throttle, keys.has('up') || touch.throttle);
    state.brake = ease(state.brake, keys.has('down') || touch.brake);
    state.handbrake = keys.has('hand') || touch.handbrake;
    return state;
  }
}
