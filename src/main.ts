import '@fontsource-variable/overpass';
import './ui/style.css';
import { registerSW } from 'virtual:pwa-register';
import { GameAudio } from './audio/audio';
import { CARS, CITIES, carById, cityById, QUALITY, type TimeId } from './config';
import { CAMERA_NAMES } from './engine/cameraRig';
import { cityUniforms } from './engine/cityMaterial';
import { Pipeline } from './engine/pipeline';
import { Game } from './game';
import { InputManager } from './input/input';
import { LookPad } from './input/lookPad';
import { TILT_MESSAGES } from './input/tilt';
import { isTouch, loadSettings, saveSettings, type Settings } from './settings';
import { h, icon, toast } from './ui/dom';
import { GarageUI } from './ui/garage';
import { GarageScene } from './ui/garage3d';
import { Hud } from './ui/hud';
import { settingsPanel } from './ui/settingsPanel';
import type { Fault } from './vehicles/damage';
import { loadOwnCars } from './own/ownCars';
import { hasCity, loadCity } from './world/osmLoader';
import * as THREE from 'three';

type State = 'garage' | 'loading' | 'driving' | 'paused' | 'busted';

const settings = loadSettings();
// Cars the player added. A browser that keeps nothing, as in private windows, must not hold up the game.
await Promise.race([loadOwnCars().catch((err) => console.warn('No cars of your own', err)), new Promise((r) => setTimeout(r, 1500))]);
settings.car = carById(settings.car).id;
if (!hasCity(settings.city)) settings.city = CITIES.find((c) => hasCity(c.id))?.id ?? settings.city;
const ui = document.getElementById('ui')!;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const input = new InputManager();
const audio = new GameAudio();
audio.volume = settings.volume;
audio.preload();

let state: State = 'garage';
let game: Game | null = null;
let hud: Hud | null = null;
let modal: { el: HTMLElement; tick?: () => void } | null = null;
let slow = 1;

let pipeline: Pipeline;
try {
  pipeline = new Pipeline(canvas);
} catch (err) {
  ui.append(h('div.fatal', {}, h('h2', {}, 'This browser cannot show the game'), h('p', {}, 'Tarmak needs WebGL 2. Update your browser, or turn on hardware acceleration in its settings.')));
  throw err;
}
pipeline.lens.wanted = settings.effects;
pipeline.setQuality(QUALITY[settings.quality]);
const studio = new GarageScene(pipeline.renderer, pipeline.reflection);

// ---- settings -----------------------------------------------------------------------------------

/** Ask for tilt from inside a tap. Falls back to buttons, with a message, when it cannot work. */
async function enableTilt(): Promise<boolean> {
  const result = await input.tilt.enable();
  if (result === 'ok') return true;
  settings.steering = 'buttons';
  applySetting('steering');
  toast(TILT_MESSAGES[result]);
  garageUI.refresh();
  return false;
}

function applySetting(key: keyof Settings) {
  switch (key) {
    case 'steering':
      input.mode = settings.steering;
      input.touch.wheel = 0;
      if (settings.steering !== 'tilt') input.tilt.disable();
      hud?.setSteering(settings.steering);
      break;
    case 'sensitivity':
      input.tilt.filter.sensitivity = settings.sensitivity;
      break;
    case 'quality':
      pipeline.setQuality(QUALITY[settings.quality]);
      game?.setQuality(settings.quality);
      break;
    case 'effects':
      pipeline.lens.wanted = settings.effects;
      break;
    case 'meter':
      hud?.setMeter(settings.meter);
      break;
    case 'volume':
      audio.setVolume(settings.volume);
  }
  saveSettings(settings);
}
input.mode = settings.steering;
input.tilt.filter.sensitivity = settings.sensitivity;
const hooks = { settings, input, enableTilt, changed: applySetting };

// ---- garage -------------------------------------------------------------------------------------

const garageUI = new GarageUI({
  ...hooks,
  onCar: () => {
    showCar();
    saveSettings(settings);
  },
  onCity: () => {
    void showCity();
    saveSettings(settings);
  },
  onDrive: () => void drive(),
  onPreview: (cfg) => studio.setCar(cfg, cfg.colors[0] ?? '#ffffff'),
});
for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => {
  e.preventDefault();
  if (type === 'drop' && state === 'garage' && e.dataTransfer?.files.length) garageUI.drop([...e.dataTransfer.files]);
});

