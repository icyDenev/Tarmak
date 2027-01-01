import { EXTRAS } from '../engine/extras';
import credits from '../audio/sounds/credits.json';
import type { InputManager } from '../input/input';
import { TILT_DEADZONE, TILT_MAX } from '../input/tiltMath';
import type { Settings } from '../settings';
import carCredits from '../vehicles/models/credits.json';
import { clamp } from '../util';
import { h, segmented } from './dom';

export interface SettingsHooks {
  settings: Settings;
  input: InputManager;
  /** Called from the tap itself, so iOS can show its permission prompt. */
  enableTilt: () => Promise<boolean>;
  changed: (key: keyof Settings) => void;
}

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

/** Who recorded the sounds, as their licences ask. */
function soundCredits() {
  const licence = (url: string) => (url.includes('/zero/') ? 'CC0' : `CC BY ${url.match(/by\/([\d.]+)/)?.[1]}`);
  return h('details.credits', {}, h('summary', {}, 'Sound credits'),
    h('p.hint', {}, 'Recordings from Freesound, cut, filtered, looped and pitched for the game.'),
    h('ul', {}, ...credits.map((c) => h('li', {}, link(c.url, c.title), ` by ${c.author}, `, link(c.licence, licence(c.licence))))));
}

/** Whose models the cars were made from. Real names appear only here, as titles of those works. */
function modelCredits() {
  return h('details.credits', {}, h('summary', {}, 'Car credits'),
    h('p.hint', {}, 'Each car was redesigned and rebuilt for the game from the work named here. The game is not connected with any car maker.'),
    h('ul', {}, ...carCredits.map((c) => h('li', {}, `${c.car}: based on `, link(c.url, c.title), ` by ${c.author}, `, link(c.licence, c.licence.includes('/by-sa/') ? 'CC BY-SA 4.0' : 'CC BY 4.0'), ', modified'))));
}

/** Steering, calibration, graphics and sound. Used in the garage and on the pause screen. */
export function settingsPanel(o: SettingsHooks) {
  const { settings: s, input } = o;
  const steering = segmented('Steering', [['tilt', 'Tilt'], ['buttons', 'Buttons'], ['wheel', 'Wheel']] as const, s.steering, (v) => {
    s.steering = v;
    o.changed('steering');
    if (v === 'tilt') void o.enableTilt().then((ok) => { if (!ok) steering.set(s.steering); refresh(); });
    refresh();
  });
  const range = (label: string, min: number, max: number, step: number, value: number, format: (v: number) => string, onInput: (v: number) => void) => {
    const out = h('output', {}, format(value));
    const input = h('input', { type: 'range', min, max, step, ariaLabel: label, oninput: () => { const v = Number(input.value); out.textContent = format(v); onInput(v); } });
    input.value = String(value);
    return h('div.range', {}, input, out);
  };
  const needle = h('i');
  const level = h('div.level', { ariaLabel: 'Current tilt' }, h('b'), needle);
  const enable = h('button.small', { type: 'button', onclick: () => void o.enableTilt().then(refresh) }, 'Enable tilt');
  const recenter = h('button.small', { type: 'button', onclick: () => input.tilt.recenter() }, 'Recenter');
  const tiltRow = h('div.tiltbox', {},
    h('p.hint', {}, 'Hold the phone the way you like to drive, then press Recenter.'),
    h('div.row', {}, enable, recenter, level),
    h('label', {}, 'Tilt sensitivity'),
    range('Tilt sensitivity', 0.5, 2, 0.1, s.sensitivity, (v) => `${v.toFixed(1)}×`, (v) => { s.sensitivity = v; o.changed('sensitivity'); }),
  );
  const refresh = () => {
    steering.set(s.steering);
    tiltRow.hidden = s.steering !== 'tilt';
    enable.hidden = input.tilt.active;
    recenter.hidden = level.hidden = !input.tilt.active;
  };
  const extras = h('div.extras');
  /** What the chosen quality leaves out, to be switched on again by those whose phone can take it. */
  const showExtras = () => {
    const list = EXTRAS[s.quality];
    extras.hidden = !list.length;
    extras.replaceChildren(...list.flatMap(([name, label]) => [
      h('label', {}, label),
      segmented(label, [['off', 'Off'], ['on', 'On (slower)']] as const, s.extras[name] ? 'on' : 'off', (v) => { s.extras = { ...s.extras, [name]: v === 'on' }; o.changed('extras'); }).el,
    ]));
  };
  showExtras();
  const group = (title: string, ...c: HTMLElement[]) => h('section', {}, h('h3', {}, title), ...c);
  const el = h('div.settings', {},
    group('Steering', steering.el, tiltRow),
    group('Graphics', segmented('Graphics quality', [['high', 'High'], ['medium', 'Medium'], ['low', 'Low']] as const, s.quality, (v) => { s.quality = v; o.changed('quality'); showExtras(); }).el,
      h('p.hint', {}, 'Resolution, reflections and light change at once. Street detail changes on the next drive.'),
      extras,
      h('label', {}, 'Camera effects'),
      segmented('Camera effects', [['off', 'Off'], ['on', 'On']] as const, s.effects ? 'on' : 'off', (v) => { s.effects = v === 'on'; o.changed('effects'); }).el,
      h('p.hint', {}, 'Film grain, and on High also motion blur and soft backgrounds. When your phone gets slow, the blur switches off first.'),
      h('label', {}, 'Speed readout'),
      segmented('Speed readout', [['off', 'Off'], ['on', 'On']] as const, s.meter ? 'on' : 'off', (v) => { s.meter = v === 'on'; o.changed('meter'); }).el,
      h('p.hint', {}, 'Shows how many pictures a second your phone draws while you drive, and what takes the time.'), modelCredits()),
    group('Speed units', segmented('Speed units', [['kmh', 'km/h'], ['mph', 'mph']] as const, s.units, (v) => { s.units = v; o.changed('units'); }).el),
    group('Sound', range('Volume', 0, 1, 0.05, s.volume, (v) => `${Math.round(v * 100)}%`, (v) => { s.volume = v; o.changed('volume'); }), soundCredits()),
    group('Looking around', h('p.hint', {}, 'Drag any free part of the screen to turn the view, all the way round and up or down. Pinch or scroll to move the camera closer or further. Tap twice to look ahead again. Once you drive, the view returns by itself.')),
    group('Keyboard', h('p.keys', {}, ...([['W A S D', 'drive'], ['Space', 'handbrake'], ['Q E', 'look around'], ['C', 'camera'], ['T', 'time of day'], ['V', 'car condition'], ['R', 'back to road'], ['Esc', 'pause']] as const).flatMap(([k, t]) => [h('kbd', {}, k), h('span', {}, t)]))),
  );
  refresh();
  /** Move the live tilt indicator. */
  const tick = () => {
    if (tiltRow.hidden || !input.tilt.active) return;
    const d = input.tilt.filter.degrees;
    needle.style.transform = `translateX(${clamp(d / TILT_MAX, -1, 1) * 46}px)`;
    needle.classList.toggle('live', Math.abs(d) > TILT_DEADZONE);
  };
  return { el, refresh, tick };
}
