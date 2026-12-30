import type { CityId } from '../../config';
import { makeRng, type Rng } from '../../util';
import { MIAMI_MODULES, type MiamiModule } from './modulesMiami';
import { SOFIA_MODULES, type SofiaModule } from './modulesSofia';
import { NOT_IN_NYC, NYC_MODULES, type NycModule } from './modulesNyc';

/**
 * Facades are put together from modules: one window bay wide and one storey high. Each module is
 * drawn here in metres, from its lower left corner, on a canvas for colour and one for relief.
 */
export const BAY = 3.2;
export const FLOOR = 3.3;
/** Height of a ground floor with shops. */
export const SHOP_FLOOR = 3.8;

/** What a surface does: takes the building's wall colour, keeps its own, or is glass. */
const WALL = 0, GLASS = 1;
export const OWN = 0.5;

type Finish = { z?: number; r?: number; k?: number };

export class ModulePainter {
  /** Opening that is set back into the wall: x, y, width, height in metres. */
  recess: [number, number, number, number] = [0, 0, 0, 0];
  depth = 0;
  grain = 0.05;
  /** Mouldings and surrounds stay white whatever colour the wall is painted. */
  white = false;
  readonly rng: Rng;

  constructor(readonly g: CanvasRenderingContext2D, readonly d: CanvasRenderingContext2D, readonly n: number, seed: number, readonly h = FLOOR) {
    this.rng = makeRng(seed * 37 + 5);
  }
  private data({ z = 0, r = 0.9, k = WALL }: Finish) {
    return `rgb(${Math.round(128 + z * 420)},${Math.round(r * 255)},${Math.round(k * 255)})`;
  }
  private both(color: string, f: Finish, draw: (g: CanvasRenderingContext2D) => void) {
    if (this.white && f.k === undefined && (f.z ?? 0) > 0) f = { ...f, k: OWN };
    this.g.fillStyle = color;
    draw(this.g);
    this.d.fillStyle = this.data(f);
    draw(this.d);
  }
  private px(x: number, y: number): [number, number] {
    return [(x / BAY) * this.n, this.n - (y / this.h) * this.n];
  }
  rect(x: number, y: number, w: number, h: number, color: string, f: Finish = {}) {
    const [a, b] = this.px(x, y + h);
    this.both(color, f, (g) => g.fillRect(a, b, (w / BAY) * this.n, (h / this.h) * this.n));
  }
  poly(pts: [number, number][], color: string, f: Finish = {}) {
    this.both(color, f, (g) => {
      g.beginPath();
      for (const p of pts) g.lineTo(...this.px(...p));
      g.fill();
    });
  }
  disc(x: number, y: number, r: number, color: string, f: Finish = {}) {
    const [a, b] = this.px(x, y);
    this.both(color, f, (g) => {
      g.beginPath();
      g.ellipse(a, b, (r / BAY) * this.n, (r / this.h) * this.n, 0, 0, 7);
      g.fill();
    });
  }
  /** Darken or lighten without changing the relief, fading from the first edge to the second. */
  shade(x: number, y: number, w: number, h: number, from: number, to: number, sideways = false) {
    const [a, b] = this.px(x, y + h);
    const [pw, ph] = [(w / BAY) * this.n, (h / this.h) * this.n];
    const grd = this.g.createLinearGradient(a, b, sideways ? a + pw : a, sideways ? b : b + ph);
    const c = (v: number) => (v > 0 ? `rgba(255,255,255,${v})` : `rgba(18,16,14,${-v})`);
    grd.addColorStop(0, c(from));
    grd.addColorStop(1, c(to));
    this.g.fillStyle = grd;
    this.g.fillRect(a, b, pw, ph);
  }
  text(s: string, x: number, y: number, size: number, color: string, font = 'sans-serif') {
    this.g.fillStyle = color;
    this.g.font = `700 ${(size / this.h) * this.n}px ${font}`;
    this.g.textAlign = 'center';
    this.g.textBaseline = 'middle';
    this.g.fillText(s, ...this.px(x, y));
  }

  // ---- parts ----------------------------------------------------------------------------------

