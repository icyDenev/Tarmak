import type { CarConfig } from '../../config';
import { buildOf } from '../../contracts/build';
import type { MenuTab } from '../../contracts/menuTab';
import { measure, measureStock } from '../../mechanics/bench';
import { buildWith, fitParts, fitting, fittedOf, type FittedCar, type Parts, presetParts, refuses } from '../../mechanics/fitting';
import { layoutOf } from '../../mechanics/layout';
import { type Part, PARTS_OF, PRESETS, type Slot, SLOT_NAMES, SLOTS } from '../../mechanics/parts';
import type { Settings } from '../../settings';
import type { PlayerCar } from '../../vehicles/playerCar';
import { h } from '../dom';
import { explain } from './explain';
import { better, FIGURES, type FigureId } from './lessons';

export interface TuneHooks {
  settings: Settings;
  /** The car that is chosen. */
  car: () => CarConfig;
  /** The car on show, once it is there. */
  onShow: () => PlayerCar | null;
  changed: (key: keyof Settings) => void;
}

const SHOWN: FigureId[] = ['sprint', 'pull', 'top', 'stop', 'dry', 'wet', 'snow', 'rough', 'tough'];

/** The page where a car gets other parts: presets for everyone, single parts for those who like to choose. */
export function tunePage({ settings, car, onShow, changed }: TuneHooks): MenuTab {
  let parts!: Parts, fitted!: FittedCar, open: Slot | null = null, seen: PlayerCar | null = null, last = performance.now();
  let undo: Parts | null = null, known = '';
  const look = { inside: true, apart: false };

  const keep = () => {
    settings.builds = { ...settings.builds, [car().id]: buildWith(car(), parts) };
    changed('builds');
    known = '';
    refresh();
  };
  const fitPart = (slot: Slot, part: Part) => {
    const r = fitting(layoutOf(car()), parts, slot, part);
    if (!r) return;
    undo = parts;
    parts = r.parts;
    note.replaceChildren(r.changed.length ? h('span', {}, `Needs other parts too, so these were changed: ${r.changed.map((s) => `${SLOT_NAMES[s].toLowerCase()} to ${parts[s].name.toLowerCase()}`).join(', ')}.`) : '', r.changed.length ? back : '');
    note.hidden = !r.changed.length;
    keep();
  };
  const back = h('button.small', {
    type: 'button', onclick: () => {
      if (undo) parts = undo;
      undo = null;
      note.hidden = true;
      keep();
    },
  }, 'Undo');
  const note = h('div.fitnote', { role: 'status', hidden: true });

  const presets = PRESETS.map((p) => ({
    p, el: h('button.preset', {
      type: 'button', role: 'radio', onclick: () => {
        parts = presetParts(layoutOf(car()), p);
        undo = null;
        note.hidden = true;
        keep();
      },
    }, p.name),
  }));
  const good = h('strong'), cost = h('span'), about = h('p.gain', { role: 'status' }, good, ' ', cost);
  const figures = SHOWN.map((id) => {
    const value = h('b'), change = h('small');
    return { id, value, change, el: h('div.figure', {}, h('span', {}, FIGURES[id].name), value, change) };
  });
  const rows = SLOTS.map((slot) => {
    const name = h('span'), list = h('div.choices', { role: 'radiogroup', 'aria-label': SLOT_NAMES[slot], hidden: true });
    const head = h('button.fitslot', { type: 'button', 'aria-expanded': 'false', onclick: () => toggle(slot) }, h('strong', {}, SLOT_NAMES[slot]), name);
    return { slot, name, list, head, el: h('div.part', {}, head, list) };
  });
  const toggle = (slot: Slot) => {
    open = open === slot ? null : slot;
    for (const r of rows) {
      r.list.hidden = r.slot !== open;
      r.head.setAttribute('aria-expanded', String(r.slot === open));
      if (r.slot === open) fillChoices(r.slot, r.list);
    }
    rows.find((r) => r.slot === open)?.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const fillChoices = (slot: Slot, list: HTMLElement) => {
    const l = layoutOf(car());
    list.replaceChildren(
      h('button.learn', { type: 'button', onclick: () => explain(car(), parts, slot) }, `See how it works`),
      ...PARTS_OF[slot].map((part) => {
        const no = refuses(l, slot, part) ?? (fitting(l, parts, slot, part) ? null : 'Does not go together with this car.');
        return h('button.choice', { type: 'button', role: 'radio', 'aria-checked': String(parts[slot].id === part.id), 'aria-disabled': String(!!no), onclick: () => !no && fitPart(slot, part) },
          h('strong', {}, part.name), h('span', {}, no ?? part.note));
      }));
  };

  const press = (text: string, key: keyof typeof look) => {
    const b = h('button.small', {
      type: 'button', onclick: () => {
        look[key] = !look[key];
        // It can only be taken apart while one looks inside.
        if (key === 'apart' && look.apart) look.inside = true;
        if (key === 'inside' && !look.inside) look.apart = false;
        views();
      },
    }, text);
    return b;
  };
  const inside = press('See inside', 'inside'), apart = press('Pull apart', 'apart');
  const views = () => {
    inside.setAttribute('aria-pressed', String(look.inside));
    apart.setAttribute('aria-pressed', String(look.apart));
  };
  views();

  const el = h('div.tune', {},
    h('div.presets', { role: 'radiogroup', 'aria-label': 'Ready-made setups' }, ...presets.map((p) => p.el)), about,
    h('div.figures', {}, ...figures.map((f) => f.el)),
    h('div.views', {}, inside, apart),
    h('h3', {}, 'Single parts'), note, ...rows.map((r) => r.el));

  function refresh() {
    const c = car(), key = JSON.stringify([c.id, buildOf(settings.builds, c.id)]);
    if (key === known) return;
    // Another car: what was said about the last one no longer holds.
    if (fitted && fitted.id !== c.id) {
      note.hidden = true;
      undo = null;
    }
    known = key;
    parts = fitParts(c, buildOf(settings.builds, c.id));
    fitted = fittedOf(c, parts);
    const chosen = buildWith(c, parts).preset;
    const preset = PRESETS.find((p) => p.id === chosen);
    good.textContent = preset?.good ?? 'Your own mix of parts.';
    cost.textContent = preset?.cost ?? 'The figures show what it gains and loses.';
    for (const { p, el: b } of presets) b.setAttribute('aria-checked', String(p.id === chosen));
    for (const r of rows) {
      r.name.textContent = parts[r.slot].name;
      r.head.classList.toggle('own', parts[r.slot].id !== 'stock');
      if (r.slot === open) fillChoices(r.slot, r.list);
    }
    const now = measure(fitted), was = measureStock(c);
    for (const f of figures) {
      const d = better(FIGURES[f.id], was, now), felt = Math.abs(d) > 0.005;
      f.value.textContent = FIGURES[f.id].text(now);
      f.change.textContent = felt ? `${Math.max(1, Math.round(Math.abs(d) * 100))}% ${d > 0 ? 'better' : 'worse'}` : 'As stock';
      f.change.dataset.way = felt ? (d > 0 ? 'up' : 'down') : '';
    }
  }

  return {
    id: 'tune', label: 'Tune', el, refresh,
    value: () => PRESETS.find((p) => p.id === buildOf(settings.builds, car().id).preset)?.name ?? 'Own mix',
    tick: () => {
      const at = performance.now(), dt = Math.min(0.1, (at - last) / 1000), now = el.isConnected && el.offsetParent !== null && look.inside ? onShow() : null;
      last = at;
      if (seen && seen !== now) seen.xray(null);
      seen = now;
      // A car that is still loading, or has just been swapped, is not the one that the parts are for.
      if (!now || !fitted || now.config.id !== fitted.id) return;
      now.xray(fitted, look.apart ? 1 : 0, open);
      now.idle(dt);
    },
  };
}
