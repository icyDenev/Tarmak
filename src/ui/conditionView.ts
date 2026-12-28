import * as THREE from 'three';
import { clamp, clamp01, damp } from '../util';
import { PARTS, ZONES, type CarModel, type PartBox, type PartId, type ZoneId } from '../vehicles/carFormat';
import { type BodyZone, type Condition, healthColor, healthWord, PANES, readCondition, SYSTEMS, type SystemId } from '../vehicles/condition';
import type { Crumple } from '../vehicles/crumple';
import type { CarDamage } from '../vehicles/damage';
import { h } from './dom';

/** Size of the drawing in CSS pixels. */
const W = 112, H = 124;
/** Room left at each side for the pressures. */
const SIDE = 25;
/** Colours glide to their new value this fast, per second. */
const GLIDE = 5;
/** Height at which the bodywork is sampled for the plan view. */
const HIP = 0.6;
const LABELS: Record<SystemId, string> = { engine: 'Engine', radiator: 'Radiator', gearbox: 'Gearbox', battery: 'Battery', steering: 'Steering', suspension: 'Suspension' };
const TYRES = ['front left', 'front right', 'rear left', 'rear right'];

/** Points of a shape on the undamaged car: x to its left, z forward, in metres. */
type Shape = [number, number][];

/** Cut the car, seen from above, into its zones. Works from the boxes of the real panels, so every car gets its own drawing. */
export function planOf(model: CarModel, crumple: Crumple) {
  const { outline, hl, hw } = crumple;
  const box = (id: PartId): PartBox => model.parts[PARTS.indexOf(id)];
  const pane = (id: ZoneId): PartBox => model.zones[ZONES.indexOf(id)];
  const front = (b: PartBox, or: number) => (b.half.x ? b.center.z + b.half.z : or);
  const back = (b: PartBox, or: number) => (b.half.x ? b.center.z - b.half.z : or);

  // From the nose to the tail. Each line keeps some distance from the last, whatever the model says.
  const cuts = [hl * 0.8, front(box('hood'), 0) ? back(box('hood'), hl * 0.35) : hl * 0.35, front(box('roof'), hl * 0.05), back(box('roof'), -hl * 0.4), front(box('hatch'), -hl * 0.55), -hl * 0.84];
  // The boot lid often includes the rear window; only the metal behind the glass is drawn as boot.
  cuts[4] = Math.min(cuts[3] - hl * 0.14, Math.max(-hl * 0.62, back(pane('rear'), cuts[4]) + 0.15));
  for (let i = 1; i < 5; i++) cuts[i] = clamp(cuts[i], cuts[5] + hl * 0.12 * (5 - i), cuts[i - 1] - hl * 0.12);
  const [nose, cowl, roofF, roofR, boot, tail] = cuts;
  const doorF = clamp(front(box('doorL'), hl * 0.3), -hl * 0.1, nose - hl * 0.2), doorR = clamp(back(box('doorL'), -hl * 0.25), tail + hl * 0.2, doorF - hl * 0.25);

  /** Half width of the bodywork at a distance along the car. */
  const wide = (z: number) => {
    let w = 0;
    const n = outline.length / 2;
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n;
      const z0 = outline[k * 2 + 1], z1 = outline[m * 2 + 1];
      if (Math.min(z0, z1) > z || Math.max(z0, z1) < z || z0 === z1) continue;
      w = Math.max(w, Math.abs(outline[k * 2] + ((outline[m * 2] - outline[k * 2]) * (z - z0)) / (z1 - z0)));
    }
    // Rounded off towards the corners, which the outline leaves out.
    const end = clamp01((Math.abs(z) - hl * 0.78) / (hl * 0.22));
    return (w || hw * 0.8) * (1 - 0.16 * end * end);
  };
  const lane = (z: number) => wide(z) * 0.68;
  /** A band between two edges that run along the car. */
  const band = (z0: number, z1: number, a: (z: number) => number, b: (z: number) => number, steps = 7): Shape => {
    const zs = Array.from({ length: steps + 1 }, (_, i) => z0 + ((z1 - z0) * i) / steps);
    return [...zs.map((z): [number, number] => [a(z), z]), ...zs.reverse().map((z): [number, number] => [b(z), z])];
  };
  const across = (z0: number, z1: number, w: (z: number) => number) => band(z0, z1, (z) => -w(z), w);
  /** Bumpers bow outwards, so their ends get points across the car as well. */
  const bumper = (end: number, inner: number): Shape => {
    const s = Math.sign(end);
    const face = [-1, -0.75, -0.4, 0, 0.4, 0.75, 1].map((u): [number, number] => [u * wide(end * 0.97), end - s * hl * 0.05 * u * u]);
    return [...face, [wide(inner), inner], [lane(inner), inner], [0, inner], [-lane(inner), inner], [-wide(inner), inner]];
  };
  const left = (z0: number, z1: number) => band(z0, z1, lane, wide), right = (z0: number, z1: number) => band(z0, z1, (z) => -lane(z), (z) => -wide(z));
  const glass = (z: number) => lane(z) * 0.95;
  const body: Record<BodyZone, Shape> = {
    bumperF: bumper(hl, nose), hood: across(nose, cowl, lane), roof: across(roofF, roofR, (z) => lane(z) * 0.86), hatch: across(boot, tail, lane), bumperR: bumper(-hl, tail),
    fenderFL: left(nose, doorF), fenderFR: right(nose, doorF), doorL: left(doorF, doorR), doorR: right(doorF, doorR), quarterL: left(doorR, tail), quarterR: right(doorR, tail),
  };
  const slope = (z0: number, z1: number, a: number, b: number) => across(z0, z1, (z) => glass(z) * (a + ((b - a) * (z - z0)) / (z1 - z0)));
  const panes = { windshield: slope(cowl, roofF, 1, 0.86), rear: slope(roofR, boot, 0.86, 1) };
  const head = wide(hl * 0.95) * 0.7, rearLamp = wide(-hl * 0.95) * 0.7;
  const lamps = { headL: [head, hl * 0.89], headR: [-head, hl * 0.89], tailL: [rearLamp, -hl * 0.91], tailR: [-rearLamp, -hl * 0.91] } as const;
  return { body, panes, lamps };
}