  wall(color = '#e6e3dc', rough = 0.93) {
    this.rect(0, 0, BAY, this.h, color, { r: rough });
  }
  /** Rain streaks and soot below whatever sticks out. */
  streaks(x: number, y: number, w: number, len: number, k = 0.2) {
    for (let i = 0; i < w * 9; i++) {
      const l = len * (0.3 + this.rng() * 0.7);
      this.shade(x + this.rng() * w, y - l, 0.02 + this.rng() * 0.06, l, -k * (0.4 + this.rng() * 0.6), 0);
    }
  }
  pane(x: number, y: number, w: number, h: number) {
    this.rect(x, y, w, h, '#1b2329', { z: -0.03, r: 0.06, k: GLASS });
  }
  /** A framed window of `cols` sashes; `top` is the share of the height taken by a fanlight. */
  sash(x: number, y: number, w: number, h: number, frame: string, cols: number, top = 0, f = 0.055, rough = 0.45) {
    this.rect(x, y, w, h, frame, { z: 0, r: rough, k: OWN });
    const split = top ? h * (1 - top) : h;
    for (let c = 0; c < cols; c++) {
      const [px, pw] = [x + (w * c) / cols + f * (c ? 0.6 : 1), w / cols - f * (cols > 1 ? 1.6 : 2)];
      this.pane(px, y + f, pw, split - f * (top ? 1.4 : 2));
      if (top) this.pane(px, y + split + f * 0.4, pw, h - split - f * 1.4);
      this.shade(px, y + f, pw, 0.03, -0.2, 0);
    }
  }
  /** Set a window back into the wall. */
  window(x: number, y: number, w: number, h: number, frame: string, cols: number, top = 0, depth = 0.16) {
    this.sash(x, y, w, h, frame, cols, top);
    this.recess = [x, y, w, h];
    this.depth = depth;
  }
  sill(x: number, y: number, w: number, color = '#cfcac0', t = 0.06) {
    this.rect(x - 0.06, y - t, w + 0.12, t, color, { z: 0.08, r: 0.7, k: OWN });
    this.shade(x - 0.06, y - t - 0.1, w + 0.12, 0.1, -0.4, 0);
    this.streaks(x - 0.04, y - t, w + 0.08, 0.7);
  }
  bars(x: number, y: number, w: number, h: number, gap: number, color: string, t = 0.02, z = 0.1) {
    for (let i = x; i <= x + w; i += gap) this.rect(i - t / 2, y, t, h, color, { z, r: 0.5, k: OWN });
  }
  /** Joints cut into plaster to look like blocks of stone. */
  blocks(rows: number, across: number, color = 'rgba(70,62,52,0.55)', y0 = 0, y1 = this.h) {
    const rh = (y1 - y0) / rows;
    for (let r = 0; r <= rows; r++) this.rect(0, y0 + r * rh - 0.015, BAY, 0.03, color, { z: -0.05 });
    for (let r = 0; r < rows; r++) for (let c = 0; c < across; c++) this.rect(((c + (r % 2) * 0.5) * BAY) / across, y0 + r * rh, 0.025, rh, color, { z: -0.05 });
  }
  /** `mix` is how much the bricks differ from each other. */
  bricks(x: number, y: number, w: number, h: number, base: [number, number, number], mix = 0.4, joint = '#a39a8c') {
    this.rect(x, y, w, h, joint, { z: -0.02 });
    const [bw, bh] = [0.25, 0.075];
    for (let r = 0; r < h / bh; r++)
      for (let c = -1; c < w / bw; c++) {
        const k = 0.95 - mix / 2 + this.rng() * mix;
        const x0 = Math.max(x, x + (c + (r % 2) / 2) * bw), x1 = Math.min(x + w, x + (c + (r % 2) / 2 + 1) * bw - 0.012);
        if (x1 > x0) this.rect(x0, y + r * bh, x1 - x0, Math.min(bh - 0.012, h - r * bh), `rgb(${base.map((v) => Math.round(v * k)).join(',')})`);
      }
  }
  plinth(h = 0.6, color = '#8d877c') {
    this.rect(0, 0, BAY, h, color, { z: 0.04, k: OWN });
    this.shade(0, 0, BAY, h, 0, -0.35);
    this.rect(0, h, BAY, 0.04, '#a39d90', { z: 0.07, k: OWN });
  }
  door(x: number, w: number, h: number, frame: string, glass: number, y = 0) {
    this.rect(x, y, w, h, frame, { z: 0, r: 0.5, k: OWN });
    const lo = h * (1 - glass);
    this.pane(x + 0.1, y + lo, w - 0.2, h * glass - 0.12);
    this.rect(x + w - 0.13, y + h * 0.38, 0.035, 0.34, '#b9bcbe', { z: 0.08, r: 0.25, k: OWN });
    this.shade(x, y + h - 0.12, w, 0.12, -0.3, 0);
  }
  /** Paper notices taped up beside a block's door. */
  notices(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const [px, py] = [x + (i % 2) * 0.24 + this.rng() * 0.03, y - Math.floor(i / 2) * 0.33 + this.rng() * 0.04];
      this.rect(px, py, 0.2, 0.28, this.rng() < 0.8 ? '#e9e6dc' : '#e8d98a', { z: 0.005, r: 0.8, k: OWN });
      if (i === 0) this.rect(px, py, 0.2, 0.012, '#1b1b1b', { r: 0.8, k: OWN });
      this.rect(px + 0.06, py + 0.17, 0.08, 0.08, '#77736c', { r: 0.8, k: OWN });
      for (let l = 0; l < 4; l++) this.rect(px + 0.025, py + 0.03 + l * 0.033, 0.1 + this.rng() * 0.05, 0.01, '#6a675f', { r: 0.8, k: OWN });
    }
  }
  intercom(x: number, y: number) {
    this.rect(x, y, 0.16, 0.42, '#a9adaf', { z: 0.03, r: 0.3, k: OWN });
    for (let r = 0; r < 9; r++) for (const c of [0.03, 0.095]) this.rect(x + c, y + 0.03 + r * 0.034, 0.035, 0.018, '#2b2d2f', { z: 0.03, r: 0.5, k: OWN });
    this.rect(x + 0.04, y + 0.35, 0.08, 0.045, '#3a3c3e', { z: 0.03, r: 0.6, k: OWN });
  }
  houseNumber(x: number, y: number, n: string) {
    this.rect(x, y, 0.32, 0.22, '#17418c', { z: 0.02, r: 0.3, k: OWN });
    this.text(n, x + 0.16, y + 0.11, 0.17, '#fff');
  }
}

