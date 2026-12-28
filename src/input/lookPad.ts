import type { LookAround } from '../engine/lookAround';

/** A finger must move this far, in pixels, before it turns the view. */
const SLACK = 7;
/** A touch that lands this close to a driving control was meant for it, and never turns the view. */
const MARGIN = 18;
const DOUBLE_TAP = 320;

interface Finger {
  x: number;
  y: number;
  /** Travelled far enough to count as a drag. */
  moving: boolean;
}

/**
 * Turns the view by dragging any free part of the screen. Driving controls lie above it and keep their own
 * fingers, so one thumb can steer or hold the gas while the other looks around. Two free fingers pinch to zoom.
 */
export class LookPad {
  private fingers = new Map<number, Finger>();
  private tap = { time: -1e9, x: 0, y: 0 };

  /** `target` gives the view to turn, or null while there is nothing to look at. */
  constructor(el: HTMLElement, private target: () => LookAround | null) {
    el.addEventListener('pointerdown', (e) => {
      if (!this.target() || this.fingers.size >= 2 || nearControl(e.clientX, e.clientY)) return;
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, moving: false });
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    for (const type of ['pointercancel', 'lostpointercapture'] as const) el.addEventListener(type, (e) => this.drop(e.pointerId));
    el.addEventListener('wheel', (e) => this.target()?.zoomBy(Math.exp(Math.sign(e.deltaY) * 0.12)), { passive: true });
  }

  /** Let go of everything, for example when a menu opens. */
  clear() {
    this.fingers.clear();
    const look = this.target();
    if (look) look.held = false;
  }

  private spread() {
    const [a, b] = [...this.fingers.values()];
    return Math.max(30, Math.hypot(a.x - b.x, a.y - b.y));
  }

  private move(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    const look = this.target();
    if (!f || !look) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (!f.moving && Math.hypot(dx, dy) < SLACK) return;
    const before = this.fingers.size === 2 ? this.spread() : 0;
    const first = !f.moving;
    f.x = e.clientX;
    f.y = e.clientY;
    f.moving = look.held = true;
    if (before) look.zoomBy(before / this.spread());
    // The slack is not made up for, so the view starts without a jump.
    else if (!first) {
      const k = 2.8 / Math.min(window.innerWidth, window.innerHeight);
      look.turn(dx * k, -dy * k);
    }
  }

  private up(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.drop(e.pointerId);
    if (f.moving) return;
    const { tap } = this;
    if (e.timeStamp - tap.time < DOUBLE_TAP && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 40) {
      this.target()?.recenter();
      tap.time = -1e9;
    } else this.tap = { time: e.timeStamp, x: e.clientX, y: e.clientY };
  }

  private drop(id: number) {
    if (!this.fingers.delete(id)) return;
    const look = this.target();
    if (look && ![...this.fingers.values()].some((f) => f.moving)) look.held = false;
  }
}

function nearControl(x: number, y: number) {
  for (const c of document.querySelectorAll('.touch .pad, .touch .wheel')) {
    const r = c.getBoundingClientRect();
    if (r.width && x > r.left - MARGIN && x < r.right + MARGIN && y > r.top - MARGIN && y < r.bottom + MARGIN) return true;
  }
  return false;
}