/** Small plan of the player's car with the state of its parts, tyres and engine. A tap opens the list of what works. */
export class ConditionView {
  readonly el: HTMLButtonElement;
  private canvas = h('canvas');
  private temp = h('b');
  private level = h('b');
  private tempBar = h('i');
  private levelBar = h('i');
  private rows: Record<string, { word: HTMLElement; bar: HTMLElement }> = {};
  private plan: ReturnType<typeof planOf>;
  /** Shown health of everything that is coloured, on its way to the real one. */
  private shown = new Map<string, number>();
  private wait = 0;
  private drawn = '';
  private spoken = '';
  private p = new THREE.Vector3();

  constructor(private damage: CarDamage, open: boolean, onToggle: (open: boolean) => void) {
    this.plan = planOf(damage.model, damage.crumple);
    const ratio = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
    this.canvas.width = W * ratio;
    this.canvas.height = H * ratio;
    this.canvas.getContext('2d')!.scale(ratio, ratio);
    const gauge = (name: string, value: HTMLElement, bar: HTMLElement) => h('span.gauge', {}, h('small', {}, name), value, h('u', {}, bar));
    this.el = h('button.condition', { type: 'button', onclick: () => {
      const on = this.el.classList.toggle('open');
      this.el.setAttribute('aria-expanded', String(on));
      onToggle(on);
    } },
      h('span.parts', {}, ...SYSTEMS.map((id) => {
        const word = h('em'), bar = h('i');
        this.rows[id] = { word, bar };
        return h('span', {}, h('span', {}, LABELS[id]), word, h('u', {}, bar));
      })),
      h('span.gauges', {}, gauge('Temp', this.temp, this.tempBar), gauge('Coolant', this.level, this.levelBar)),
      this.canvas);
    this.el.classList.toggle('open', open);
    this.el.setAttribute('aria-expanded', String(open));
  }

  /** Redraws at most ten times a second, and only when something has changed. */
  update(dt: number, units: 'kmh' | 'mph') {
    this.wait += dt;
    if (this.wait < 0.1) return;
    const step = this.wait;
    this.wait = 0;
    const c = readCondition(this.damage);
    const ease = (key: string, to: number) => {
      const was = this.shown.get(key) ?? to;
      const now = Math.abs(was - to) < 0.01 ? to : damp(was, to, GLIDE, step);
      this.shown.set(key, now);
      return now;
    };
    const imperial = units === 'mph';
    const bars = c.tyres.map((t) => (t.gone ? '–' : imperial ? String(Math.round(t.bar * 14.504)) : t.bar.toFixed(1)));
    const temp = imperial ? `${Math.round(c.heat * 1.8 + 32)} °F` : `${Math.round(c.heat)} °C`;
    const level = `${Math.ceil(c.coolant * 100)}%`;
    const tyres = c.tyres.map((t, i) => ease(`tyre${i}`, t.health));
    const body = Object.fromEntries(Object.entries(c.body).map(([k, z]) => [k, ease(k, z.health)])) as Record<BodyZone, number>;
    const cool = ease('cool', c.cool), coolant = ease('coolant', c.coolant);
    const systems = SYSTEMS.map((id) => ease(id, c.systems[id]));

    const { d } = this.damage.crumple;
    let dents = 0;
    for (let i = 0; i < d.length; i += 4) dents += Math.abs(d[i]) + Math.abs(d[i + 2]);
    const key = [temp, level, ...bars, ...[...tyres, ...Object.values(body), cool, coolant, ...systems].map((v) => v.toFixed(2)), ...PANES.map((id) => c.panes[id].health), ...c.tyres.map((t) => t.toe.toFixed(2)), dents.toFixed(2), document.fonts.status].join();
    if (key === this.drawn) return;
    this.drawn = key;

    const fill = (bar: HTMLElement, share: number, health: number) => {
      bar.style.transform = `scaleX(${clamp(share, 0.04, 1)})`;
      bar.style.background = healthColor(health);
    };
    this.temp.textContent = temp;
    this.level.textContent = level;
    fill(this.tempBar, (c.heat - 40) / 100, cool);
    fill(this.levelBar, coolant, coolant);
    SYSTEMS.forEach((id, i) => {
      this.rows[id].word.textContent = healthWord(c.systems[id]);
      fill(this.rows[id].bar, systems[i], systems[i]);
    });
    this.draw(c, body, tyres, bars);
    const said = `Car condition. Engine ${temp}, coolant ${level}. Tyres: ${c.tyres.map((t, i) => `${TYRES[i]} ${t.gone ? 'lost' : `${bars[i]} ${imperial ? 'psi' : 'bar'}`}`).join(', ')}. ${SYSTEMS.map((id) => `${LABELS[id]} ${healthWord(c.systems[id]).toLowerCase()}`).join(', ')}.`;
    if (said !== this.spoken) this.el.setAttribute('aria-label', (this.spoken = said));
  }