export interface ModuleSpec {
  name: string;
  /** The next `alts` - 1 modules are other versions; the shader picks one for each flat. */
  alts?: number;
  high?: number;
  /** Drawn for these cities only, which saves the others the memory. All alternatives need the same list. */
  cities?: CityId[];
  /** Offices: hardly any curtains, and panes that mirror the sky. */
  office?: boolean;
  draw: (p: ModulePainter) => void;
}

const loggia = (p: ModulePainter, back: string) => {
  // The room behind the parapet: back wall, balcony door and window.
  p.rect(0.14, 0.98, 2.92, 2.12, back, { r: 0.95 });
  p.shade(0.14, 0.98, 2.92, 2.12, -0.5, -0.12);
  p.sash(0.42, 0.98, 0.82, 1.55, '#d9d5ca', 1);
  p.sash(1.32, 1.1, 1.35, 1.43, '#d9d5ca', 2);
  p.recess = [0.14, 0.98, 2.92, 2.12];
  p.depth = 1.1;
};
const glazed = (p: ModulePainter, frame: string, panes: number, top: number) => {
  p.sash(0.1, 0.98, 3, 2.12, frame, panes, top, 0.045, 0.35);
  p.recess = [0.1, 0.98, 3, 2.12];
  p.depth = 0.07;
};
const moulding = (p: ModulePainter, x: number, w: number, y: number) => {
  p.rect(x - 0.1, y, w + 0.2, 0.1, '#f1eee6', { z: 0.08 });
  p.rect(x - 0.18, y + 0.1, w + 0.36, 0.08, '#f4f1ea', { z: 0.16 });
  p.shade(x - 0.1, y - 0.12, w + 0.2, 0.12, -0.35, 0);
};
const surround = (p: ModulePainter, x: number, y: number, w: number, h: number, t = 0.14) => {
  p.rect(x - t, y, w + t * 2, h + t, '#f1eee6', { z: 0.05 });
  p.shade(x - t - 0.04, y, 0.04, h + t, 0, -0.25, true);
  p.shade(x + w + t, y, 0.05, h + t, -0.3, 0, true);
};
/** Panes of a shopfront: a stall riser, a big pane and, unless `open`, the door. */
const shopfront = (p: ModulePainter, frame: string, door: boolean, riser: string, wood = false) => {
  p.wall('#d8d4ca');
  p.rect(0, 0, BAY, 3.1, riser, { z: 0.02, r: 0.6, k: OWN });
  const top = 3.0, f = wood ? 0.09 : 0.05;
  p.rect(0.1, 0.05, 3.0, top, frame, { z: 0.05, r: wood ? 0.55 : 0.35, k: OWN });
  if (door) {
    p.pane(0.1 + f, 0.42, 1.75 - f, top - 0.42 - f);
    p.rect(1.86, 0.05, 1.14, 2.3, frame, { z: 0.02, r: 0.4, k: OWN });
    p.pane(1.86 + f * 1.6, 0.05 + (wood ? 0.7 : 0.16), 1.14 - f * 3.2, 2.12 - (wood ? 0.62 : 0.12));
    p.pane(1.86 + f, 2.42, 1.14 - f * 2, top - 2.42 - f);
    p.rect(2.02 - f, 0.95, 0.03, 0.6, '#d5d8da', { z: 0.12, r: 0.2, k: OWN });
    p.rect(2.2, 1.62, 0.3, 0.2, '#ece9e0', { r: 0.7, k: OWN }); // opening hours
    for (let l = 0; l < 3; l++) p.rect(2.24, 1.66 + l * 0.045, 0.22, 0.012, '#5b5b58', { r: 0.7, k: OWN });
  } else {
    p.pane(0.1 + f, 0.42, 3 - f * 2, top - 0.42 - f);
    if (wood) p.rect(1.57, 0.42, 0.06, top - 0.42, frame, { z: 0.05, r: 0.55, k: OWN });
  }
  p.shade(0, 3.0, BAY, 0.1, -0.1, -0.5);
  p.rect(0, 3.12, BAY, 0.5, '#cfcabf', { z: 0.06 });
  p.rect(0, 3.64, BAY, 0.12, '#ebe7de', { z: 0.14 });
  p.shade(0, 0, BAY, 0.3, 0, -0.4);
};
/** Rendered ground-floor wall with a plinth, on which doors and windows are put. */
const base = (p: ModulePainter) => {
  p.wall();
  p.plinth(0.62);
  p.streaks(0, 3.3, BAY, 1.2, 0.1);
};

