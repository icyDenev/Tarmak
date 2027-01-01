import { CARS, CITIES, OWN_CARS, carById, cityById, type CityId, type ModeId, type TimeId, type WeatherId } from '../config';
import type { MenuTab } from '../contracts/menuTab';
import { hasCity, loadCity } from '../world/osmLoader';
import { h, icon } from './dom';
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
  ['night', 'Night', 'Neon, street lamps and headlights'],
  ['golden', 'Golden hour', 'Low sun and long shadows'],
  ['day', 'Day', 'Clear light and hard shadows'],
];
const WEATHER_OPTIONS: [WeatherId, string, string][] = [
  ['clear', 'Dry', 'Full grip'],
  ['rain', 'Rain', 'Puddles and spray'],
  ['snow', 'Snow', 'Slush, little grip'],
];
const MODE_OPTIONS: [ModeId, string, string][] = [
  ['drive', 'Normal Drive', 'Free roam with traffic. No police, no timer.'],
  ['wanted', 'Wanted', 'Outrun the police from heat 1 to 5. Pinned within 5 ft at ≤ 10 km/h / 5 mph for 5 seconds and you are busted.'],
];

/** Launch screen overlay. The car itself is drawn by GarageScene behind it. */
export class GarageUI {
  readonly el: HTMLElement;
  private info: HTMLElement;
  private body: HTMLElement;
  private tabs = new Map<string, HTMLButtonElement>();
  private values = new Map<string, HTMLElement>();
  private tab = 'car';
  private thumbs = new Map<CityId, HTMLCanvasElement>();
  /** Pages that look after themselves; the others are lists of cards. */
  private pages: MenuTab[];
  private offline: HTMLElement;
  private bench: ReturnType<typeof workshop>;