function showCar() {
  const c = carById(settings.car);
  studio.setCar(c, settings.colors[c.id] ?? c.colors[0] ?? '#ffffff').catch(() => toast('That car did not load. Check the connection and try again.'));
}
async function showCity() {
  const id = settings.city;
  try {
    const map = await loadCity(id);
    if (settings.city === id) studio.setCity(map, cityById(id).american ? '#ffcf5a' : '#fff0cf');
  } catch {
    toast('That city map did not load. Check the connection and try again.');
  }
}

function enterGarage() {
  state = 'garage';
  closeModal();
  leaveGame();
  studio.enter(pipeline.reflection);
  pipeline.camera.far = 200;
  pipeline.grade.set({ lift: [0, 0, 0.004], gamma: [1, 1, 1], gain: [1.03, 1.01, 1], contrast: 1.06, saturation: 1.06, vignette: 0.3 });
  pipeline.grade.pulse(0);
  pipeline.setBloom(0.55);
  pipeline.volumetrics.shaftColor.setRGB(0, 0, 0);
  showCar();
  ui.replaceChildren(garageUI.el);
  garageUI.refresh();
}
function leaveGame() {
  lookPad.clear();
  input.enabled = false;
  input.release();
  audio.setActive(false);
  audio.stopEngine();
  game?.dispose();
  game = null;
  hud = null;
  slow = 1;
}

let dragX: number | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (state === 'garage') dragX = e.clientX;
});
window.addEventListener('pointermove', (e) => {
  if (dragX === null) return;
  studio.drag(e.clientX - dragX);
  dragX = e.clientX;
});
window.addEventListener('pointerup', () => {
  dragX = null;
  studio.release();
});

const lookPad = new LookPad(canvas, () => (state === 'driving' && game ? game.rig.look : null));

// ---- driving ------------------------------------------------------------------------------------

/** Full screen and a screen lock make tilt steering usable; neither is essential. */
function holdScreen() {
  if (!isTouch()) return;
  const root = document.documentElement;
  if (!document.fullscreenElement && !matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches)
    void root.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  void navigator.wakeLock?.request('screen').catch(() => {});
}

async function drive() {
  if (state === 'loading') return;
  // Everything that needs the tap itself comes first, before anything asynchronous.
  audio.unlock();
  const tilt = settings.steering === 'tilt' ? enableTilt() : null;
  holdScreen();
  leaveGame();
  state = 'loading';
  closeModal();
  const cfg = cityById(settings.city);
  const bar = h('i');
  const label = h('p', {}, 'Unfolding the map');
  ui.replaceChildren(h('div.loading', {}, h('h2', {}, cfg.name), h('p.where', {}, cfg.district), h('div.bar', {}, bar), label));
  await new Promise((r) => setTimeout(r, 30));
  try {
    const map = await loadCity(settings.city);
    bar.style.transform = 'scaleX(0.2)';
    const car = carById(settings.car);
    game = await Game.create(pipeline, map, cfg, car, settings.colors[car.id] ?? car.colors[0] ?? '#ffffff', settings.mode, settings.time, settings.weather, settings.quality, (f, text) => {
      bar.style.transform = `scaleX(${f})`;
      label.textContent = text;
    });
    await tilt;
  } catch (err) {
    console.error(err);
    toast('The city could not be loaded. Please try again.');
    enterGarage();
    return;
  }
  game.rig.mode = settings.camera;
  hud = new Hud(game.city.map, game.city, cfg, { input, onPause: pause, onCamera: nextCamera, onTime: nextTime, onUnits: switchUnits, onTow: repair, onCondition: showCondition }, settings.mode === 'wanted', game.session.damage, settings.condition);
  hud.setSteering(settings.steering);
  hud.setMeter(settings.meter);
  ui.replaceChildren(hud.el);
  if (isTouch()) ui.append(rotateHint());
  audio.unlock();
  audio.startEngine(carById(settings.car));
  audio.setActive(true);
  input.tilt.recenter();
  input.release();
  input.enabled = true;
  state = 'driving';
  if (settings.mode === 'wanted') hud.flash('Heat 1: get moving', true, 2.6);
  else hud.flash(isTouch() ? 'Drag the screen to look around' : 'W A S D to drive, drag to look around', false, 3.5);
}

function rotateHint() {
  const el = h('div.rotate', {}, h('p', {}, 'Turn your phone sideways for a wider view.'), h('button', { type: 'button', ariaLabel: 'Dismiss', onclick: () => el.remove() }, icon('close')));
  setTimeout(() => el.remove(), 9000);
  return el;
}