/** Drawings that are used twice: painted all over, and with white stucco. */
const DRAWN = {
  oldWindow: (p: ModulePainter) => {
    p.wall('#e9e4d9'); p.rect(0, 0, BAY, 0.12, '#f1eee6', { z: 0.07 }); p.shade(0, -0.02, BAY, 0.06, -0.2, 0);
    surround(p, 0.98, 0.72, 1.24, 2.08); moulding(p, 0.9, 1.4, 2.98);
    p.rect(0.9, 0.3, 1.4, 0.34, '#efeae0', { z: 0.03 });
    p.window(0.98, 0.72, 1.24, 2.08, '#e4dfd2', 2, 0.28, 0.2); p.sill(0.9, 0.72, 1.4, '#ddd7ca');
  },
  oldArch: (p: ModulePainter) => {
    p.wall('#e9e4d9'); p.rect(0, 0, BAY, 0.12, '#f1eee6', { z: 0.07 });
    surround(p, 0.98, 0.72, 1.24, 1.95);
    p.poly(Array.from({ length: 13 }, (_, i): [number, number] => [1.6 - Math.cos((i / 12) * Math.PI) * 0.86, 2.62 + Math.sin((i / 12) * Math.PI) * 0.46]), '#f3f0e8', { z: 0.13 });
    p.poly(Array.from({ length: 13 }, (_, i): [number, number] => [1.6 - Math.cos((i / 12) * Math.PI) * 0.6, 2.7 + Math.sin((i / 12) * Math.PI) * 0.26]), '#d9d2c3', { z: 0.03 });
    p.disc(1.6, 2.86, 0.1, '#f6f3ec', { z: 0.14 });
    p.window(0.98, 0.72, 1.24, 1.92, '#6b4a33', 2, 0.26, 0.2); p.sill(0.9, 0.72, 1.4, '#ddd7ca');
  },
  oldDoor: (p: ModulePainter) => { // opens onto a balcony
    p.wall('#e9e4d9'); p.rect(0, 0, BAY, 0.12, '#f1eee6', { z: 0.07 });
    surround(p, 0.92, 0.05, 1.36, 2.78); moulding(p, 0.84, 1.52, 3.0);
    p.window(0.92, 0.05, 1.36, 2.78, '#e4dfd2', 2, 0.24, 0.22);
    for (const x of [0.99, 1.65]) p.rect(x, 0.12, 0.56, 0.5, '#d8d2c4', { r: 0.6, k: OWN });
  },
  loggia: (p: ModulePainter) => {
    p.wall(); p.rect(0.08, 0.02, 3.04, 0.14, '#c9c5bb', { z: 0.08 }); loggia(p, '#d9d5cb');
    p.rect(0.14, 0.16, 2.92, 0.82, '#2a2d2f', { z: -0.1, r: 0.9, k: OWN }); p.bars(0.18, 0.16, 2.84, 0.82, 0.11, '#6d777b', 0.03); p.rect(0.12, 0.93, 2.96, 0.05, '#5b6468', { z: 0.12, r: 0.5, k: OWN });
  },
  decoWindow: (p: ModulePainter) => {
    p.wall('#f2efe8', 0.9); p.rect(0, 2.78, BAY, 0.2, '#fdfbf6', { z: 0.2 }); p.shade(0, 2.5, BAY, 0.28, -0.4, 0);
    p.window(0.5, 0.95, 2.2, 1.55, '#f3f3f1', 3, 0, 0.14); p.sill(0.5, 0.95, 2.2, '#fbf8f2'); p.rect(0, 0.5, BAY, 0.06, '#d9d2c8', { z: 0.03 });
  },
};
/** Dark, weathered boards. */
const boards = (p: ModulePainter) => {
  p.rect(0, 0, BAY, FLOOR, '#3d3128', { r: 0.9, k: OWN });
  for (let y = 0; y < FLOOR; y += 0.22) {
    p.shade(0, y, BAY, 0.2, 0.05, -0.12);
    p.rect(0, y, BAY, 0.018, '#1d1612', { z: -0.04, k: OWN });
  }
  p.streaks(0, FLOOR, BAY, 1.5, 0.15);
};

