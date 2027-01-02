import { CARS, CITIES, OWN_CARS, carById, cityById, type CityId, type ModeId, type TimeId, type WeatherId } from '../config';
import { buildOf } from '../contracts/build';
import type { MenuTab } from '../contracts/menuTab';
import { fit } from '../mechanics/fit';
import { hasCity, loadCity } from '../world/osmLoader';
import { h, icon, segmented } from './dom';
import type { FreeSpace } from './garage3d';
import { drawCityMap } from './mapDrawing';
import type { SettingsHooks } from './settingsPanel';
import { settingsPanel } from './settingsPanel';
import { workshop, type WorkshopHooks } from './workshop';

export interface GarageHooks extends SettingsHooks, Pick<WorkshopHooks, 'onPreview'> {
  onCar: () => void;
  onCity: () => void;
  onDrive: () => void;
  /** Pages that others add. They stand before the settings. */
  pages?: MenuTab[];
}

const TIME_OPTIONS: [TimeId, string, string][] = [
  ['day', 'Day', 'Clear light'],
  ['golden', 'Golden hour', 'Low sun'],
  ['night', 'Night', 'Neon and lamps'],
];
const WEATHER_OPTIONS: [WeatherId, string, string][] = [
  ['clear', 'Dry', 'Full grip'],
  ['rain', 'Rain', 'Puddles and spray'],
  ['snow', 'Snow', 'Little grip'],
];
const MODE_OPTIONS = [['drive', 'Normal Drive'], ['wanted', 'Wanted']] as const satisfies [ModeId, string][];
const RULES: Record<ModeId, string> = {
  drive: 'Free roam with traffic. No police, no timer.',
  wanted: 'Outrun the police. Pinned within 5 ft at 10 km/h or less for 5 seconds, and you are busted.',
};
const ICONS: Record<string, Parameters<typeof icon>[0]> = { car: 'car', city: 'map', conditions: 'sun', tune: 'parts', controls: 'gear' };
const nameOf = <T extends string>(options: readonly (readonly [T, string, ...string[]])[], id: T) => options.find((o) => o[0] === id)![1];

/**
 * What lies over the showroom. At first only the car's name, the mode, Drive and the tabs; a tab opens its page and
 * closes it again. The car itself is drawn by GarageScene behind it.
 */
export class GarageUI {
  readonly el: HTMLElement;
  private tabs = new Map<string, HTMLButtonElement>();
  private pages: MenuTab[];
  private open: MenuTab | null = null;
  private thumbs = new Map<CityId, HTMLCanvasElement>();
  private offline: HTMLElement;
  private bench: ReturnType<typeof workshop>;
  private body = h('div.page');
  private title = h('h2');
  private value = h('p');
  private panel: HTMLElement;
  private header: HTMLElement;
  private dock: HTMLElement;
  private car = h('h2');
  private place = h('p');
  private mode: ReturnType<typeof segmented<ModeId>>;
  private space: FreeSpace = { x: 0.5, y: 0.5, w: 1, h: 1 };
  /** The panels have moved, so the free space has to be measured again. */
  private moved = true;

  constructor(private o: GarageHooks) {
    const s = o.settings;
    const settings = settingsPanel({ ...o, changed: (k) => { o.changed(k); this.refreshValues(); } });
    this.pages = [
      this.carPage(), this.cityPage(), this.conditionsPage(), ...(o.pages ?? []),
      { id: 'controls', label: 'Settings', value: () => `${{ tilt: 'Tilt', buttons: 'Button', wheel: 'Wheel' }[s.steering]} steering`, ...settings },
    ];
    this.offline = h('p.offline', { hidden: true }, icon('check'), 'Ready for Offline Play');
    this.bench = workshop({
      onPreview: o.onPreview,
      onOpen: () => this.el.classList.add('fitting'),
      onDone: (id) => {
        this.el.classList.remove('fitting');
        // A car that was just taken apart may have been the chosen one.
        s.car = id ?? carById(s.car).id;
        o.onCar();
        this.show('car');
      },
    });
    const tab = (p: MenuTab) => {
      const b = h('button', { type: 'button', role: 'tab', onclick: () => (this.open === p ? this.close() : this.show(p.id)) }, icon(ICONS[p.id] ?? 'plus'), h('span', {}, p.label));
      this.tabs.set(p.id, b);
      return b;
    };
    this.mode = segmented<ModeId>('Mode', MODE_OPTIONS, s.mode, (v) => {
      s.mode = v;
      o.changed('mode');
      this.refreshValues();
    });
    this.header = h('header', {}, h('h1', {}, 'Tarmak'), this.offline);
    this.panel = h('section.panel', { role: 'tabpanel', hidden: true },
      h('div.head', {}, this.title, this.value, h('button.close', { type: 'button', ariaLabel: 'Close', onclick: () => this.close() }, icon('close'))),
      this.body);
    this.dock = h('div.dock', {},
      h('div.chosen', {}, this.car, this.place),
      this.mode.el,
      h('button.drive', { type: 'button', onclick: o.onDrive }, h('span', {}, 'Drive')));
    this.el = h('main.garage', {}, this.header, this.bench.el, this.panel, this.dock, h('nav.tabs', { role: 'tablist' }, ...this.pages.map(tab)));
    const watch = new ResizeObserver(() => { this.moved = true; });
    for (const e of [this.el, this.panel, this.dock, this.bench.el]) watch.observe(e);
    this.close();
  }

