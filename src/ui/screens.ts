import type { CityConfig } from '../config';
import type { RunStats } from '../gameplay/session';
import { h, icon } from './dom';

/** What is on the screen while a city is put together. */
export function loadingScreen(city: CityConfig) {
  const bar = h('i');
  const label = h('p', {}, 'Unfolding the map');
  return {
    el: h('div.loading', {}, h('h2', {}, city.name), h('p.where', {}, city.district), h('div.bar', {}, bar), label),
    /** `share` is 0..1. Without a text the last one stays. */
    show(share: number, text?: string) {
      bar.style.transform = `scaleX(${share})`;
      if (text) label.textContent = text;
    },
  };
}

export function pauseScreen(settings: HTMLElement, on: { resume: () => void; repair: () => void; quit: () => void }) {
  return h('div.modal', { role: 'dialog', ariaLabel: 'Paused', ariaModal: 'true' }, h('div.box', {},
    h('h2', {}, 'Paused'),
    h('div.actions', {},
      h('button.primary', { type: 'button', onclick: on.resume }, 'Resume'),
      h('button', { type: 'button', onclick: () => { on.repair(); on.resume(); } }, 'Back to road'),
      h('button', { type: 'button', onclick: on.quit }, 'Quit to garage')),
    settings));
}

export function summaryScreen(st: RunStats, units: 'kmh' | 'mph', on: { retry: () => void; car: () => void; city: () => void }) {
  const s = Math.floor(st.seconds);
  const row = (k: string, v: string) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
  return h('div.modal.summary', { role: 'dialog', ariaLabel: 'Run summary', ariaModal: 'true' }, h('div.box', {},
    h('h2', {}, 'Run summary'),
    h('dl', {},
      row('Survival time', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
      row('Peak heat level', String(st.peakHeat)),
      row('Distance driven', units === 'mph' ? `${(st.metres / 1609.34).toFixed(2)} mi` : `${(st.metres / 1000).toFixed(2)} km`)),
    h('div.actions', {},
      h('button.primary', { type: 'button', onclick: on.retry }, 'Retry'),
      h('button', { type: 'button', onclick: on.car }, 'Change car'),
      h('button', { type: 'button', onclick: on.city }, 'Change city'))));
}

export function rotateHint() {
  const el = h('div.rotate', {}, h('p', {}, 'Turn your phone sideways for a wider view.'), h('button', { type: 'button', ariaLabel: 'Dismiss', onclick: () => el.remove() }, icon('close')));
  setTimeout(() => el.remove(), 9000);
  return el;
}
