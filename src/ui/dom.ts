type Child = Node | string | null | undefined | false;

/** Create an element: h('button.primary', { onclick }, 'Drive'). */
export function h<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag) as HTMLElementTagNameMap[K];
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(el.style, v);
    // ariaLabel is written as aria-label, the only spelling that browsers read.
    else if (k.startsWith('aria')) el.setAttribute(k.includes('-') ? k : `aria-${k.slice(4).toLowerCase()}`, String(v));
    else if (k === 'role' || k.startsWith('data-') || k === 'for') el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const PATHS = {
  gear: 'M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm8.6 5.1.1-1.3-.1-1.3 2-1.6-2-3.4-2.4 1a8 8 0 0 0-2.2-1.3L15.6 3h-4l-.6 2.4a8 8 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6-.1 1.3.1 1.3-2 1.6 2 3.4 2.4-1a8 8 0 0 0 2.2 1.3l.6 2.4h4l.6-2.4a8 8 0 0 0 2.2-1.3l2.4 1 2-3.4-2.2-1.6Z',
  pause: 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z',
  camera: 'M4 7h3l1.6-2h6.8L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Zm8 2.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4zM4 5.4 5.4 4l2.8 2.8-1.4 1.4zM15.8 17.2l1.4-1.4L20 18.6 18.6 20zM4 18.6l2.8-2.8 1.4 1.4L5.4 20zM15.8 6.8 18.6 4 20 5.4l-2.8 2.8z',
  left: 'M15.5 4 7 12l8.5 8 2-2.2L11.3 12l6.2-5.8z',
  right: 'M8.5 4 17 12l-8.5 8-2-2.2 6.2-5.8-6.2-5.8z',
  close: 'M5.6 4 12 10.4 18.4 4 20 5.6 13.6 12l6.4 6.4-1.6 1.6L12 13.6 5.6 20 4 18.4 10.4 12 4 5.6z',
  plus: 'M10.7 4h2.6v6.7H20v2.6h-6.7V20h-2.6v-6.7H4v-2.6h6.7z',
  car: 'M6.3 5h11.4a1.6 1.6 0 0 1 1.5 1.1L20.6 10A2.4 2.4 0 0 1 22 12.2V18a1 1 0 0 1-1 1h-1.6a1 1 0 0 1-1-1v-1.2H5.6V18a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5.8A2.4 2.4 0 0 1 3.4 10l1.4-3.9A1.6 1.6 0 0 1 6.3 5Zm.6 2L5.8 10h12.4l-1.1-3ZM5.5 12a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm13 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z',
  map: 'M12 2a7.4 7.4 0 0 1 7.4 7.4c0 5-7.4 12.6-7.4 12.6S4.600 14.400 4.600 9.400A7.400 7.400 0 0 1 12 2Zm0 4.700a2.700 2.700 0 1 0 0 5.400 2.700 2.700 0 0 0 0-5.400Z',
  parts: 'M14.800 2.600a6 6 0 0 1 2.100.3l-3.300 3.300.4 3.400 3.400.4 3.300-3.300a6 6 0 0 1-7.700 7.700L6.600 20.800a2.400 2.400 0 0 1-3.400-3.400L9.600 11a6 6 0 0 1 5.200-8.400Z',
  check: 'm9.4 18.4-6-6 2-2 4 4 9-9 2 2z',
};
export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  p.setAttribute('fill-rule', 'evenodd');
  s.append(p);
  return s;
}

/** A row of mutually exclusive options. */
export function segmented<T extends string>(label: string, options: readonly (readonly [T, string])[], value: T, onChange: (v: T) => void) {
  const buttons = options.map(([id, text]) => h('button', { type: 'button', role: 'radio', onclick: () => { set(id); onChange(id); } }, text));
  const set = (v: T) => buttons.forEach((b, i) => b.setAttribute('aria-checked', String(options[i][0] === v)));
  set(value);
  return { el: h('div.seg', { role: 'radiogroup', ariaLabel: label }, ...buttons), set };
}

let toastTimer = 0;
let toastEl: HTMLElement | null = null;
/** Short message that never blocks play. */
export function toast(text: string, ms = 4200) {
  toastEl ??= document.body.appendChild(h('div.toast', { role: 'status' }));
  toastEl.textContent = text;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl!.classList.remove('on'), ms);
}
