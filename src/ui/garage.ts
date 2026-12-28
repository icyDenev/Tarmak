import { CARS, CITIES, carById, cityById, type CityId, type ModeId, type TimeId, type WeatherId } from '../config';
import { hasCity, loadCity } from '../world/osmLoader';
import { h, icon } from './dom';
import { drawCityMap } from './mapDrawing';
import type { SettingsHooks } from './settingsPanel';
import { settingsPanel } from './settingsPanel';

export interface GarageHooks extends SettingsHooks {
  onCar: () => void;
  onCity: () => void;
  onDrive: () => void;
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
type Tab = 'car' | 'city' | 'time' | 'weather' | 'mode' | 'controls';

/** Launch screen overlay. The car itself is drawn by GarageScene behind it. */
export class GarageUI {
  readonly el: HTMLElement;
  private info: HTMLElement;
  private body: HTMLElement;
  private tabs = new Map<Tab, HTMLButtonElement>();
  private values = new Map<Tab, HTMLElement>();
  private tab: Tab = 'car';
  private thumbs = new Map<CityId, HTMLCanvasElement>();
  private panel: ReturnType<typeof settingsPanel>;
  private offline: HTMLElement;

  constructor(private o: GarageHooks) {
    this.panel = settingsPanel({ ...o, changed: (k) => { o.changed(k); this.refreshValues(); } });
    this.offline = h('p.offline', { hidden: true }, icon('check'), 'Ready for Offline Play');
    this.info = h('section.carinfo');
    this.body = h('div.options');
    const tab = (id: Tab, label: string) => {
      const value = h('span');
      const b = h('button', { type: 'button', role: 'tab', onclick: () => this.show(id) }, h('small', {}, label), value);
      this.tabs.set(id, b);
      this.values.set(id, value);
      return b;
    };
    this.el = h('main.garage', {},
      h('header', {}, h('h1', {}, 'Tarmak'), this.offline),
      this.info,
      h('div.sheet', {},
        h('nav.tabs', { role: 'tablist' }, tab('car', 'Car'), tab('city', 'City'), tab('time', 'Time'), tab('weather', 'Weather'), tab('mode', 'Mode'), tab('controls', 'Settings')),
        this.body,
        h('button.drive', { type: 'button', onclick: o.onDrive }, h('span', {}, 'Drive')),
      ),
      h('footer', {}, h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, 'Map data © OpenStreetMap contributors'),
        ' · ',
        h('a', { href: 'https://doi.org/10.5281/zenodo.18887460', target: '_blank', rel: 'noopener' }, 'Terrain: GEDTM30 © OpenGeoHub, CC BY 4.0'),
        ', USGS 3DEP · ',
        h('a', { href: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept', target: '_blank', rel: 'noopener' }, 'Vento: Car Concept © Darmstadt Graphics Group, CC BY 4.0, modified'),
        ' · ',
        h('a', { href: 'https://sketchfab.com/3d-models/chevrolet-corvette-c7-2b509d1bce104224b147c81757f6f43a', target: '_blank', rel: 'noopener' }, 'Bulwark: based on a model by Martin Trafas'),
        ', ',
        h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY 4.0'),
        ', modified · ',
        h('a', { href: 'https://sketchfab.com/3d-models/free-porsche-911-carrera-4s-d01b254483794de3819786d93e0e1ebf', target: '_blank', rel: 'noopener' }, 'Norda: based on a model by Karol Miklas'),
        ', ',
        h('a', { href: 'https://creativecommons.org/licenses/by-sa/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY-SA 4.0'),
        ', modified',
      ),
    );
    this.show('car');
    this.refreshCar();
  }

  setOffline() {
    this.offline.hidden = false;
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
    this.values.get('controls')!.textContent = { tilt: 'Tilt', buttons: 'Buttons', wheel: 'Wheel' }[s.steering];
  }
  /** Re-read settings that changed elsewhere, such as a fallback from tilt to buttons. */
  refresh() {
    this.refreshValues();
    this.panel.refresh();
  }
  tick() {
    this.panel.tick();
  }

  private show(tab: Tab) {
    this.tab = tab;
    for (const [id, b] of this.tabs) b.setAttribute('aria-selected', String(id === tab));
    const s = this.o.settings;
    const card = (on: boolean, pick: () => void, ...c: (Node | string)[]) => h('button.card', { type: 'button', 'aria-pressed': on, onclick: () => { pick(); this.show(tab); this.refreshValues(); } }, ...c);
    const scroll = this.body.scrollLeft;
    this.el.dataset.tab = tab;
    switch (tab) {
      case 'car':
        this.body.replaceChildren(...CARS.map((c) => card(s.car === c.id, () => { s.car = c.id; this.o.onCar(); this.refreshCar(); }, h('strong', {}, c.name), h('small', {}, c.kind))));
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
      case 'controls':
        this.panel.refresh();
        this.body.replaceChildren(this.panel.el);
    }
    this.body.scrollLeft = scroll;
    this.refreshValues();
  }

  private refreshCar() {
    const s = this.o.settings;
    const c = carById(s.car);
    const color = s.colors[c.id] ?? c.colors[0];
    const bar = (label: string, value: string, f: number) => h('div.stat', {}, h('span', {}, label), h('b', {}, value), h('i', {}, h('u', { style: { width: `${Math.round(f * 100)}%` } })));
    this.info.replaceChildren(
      h('h2', {}, c.name), h('p', {}, c.blurb),
      h('div.stats', {},
        bar('Top speed', `${c.topKmh} km/h`, c.topKmh / 325),
        bar('Acceleration', `${c.accel.toFixed(1)} m/s²`, c.accel / 10.8),
        bar('Grip', `${c.grip.toFixed(2)} g`, c.grip / 1.36),
        bar('Mass', `${c.mass} kg`, c.mass / 2240)),
      h('div.paints', { role: 'radiogroup', ariaLabel: 'Paint colour' }, ...c.colors.map((k, i) => h('button', { type: 'button', role: 'radio', 'aria-checked': k === color, ariaLabel: `Paint ${i + 1}`, style: { background: k }, onclick: () => { s.colors[c.id] = k; this.o.onCar(); this.refreshCar(); } }))),
    );
  }
}