  setOffline() {
    this.offline.hidden = false;
  }

  /** Files dropped on the page. */
  drop(files: File[]) {
    void this.bench.open(files);
  }

  /** Draw the small street plans once the page is idle. */
  async loadThumbs() {
    for (const c of CITIES) {
      if (!hasCity(c.id)) continue;
      try {
        const map = await loadCity(c.id, this.o.settings.quality);
        this.thumbs.set(c.id, drawCityMap(map, 220, { land: '#1c1f23', water: '#1d4a70', park: '#23382a', road: '#e9e6da', minWidth: 0.9 }));
        if (this.open?.id === 'city') this.open.refresh?.();
      } catch {
        // The card stays without a picture; pressing Drive reports the problem.
      }
      await new Promise((r) => setTimeout(r, 60));
    }
  }

  private refreshValues() {
    const s = this.o.settings, c = cityById(s.city);
    this.car.textContent = carById(s.car).name;
    this.place.textContent = s.mode === 'wanted' ? RULES.wanted : `${c.id === 'miami-beach' ? c.district : c.name}, ${this.sky().toLowerCase()}. ${RULES.drive}`;
    this.mode.set(s.mode);
    this.value.textContent = this.open?.value() ?? '';
  }
  private sky() {
    const s = this.o.settings;
    return `${nameOf(TIME_OPTIONS, s.time)}, ${nameOf(WEATHER_OPTIONS, s.weather).toLowerCase()}`;
  }
  /** Re-read settings that changed elsewhere, such as a fallback from tilt to buttons. */
  refresh() {
    this.refreshValues();
    for (const p of this.pages) p.refresh?.();
  }
  tick() {
    for (const p of this.pages) p.tick?.();
  }

  /** Turn to a page. */
  show(id: string) {
    const page = this.pages.find((p) => p.id === id);
    if (!page) return;
    this.open = page;
    page.refresh?.();
    this.title.textContent = page.label;
    this.body.replaceChildren(page.el);
    this.body.scrollTop = 0;
    this.update();
  }
  /** Whether the player is choosing something. */
  get busy() {
    return !!this.open || this.el.classList.contains('fitting');
  }
  /** Put the open page away, so that only the car and Drive are left. */
  close() {
    this.open = null;
    this.body.replaceChildren();
    this.update();
  }
  private update() {
    this.panel.hidden = !this.open;
    this.el.classList.toggle('paged', !!this.open);
    for (const [id, b] of this.tabs) b.setAttribute('aria-selected', String(id === this.open?.id));
    this.refreshValues();
    this.moved = true;
  }

  /** The part of the window that no panel covers. */
  free(): FreeSpace {
    if (!this.moved || !this.el.isConnected) return this.space;
    this.moved = false;
    const W = window.innerWidth, H = window.innerHeight;
    const box = (e: HTMLElement) => e.getBoundingClientRect();
    const fitting = this.el.classList.contains('fitting');
    const page = fitting ? box(this.bench.el) : this.open ? box(this.panel) : null;
    const top = box(this.header).bottom;
    let left = 0, bottom = fitting ? H : box(this.dock).top;
    if (page && W < H) bottom = page.top;
    else if (page) left = page.right;
    this.space = { x: (left + W) / 2 / W, y: (top + bottom) / 2 / H, w: (W - left) / W, h: (bottom - top) / H };
    return this.space;
  }