/** Back on the road in one piece. */
function repair() {
  game?.session.resetToRoad();
  hud?.offerTow(false);
}
const FAULTS: Record<Fault, string> = {
  radiator: 'Radiator leaking', overheating: 'Engine overheating', engine: 'Engine dead', suspension: 'Suspension broken', leak: 'Tyre losing air', tyre: 'Tyre burst',
  wheel: 'Lost a wheel', steering: 'Steering bent', gearbox: 'Gearbox damaged', battery: 'Battery dead', overturned: 'Car overturned',
};

function nextCamera() {
  if (!game) return;
  settings.camera = game.rig.mode = (game.rig.mode + 1) % CAMERA_NAMES.length;
  game.rig.look.recenter();
  hud?.showCamera(game.rig.mode);
  saveSettings(settings);
}
function nextTime() {
  if (!game) return;
  const order: TimeId[] = ['day', 'golden', 'night'];
  settings.time = order[(order.indexOf(game.time) + 1) % 3];
  game.setTime(settings.time);
  hud?.showTime(settings.time);
  saveSettings(settings);
}
function showCondition(open: boolean) {
  settings.condition = open;
  saveSettings(settings);
}
function switchUnits() {
  settings.units = settings.units === 'kmh' ? 'mph' : 'kmh';
  saveSettings(settings);
}

// ---- pause and results --------------------------------------------------------------------------

function closeModal() {
  modal?.el.remove();
  modal = null;
}
function openModal(el: HTMLElement, tick?: () => void) {
  closeModal();
  modal = { el, tick };
  ui.append(el);
  el.querySelector<HTMLElement>('button.primary')?.focus();
}

function pause() {
  if (state === 'paused') return resume();
  if (state !== 'driving') return;
  lookPad.clear();
  state = 'paused';
  input.enabled = false;
  input.release();
  audio.setActive(false);
  const panel = settingsPanel(hooks);
  openModal(h('div.modal', { role: 'dialog', ariaLabel: 'Paused', ariaModal: 'true' }, h('div.box', {},
    h('h2', {}, 'Paused'),
    h('div.actions', {},
      h('button.primary', { type: 'button', onclick: resume }, 'Resume'),
      h('button', { type: 'button', onclick: () => { repair(); resume(); } }, 'Back to road'),
      h('button', { type: 'button', onclick: enterGarage }, 'Quit to garage')),
    panel.el)), panel.tick);
}
function resume() {
  if (state !== 'paused') return;
  closeModal();
  state = 'driving';
  audio.unlock();
  audio.setActive(true);
  input.enabled = true;
}

function showBusted() {
  if (!game) return;
  const st = game.session.stats;
  const s = Math.floor(st.seconds);
  const mph = settings.units === 'mph';
  const row = (k: string, v: string) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
  const toGarage = (tab: number) => () => {
    enterGarage();
    garageUI.el.querySelectorAll<HTMLButtonElement>('.tabs button')[tab].click();
  };
  openModal(h('div.modal.summary', { role: 'dialog', ariaLabel: 'Run summary', ariaModal: 'true' }, h('div.box', {},
    h('h2', {}, 'Run summary'),
    h('dl', {},
      row('Survival time', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
      row('Peak heat level', String(st.peakHeat)),
      row('Distance driven', mph ? `${(st.metres / 1609.34).toFixed(2)} mi` : `${(st.metres / 1000).toFixed(2)} km`)),
    h('div.actions', {},
      h('button.primary', { type: 'button', onclick: () => void drive() }, 'Retry'),
      h('button', { type: 'button', onclick: toGarage(0) }, 'Change car'),
      h('button', { type: 'button', onclick: toGarage(1) }, 'Change city')))));
}

input.onAction = (a) => {
  if (a === 'pause') pause();
  else if (state !== 'driving') return;
  else if (a === 'camera') nextCamera();
  else if (a === 'time') nextTime();
  else if (a === 'units') switchUnits();
  else if (a === 'condition') hud?.toggleCondition();
  else if (a === 'reset') repair();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});

// ---- main loop ----------------------------------------------------------------------------------

const RED = new THREE.Color(0.9, 0.03, 0.05);
const BLUE = new THREE.Color(0.04, 0.16, 1);
let last = performance.now();
let bustedAt = 0;
let fpsFrames = 0;
let fpsTime = 0;
let settle = 0;
/** Milliseconds spent since the last measurement on the game itself and on handing pictures to the graphics chip, and the longest frame. */
let gameTime = 0, pictureTime = 0, slowest = 0;
const auto = !new URLSearchParams(location.search).has('fixed');