  constructor(private o: GarageHooks) {
    const panel = settingsPanel({ ...o, changed: (k) => { o.changed(k); this.refreshValues(); } });
    this.pages = [...(o.pages ?? []), { id: 'controls', label: 'Settings', value: () => ({ tilt: 'Tilt', buttons: 'Buttons', wheel: 'Wheel' })[o.settings.steering], ...panel }];
    this.offline = h('p.offline', { hidden: true }, icon('check'), 'Ready for Offline Play');
    this.bench = workshop({
      onPreview: o.onPreview,
      onOpen: () => this.el.classList.add('fitting'),
      onDone: (id) => {
        this.el.classList.remove('fitting');
        if (id) o.settings.car = id;
        // A car that was just taken apart may have been the chosen one.
        else o.settings.car = carById(o.settings.car).id;
        o.onCar();
        this.refreshCar();
        this.show('car');
      },
    });
    this.info = h('section.carinfo');
    this.body = h('div.options');
    const tab = (id: string, label: string) => {
      const value = h('span');
      const b = h('button', { type: 'button', role: 'tab', onclick: () => this.show(id) }, h('small', {}, label), value);
      this.tabs.set(id, b);
      this.values.set(id, value);
      return b;
    };
    this.el = h('main.garage', {},
      h('header', {}, h('h1', {}, 'Tarmak'), this.offline),
      this.info,
      this.bench.el,
      h('div.sheet', {},
        h('nav.tabs', { role: 'tablist' }, tab('car', 'Car'), tab('city', 'City'), tab('time', 'Time'), tab('weather', 'Weather'), tab('mode', 'Mode'), ...this.pages.map((p) => tab(p.id, p.label))),
        this.body,
        h('button.drive', { type: 'button', onclick: o.onDrive }, h('span', {}, 'Drive')),
      ),
      h('footer', {}, h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, 'Map data © OpenStreetMap contributors'),
        ' · ',
        h('a', { href: 'https://doi.org/10.5281/zenodo.18887460', target: '_blank', rel: 'noopener' }, 'Terrain: GEDTM30 © OpenGeoHub, CC BY 4.0'),
        ', USGS 3DEP · ',
        h('a', { href: 'https://github.com/microsoft/GlobalMLBuildingFootprints', target: '_blank', rel: 'noopener' }, 'Some houses: Microsoft building footprints'),
        ' · ',
        'Cars based on models by Darmstadt Graphics Group, Martin Trafas, Karol Miklas and ItsDiyor, modified (credits in Settings)',
      ),
    );
    this.show('car');
    this.refreshCar();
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
        const map = await loadCity(c.id);
        this.thumbs.set(c.id, drawCityMap(map, 220, { land: '#1c1f23', water: '#1d4a70', park: '#23382a', road: '#e9e6da', minWidth: 0.9 }));
        if (this.tab === 'city') this.show('city');
      } catch {
        // The card stays without a picture; pressing Drive reports the problem.
      }
      await new Promise((r) => setTimeout(r, 60));
    }
  }

  private refreshValues() {
    const s = this.o.settings;
    this.values.get('car')!.textContent = carById(s.car).name;
    const c = cityById(s.city);
    this.values.get('city')!.textContent = c.id === 'miami-beach' ? 'Ocean Drive' : c.name;
    this.values.get('time')!.textContent = TIME_OPTIONS.find((t) => t[0] === s.time)![1];
    this.values.get('weather')!.textContent = WEATHER_OPTIONS.find((t) => t[0] === s.weather)![1];
    this.values.get('mode')!.textContent = MODE_OPTIONS.find((t) => t[0] === s.mode)![1];
    for (const p of this.pages) this.values.get(p.id)!.textContent = p.value();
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
  show(tab: string) {
    this.tab = tab;
    for (const [id, b] of this.tabs) b.setAttribute('aria-selected', String(id === tab));
    const s = this.o.settings;
    const card = (on: boolean, pick: () => void, ...c: (Node | string)[]) => h('button.card', { type: 'button', 'aria-pressed': on, onclick: () => { pick(); this.show(tab); this.refreshValues(); } }, ...c);
    const scroll = this.body.scrollLeft;
    this.el.dataset.tab = tab;
    switch (tab) {
      case 'car':
        this.body.replaceChildren(
          ...[...OWN_CARS, ...CARS].map((c) => card(s.car === c.id, () => { s.car = c.id; this.o.onCar(); this.refreshCar(); }, h('strong', {}, c.name), h('small', {}, c.kind))),
          h('button.card.add', { type: 'button', onclick: () => this.bench.pick() }, h('strong', {}, icon('plus'), 'Add your own'), h('small', {}, 'GLB, FBX, OBJ or ZIP')));
        break;
      case 'city':
        this.body.replaceChildren(...CITIES.map((c) => card(s.city === c.id, () => { s.city = c.id; this.o.onCity(); }, this.thumbs.get(c.id) ?? h('i.nothumb'), h('div', {}, h('strong', {}, c.name), h('small', {}, c.district)))));
        break;
      case 'time':
        this.body.replaceChildren(...TIME_OPTIONS.map(([id, name, note]) => card(s.time === id, () => { s.time = id; this.o.changed('time'); }, h('i.sky', { 'data-time': id }), h('div', {}, h('strong', {}, name), h('small', {}, note)))));
        break;
      case 'weather':
        this.body.replaceChildren(...WEATHER_OPTIONS.map(([id, name, note]) => card(s.weather === id, () => { s.weather = id; this.o.changed('weather'); }, h('i.sky', { 'data-time': id }), h('div', {}, h('strong', {}, name), h('small', {}, note)))));
        break;
      case 'mode':
        this.body.replaceChildren(...MODE_OPTIONS.map(([id, name, note]) => card(s.mode === id, () => { s.mode = id; this.o.changed('mode'); }, h('strong', {}, name), h('small', {}, note))));
        break;
      default: {
        const page = this.pages.find((p) => p.id === tab)!;
        page.refresh?.();
        this.body.replaceChildren(page.el);
      }
    }
    this.body.scrollLeft = scroll;
    this.refreshValues();
  }

  private refreshCar() {
    const s = this.o.settings;
    const c = carById(s.car);
    const color = s.colors[c.id] ?? c.colors[0];
    const bar = (label: string, value: string, f: number) => h('div.stat', {}, h('span', {}, label), h('b', {}, value), h('i', {}, h('u', { style: { width: `${Math.round(f * 100)}%` } })));
    const mine = !!c.load;
    this.info.replaceChildren(
      h('h2', {}, c.name), h('p', {}, c.blurb),
      h('div.stats', {},
        bar('Top speed', `${c.topKmh} km/h`, c.topKmh / 325),
        bar('Acceleration', `${c.accel.toFixed(1)} m/s²`, c.accel / 10.8),
        bar('Grip', `${c.grip.toFixed(2)} g`, c.grip / 1.36),
        bar('Mass', `${c.mass} kg`, c.mass / 2240)),
      h('div.paints', { role: 'radiogroup', ariaLabel: 'Paint colour' }, ...c.colors.map((k, i) => h('button', { type: 'button', role: 'radio', 'aria-checked': k === color, ariaLabel: `Paint ${i + 1}`, style: { background: k }, onclick: () => { s.colors[c.id] = k; this.o.onCar(); this.refreshCar(); } }))),
      ...(mine ? [
        h('div.row', {}, h('button.small', { type: 'button', onclick: () => void this.bench.adjust(c.id) }, 'Adjust'), h('button.small', { type: 'button', onclick: () => this.bench.remove(c.id, c.name) }, 'Remove')),
        ...(c.credit ? [h('p.credit', {}, `Model by ${c.credit.author}${c.credit.licence ? `, ${c.credit.licence}` : ''}`)] : []),
      ] : []),
    );
  }
}
