import '@fontsource-variable/overpass';
import './ui/tokens.css';
import './ui/menu.css';
import './ui/mods.css';
import './ui/hud.css';
import { GameAudio } from './audio/audio';
import { graphics } from './engine/extras';
import { CARS, CITIES, carById, cityById, type TimeId } from './config';
import { CAMERA_NAMES } from './engine/cameraRig';
import { cityUniforms } from './engine/cityMaterial';
import { buildOf } from './contracts/build';
import { Pipeline } from './engine/pipeline';
import { Game } from './game/core';
import { fit } from './mechanics/fit';
import { InputManager } from './input/input';
import { LookPad } from './input/lookPad';
import { TILT_MESSAGES } from './input/tilt';
import { isTouch, loadSettings, saveSettings, type Settings } from './settings';
import { h, toast } from './ui/dom';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { loadingScreen, pauseScreen, summaryScreen } from './ui/screens';
import { settingsPanel } from './ui/settingsPanel';
import { loadOwnCars } from './own/ownCars';
import { Updates } from './updates';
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
applyGraphics();

// ---- settings -----------------------------------------------------------------------------------

/** Ask for tilt from inside a tap. Falls back to buttons, with a message, when it cannot work. */
async function enableTilt(): Promise<boolean> {
  const result = await input.tilt.enable();
  if (result === 'ok') return true;
  settings.steering = 'buttons';
  applySetting('steering');
  toast(TILT_MESSAGES[result]);
  menu.ui.refresh();
  return false;
}

/** Give the renderer the chosen quality, with the extras on top. */
function applyGraphics() {
  pipeline.lens.wanted = settings.effects || (settings.quality === 'medium' && settings.extras.blur);
  pipeline.setQuality(graphics(settings.quality, settings.extras));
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
      applyGraphics();
      game?.setQuality(settings.quality);
      break;
    case 'extras':
    case 'effects':
      applyGraphics();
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

const updates = new Updates();
const menu = new Menu({ ...hooks, pipeline, canvas, onDrive: () => void drive() });

function enterGarage() {
  state = 'garage';
  closeModal();
  leaveGame();
  menu.enter();
  ui.replaceChildren(menu.ui.el);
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
  menu.leave();
  state = 'loading';
  closeModal();
  const cfg = cityById(settings.city);
  const loading = loadingScreen(cfg);
  ui.replaceChildren(loading.el);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const map = await loadCity(settings.city, settings.quality);
    loading.show(0.2);
    const car = carById(settings.car);
    game = await Game.create(pipeline, map, cfg, fit(car, buildOf(settings.builds, car.id)), settings.colors[car.id] ?? car.colors[0] ?? '#ffffff', settings.mode, settings.time, settings.weather, settings.quality, loading.show);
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
  audio.unlock();
  audio.startEngine(carById(settings.car));
  audio.setActive(true);
  input.tilt.recenter();
  input.release();
  input.enabled = true;
  state = 'driving';
  const wanted = settings.mode === 'wanted';
  hud.cue({ kind: 'start', wanted, severity: wanted ? 'critical' : 'info', seconds: wanted ? 2.6 : 3.5 });
}

/** Back on the road in one piece. */
function repair() {
  game?.session.resetToRoad();
  hud?.offerTow(false);
}
function nextCamera() {
  if (!game) return;
  settings.camera = game.rig.mode = (game.rig.mode + 1) % CAMERA_NAMES.length;
  game.rig.look.recenter();
  hud?.cue({ kind: 'camera', index: game.rig.mode, severity: 'info' });
  saveSettings(settings);
}
function nextTime() {
  if (!game) return;
  const order: TimeId[] = ['day', 'golden', 'night'];
  settings.time = order[(order.indexOf(game.time) + 1) % 3];
  game.setTime(settings.time);
  hud?.cue({ kind: 'time', time: settings.time, severity: 'info' });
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
  openModal(pauseScreen(panel.el, { resume, repair, quit: enterGarage }), panel.tick);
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
  const toGarage = (tab: string) => () => {
    enterGarage();
    menu.ui.show(tab);
  };
  openModal(summaryScreen(game.session.stats, settings.units, { retry: () => void drive(), car: toGarage('car'), city: toGarage('city') }));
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
    menu.frame(real);
    // Not while the player is choosing something on a page.
    if (!menu.ui.busy) updates.take();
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
      hud.cue({ kind: 'fault', part: e.what, severity: stuck ? 'critical' : 'warning', seconds: stuck ? 4 : 2.6 });
      if (stuck) hud.offerTow(true);
    } else if (e.type === 'heat') {
      audio.cue('heat');
      hud.cue({ kind: 'heat', level: e.level, severity: 'critical', seconds: 2.4 });
    } else {
      lookPad.clear();
      state = 'busted';
      bustedAt = performance.now();
      input.enabled = false;
      input.release();
      audio.cue('busted');
      hud.el.classList.add('over');
      hud.cue({ kind: 'busted', severity: 'critical', seconds: 3 });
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
void menu.showCity().then(() => menu.ui.loadThumbs());
requestAnimationFrame(loop);

// "Active" means every map, font and script is in the cache, because precaching is part of installing.
navigator.serviceWorker?.ready.then(() => menu.ui.setOffline()).catch(() => {});

if (import.meta.env.DEV) Object.assign(window, { tarmak: { studio: menu.studio, CARS, pipeline, settings, input, drive, frame, get game() { return game; }, get state() { return state; } } });