  private draw(c: Condition, body: Record<BodyZone, number>, tyres: number[], bars: string[]) {
    const g = this.canvas.getContext('2d')!;
    const { crumple, model } = this.damage;
    const k = Math.min((H - 6) / (crumple.hl * 2), (W - SIDE * 2 - 8) / (crumple.hw * 2));
    g.clearRect(0, 0, W, H);
    /** Where a point of the undamaged car is now, on the drawing. The nose is up and the car's left is left. */
    const at = (x: number, z: number): [number, number] => {
      crumple.sample(x, HIP, z, this.p);
      return [W / 2 - (x + this.p.x) * k, H / 2 - (z + this.p.z) * k];
    };
    const path = (s: Shape) => {
      g.beginPath();
      for (const [x, z] of s) g.lineTo(...at(x, z));
      g.closePath();
    };
    const missing = () => {
      g.setLineDash([2, 2]);
      g.lineWidth = 1;
      g.strokeStyle = healthColor(0);
      g.stroke();
      g.setLineDash([]);
    };

    g.font = "700 13px 'Overpass Variable', 'Arial Narrow', Arial, sans-serif";
    g.textBaseline = 'middle';
    model.hubs.forEach((hub, i) => {
      const side = i % 2 ? 1 : -1;
      const y = H / 2 - hub.z * k;
      g.save();
      g.translate(W / 2 + side * (crumple.hw * k + 0.5), y);
      // Seen from above, a wheel that points to the right turns clockwise.
      g.rotate(c.tyres[i].toe);
      g.beginPath();
      g.roundRect(-3.5, -9.5, 7, 19, 2.5);
      if (c.tyres[i].gone) missing();
      else {
        g.fillStyle = healthColor(tyres[i]);
        g.fill();
      }
      g.restore();
      g.fillStyle = tyres[i] > 0.9 ? '#f3f1ea' : healthColor(tyres[i]);
      g.textAlign = i % 2 ? 'left' : 'right';
      g.fillText(bars[i], W / 2 + side * (crumple.hw * k + 8), y + 1);
    });

    g.lineJoin = 'round';
    for (const [id, shape] of Object.entries(this.plan.body) as [BodyZone, Shape][]) {
      path(shape);
      if (c.body[id].gone) {
        missing();
        continue;
      }
      g.fillStyle = healthColor(body[id]);
      g.fill();
      g.lineWidth = 1.4;
      g.strokeStyle = '#121417';
      g.stroke();
    }
    for (const id of ['windshield', 'rear'] as const) {
      path(this.plan.panes[id]);
      const { health, gone } = c.panes[id];
      if (gone) {
        missing();
        continue;
      }
      g.fillStyle = health < 1 ? healthColor(health) : '#3a4650';
      g.fill();
      g.lineWidth = 1.4;
      g.strokeStyle = '#121417';
      g.stroke();
    }
    for (const [id, [x, z]] of Object.entries(this.plan.lamps) as [keyof typeof this.plan.lamps, readonly [number, number]][]) {
      const lamp = c.panes[id];
      g.beginPath();
      g.arc(...at(x, z), 2.1, 0, 6.29);
      g.fillStyle = lamp.health < 1 ? '#121417' : id.startsWith('head') ? '#fff6dc' : '#ffd9d2';
      g.fill();
      if (lamp.health < 1) {
        g.lineWidth = 1;
        g.strokeStyle = healthColor(0);
        g.stroke();
      }
    }
  }
}
