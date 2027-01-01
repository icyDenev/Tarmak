import type { CityConfig, SteeringId, TimeId } from '../config';
import type { Session } from '../gameplay/session';
import type { InputManager } from '../input/input';
import { CAMERA_NAMES } from '../engine/cameraRig';
import { isTouch } from '../settings';
import { readCondition } from '../vehicles/condition';
import { clamp } from '../util';
import type { HudCue } from '../contracts/hudCue';
import type { CarDamage, Fault } from '../vehicles/damage';
import type { City } from '../world/city';
import { landAt } from '../world/terrain';
import type { CityMap } from '../world/osmLoader';
import { ConditionView } from './conditionView';
import { h, icon } from './dom';
import { drawCityMap, drawing, type MapView } from './mapDrawing';
import { Telemetry } from './telemetry';

export interface HudHooks {
  input: InputManager;
  onPause: () => void;
  onCamera: () => void;
  onTime: () => void;
  onUnits: () => void;
  onTow: () => void;
  onCondition: (open: boolean) => void;
}
const TIME_NAMES: Record<TimeId, string> = { day: 'Day', golden: 'Golden hour', night: 'Night, wet roads' };
const FAULTS: Record<Fault, string> = {
  radiator: 'Radiator leaking', overheating: 'Engine overheating', engine: 'Engine dead', suspension: 'Suspension broken', leak: 'Tyre losing air', tyre: 'Tyre burst',
  wheel: 'Lost a wheel', steering: 'Steering bent', gearbox: 'Gearbox damaged', battery: 'Battery dead', overturned: 'Car overturned',
};
/** What to say, or nothing where the screen shows it already. */
function wording(c: HudCue): string {
  switch (c.kind) {
    case 'fault': return FAULTS[c.part];
    case 'heat': return `Heat ${c.level}`;
    case 'busted': return 'BUSTED';
    // How to drive and look around stands on the loading screen.
    case 'start': return c.wanted ? 'Police behind you: get moving' : '';
    case 'camera': return `${CAMERA_NAMES[c.index]} camera`;
    case 'time': return TIME_NAMES[c.time];
  }
}

/** Setting a text makes the browser lay out the page again, even when it is the same text. */
const write = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

const SHEET = { land: '#15181b', water: '#17456b', park: '#1d3324', building: '#22262a', casing: '#0c0e10', road: '#a9aaa3', walk: '#5d5a68', minWidth: 3 };

/** In-game overlay: speed, map, street name, heat, busted bar and touch controls. Everything keeps to the edges; the road stays free. */
export class Hud {
  readonly el: HTMLElement;
  private speed = h('b', {}, '0');
  private unit = h('span', {}, 'km/h');
  private gear = h('i', {}, 'N');
  private map = h('canvas.minimap', { width: 240, height: 240 });
  private street = h('p.street');
  private note = h('p.note');
  private heat: HTMLElement;
  private pips: HTMLElement[];
  private clock = h('span.clock', {}, '0:00');
  private busted: HTMLElement;
  private bustedFill = h('i');
  private tow: HTMLElement;
  private reason = h('small');
  /** The one place for news, at the top. It shows one thing at a time. */
  private slot: HTMLElement;
  private pads: HTMLElement;
  private left: HTMLElement;
  private wheel: HTMLElement;
  private condition: ConditionView;
  private telemetry: Telemetry;
  private wait = 0;
  private sheet: HTMLCanvasElement;
  private meter = h('p.meter', { hidden: true });
  private lastStreet = '';
  private streetTimer = 0;
  private noteTimer = 0;
  private wheelTurn = 0;

