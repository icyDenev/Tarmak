import { TiltFilter } from './tiltMath';

export type TiltResult = 'ok' | 'denied' | 'insecure' | 'unavailable';
type PermissionApi = { requestPermission?: () => Promise<'granted' | 'denied'> };

export const TILT_MESSAGES: Record<Exclude<TiltResult, 'ok'>, string> = {
  denied: 'Motion access was refused, so steering uses buttons.',
  insecure: 'Tilt steering needs an https address, so steering uses buttons.',
  unavailable: 'No motion sensor found, so steering uses buttons.',
};

const screenAngle = () => screen.orientation?.angle ?? (window.orientation as number | undefined) ?? 0;

/** Device-orientation steering: permission, listeners, calibration. */
export class TiltController {
  readonly filter = new TiltFilter();
  active = false;
  private last = 0;
  private listening = false;
  /** Calibrate on the first sample after the player presses Drive or rotates the phone. */
  private calibrateNext = true;

  constructor() {
    document.addEventListener('visibilitychange', () => (document.hidden ? this.unlisten() : this.active && this.listen()));
    const turned = () => {
      this.filter.restart();
      this.calibrateNext = true;
    };
    screen.orientation?.addEventListener?.('change', turned);
    window.addEventListener('orientationchange', turned);
  }

  /**
   * Must be called directly from a tap: iOS only shows its permission prompt while the tap is
   * being handled. Resolves once a real sample has arrived, or with the reason why none will.
   */
  enable(): Promise<TiltResult> {
    if (!window.isSecureContext) return Promise.resolve('insecure');
    if (typeof DeviceOrientationEvent === 'undefined') return Promise.resolve('unavailable');
    const api = DeviceOrientationEvent as unknown as PermissionApi;
    const permission = typeof api.requestPermission === 'function' ? api.requestPermission() : Promise.resolve('granted' as const);
    return permission.then(
      (state) => {
        if (state !== 'granted') return 'denied';
        this.active = true;
        this.calibrateNext = true;
        this.listen();
        return this.firstSample();
      },
      () => 'denied',
    );
  }

  private firstSample(): Promise<TiltResult> {
    // Desktop browsers have the event but never send a usable one.
    return new Promise((resolve) => {
      const started = performance.now();
      const poll = () => {
        if (this.filter.ready) resolve('ok');
        else if (performance.now() - started > 1200) {
          this.disable();
          resolve('unavailable');
        } else setTimeout(poll, 60);
      };
      poll();
    });
  }

  disable() {
    this.active = false;
    this.unlisten();
  }

  recenter() {
    this.filter.recenter();
  }

  private listen() {
    if (this.listening) return;
    this.listening = true;
    this.last = performance.now();
    window.addEventListener('deviceorientation', this.onEvent);
  }
  private unlisten() {
    this.listening = false;
    window.removeEventListener('deviceorientation', this.onEvent);
  }
  private onEvent = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    const now = performance.now();
    this.filter.sample(e.beta, e.gamma, screenAngle(), Math.min(0.2, (now - this.last) / 1000));
    this.last = now;
    if (this.calibrateNext) {
      this.calibrateNext = false;
      this.filter.recenter();
    }
  };
}