  // ---- the pages --------------------------------------------------------------------------------

  /** A card to choose with. After the choice its page is brought up to date. */
  private card(on: boolean, pick: () => void, ...c: (Node | string)[]) {
    return h('button.card', { type: 'button', 'aria-pressed': on, onclick: () => {
      pick();
      this.open?.refresh?.();
      this.refreshValues();
    } }, ...c);
  }

  private carPage(): MenuTab {
    const s = this.o.settings, el = h('div.cars');
    const refresh = () => {
      const c = carById(s.car), fitted = fit(c, buildOf(s.builds, c.id)), color = s.colors[c.id] ?? c.colors[0];
      const bar = (label: string, value: string, f: number) => h('div.stat', {}, h('span', {}, label), h('b', {}, value), h('i', {}, h('u', { style: { width: `${Math.round(Math.min(1, f) * 100)}%` } })));
      const kmh = s.units === 'kmh';
      el.replaceChildren(
        h('div.cards', {},
          ...[...OWN_CARS, ...CARS].map((k) => this.card(s.car === k.id, () => { s.car = k.id; this.o.onCar(); }, h('strong', {}, k.name), h('small', {}, k.kind))),
          h('button.card.add', { type: 'button', onclick: () => this.bench.pick() }, h('strong', {}, icon('plus'), 'Your own'), h('small', {}, 'GLB, FBX or ZIP'))),
        h('div.paints', { role: 'radiogroup', ariaLabel: 'Paint colour' }, ...c.colors.map((k, i) => h('button', { type: 'button', role: 'radio', 'aria-checked': k === color, ariaLabel: `Paint ${i + 1}`, style: { backgroundColor: k }, onclick: () => { s.colors[c.id] = k; this.o.onCar(); refresh(); } }))),
        h('p.hint', {}, c.blurb),
        h('div.stats', {},
          bar('Top speed', kmh ? `${Math.round(fitted.topKmh)} km/h` : `${Math.round(fitted.topKmh * 0.621371)} mph`, fitted.topKmh / 325),
          bar('Acceleration', `${fitted.accel.toFixed(1)} m/s²`, fitted.accel / 10.8),
          bar('Grip', `${fitted.grip.toFixed(2)} g`, fitted.grip / 1.36),
          bar('Mass', `${Math.round(fitted.mass)} kg`, fitted.mass / 2240)),
        ...(c.load ? [
          h('div.row', {}, h('button.small', { type: 'button', onclick: () => void this.bench.adjust(c.id) }, 'Adjust'), h('button.small', { type: 'button', onclick: () => this.bench.remove(c.id, c.name) }, 'Remove')),
          ...(c.credit ? [h('p.credit', {}, `Model by ${c.credit.author}${c.credit.licence ? `, ${c.credit.licence}` : ''}`)] : []),
        ] : []),
      );
    };
    return { id: 'car', label: 'Garage', value: () => carById(s.car).name, el, refresh };
  }

  private cityPage(): MenuTab {
    const s = this.o.settings, el = h('div.cards.wide');
    const refresh = () => el.replaceChildren(...CITIES.map((c) => this.card(s.city === c.id, () => { s.city = c.id; this.o.onCity(); }, this.thumbs.get(c.id) ?? h('i.nothumb'), h('div', {}, h('strong', {}, c.name), h('small', {}, c.district)))));
    return { id: 'city', label: 'City', value: () => cityById(s.city).name, el, refresh };
  }

  private conditionsPage(): MenuTab {
    const s = this.o.settings, time = h('div.cards.skies'), weather = h('div.cards.skies');
    const sky = (on: boolean, id: string, name: string, note: string, pick: () => void) => this.card(on, pick, h('i.sky', { 'data-time': id }), h('strong', {}, name), h('small', {}, note));
    const refresh = () => {
      time.replaceChildren(...TIME_OPTIONS.map(([id, name, note]) => sky(s.time === id, id, name, note, () => { s.time = id; this.o.changed('time'); })));
      weather.replaceChildren(...WEATHER_OPTIONS.map(([id, name, note]) => sky(s.weather === id, id, name, note, () => { s.weather = id; this.o.changed('weather'); })));
    };
    return { id: 'conditions', label: 'Conditions', value: () => this.sky(), el: h('div', {}, h('h3', {}, 'Time of day'), time, h('h3', {}, 'Weather'), weather), refresh };
  }
}
