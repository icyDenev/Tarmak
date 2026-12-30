import { BAY, FLOOR, type ModulePainter, type ModuleSpec } from './modules';

/**
 * Facades of Miami: pastel art deco, the motels of the 1950s, Mediterranean revival, flats with
 * balconies all along, and offices on top of parking decks.
 */
export type MiamiModule = 'decoBrow' | 'decoBand' | 'decoPort' | 'decoBlock' | 'decoPlain' | 'decoPorch' | 'decoGround' | 'entryDeco' | 'mimoWindow' | 'mimoWalk' | 'medWindow' | 'medArch' | 'medDoor' | 'medGround'
  | 'condoOpen' | 'condoWall' | 'officeBand' | 'officePier' | 'towerGlass' | 'deck' | 'lobby';

const OWN = 0.5;
type P = ModulePainter;

/** Painted stucco with the coloured lines that run round a deco house. */
const deco = (p: P) => {
  p.white = true;
  p.grain = 0.03;
  p.wall('#f1eee8', 0.88);
  for (const y of [0.42, 0.56]) p.rect(0, y, BAY, 0.05, '#fdfbf6', { z: 0.04 });
  p.streaks(0, FLOOR, BAY, 0.8, 0.05);
};
/** The ledge above a window that keeps the sun out. */
const brow = (p: P, x: number, w: number) => {
  p.rect(x, 2.62, w, 0.17, '#fdfbf6', { z: 0.24 });
  p.shade(x, 2.2, w, 0.42, -0.5, 0);
};
const terrazzo = (p: P) => {
  p.rect(0, 0, BAY, 0.42, '#c9b9a8', { z: 0.04, r: 0.4, k: OWN });
  for (let i = 0; i < 70; i++) p.rect(p.rng() * 3.1, p.rng() * 0.4, 0.03, 0.03, ['#8d6f62', '#ece4d8', '#7d8c80'][i % 3], { z: 0.04, r: 0.4, k: OWN });
};
const arch = (x: number, r: number, y0: number, y1: number, rise = r): [number, number][] =>
  [[x - r, y0], ...Array.from({ length: 13 }, (_, i): [number, number] => [x - Math.cos((i / 12) * Math.PI) * r, y1 + Math.sin((i / 12) * Math.PI) * rise]), [x + r, y0]];
/** Hand-trowelled plaster. */
const trowel = (p: P) => {
  p.wall('#efe9dc', 0.95);
  p.grain = 0.14;
  p.streaks(0, FLOOR, BAY, 1.6, 0.1);
};

/** Glass flush with its frame: on a tall front the edges of set-back panes would glitter in the sun. */
const flush = (p: P, x: number, y: number, w: number, h: number, z = 0) => p.rect(x, y, w, h, '#1b2329', { z, r: 0.2, k: 1 });

