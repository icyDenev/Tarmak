import { type Condition, healthColor, healthWord, SYSTEMS, type SystemId } from '../vehicles/condition';
import { h, icon } from './dom';

/** Something about the car that is not as it should be. */
export interface Alert {
  id: string;
  name: string;
  value: string;
  health: number;
}

/** A part is shown from the first health downwards, and goes away again above the second, so that it never flickers. */
const SHOWS = 0.72, CLEARS = 0.8;
const SYSTEM_NAMES: Record<SystemId, string> = { engine: 'Engine', radiator: 'Radiator', gearbox: 'Gearbox', battery: 'Battery', steering: 'Steering', suspension: 'Suspension' };
const TYRES = ['Front left', 'Front right', 'Rear left', 'Rear right'];

/** What the driver has to know about the car, the worst first. Nothing for a sound car. `before` holds what was shown last time. */
export function alerts(c: Condition, imperial: boolean, before: ReadonlySet<string> = new Set()): Alert[] {
  const all: Alert[] = [
    { id: 'heat', name: 'Engine', value: imperial ? `${Math.round(c.heat * 1.8 + 32)} °F` : `${Math.round(c.heat)} °C`, health: c.cool },
    { id: 'coolant', name: 'Coolant', value: `${Math.ceil(c.coolant * 100)}%`, health: c.coolant },
    ...c.tyres.map((t, i) => ({ id: `tyre${i}`, name: TYRES[i], value: t.gone ? 'lost' : imperial ? `${Math.round(t.bar * 14.504)} psi` : `${t.bar.toFixed(1)} bar`, health: t.health })),
    ...SYSTEMS.map((id) => ({ id, name: SYSTEM_NAMES[id], value: healthWord(c.systems[id]).toLowerCase(), health: c.systems[id] })),
  ];
  // A leaking radiator matters through the coolant that it loses.
  const shown = all.filter((a) => a.health < (before.has(a.id) ? CLEARS : SHOWS) && !(a.id === 'radiator' && c.coolant < SHOWS));
  return shown.sort((a, b) => a.health - b.health);
}

/** The button for the car's condition, and next to it only what has gone wrong. */
export class Telemetry {
  readonly button: HTMLButtonElement;
  readonly list = h('div.alerts', { role: 'status' });
  private count = h('b', { hidden: true });
  private known = new Set<string>();
  private rows = new Map<string, { el: HTMLElement; value: HTMLElement }>();

  constructor(onToggle: () => void) {
    this.button = h('button.round.car', { type: 'button', ariaLabel: 'Car condition', title: 'Car condition', onclick: onToggle }, icon('car'), this.count);
  }

  update(c: Condition, imperial: boolean) {
    const now = alerts(c, imperial, this.known);
    this.known = new Set(now.map((a) => a.id));
    for (const [id, r] of this.rows) if (!this.known.has(id)) {
      r.el.remove();
      this.rows.delete(id);
    }
    now.forEach((a, i) => {
      let r = this.rows.get(a.id);
      if (!r) {
        const value = h('b');
        this.rows.set(a.id, (r = { value, el: h('p', {}, h('i'), h('span', {}, a.name), value) }));
      }
      if (r.value.textContent !== a.value) r.value.textContent = a.value;
      r.el.style.setProperty('--health', healthColor(a.health));
      r.el.classList.toggle('bad', a.health < 0.25);
      // Moving an element starts its animation again, so only those that are out of place move.
      if (this.list.children[i] !== r.el) this.list.insertBefore(r.el, this.list.children[i] ?? null);
    });
    const text = now.length ? String(now.length) : '';
    if (this.count.textContent !== text) {
      this.count.textContent = text;
      this.count.hidden = !text;
      this.button.setAttribute('aria-label', text ? `Car condition, ${text} ${now.length === 1 ? 'problem' : 'problems'}` : 'Car condition');
    }
    this.button.style.setProperty('--health', now.length ? healthColor(now[0].health) : 'transparent');
  }
}
