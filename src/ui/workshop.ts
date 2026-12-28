import { CARS, type CarConfig } from '../config';
import { ImportError } from '../own/open';
import { openDraft, previewOf, refit, removeOwnCar, reopen, saveDraft, type Draft } from '../own/ownCars';
import { tipped, type Fit } from '../own/build';
import { h, toast } from './dom';

export interface WorkshopHooks {
  /** Show a car that is still being fitted. */
  onPreview: (cfg: CarConfig) => Promise<void>;
  onOpen: () => void;
  /** Called with the kept car, or without one when nothing came of it. */
  onDone: (id?: string) => void;
}

/** Where a player's own model is brought in, turned the right way round, sized and named. */
export function workshop(o: WorkshopHooks) {
  let draft: Draft | null = null;
  let busy = false;
  // No `accept`: Android greys out every file whose type it does not know, GLB among them.
  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) void open(files);
  } });
  const box = h('div.fitbox');
  const el = h('section.workshop', { hidden: true, ariaLabel: 'Your car' }, box, input);

  const show = () => {
    el.hidden = false;
    o.onOpen();
  };
  const close = (id?: string) => {
    draft = null;
    el.hidden = true;
    o.onDone(id);
  };

  /** A question or a wait, with buttons underneath. */
  const page = (title: string, text: string, ...more: HTMLElement[]) => box.replaceChildren(h('h3', {}, title), h('p.hint', {}, text), ...more);
  const button = (label: string, act: () => void, main = false) => h(main ? 'button.small.primary' : 'button.small', { type: 'button', onclick: act }, label);

  const intro = () => {
    show();
    page('Add your own car', 'Pick a GLB, FBX or OBJ file, or a ZIP with the model and its textures.',
      h('p.hint', {}, 'Only add models you have the right to use. They stay on this device.'),
      h('div.row', {}, button('Choose a file', () => input.click(), true), button('Cancel', () => close())));
  };

  async function open(files: File[]) {
    if (busy) return;
    busy = true;
    show();
    const bar = h('i'), text = h('p.hint', { role: 'status' }, 'Opening the file');
    box.replaceChildren(h('h3', {}, 'Building your car'), h('div.bar', {}, bar), text);
    try {
      draft = await openDraft(files, (f, t) => {
        bar.style.transform = `scaleX(${f})`;
        text.textContent = t;
      });
      await o.onPreview(previewOf(draft));
      bench();
    } catch (err) {
      console.error(err);
      page('That did not work', err instanceof ImportError ? err.message : 'This model could not be turned into a car. A GLB file works best.',
        h('div.row', {}, button('Choose another file', () => input.click(), true), button('Cancel', () => close())));
    } finally {
      busy = false;
    }
  }

  async function adjust(id: string) {
    if (busy) return;
    busy = true;
    try {
      draft = await reopen(id);
      await o.onPreview(previewOf(draft));
      show();
      bench();
    } catch (err) {
      console.error(err);
      toast('That car could not be opened.');
    } finally {
      busy = false;
    }
  }

  function remove(id: string, name: string) {
    show();
    page(`Remove ${name}?`, 'The car is deleted from this device. Your original file is not touched.',
      h('div.row', {}, button('Remove', () => void removeOwnCar(id).then(() => close(), () => toast('The car could not be removed.')), true), button('Keep it', () => close(id))));
  }

  function bench() {
    const d = draft!;
    let timer = 0;
    const change = async (c: Partial<Fit>) => {
      if (busy) return;
      busy = true;
      box.classList.add('busy');
      try {
        await refit(d, c);
        await o.onPreview(previewOf(d));
        note();
      } catch (err) {
        console.error(err);
        toast('That did not fit. Try another setting.');
      } finally {
        busy = false;
        box.classList.remove('busy');
        // The slider may have moved on in the meantime.
        if (Math.abs(Number(size.value) - d.parts.fit.length) > 0.01) void change({ length: Number(size.value) });
      }
    };
    const name = h('input', { type: 'text', maxLength: 28, value: d.card.name, ariaLabel: 'Name', oninput: () => { d.card.name = name.value; } });
    const out = h('output', {}, '');
    const size = h('input', { type: 'range', min: 2.4, max: 8, step: 0.05, ariaLabel: 'Length', oninput: () => {
      out.textContent = `${Number(size.value).toFixed(2)} m`;
      clearTimeout(timer);
      timer = window.setTimeout(() => void change({ length: Number(size.value) }), 250);
    } });
    size.value = String(d.parts.fit.length);
    out.textContent = `${d.parts.fit.length.toFixed(2)} m`;
    const like = h('select', { ariaLabel: 'Drives like', onchange: () => { d.card.like = like.value; } }, ...CARS.map((c) => h('option', { value: c.id, selected: c.id === d.card.like }, `${c.name}, ${c.kind.toLowerCase()}`)));
    const warn = h('p.hint');
    const note = () => {
      const { wheels, lamps } = d.built.found;
      const text = [d.missing && 'Some textures are missing. Pick them together with the model, or use a ZIP.', !wheels && 'No separate wheels found, so they will not turn. If the car lies on its side, tip it over.', !lamps && 'No headlights found. The beams will shine from the front corners.'].filter(Boolean).join(' ');
      warn.textContent = text;
      warn.hidden = !text;
    };
    note();
    const field = (label: string, ...c: HTMLElement[]) => h('div.field', {}, h('span', {}, label), ...c);
    box.replaceChildren(
      h('div.fields', {},
        field('Name', name),
        field('Drives like', like),
        field('Length', h('div.range', {}, size, out)),
        field('Direction', h('div.row', {}, button('Turn round', () => void change({ turn: (d.parts.fit.turn + 2) % 4 })), button('Tip over', () => void change(tipped(d.parts.stock, d.parts.fit)))))),
      h('div.finish', {}, warn,
        h('div.row', {}, button('Save car', () => void save(), true), button('Cancel', () => close()))),
    );
    const save = async () => {
      if (busy) return;
      busy = true;
      d.card.name = d.card.name.trim() || 'My car';
      try {
        const id = await saveDraft(d);
        close(id);
      } catch (err) {
        toast(err instanceof ImportError ? err.message : 'The car could not be saved.');
      } finally {
        busy = false;
      }
    };
  }

  return { el, pick: intro, open, adjust, remove };
}