  constructor(private map2: CityMap, private outlines: Pick<City, 'outlines' | 'outlineVersion'>, city: CityConfig, private o: HudHooks, private wanted: boolean, private damage: CarDamage, open: boolean) {
    this.condition = new ConditionView(damage, open, (on) => {
      this.telemetry.button.setAttribute('aria-expanded', String(on));
      o.onCondition(on);
    });
    this.telemetry = new Telemetry(() => this.condition.toggle());
    this.telemetry.button.setAttribute('aria-expanded', String(open));
    if (map2.region) {
      this.sheet = document.createElement('canvas');
      this.spare = document.createElement('canvas');
      for (const c of [this.sheet, this.spare]) c.width = c.height = 1024;
    } else {
      this.sheet = drawCityMap(map2, 1600, SHEET);
      this.window = { x: 0, z: 0, half: map2.half };
    }
    this.pips = [1, 2, 3, 4, 5].map(() => h('i'));
    this.heat = h('div.heat', { hidden: !wanted, role: 'img', ariaLabel: 'Heat level 1' }, h('span', {}, 'Heat'), h('div', {}, ...this.pips), this.clock);
    this.busted = h('div.busted', { role: 'progressbar', ariaLabel: 'Busted', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', {}, 'BUSTED'), h('div', {}, this.bustedFill));
    this.street.style.background = city.sign.bg;
    this.street.style.color = city.sign.fg;

    const { touch } = o.input;
    const hold = (cls: string, label: string, key: 'left' | 'right' | 'throttle' | 'brake' | 'handbrake', content: Node | string) => {
      const b = h('button', { type: 'button', ariaLabel: label, className: `pad ${cls}` }, content);
      const set = (on: boolean) => {
        touch[key] = on;
        b.classList.toggle('on', on);
      };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        set(true);
        // A short tick under the thumb, where the phone can do that.
        navigator.vibrate?.(8);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(ev, () => set(false));
      return b;
    };
    this.left = h('div.steer', {}, hold('arrow', 'Steer left', 'left', icon('left')), hold('arrow', 'Steer right', 'right', icon('right')));
    this.wheel = this.makeWheel();
    this.pads = h('div.touch', { hidden: !isTouch() }, this.left, this.wheel,
      h('div.pedals', {}, hold('hand', 'Handbrake', 'handbrake', 'Drift'), hold('brake', 'Brake and reverse', 'brake', 'Brake'), hold('gas', 'Throttle', 'throttle', 'Gas')));
    const btn = (label: string, i: Parameters<typeof icon>[0], fn: () => void) => h('button.round', { type: 'button', ariaLabel: label, title: label, onclick: fn }, icon(i));
    this.tow = h('button.tow', { type: 'button', hidden: true, onclick: o.onTow }, this.reason, 'Repair and continue');
    this.slot = h('div.slot', {}, this.heat, this.note, this.tow, this.busted);
    this.el = h('div.hud', {},
      h('div.corner', {}, this.map, this.street, this.meter),
      h('div.tools', {}, this.telemetry.button, btn('Time of day', 'sun', o.onTime), btn('Camera', 'camera', o.onCamera), btn('Pause', 'pause', o.onPause)),
      this.telemetry.list, this.condition.el,
      h('button.speed', { type: 'button', ariaLabel: 'Switch speed units', onclick: o.onUnits }, this.speed, h('div', {}, this.unit, this.gear)),
      this.pads, this.slot);
    this.fill();
  }

  /** Decide what the slot at the top shows: what ends the drive comes first. */
  private fill() {
    const what = this.bustedNow ? 'busted' : !this.tow.hidden ? 'tow' : this.noteTimer > 0 ? 'note' : this.wanted ? 'heat' : '';
    if (this.slot.dataset.show !== what) this.slot.dataset.show = what;
  }
  private bustedNow = false;

  private makeWheel() {
    const w = h('div.wheel', { role: 'slider', ariaLabel: 'Steering wheel', 'aria-valuemin': -100, 'aria-valuemax': 100 }, h('i'), h('b'));
    let id = -1;
    let last = 0;
    const angle = (e: PointerEvent) => {
      const r = w.getBoundingClientRect();
      return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2);
    };
    w.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      id = e.pointerId;
      w.setPointerCapture(id);
      last = angle(e);
    });
    w.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      let d = angle(e) - last;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      last += d;
      this.wheelTurn = clamp(this.wheelTurn + d / 1.9, -1, 1);
      this.o.input.touch.wheel = this.wheelTurn;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId === id) id = -1;
    };
    w.addEventListener('pointerup', end);
    w.addEventListener('pointercancel', end);
    this.wheelFree = () => id < 0;
    return w;
  }
  private wheelFree = () => true;

  setSteering(mode: SteeringId) {
    this.left.hidden = mode !== 'buttons';
    this.wheel.hidden = mode !== 'wheel';
  }
  setMeter(on: boolean) {
    this.meter.hidden = !on;
  }
  /** Say how fast the game runs. Times are in milliseconds for one frame. */
  showMeter(fps: number, slowest: number, game: number, picture: number, sharpness: number) {
    this.meter.textContent = `${Math.round(fps)} fps, slowest ${Math.round(slowest)} ms\nGame ${game.toFixed(1)} ms\nPicture ${picture.toFixed(1)} ms\nSharpness ${Math.round(sharpness * 100)}%`;
  }
  /** Tell the player something. A new cue takes the place of the one before it. */
  cue(c: HudCue) {
    const text = wording(c);
    if (c.severity !== 'info') this.glow(c.severity === 'critical');
    if (c.kind === 'fault') this.reason.textContent = text;
    if (!text) return;
    this.note.textContent = text;
    this.note.className = `note on ${c.severity}`;
    this.noteTimer = c.seconds ?? 1.8;
    this.fill();
  }

  /** The corners of the screen light up once: seen without looking away from the road. */
  private glow(strong: boolean) {
    const { classList } = this.el;
    classList.remove('hit', 'hard');
    // Reading the size makes the browser notice that the class was gone, so the animation starts again.
    void this.el.offsetWidth;
    classList.add('hit');
    classList.toggle('hard', strong);
  }

  /** Open or close the list of the car's parts. */
  toggleCondition() {
    this.condition.toggle();
  }

  /** Shown once the car can no longer drive. */
  offerTow(on: boolean) {
    this.tow.hidden = !on;
    this.fill();
  }

  update(dt: number, s: Session, units: 'kmh' | 'mph') {
    const v = s.player;
    write(this.speed, String(Math.round(v.speedKmh * (units === 'mph' ? 0.621371 : 1))));
    write(this.unit, units === 'mph' ? 'mph' : 'km/h');
    write(this.gear, v.reversing || v.forwardSpeed < -0.5 ? 'R' : v.speed < 0.3 && v.throttle < 0.05 ? 'N' : String(v.gear));
    if (this.noteTimer > 0 && (this.noteTimer -= dt) <= 0) this.note.className = 'note';

    if (this.wheelFree() && this.wheelTurn) {
      this.wheelTurn *= Math.exp(-9 * dt);
      if (Math.abs(this.wheelTurn) < 0.01) this.wheelTurn = 0;
      this.o.input.touch.wheel = this.wheelTurn;
    }
    if (!this.wheel.hidden) this.wheel.style.transform = `rotate(${this.wheelTurn * 109}deg)`;

    this.streetTimer -= dt;
    if (this.streetTimer <= 0) {
      this.streetTimer = 0.35;
      const p = this.map2.graph.nearest(v.x, v.z, 22, (e) => !!e.road.name && this.map2.graph.sameFloor(e, v.h, landAt(v.x, v.z)));
      const r = p && this.map2.graph.edges[p.edge].road;
      const name = r ? r.localName || r.name : '';
      if (name && name !== this.lastStreet) this.street.textContent = this.lastStreet = name;
      this.street.classList.toggle('on', !!name);
    }

    if (s.mode === 'wanted') {
      const lv = s.heat.level;
      this.pips.forEach((p, i) => {
        p.className = i < lv ? 'on' : '';
        p.style.setProperty('--next', i === lv ? String(s.heat.toNext) : '0');
      });
      this.heat.setAttribute('aria-label', `Heat level ${lv}`);
      const t = Math.floor(s.stats.seconds);
      write(this.clock, `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
    }
    const p = s.busted.progress;
    this.busted.classList.toggle('on', p > 0);
    this.bustedNow = p > 0 && !this.el.classList.contains('over');
    this.busted.classList.toggle('urgent', p > 0.65);
    this.bustedFill.style.transform = `scaleX(${p})`;
    this.busted.setAttribute('aria-valuenow', String(Math.round(p * 100)));
    // The pulse quickens as the bar fills.
    this.busted.style.setProperty('--beat', `${(0.62 - clamp((p - 0.65) / 0.35, 0, 1) * 0.4).toFixed(2)}s`);
    this.fill();
    // Ten times a second is plenty for what changes slowly.
    this.wait += dt;
    if (this.wait >= 0.1) {
      const c = readCondition(this.damage), imperial = units === 'mph';
      this.telemetry.update(c, imperial);
      this.condition.update(this.wait, c, imperial);
      this.wait = 0;
    }
    this.drawMap(s);
  }

  /** What the sheet shows, and the version of the city that it was drawn from. */
  private window: MapView = { x: Infinity, z: Infinity, half: 640 };
  private version = -1;
  /** A new sheet in the making, a little of it in every frame. */
  private spare: HTMLCanvasElement | null = null;
  private job: { steps: Generator<void>; view: MapView; version: number } | null = null;
  private moveSheet(x: number, z: number) {
    const { outlines, window: w } = this;
    const first = w.x === Infinity;
    if (!this.job && (Math.hypot(x - w.x, z - w.z) > 180 || this.version !== outlines.outlineVersion)) {
      const view = { x: Math.round(x), z: Math.round(z), half: 640 };
      this.job = { view, version: outlines.outlineVersion, steps: drawing(this.map2, this.spare!, SHEET, view, outlines.outlines()) };
    }
    if (!this.job) return;
    let done = false;
    do done = !!this.job.steps.next().done;
    while (first && !done);
    if (!done) return;
    [this.sheet, this.spare] = [this.spare!, this.sheet];
    this.window = this.job.view;
    this.version = this.job.version;
    this.job = null;
  }

  private drawMap(s: Session) {
    const g = this.map.getContext('2d')!;
    const n = this.map.width;
    const v = s.player;
    if (this.map2.region) this.moveSheet(v.x, v.z);
    const { x: mx, z: mz, half } = this.window;
    // Pixels per metre: zoom out with speed.
    const z = 0.95 - clamp(v.speed / 60, 0, 1) * 0.35;
    const k = this.sheet.width / (half * 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#0c0e10';
    g.fillRect(0, 0, n, n);
    g.translate(n / 2, n * 0.64);
    // Heading is up. Screen y grows to the south, as z does.
    g.rotate(v.yaw - Math.PI);
    g.scale(z / k, z / k);
    g.drawImage(this.sheet, -(v.x - mx + half) * k, -(v.z - mz + half) * k);
    const dot = (x: number, zz: number, color: string, r: number) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc((x - v.x) * k, (zz - v.z) * k, (r * k) / z, 0, 6.29);
      g.fill();
    };
    if (s.mode === 'wanted') {
      const on = (s.time * 3) % 1 < 0.5;
      for (const u of s.police.units) dot(u.car.x, u.car.z, on ? '#ff3347' : '#3d8bff', 5.5);
      if (s.police.heli.active) dot(s.police.heli.x, s.police.heli.z, '#ffffff', 4);
    }
    g.setTransform(1, 0, 0, 1, n / 2, n * 0.64);
    g.fillStyle = '#ffc629';
    g.strokeStyle = '#0b0c0e';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, -13);
    g.lineTo(9, 10);
    g.lineTo(0, 5);
    g.lineTo(-9, 10);
    g.closePath();
    g.stroke();
    g.fill();
  }
}
