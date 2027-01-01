import type { CarConfig } from '../../config';
import { measure } from '../../mechanics/bench';
import { fittedOf, knobsOf, type Parts } from '../../mechanics/fitting';
import { layoutOf } from '../../mechanics/layout';
import { type Slot, SLOT_NAMES } from '../../mechanics/parts';
import { h, icon } from '../dom';
import { better, FIGURES, type FigureId, LESSONS } from './lessons';
import { neighbours, plan, type Scene, SCENES, STAGE } from './scenes';

const ALWAYS: FigureId[] = ['dry', 'stop', 'top', 'wet', 'tough'];
/** Steps of the slider to each side of the car as it is. */
const STEPS = 3;
/** Below this, a change is not worth a word. */
const FELT = 0.005;

/** Open the lesson about one kind of part, for a car as it is fitted now. Only one is open at a time. */
export function explain(car: CarConfig, parts: Parts, slot: Slot) {
  const lesson = LESSONS[slot], layout = layoutOf(car), now = knobsOf(parts), before = measure(fittedOf(car, parts));
  let x = 0, shown = 0.5, timer = 0, frame = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = (label: string) => h('canvas', { role: 'img', 'aria-label': label });
  const how = canvas(`How it works: ${SLOT_NAMES[slot]}`), map = canvas(`On the car, next to: ${neighbours(slot).map((s) => SLOT_NAMES[s]).join(', ')}`);

  const ids = [...ALWAYS, ...lesson.also];
  const rows = ids.map((id) => {
    const value = h('b'), change = h('small'), bar = h('u');
    return { id, value, change, bar, el: h('div.effect', {}, h('span', {}, FIGURES[id].name), value, h('i', {}, bar), change) };
  });
  const show = () => {
    const m = x ? measure(fittedOf(car, parts, lesson.turn(x / STEPS, now))) : before;
    for (const { id, value, change, bar } of rows) {
      const d = better(FIGURES[id], before, m), felt = Math.abs(d) > FELT, wide = Math.min(50, Math.abs(d) * 140);
      value.textContent = FIGURES[id].text(m);
      change.textContent = felt ? `${Math.max(1, Math.round(Math.abs(d) * 100))}% ${d > 0 ? 'better' : 'worse'}` : 'No change';
      bar.style.cssText = `width:${felt ? Math.max(3, wide) : 0}%;${d > 0 ? 'left' : 'right'}:50%`;
      change.dataset.way = bar.dataset.way = felt ? (d > 0 ? 'up' : 'down') : '';
    }
  };
  const slider = h('input', {
    type: 'range', min: -STEPS, max: STEPS, step: 1, 'aria-label': lesson.knob,
    oninput: () => {
      x = Number(slider.value);
      slider.setAttribute('aria-valuetext', x ? `${Math.abs(x)} of ${STEPS} towards ${x < 0 ? lesson.low : lesson.high}` : 'As fitted now');
      // Each setting is driven on the test track, which takes a phone a few frames, so wait until the finger rests.
      clearTimeout(timer);
      timer = window.setTimeout(show, 70);
    },
  });
  slider.value = '0';

  const scenes: [HTMLCanvasElement, Scene][] = [[how, SCENES[slot]], [map, plan(slot, SLOT_NAMES)]];
  const start = performance.now();
  let last = start;
  const draw = (at: number) => {
    frame = requestAnimationFrame(draw);
    shown += ((x / STEPS + 1) / 2 - shown) * Math.min(1, (at - last) / 130);
    last = at;
    for (const [cv, scene] of scenes) {
      const w = cv.clientWidth, sharp = Math.min(devicePixelRatio || 1, 2);
      if (!w) continue;
      const px = Math.round(w * sharp), py = Math.round((px * STAGE[1]) / STAGE[0]);
      if (cv.width !== px || cv.height !== py) Object.assign(cv, { width: px, height: py });
      const c = cv.getContext('2d')!;
      c.setTransform(px / STAGE[0], 0, 0, px / STAGE[0], 0, 0);
      c.clearRect(0, 0, STAGE[0], STAGE[1]);
      // Someone who asked for less motion gets a picture of a telling moment.
      scene(c, still ? 1.45 : Math.max(0, at - start) / 1000, shown, layout);
    }
  };

  const close = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    removeEventListener('keydown', key, true);
    el.remove();
    back?.focus?.();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    close();
  };
  const back = document.activeElement as HTMLElement | null;
  const shut = h('button.shut', { type: 'button', 'aria-label': 'Close', onclick: close }, icon('close'));
  const el = h('section.lesson', { role: 'dialog', 'aria-modal': 'true', 'aria-label': SLOT_NAMES[slot] },
    h('header', {}, h('h2', {}, SLOT_NAMES[slot]), shut),
    h('div.lesson-body', {},
      h('div.lesson-see', {}, how,
        h('div.knob', {}, h('strong', {}, lesson.knob), slider, h('div.ends', {}, h('span', {}, lesson.low), h('span', {}, 'Now'), h('span', {}, lesson.high)))),
      h('div.lesson-read', {},
        h('h3', {}, 'What it changes'), h('p.hint', {}, `Measured on a test track with this ${car.name}, compared with how it is now.`),
        h('div.effects', {}, ...rows.map((r) => r.el)), h('p.tip', {}, lesson.tip),
        h('h3', {}, 'How it works'), h('p', {}, lesson.how),
        h('h3', {}, 'What it connects to'), h('p', {}, lesson.joins(layout)), map)));
  document.querySelector('.lesson')?.remove();
  (document.getElementById('ui') ?? document.body).append(el);
  addEventListener('keydown', key, true);
  show();
  shut.focus({ preventScroll: true });
  frame = requestAnimationFrame(draw);
  return close;
}