const DRAW: Record<MiamiModule, (p: P) => void> = {
  decoBrow: (p) => {
    deco(p); brow(p, 0.3, 2.6);
    p.window(0.6, 0.86, 2.0, 1.7, '#f6f6f3', 3, 0, 0.14); p.sill(0.6, 0.86, 2.0, '#fbf8f2');
    for (const y of [1.42, 1.98]) p.rect(0.6, y, 2.0, 0.035, '#f6f6f3', { z: 0.01, k: OWN });
  },
  decoBand: (p) => { // windows that run on round the corner
    deco(p); brow(p, 0, BAY);
    p.window(0, 0.9, BAY, 1.64, '#f6f6f3', 4, 0, 0.14); p.rect(0, 0.84, BAY, 0.06, '#fbf8f2', { z: 0.08, k: OWN });
    for (const y of [1.44, 1.98]) p.rect(0, y, BAY, 0.035, '#f6f6f3', { z: 0.01, k: OWN });
  },
  decoPort: (p) => {
    deco(p); p.disc(1.6, 1.85, 0.66, '#fdfbf6', { z: 0.1 }); p.disc(1.6, 1.85, 0.5, '#1b2329', { z: -0.06, r: 0.06, k: 1 });
    p.rect(1.58, 1.35, 0.045, 1, '#f6f6f3', { z: 0, k: OWN }); p.rect(1.1, 1.83, 1, 0.045, '#f6f6f3', { z: 0, k: OWN });
  },
  decoBlock: (p) => { // glass blocks between flutes, one above the other through all floors
    p.white = true; p.grain = 0.03; p.wall('#f1eee8', 0.88);
    for (const x of [0.35, 0.72, 2.26, 2.63]) { p.rect(x, 0, 0.22, FLOOR, '#fdfbf6', { z: 0.14 }); p.shade(x + 0.22, 0, 0.13, FLOOR, -0.26, 0, true); }
    p.rect(1.1, 0, 1, FLOOR, '#b7cbc8', { z: -0.02, r: 0.25, k: OWN });
    for (let y = 0; y < FLOOR; y += 0.275) for (let c = 0; c < 4; c++) p.rect(1.115 + c * 0.25, y + 0.015, 0.22, 0.245, c % 2 ? '#8fabaa' : '#9ab6b3', { z: 0.02, r: 0.12, k: OWN });
  },
  decoPlain: (p) => deco(p),
  decoPorch: (p) => { // folding doors from the lounge to the porch
    p.white = true; p.wall('#f1eee8', 0.88); terrazzo(p); p.rect(0, 2.86, BAY, 0.12, '#fdfbf6', { z: 0.1 });
    p.sash(0.3, 0.06, 2.6, 2.6, '#f6f6f3', 4, 0.2, 0.06); p.recess = [0.3, 0.06, 2.6, 2.6]; p.depth = 0.3;
  },
  decoGround: (p) => {
    p.white = true; p.wall('#f1eee8', 0.88); terrazzo(p); p.rect(0, 2.86, BAY, 0.12, '#fdfbf6', { z: 0.1 });
    p.window(0.5, 0.8, 2.2, 1.8, '#f6f6f3', 3, 0, 0.16); p.sill(0.5, 0.8, 2.2, '#fbf8f2');
  },
  entryDeco: (p) => { // glass doors with a round pane, in a stepped frame
    p.white = true; p.wall('#f1eee8', 0.88); terrazzo(p);
    for (const [i, c] of ['#fdfbf6', '#e9b9ad', '#fdfbf6'].entries()) p.rect(0.3 + i * 0.14, 0, 2.6 - i * 0.28, 2.95 - i * 0.12, c, { z: 0.12 - i * 0.03, k: OWN });
    p.rect(0.72, 0, 1.76, 2.55, '#e9ebe8', { r: 0.35, k: OWN });
    for (const x of [0.78, 1.63]) { p.pane(x, 0.3, 0.79, 1.9); p.disc(x + 0.395, 1.35, 0.24, '#e9ebe8', { z: 0.02, r: 0.3, k: OWN }); p.disc(x + 0.395, 1.35, 0.17, '#1b2329', { z: -0.02, r: 0.06, k: 1 }); }
    p.rect(1.5, 0.95, 0.04, 0.6, '#d8b86a', { z: 0.1, r: 0.2, k: OWN }); p.rect(1.66, 0.95, 0.04, 0.6, '#d8b86a', { z: 0.1, r: 0.2, k: OWN });
    p.recess = [0.72, 0, 1.76, 2.55]; p.depth = 0.35;
  },
  mimoWindow: (p) => { // glass louvres above a coloured panel
    p.wall('#efece4'); p.rect(0, 0, BAY, 0.2, '#fbf9f3', { z: 0.1, k: OWN }); p.shade(0, -0.02, BAY, 0.03, -0.3, 0);
    p.rect(0.42, 0.2, 2.36, 0.78, '#d6d1c4', { z: -0.04 });
    p.window(0.42, 0.98, 2.36, 1.62, '#c9cccb', 3, 0, 0.12);
    for (let y = 1.12; y < 2.55; y += 0.13) p.rect(0.48, y, 2.24, 0.02, '#aab0b0', { z: 0.02, r: 0.3, k: OWN });
  },
  mimoWalk: (p) => { // open gallery with the doors of the flats
    p.wall('#efece4'); p.rect(0, 0, BAY, 0.22, '#fbf9f3', { z: 0.16, k: OWN });
    p.rect(0, 0.22, BAY, 2.86, '#e3ddd0', { r: 0.95 }); p.shade(0, 0.22, BAY, 2.86, -0.55, -0.12);
    p.rect(0.4, 0.24, 0.92, 2.1, '#5f9c98', { z: 0.02, r: 0.5, k: OWN }); p.sash(1.6, 1.1, 1.3, 1.2, '#d6d6d0', 2);
    p.recess = [0, 0.22, BAY, 2.86]; p.depth = 1.3;
    p.bars(0.05, 0.22, 3.1, 0.92, 0.16, '#f4f3ee', 0.025); p.rect(0, 1.12, BAY, 0.05, '#f4f3ee', { z: 0.12, k: OWN });
  },
  medWindow: (p) => {
    trowel(p); p.window(0.98, 0.78, 1.24, 1.72, '#5b3b27', 2, 0.25, 0.26); p.sill(0.9, 0.78, 1.4, '#c98f6a', 0.09);
    for (const x of [0.42, 2.24]) { p.rect(x, 0.78, 0.54, 1.72, '#54705f', { z: 0.05, r: 0.7, k: OWN }); for (let y = 0.86; y < 2.4; y += 0.09) p.rect(x + 0.06, y, 0.42, 0.03, '#45604f', { z: 0.02, r: 0.7, k: OWN }); }
  },
  medArch: (p) => {
    trowel(p); p.poly(arch(1.6, 0.86, 0.5, 1.95), '#e0c9a6', { z: 0.07, k: OWN }); p.poly(arch(1.6, 0.66, 0.5, 1.95), '#5b3b27', { z: -0.06, k: OWN });
    p.poly(arch(1.6, 0.6, 0.56, 1.95), '#1b2329', { z: -0.1, r: 0.07, k: 1 });
    p.rect(1.57, 0.5, 0.06, 2.1, '#5b3b27', { z: -0.06, k: OWN }); p.rect(1, 1.85, 1.2, 0.05, '#5b3b27', { z: -0.06, k: OWN });
    p.rect(0.66, 0.38, 1.88, 0.12, '#c98f6a', { z: 0.1, k: OWN });
  },
  medDoor: (p) => { // opens onto an iron balcony
    trowel(p); p.window(0.9, 0.05, 1.4, 2.5, '#5b3b27', 2, 0.22, 0.24); p.rect(0.8, 2.55, 1.6, 0.16, '#c98f6a', { z: 0.08, k: OWN });
  },
  medGround: (p) => { // arcade
    trowel(p); p.poly(arch(1.6, 1.24, 0, 1.75, 1.0), '#e0c9a6', { z: 0.08, k: OWN }); p.poly(arch(1.6, 1.06, 0, 1.75, 0.84), '#4d3323', { z: -0.08, k: OWN });
    p.poly(arch(1.6, 0.98, 0.34, 1.75, 0.76), '#1b2329', { z: -0.12, r: 0.07, k: 1 }); for (const x of [1.1, 1.58, 2.06]) p.rect(x, 0, 0.05, 2.45, '#4d3323', { z: -0.08, k: OWN });
    p.rect(0.2, 1.68, 0.34, 0.14, '#e8d6b8', { z: 0.14, k: OWN }); p.rect(2.66, 1.68, 0.34, 0.14, '#e8d6b8', { z: 0.14, k: OWN });
  },
  condoOpen: (p) => { // glass to the ceiling behind a balcony that never ends
    p.rect(0, 0, BAY, FLOOR, '#f2f2ef', { r: 0.7 });
    p.rect(0, 0.26, BAY, 2.86, '#8d9496', { r: 0.6, k: OWN }); for (const x of [0.03, 1.09, 2.15]) flush(p, x, 0.3, 1.02, 2.78); p.shade(0, 1.6, BAY, 1.52, -0.72, -0.1);
    p.recess = [0, 0.26, BAY, 2.86]; p.depth = 1.5;
    p.rect(0, 0, BAY, 0.36, '#fbfbf9', { z: 0.06, r: 0.8 }); p.rect(0, 1.22, BAY, 0.045, '#dfe3e4', { r: 0.6, k: OWN });
    p.rect(0, 0.26, BAY, 0.05, '#c6cbcc', { r: 0.6, k: OWN }); for (const x of [0, 1.58]) p.rect(x, 0.26, 0.04, 0.98, '#cfd4d5', { r: 0.6, k: OWN });
    p.g.fillStyle = 'rgba(170,205,208,0.34)';
    p.g.fillRect(0, (1 - 1.22 / FLOOR) * p.n, p.n, (0.96 / FLOOR) * p.n);
  },
  condoWall: (p) => {
    p.rect(0, 0, BAY, FLOOR, '#f2f2ef', { r: 0.75 }); p.streaks(0, FLOOR, BAY, 1.4, 0.05); p.rect(0, 0, BAY, 0.26, '#fbfbf9', { z: 0.03 });
    p.window(1.1, 0.5, 1.0, 2.4, '#8d9496', 1, 0, 0.12);
  },
  officeBand: (p) => {
    p.wall('#e6e0d5', 0.6); p.grain = 0.03; for (const x of [0, 1.6]) p.rect(x, 0, 0.02, FLOOR, '#a59f93', { z: -0.03 });
    p.rect(0, 1.02, BAY, 1.86, '#2b3034', { z: -0.05, r: 0.6, k: OWN }); for (const x of [0.03, 1.63]) flush(p, x, 1.08, 1.54, 1.74, -0.05);
    p.shade(0, 2.5, BAY, 0.38, -0.45, 0);
  },
  officePier: (p) => {
    p.wall('#e6e0d5', 0.6); p.grain = 0.03; for (const x of [0.32, 1.92]) { p.rect(x, 0, 0.96, FLOOR, '#2b3034', { z: -0.14, r: 0.6, k: OWN }); flush(p, x + 0.03, 0.75, 0.9, 2.3, -0.14); p.shade(x, 0, 0.16, FLOOR, -0.4, 0, true); }
  },
  towerGlass: (p) => { // sea-green curtain wall
    p.rect(0, 0, BAY, FLOOR, '#7d8c90', { r: 0.6, k: OWN }); p.rect(0, 0, BAY, 0.7, '#5d7f88', { r: 0.3, k: OWN });
    for (const x of [0.03, 1.09, 2.15]) flush(p, x, 0.74, 1.02, 2.52);
  },
  deck: (p) => { // parking deck behind slats
    p.wall('#dfdcd4', 0.9); p.rect(0, 0.95, BAY, 2.0, '#17191b', { z: -0.2, r: 0.95, k: OWN });
    for (let y = 1.05; y < 2.9; y += 0.27) { p.rect(0, y, BAY, 0.13, '#cfd1cf', { z: 0.02, r: 0.5, k: OWN }); p.shade(0, y - 0.05, BAY, 0.05, -0.4, 0); }
    p.rect(0, 0.9, 0.16, 2.1, '#e4e1da', { z: 0.06 });
  },
  lobby: (p) => { // two-metre panes and a stone pier
    p.rect(0, 0, BAY, FLOOR, '#3b4044', { r: 0.35, k: OWN }); for (const x of [0.5, 1.86]) p.pane(x, 0.12, 1.3, 2.9);
    p.rect(0, 0, 0.44, FLOOR, '#d9d2c5', { z: 0.2, r: 0.35, k: OWN }); p.shade(0.44, 0, 0.2, FLOOR, -0.4, 0, true); p.rect(0, 3.04, BAY, 0.26, '#d9d2c5', { z: 0.1, r: 0.4, k: OWN });
  },
};

/** No coloured drapes in these, and panes that mirror the sky. */
const OFFICE = new Set<MiamiModule>(['condoOpen', 'condoWall', 'officeBand', 'officePier', 'towerGlass', 'lobby']);
export const MIAMI_MODULES: ModuleSpec[] = (Object.keys(DRAW) as MiamiModule[]).map((name) => ({ name, cities: ['miami', 'miami-beach'], office: OFFICE.has(name), draw: DRAW[name] }));