const EVERYWHERE: ModuleSpec[] = [
  { name: 'plain', draw: (p) => { p.wall(); p.streaks(0, FLOOR, BAY, FLOOR, 0.06); } },
  // ---- around 1900: stucco, tall casements, cornices
  { name: 'oldWindow', draw: DRAWN.oldWindow },
  { name: 'oldArch', draw: DRAWN.oldArch },
  { name: 'oldDoor', draw: DRAWN.oldDoor },
  // ---- 1930s and 40s: grey pebble render, wide windows, plain edges
  { name: 'interWide', draw: (p) => {
    p.wall('#dcd7cc', 0.97); p.grain = 0.13;
    p.rect(0.42, 0.88, 2.36, 0.05, '#c9c3b6', { z: 0.05 });
    p.window(0.5, 0.95, 2.2, 1.62, '#d5cfc0', 3, 0.26, 0.14); p.sill(0.5, 0.95, 2.2);
    p.rect(0.4, 2.57, 2.4, 0.09, '#e7e2d7', { z: 0.06 });
  } },
  { name: 'interWindow', draw: (p) => {
    p.wall('#dcd7cc', 0.97); p.grain = 0.13;
    p.window(0.92, 0.95, 1.36, 1.62, '#7a5a42', 2, 0.26, 0.14); p.sill(0.92, 0.95, 1.36);
    p.rect(0.82, 2.57, 1.56, 0.09, '#e7e2d7', { z: 0.06 });
  } },
  { name: 'interDoor', draw: (p) => {
    p.wall('#dcd7cc', 0.97); p.grain = 0.13;
    p.sash(0.5, 0.05, 0.86, 2.5, '#d5cfc0', 1, 0.24); p.sash(1.42, 0.95, 1.3, 1.6, '#d5cfc0', 2, 0.3);
    p.recess = [0.5, 0.05, 2.22, 2.5]; p.depth = 0.12;
    p.rect(1.36, 0.05, 1.36, 0.9, '#cfc9bd');
  } },
  // ---- 1960s to 80s flats: render, concrete, balconies closed in by their owners
  { name: 'flatWindow', alts: 3, draw: (p) => { p.wall(); p.window(0.72, 0.95, 1.76, 1.5, '#dedbd2', 2, 0, 0.14); p.sill(0.72, 0.95, 1.76, '#a8abaa', 0.035); } },
  { name: 'flatWindowPvc', draw: (p) => { p.wall(); p.window(0.72, 0.95, 1.76, 1.5, '#f6f7f7', 2, 0, 0.18); p.sill(0.72, 0.95, 1.76, '#eceeee', 0.035); } },
  { name: 'flatWindowOld', draw: (p) => { p.wall(); p.window(0.72, 0.95, 1.76, 1.5, '#8d6d50', 3, 0.3, 0.14); p.sill(0.72, 0.95, 1.76, '#7e8284', 0.035); p.streaks(0.7, 0.9, 1.8, 0.9, 0.3); } },
  { name: 'flatSmall', draw: (p) => { p.wall(); p.window(1.1, 1.25, 0.95, 1.2, '#dedbd2', 1, 0, 0.14); p.sill(1.1, 1.25, 0.95, '#a8abaa', 0.035); } },
  { name: 'flatStair', draw: (p) => {
    p.wall(); p.rect(0.8, 0, 1.6, FLOOR, '#c3bfb5', { z: 0.02 });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) p.pane(0.88 + c * 0.49, 0.1 + r * 0.8, 0.44, 0.72);
  } },
  { name: 'loggia', alts: 5, draw: DRAWN.loggia }, // still open: railing of flat bars
  { name: 'loggiaSolid', draw: (p) => { p.wall(); loggia(p, '#cfcabf'); p.rect(0.08, 0.02, 3.04, 0.96, '#d6d2c8', { z: 0.08 }); p.shade(0.08, 0.02, 3.04, 0.96, 0.04, -0.12); p.streaks(0.1, 0.96, 3, 0.9, 0.22); } },
  { name: 'glazedAlu', draw: (p) => { p.wall(); glazed(p, '#a5a9a9', 4, 0); p.rect(0.08, 0.02, 3.04, 0.94, '#d6d2c8', { z: 0.08 }); p.streaks(0.1, 0.94, 3, 0.9, 0.25); } },
  { name: 'glazedPvc', draw: (p) => { p.wall(); glazed(p, '#f5f6f6', 3, 0.28); p.rect(0.08, 0.02, 3.04, 0.94, '#f1f1ee', { z: 0.08, r: 0.6, k: OWN }); p.streaks(0.1, 0.94, 3, 0.6, 0.12); } },
  { name: 'glazedIron', draw: (p) => { // home-made: small panes in painted angle iron, sheet metal below
    p.wall(); glazed(p, '#7c8a84', 6, 0.45); p.rect(0.08, 0.02, 3.04, 0.94, '#93a09a', { z: 0.06, r: 0.6, k: OWN });
    for (let x = 0.1; x < 3.1; x += 0.1) p.rect(x, 0.02, 0.05, 0.94, '#87948e', { z: 0.09, r: 0.6, k: OWN });
    p.streaks(0.1, 0.9, 3, 0.9, 0.3);
    for (let i = 0; i < 9; i++) p.shade(0.1 + p.rng() * 2.9, 0.05, 0.05, 0.3 + p.rng() * 0.4, 0, -0.35);
  } },
  { name: 'panelWindow', draw: (p) => {
    p.wall('#d9d7d0', 0.95); p.grain = 0.16; p.window(0.62, 0.95, 1.96, 1.5, '#e4e2da', 3, 0, 0.12); p.sill(0.62, 0.95, 1.96, '#9b9e9d', 0.035);
    p.rect(0, 0, BAY, 0.045, '#6f6c66', { z: -0.06 }); p.rect(0, 0, 0.045, FLOOR, '#6f6c66', { z: -0.06 }); p.streaks(0, 0.6, 0.3, 0.6, 0.3);
  } },
  { name: 'panelBlank', draw: (p) => {
    p.wall('#d9d7d0', 0.95); p.grain = 0.16;
    p.rect(0, 0, BAY, 0.045, '#6f6c66', { z: -0.06 }); p.rect(0, 0, 0.045, FLOOR, '#6f6c66', { z: -0.06 }); p.streaks(0, FLOOR, BAY, 2.5, 0.16);
  } },
  // ---- since 2000: insulated render, tall dark or white plastic windows
  { name: 'newDoor', draw: (p) => { p.wall('#efede8'); p.grain = 0.03; p.window(0.55, 0.05, 2.1, 2.5, '#3d3f42', 2, 0, 0.2); } },
  { name: 'newWindow', alts: 2, draw: (p) => { p.wall('#efede8'); p.grain = 0.03; p.window(0.75, 0.85, 1.7, 1.7, '#3d3f42', 2, 0, 0.2); p.sill(0.75, 0.85, 1.7, '#5d6063', 0.03); } },
  { name: 'newWindowSplit', draw: (p) => { p.wall('#efede8'); p.grain = 0.03; p.window(0.75, 0.85, 1.7, 1.7, '#3d3f42', 1, 0, 0.2); p.rect(1.9, 0.9, 0.05, 1.6, '#3d3f42', { r: 0.4, k: OWN }); p.sill(0.75, 0.85, 1.7, '#5d6063', 0.03); } },
  // ---- stone, brick, concrete frame, glass, deco
  { name: 'stoneWindow', draw: (p) => {
    p.wall('#ddd6c8', 0.86); p.blocks(6, 3, 'rgba(90,82,70,0.5)'); surround(p, 0.95, 0.7, 1.3, 2.05, 0.18); p.rect(1.45, 2.76, 0.3, 0.34, '#efe9dc', { z: 0.12 });
    p.window(0.95, 0.7, 1.3, 2.05, '#4a4038', 2, 0.28, 0.26); p.sill(0.9, 0.7, 1.4, '#d3cbbc');
  } },
  { name: 'stoneBlank', draw: (p) => { p.wall('#ddd6c8', 0.86); p.blocks(6, 3, 'rgba(90,82,70,0.5)'); } },
  { name: 'churchWindow', draw: (p) => {
    p.wall('#e6dfd0', 0.88); p.blocks(8, 4, 'rgba(110,98,80,0.4)');
    const arch = (r: number, y0: number, y1: number): [number, number][] => [[1.6 - r, y0], ...Array.from({ length: 13 }, (_, i): [number, number] => [1.6 - Math.cos((i / 12) * Math.PI) * r, y1 + Math.sin((i / 12) * Math.PI) * r]), [1.6 + r, y0]];
    p.poly(arch(0.62, 0.5, 2.1), '#f0eadc', { z: 0.1 }); p.poly(arch(0.42, 0.62, 2.1), '#1b2329', { z: -0.1, r: 0.08, k: GLASS });
    p.bars(1.32, 0.62, 0.6, 1.85, 0.28, '#4b4238', 0.03, -0.08); for (const y of [1, 1.45, 1.9]) p.rect(1.18, y, 0.84, 0.03, '#4b4238', { z: -0.08, k: OWN });
  } },
  { name: 'brickWindow', draw: (p) => {
    p.bricks(0, 0, BAY, FLOOR, [150, 82, 62]);
    p.rect(0.72, 2.62, 1.76, 0.26, '#cfc4b0', { z: 0.05, k: OWN });
    p.window(0.9, 0.78, 1.4, 1.84, '#dcd6c8', 1, 0, 0.2); p.rect(0.9, 1.66, 1.4, 0.07, '#dcd6c8', { z: 0.03, r: 0.5, k: OWN }); p.sill(0.86, 0.78, 1.48, '#cfc4b0', 0.1);
  } },
  { name: 'brickBlank', draw: (p) => p.bricks(0, 0, BAY, FLOOR, [150, 82, 62]) },
  { name: 'grid', draw: (p) => { p.wall('#dddad2', 0.75); p.window(0.42, 0.45, 2.36, 2.45, '#36383c', 2, 0, 0.35); p.shade(0, 0, BAY, 0.2, 0, -0.15); } },
  { name: 'glass', draw: (p) => {
    p.rect(0, 0, BAY, FLOOR, '#40464c', { z: 0.02, r: 0.35, k: OWN }); p.rect(0, 0, BAY, 0.62, '#2f3c46', { r: 0.18, k: OWN });
    for (const x of [0.04, 1.63]) p.pane(x, 0.68, 1.53, 2.58);
  } },
  { name: 'decoWindow', draw: DRAWN.decoWindow },
  { name: 'decoFin', draw: (p) => { p.wall('#f2efe8', 0.9); p.rect(0, 2.78, BAY, 0.2, '#fdfbf6', { z: 0.2 }); for (const x of [0.9, 1.45, 2]) { p.rect(x, 0, 0.3, FLOOR, '#fbf9f4', { z: 0.14 }); p.shade(x + 0.3, 0, 0.14, FLOOR, -0.25, 0, true); } } },
  // ---- painted walls with white stucco
  ...(['oldWindow', 'oldArch', 'oldDoor', 'decoWindow'] as const).map((name): ModuleSpec => ({
    name: `${name}White`, draw: (p) => { p.white = true; DRAWN[name](p); },
  })),
  { name: 'loggiaOpen', draw: DRAWN.loggia },
  { name: 'columnWhite', draw: (p) => { // a tall window between two columns
    p.wall('#e9e4d9'); p.white = true;
    p.window(0.75, 0.3, 1.7, 2.75, '#f1efe8', 3, 0.3, 0.3);
    for (const x of [0.22, 2.68]) { p.rect(x, 0, 0.3, FLOOR, '#f1eee6', { z: 0.2 }); p.shade(x, 0, 0.1, FLOOR, 0.2, 0, true); p.shade(x + 0.18, 0, 0.18, FLOOR, 0, -0.35, true); }
    p.rect(0.75, 0.05, 1.7, 0.2, '#efeae0', { z: 0.08 });
  } },
  // ---- timber houses of the 1800s
  { name: 'timberWindow', draw: (p) => { boards(p); p.rect(0.88, 0.7, 1.44, 1.95, '#241d18', { z: 0.06, k: OWN }); p.window(1, 0.82, 1.2, 1.7, '#3a2e26', 2, 0.3, 0.1); } },
  { name: 'timberBlank', draw: (p) => boards(p) },
  // ---- office tower of the 1970s: concrete ribs, dark glass and pinkish panels
  { name: 'ribs', draw: (p) => {
    p.wall('#d6d3cc', 0.95); p.grain = 0.14;
    for (const x of [0.28, 1.72]) {
      p.rect(x, 0, 1.2, FLOOR, '#25272b', { z: -0.12, r: 0.5, k: OWN }); p.pane(x + 0.04, 1.1, 1.12, 1.75);
      p.rect(x, 1.0, 1.2, 0.06, '#5a5652', { z: -0.08, r: 0.5, k: OWN }); p.shade(x, 0, 0.14, FLOOR, -0.4, 0, true);
    }
    p.streaks(0, FLOOR, BAY, 1.6, 0.14);
  } },
  { name: 'concrete', draw: (p) => { p.wall('#d6d3cc', 0.95); p.grain = 0.14; for (let x = 0.1; x < BAY; x += 0.2) p.rect(x, 0, 0.05, FLOOR, '#c3c0b8', { z: -0.03 }); p.streaks(0, FLOOR, BAY, 2.4, 0.16); } },
  // ---- ground floors
  { name: 'groundWindow', alts: 2, draw: (p) => { // the ground floor flat keeps its bars
    base(p); p.window(0.82, 1.25, 1.56, 1.4, '#dedbd2', 2, 0, 0.16); p.sill(0.82, 1.25, 1.56, '#a8abaa', 0.04);
    p.bars(0.86, 1.25, 1.48, 1.4, 0.13, '#3a3e40', 0.018); for (const y of [1.45, 2.35]) p.rect(0.82, y, 1.56, 0.02, '#3a3e40', { z: 0.1, k: OWN });
  } },
  { name: 'groundWindowClear', draw: (p) => { base(p); p.window(0.82, 1.25, 1.56, 1.4, '#f2f3f3', 2, 0, 0.18); p.sill(0.82, 1.25, 1.56, '#dfe1e1', 0.04); p.rect(2.7, 0.75, 0.28, 0.36, '#b8bab6', { z: 0.02, r: 0.5, k: OWN }); } },
  { name: 'groundBlank', draw: base },
  { name: 'groundOld', draw: (p) => { // rusticated ground floor of a town house
    p.wall('#e2dccf'); p.blocks(7, 2, 'rgba(80,70,58,0.6)', 0.5, FLOOR); p.plinth(0.5, '#a39a8a');
    p.window(0.98, 0.95, 1.24, 1.85, '#6b4a33', 2, 0.28, 0.22); p.sill(0.92, 0.95, 1.36, '#d3cbbc'); p.rect(1.42, 2.8, 0.36, 0.34, '#efe9dc', { z: 0.12 });
  } },
  { name: 'cellar', draw: (p) => { // half a storey below the street on a slope
    p.wall('#a49d90', 0.96); p.blocks(6, 3, 'rgba(60,54,46,0.6)'); p.window(1.1, 1.7, 1.0, 0.75, '#5d5f5e', 2, 0, 0.18); p.bars(1.12, 1.7, 0.98, 0.75, 0.12, '#2c2f31', 0.018); p.streaks(0, FLOOR, BAY, 2, 0.2);
  } },
  { name: 'entryAlu', alts: 3, draw: (p) => { // aluminium door with a wing light, as in most blocks
    base(p); p.rect(0.62, 0, 1.96, 2.62, '#8d877c', { z: 0.03, k: OWN });
    p.door(0.72, 1.02, 2.12, '#94989a', 0.62); p.sash(1.74, 0, 0.74, 2.12, '#94989a', 1, 0, 0.06); p.rect(1.74, 0.06, 0.74, 0.62, '#868a8c', { r: 0.45, k: OWN });
    p.sash(0.72, 2.14, 1.76, 0.42, '#94989a', 2); p.notices(0.78, 1.62, 1); p.notices(1.82, 1.45, 2);
    p.intercom(2.7, 1.25); p.houseNumber(0.14, 2.2, '14'); p.text('вх. А', 1.6, 2.76, 0.15, '#3a3834'); p.notices(0.1, 1.72, 4);
    p.recess = [0.72, 0, 1.76, 2.56]; p.depth = 0.22; p.shade(0.72, 0, 1.76, 0.3, 0, -0.3);
  } },
  { name: 'entryIron', draw: (p) => { // the original iron door: small panes, many coats of paint
    base(p); p.rect(0.66, 0, 1.88, 2.6, '#a59f92', { z: 0.04, k: OWN });
    p.rect(0.76, 0, 1.68, 2.5, '#5a3a2c', { r: 0.6, k: OWN });
    for (const x of [0.84, 1.66]) { for (let r = 0; r < 4; r++) for (const c of [0, 0.35]) p.pane(x + c, 0.86 + r * 0.4, 0.31, 0.35); p.rect(x, 0.12, 0.66, 0.62, '#4c3024', { z: 0.03, r: 0.65, k: OWN }); }
    p.rect(1.585, 0, 0.03, 2.5, '#2d1c15', { z: -0.02, k: OWN }); p.rect(1.5, 1.0, 0.04, 0.2, '#c0a878', { z: 0.08, r: 0.3, k: OWN });
    p.intercom(2.68, 1.25); p.houseNumber(0.16, 2.25, '7'); p.text('вх. Б', 1.6, 2.72, 0.14, '#3a3834'); p.notices(0.12, 1.75, 6);
    p.recess = [0.76, 0, 1.68, 2.5]; p.depth = 0.2;
  } },
  { name: 'entryNew', draw: (p) => { // flush steel security door in a clad surround
    base(p); p.rect(0.4, 0, 2.4, 2.9, '#6f6357', { z: 0.03, r: 0.6, k: OWN }); for (let y = 0.29; y < 2.9; y += 0.29) p.rect(0.4, y, 2.4, 0.012, '#4a4139', { z: 0, k: OWN });
    p.door(0.95, 1.2, 2.3, '#3a3d40', 0.5); p.sash(2.15, 0, 0.42, 2.3, '#3a3d40', 1); p.rect(0.95, 2.34, 1.62, 0.28, '#23272a', { r: 0.4, k: OWN });
    p.intercom(0.62, 1.25); p.houseNumber(0.5, 2.3, '23'); p.rect(2.86, 1.0, 0.28, 0.7, '#a7abad', { z: 0.04, r: 0.35, k: OWN }); for (let r = 0; r < 5; r++) p.rect(2.88, 1.05 + r * 0.13, 0.24, 0.012, '#4c4f51', { z: 0.04, k: OWN });
    p.recess = [0.95, 0, 1.62, 2.62]; p.depth = 0.24;
  } },
  { name: 'entryOld', draw: (p) => { // carved double door with an iron fanlight
    p.wall('#e2dccf'); p.blocks(7, 2, 'rgba(80,70,58,0.6)', 0.5, FLOOR); p.plinth(0.5, '#a39a8a'); surround(p, 0.82, 0, 1.56, 2.85, 0.2);
    p.rect(0.82, 0, 1.56, 2.85, '#54341f', { r: 0.55, k: OWN });
    for (const x of [0.9, 1.63]) { p.rect(x, 0.15, 0.67, 0.6, '#6b4529', { z: 0.05, r: 0.55, k: OWN }); p.rect(x + 0.1, 0.25, 0.47, 0.4, '#4a2d1a', { z: 0.02, r: 0.55, k: OWN }); p.pane(x + 0.08, 0.9, 0.51, 1.15); p.bars(x + 0.14, 0.9, 0.42, 1.15, 0.1, '#1e1f20', 0.015, 0); }
    p.pane(0.9, 2.2, 1.4, 0.58); for (let i = 0; i < 7; i++) p.rect(0.98 + i * 0.2, 2.2, 0.018, 0.58, '#1e1f20', { z: 0, k: OWN });
    p.houseNumber(2.66, 2.1, '31'); p.intercom(2.66, 1.25); p.recess = [0.82, 0, 1.56, 2.85]; p.depth = 0.3;
  } },
  { name: 'garage', draw: (p) => {
    p.wall('#cfcac0', 0.96); p.rect(0.3, 0, 2.6, 2.4, '#7e8a84', { z: -0.03, r: 0.6, k: OWN }); p.rect(1.59, 0, 0.025, 2.4, '#2d3230', { z: -0.06, k: OWN });
    for (let x = 0.4; x < 2.9; x += 0.16) p.rect(x, 0.05, 0.03, 2.3, '#73807a', { z: 0, r: 0.6, k: OWN }); p.rect(1.48, 1.0, 0.24, 0.06, '#3a3d3c', { z: 0.06, k: OWN }); p.streaks(0.3, 2.3, 2.6, 2.2, 0.3); p.streaks(0, FLOOR, BAY, 1.4, 0.2);
  } },
  // ---- shopfronts: what stands behind the glass comes from goods.ts
  { name: 'shopDoor', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#c3c6c8', true, '#77736b') },
  { name: 'shopPane', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#c3c6c8', false, '#77736b') },
  { name: 'shopDoorDark', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#26282b', true, '#3b3b3d') },
  { name: 'shopPaneDark', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#26282b', false, '#3b3b3d') },
  { name: 'shopDoorWood', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#5c3c26', true, '#6b4a31', true) },
  { name: 'shopPaneWood', high: SHOP_FLOOR, draw: (p) => shopfront(p, '#5c3c26', false, '#6b4a31', true) },
  ...MIAMI_MODULES,
];

export const MODULES: ModuleSpec[] = [...EVERYWHERE.map((m): ModuleSpec => (NOT_IN_NYC.test(m.name) ? { ...m, cities: ['miami', 'miami-beach', 'sofia', 'varna'] } : m)), ...NYC_MODULES, ...SOFIA_MODULES];

export type ModuleName = NycModule | MiamiModule | SofiaModule | 'plain' | 'oldWindow' | 'oldArch' | 'oldDoor' | 'interWide' | 'interWindow' | 'interDoor' | 'flatWindow' | 'flatSmall' | 'flatStair' | 'loggia' | 'panelWindow' | 'panelBlank'
  | 'newDoor' | 'newWindow' | 'stoneWindow' | 'stoneBlank' | 'churchWindow' | 'brickWindow' | 'brickBlank' | 'grid' | 'glass' | 'decoWindow' | 'decoFin' | 'oldWindowWhite' | 'oldArchWhite' | 'oldDoorWhite' | 'decoWindowWhite' | 'columnWhite' | 'loggiaOpen' | 'loggiaSolid' | 'timberWindow' | 'timberBlank' | 'ribs' | 'concrete'
  | 'groundWindow' | 'groundBlank' | 'groundOld' | 'cellar' | 'entryAlu' | 'entryNew' | 'entryOld' | 'garage' | 'shopDoor' | 'shopPane' | 'shopDoorDark' | 'shopPaneDark' | 'shopDoorWood' | 'shopPaneWood';
const index = new Map(MODULES.map((m, i) => [m.name, i]));
/** Numbers of the modules that a city has pictures of. */
export const modulesOf = (city: CityId) => MODULES.flatMap((m, i) => (!m.cities || m.cities.includes(city) ? [i] : []));
export const layerOf = (name: ModuleName) => index.get(name)!;