/** One frame. `real` is the elapsed wall-clock time in seconds. */
function frame(real: number) {
  if (state === 'garage') {
    cityUniforms.uTime.value += real;
    const portrait = window.innerWidth < window.innerHeight;
    studio.update(real, pipeline.camera, portrait ? 0 : 0.09, portrait ? 0.07 : 0.1);
    studio.focus(pipeline.lens, pipeline.camera, real);
    pipeline.render(studio.scene, real, [studio.floor]);
    garageUI.tick();
    return;
  }
  if (!game || !hud || state === 'loading') return;
  if (state === 'paused') {
    modal?.tick?.();
    if (pipeline.stale) game.render(0);
    return;
  }
  const { session } = game;
  slow = state === 'busted' ? Math.max(0.12, slow - real * 1.6) : 1;
  const dt = real * slow;
  const started = performance.now();
  if (input.lookTurn) game.rig.look.turn(input.lookTurn * 2.4 * real, 0);
  game.update(dt, real, input.update(real));
  for (const e of session.events) {
    if (e.type === 'impact') audio.crash(e.strength);
    else if (e.type === 'honk') audio.honk(e.car, e.long, session.player);
    else if (e.type === 'breach') audio.crash(Math.max(9.5, e.speed));
    else if (e.type === 'fault') {
      const stuck = e.what === 'engine' || e.what === 'overturned';
      hud.flash(FAULTS[e.what], stuck, stuck ? 4 : 2.6);
      if (stuck) hud.offerTow(true);
    } else if (e.type === 'heat') {
      audio.cue('heat');
      hud.flash(`Heat ${e.level}`, true, 2.4);
    } else {
      lookPad.clear();
      state = 'busted';
      bustedAt = performance.now();
      input.enabled = false;
      input.release();
      audio.cue('busted');
      hud.el.classList.add('over');
      hud.flash('BUSTED', true, 3);
    }
  }
  session.events.length = 0;
  const p = session.busted.progress;
  if (state === 'busted') {
    const t = (performance.now() - bustedAt) / 1000;
    pipeline.grade.pulse(0.55 + 0.35 * Math.sin(t * 9), Math.sin(t * 4.5) > 0 ? RED : BLUE);
    if (t > 2.3 && !modal) showBusted();
  } else pipeline.grade.pulse(p > 0.65 ? (p - 0.65) * 0.9 : 0, Math.sin(session.time * 11) > 0 ? RED : BLUE);
  hud.update(real, session, settings.units);
  const units = session.police.units.filter((u) => u.role !== 'block' || u.car.speed > 0).map((u) => ({ x: u.car.x, z: u.car.z, vx: u.car.vx, vz: u.car.vz }));
  audio.update(session.player, game.car, cityUniforms.uWet.value > 0.6 ? 1 : 0, units, session.police.heli);
  const drawn = performance.now();
  game.render(real);
  gameTime += drawn - started;
  pictureTime += performance.now() - drawn;
}

function loop(now: number) {
  requestAnimationFrame(loop);
  const passed = now - last;
  const real = Math.min(0.1, passed / 1000);
  last = now;
  frame(real);
  // Measure over two-second windows and adjust the resolution, but only while driving.
  if (state === 'driving') {
    fpsFrames++;
    fpsTime += real;
    settle += real;
    if (settle > 1) slowest = Math.max(slowest, passed);
    if (fpsTime > 2) {
      const fps = fpsFrames / fpsTime;
      if (settings.meter) hud?.showMeter(fps, slowest, gameTime / fpsFrames, pictureTime / fpsFrames, pipeline.sharpness);
      if (settle > 5 && auto) game?.easeSmoke(fps);
      if (settle > 5 && auto) pipeline.adapt(fps, gameTime / 1000 / fpsTime);
      fpsFrames = fpsTime = gameTime = pictureTime = slowest = 0;
    }
  } else fpsFrames = fpsTime = settle = gameTime = pictureTime = slowest = 0;
}

window.addEventListener('resize', () => pipeline.resize());
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  toast('The graphics driver stopped. Reloading.');
  setTimeout(() => location.reload(), 1200);
});
// Older iOS versions still zoom on a pinch even when the viewport forbids it.
for (const type of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(type, (e) => e.preventDefault());

enterGarage();
void showCity().then(() => garageUI.loadThumbs());
requestAnimationFrame(loop);

registerSW({ immediate: true });
// "Active" means every map, font and script is in the cache, because precaching is part of installing.
navigator.serviceWorker?.ready.then(() => garageUI.setOffline()).catch(() => {});

if (import.meta.env.DEV) Object.assign(window, { tarmak: { studio, CARS, pipeline, settings, input, drive, frame, get game() { return game; }, get state() { return state; } } });
