import { BAY, FLOOR, type ModulePainter, type ModuleSpec } from './modules';

export type SofiaModule = 'churchTwin' | 'theatreBay' | 'churchRow' | 'arcadeDark' | 'bandArch' | 'bandBlank' | 'brickArch' | 'pilaster' | 'arcade' | 'terrace' | 'sevenArch' | 'sevenBlank' | 'bankWindow' | 'bathBay' | 'synodArch' | 'synodBlank';

const OWN = 0.5, GLASS = 1;
/** Outline of an opening with a round top: middle, half width, foot and springing line. */
const arch = (x: number, r: number, y0: number, y1: number): [number, number][] => [
  [x - r, y0], ...Array.from({ length: 15 }, (_, i): [number, number] => [x - Math.cos((i / 14) * Math.PI) * r, y1 + Math.sin((i / 14) * Math.PI) * r]), [x + r, y0],
];
const RED = '#a9614a';
/** Plaster with courses of red brick. */
const bands = (p: ModulePainter, red = RED, joint = '#7d4434') => {
  p.wall('#fbf4e4', 0.9);
  for (let y = 0.1; y < FLOOR; y += 0.55) {
    p.rect(0, y, BAY, 0.2, red, { z: 0.015, k: OWN });
    p.rect(0, y + 0.095, BAY, 0.012, joint, { k: OWN });
    for (let x = 0; x < BAY; x += 0.25) p.rect(x, y, 0.012, 0.2, joint, { k: OWN });
  }
};

/** Courses of brown brick between courses of grey-brown stone. */
const courses = (p: ModulePainter) => {
  p.bricks(0, 0, BAY, FLOOR, [158, 116, 92]);
  for (let y = 0.3; y < FLOOR; y += 0.66) p.rect(0, y, BAY, 0.24, '#a3988a', { z: 0.02, k: OWN });
};

/** Walls that only Sofia has: Byzantine churches and baths, red brick, and the stone fronts of the 1950s. */
export const SOFIA_MODULES: ModuleSpec[] = [
  { name: 'churchTwin', cities: ['sofia'], draw: (p) => { // three tall lights under one great arch
    p.wall('#fdfaf2', 0.86);
    p.blocks(8, 3, 'rgba(120,110,94,0.35)');
    p.poly(arch(1.6, 1.36, 0.15, 1.78), '#f6f2e8', { z: 0.12 });
    p.poly(arch(1.6, 1.16, 0.15, 1.78), '#e8e2d4', { z: -0.02 });
    for (const [x, h] of [[0.86, 1.7], [1.6, 2.15], [2.34, 1.7]]) p.poly(arch(x, 0.27, 0.45, h), '#1b2329', { z: -0.12, r: 0.08, k: GLASS });
    for (const x of [1.23, 1.97]) p.rect(x - 0.06, 0.4, 0.12, 1.6, '#f3efe4', { z: 0.08 });
    p.rect(0, 3.16, BAY, 0.14, '#f6f2e8', { z: 0.14 });
    p.shade(0, 3.0, BAY, 0.16, -0.3, 0);
  } },
  { name: 'sevenArch', cities: ['sofia'], draw: (p) => { // a round window under a white hood
    courses(p);
    p.poly(arch(1.6, 1, 0.9, 1.95), '#ddd7ca', { z: 0.1, k: OWN });
    p.poly(arch(1.6, 0.66, 0.6, 1.9), '#94806c', { z: 0.02, k: OWN });
    p.poly(arch(1.6, 0.52, 0.6, 1.9), '#1b2329', { z: -0.14, r: 0.1, k: GLASS });
  } },
  { name: 'sevenBlank', cities: ['sofia'], draw: courses },
  { name: 'bankWindow', cities: ['sofia'], draw: (p) => { // smooth pale slabs with one small window each
    p.wall('#f4ecda', 0.8);
    p.blocks(5, 2, 'rgba(120,108,86,0.3)');
    p.rect(0.88, 0.7, 1.44, 1.96, '#e2d8c2', { z: 0.06, k: OWN });
    p.window(1, 0.8, 1.2, 1.74, '#4b4238', 2, 0, 0.3);
    p.sill(0.84, 0.72, 1.52, '#d8cdb5', 0.12);
  } },
  { name: 'bathBay', cities: ['sofia'], draw: (p) => { // drawn half as high as it is built: a wide window in three lights under a striped arch, yellow plaster round it
    bands(p);
    const round = (r: number, h: number): [number, number][] => [[1.6 - r, 0], ...Array.from({ length: 17 }, (_, i): [number, number] => [1.6 - Math.cos((i / 16) * Math.PI) * r, 1.75 + Math.sin((i / 16) * Math.PI) * h]), [1.6 + r, 0]];
    p.poly(round(1.36, 0.72), '#efe7d6', { z: 0.1, k: OWN });
    for (let i = 0; i < 9; i++) {
      const a = ((i + 0.3) / 9) * Math.PI, b = a + 0.17;
      p.poly([[a, 1.36, 0.72], [b, 1.36, 0.72], [b, 1.1, 0.58], [a, 1.1, 0.58]].map(([t, r, h]): [number, number] => [1.6 - Math.cos(t) * r, 1.75 + Math.sin(t) * h]), RED, { z: 0.11, k: OWN });
    }
    p.poly(round(1.1, 0.56), '#dba545', { z: -0.02, k: OWN });
    for (const [x, w] of [[0.72, 0.5], [1.32, 0.56], [1.98, 0.5]]) {
      p.rect(x, 0.35, w, 0.85, '#1b2329', { z: -0.12, r: 0.08, k: GLASS });
      p.rect(x, 1.45, w, w > 0.52 ? 0.72 : 0.52, '#1b2329', { z: -0.12, r: 0.08, k: GLASS });
      p.rect(x + w / 2 - 0.02, 0.35, 0.04, 1.6, '#e9e3d4', { z: -0.08, k: OWN });
    }
    p.rect(0.5, 1.24, 2.2, 0.14, '#efe7d6', { z: 0.08, k: OWN });
    p.rect(0, 2.8, BAY, 0.3, '#9aa07c', { z: 0.06, k: OWN });
    p.rect(0, 3.12, BAY, 0.18, '#efe7d6', { z: 0.2, k: OWN });
  } },
  { name: 'synodArch', cities: ['sofia'], draw: (p) => { // tan and cream courses, round window in a white hood
    bands(p, '#cf9a6c', '#b98659');
    p.poly(arch(1.6, 0.98, 0.5, 1.8), '#f3ecdc', { z: 0.1, k: OWN });
    p.poly(arch(1.6, 0.74, 0.5, 1.8), '#8b4a3a', { z: 0.06, k: OWN });
    p.poly(arch(1.6, 0.6, 0.5, 1.8), '#1b2329', { z: -0.14, r: 0.08, k: GLASS });
    p.rect(1.55, 0.5, 0.1, 1.9, '#e9e3d4', { z: -0.08, k: OWN });
    p.rect(0.6, 0.38, 2, 0.14, '#f3ecdc', { z: 0.14, k: OWN });
  } },
  { name: 'synodBlank', cities: ['sofia'], draw: (p) => bands(p, '#cf9a6c', '#b98659') },
  { name: 'terrace', cities: ['sofia'], draw: (p) => { // glazed café pavilion: black frame, warm light, tables inside
    p.rect(0, 0, BAY, FLOOR, '#1d1e20', { r: 0.5, k: OWN });
    for (const x of [0.06, 1.63]) {
      p.rect(x, 0.72, 1.51, 2.02, '#57402c', { z: -0.06, r: 0.25, k: OWN });
      p.rect(x, 0.72, 1.51, 0.62, '#33271d', { z: -0.06, r: 0.25, k: OWN });
      p.rect(x + 0.2, 1.2, 0.5, 0.06, '#8a6a48', { z: -0.06, k: OWN });
      for (const c of [0.08, 0.62, 1.1]) p.rect(x + c, 0.86, 0.2, 0.62, '#1f1915', { z: -0.06, k: OWN });
      p.rect(x + 0.42, 2.3, 0.14, 0.16, '#ffd796', { z: -0.06, k: OWN });
      p.rect(x + 1.06, 2.3, 0.14, 0.16, '#ffd796', { z: -0.06, k: OWN });
    }
    p.rect(0, 2.82, BAY, 0.3, '#2b2c2e', { z: 0.1, k: OWN });
  } },
  { name: 'churchRow', cities: ['sofia'], draw: (p) => { // one round window to a bay, its arch resting on small columns
    p.wall('#fdfaf2', 0.86);
    p.blocks(8, 2, 'rgba(120,110,94,0.3)');
    p.poly(arch(1.6, 1.46, 0.35, 1.72), '#fbf7ec', { z: 0.2 });
    p.poly(arch(1.6, 1.1, 0.35, 1.72), '#e4decf', { z: 0 });
    p.poly(arch(1.6, 0.66, 0.5, 1.72), '#1b2329', { z: -0.2, r: 0.1, k: GLASS });
    p.bars(1.0, 0.5, 1.2, 1.6, 0.4, '#5d5a52', 0.04, -0.12);
    p.rect(0.86, 0.42, 1.48, 0.12, '#f6f2e8', { z: 0.12 });
    p.rect(0, 0, BAY, 0.2, '#efe9db', { z: 0.14 });
    p.shade(0, 0.2, BAY, 0.14, 0, -0.2);
  } },
  { name: 'theatreBay', cities: ['sofia'], draw: (p) => { // red wall between white pilasters, a tall round window in a white frame
    p.wall('#f6efe8', 0.88);
    for (const x of [0, 2.78]) {
      p.rect(x, 0, 0.42, FLOOR, '#e9e3d6', { z: 0.2, k: OWN });
      for (const f of [0.1, 0.2, 0.3]) p.rect(x + f, 0.1, 0.03, 2.8, '#c9c2b2', { z: 0.14, k: OWN });
    }
    p.poly(arch(1.6, 0.82, 0.3, 1.8), '#e9e3d6', { z: 0.12, k: OWN });
    p.poly(arch(1.6, 0.62, 0.45, 1.8), '#6a4a38', { z: 0, k: OWN });
    p.poly(arch(1.6, 0.54, 0.5, 1.8), '#1b2329', { z: -0.14, r: 0.08, k: GLASS });
    p.bars(1.06, 0.5, 1.08, 1.8, 0.36, '#e9e3d6', 0.04, -0.06);
    p.rect(1.42, 2.36, 0.36, 0.34, '#f3eee2', { z: 0.2, k: OWN });
    p.rect(0, 3.0, BAY, 0.3, '#e9e3d6', { z: 0.26, k: OWN });
    p.rect(0, 0, BAY, 0.14, '#e9e3d6', { z: 0.16, k: OWN });
    p.shade(0, 2.84, BAY, 0.16, -0.35, 0);
  } },
  { name: 'bandArch', cities: ['sofia'], draw: (p) => {
    bands(p);
    p.poly(arch(1.6, 0.92, 0.5, 1.95), RED, { z: 0.08, k: OWN });
    p.poly(arch(1.6, 0.76, 0.5, 1.95), '#f0e9d8', { z: 0.1, k: OWN });
    p.poly(arch(1.6, 0.6, 0.6, 1.95), '#5b4a3c', { z: 0, k: OWN });
    p.poly(arch(1.56, 0.5, 0.68, 1.95).map(([x, y]) => [x + 0.04, y]), '#1b2329', { z: -0.08, r: 0.08, k: GLASS });
    p.rect(1.57, 0.68, 0.06, 1.75, '#5b4a3c', { z: 0, k: OWN });
    p.rect(1.1, 1.9, 1, 0.06, '#5b4a3c', { z: 0, k: OWN });
    p.sill(0.9, 0.56, 1.4, '#d9cfbb', 0.1);
  } },
  { name: 'bandBlank', cities: ['sofia'], draw: bands },
  { name: 'brickArch', cities: ['sofia'], draw: (p) => { // late Roman brick
    p.bricks(0, 0, BAY, FLOOR, [164, 96, 74]);
    p.poly(arch(1.6, 0.86, 0.5, 1.9), '#9c5f48', { z: 0.03, k: OWN });
    p.poly(arch(1.6, 0.6, 0.5, 1.9), '#1b2329', { z: -0.14, r: 0.1, k: GLASS });
    p.bars(1.0, 0.5, 1.2, 1.9, 0.24, '#e6e1d6', 0.045, -0.06);
    p.shade(0.7, 0.2, 1.8, 0.3, -0.25, 0);
  } },
  { name: 'pilaster', cities: ['sofia'], draw: (p) => { // giant order that runs on from floor to floor
    p.wall('#f3eee2', 0.86);
    p.window(0.92, 0.55, 1.36, 2.15, '#5a4a3b', 2, 0.28, 0.32);
    p.rect(0.92, 0.1, 1.36, 0.4, '#d3cbba', { z: 0.05 });
    p.rect(0.98, 0.16, 1.24, 0.28, '#c4bbaa', { z: 0.01 });
    for (const x of [0, 2.72]) {
      p.rect(x, 0, 0.48, FLOOR, '#ebe5d7', { z: 0.2 });
      for (const f of [0.1, 0.23, 0.36]) p.rect(x + f, 0, 0.04, FLOOR, '#c9c1b0', { z: 0.13 });
    }
    p.shade(0.48, 0, 0.2, FLOOR, -0.35, 0, true);
    p.shade(2.6, 0, 0.12, FLOOR, 0, -0.15, true);
  } },
  { name: 'arcadeDark', cities: ['sofia'], draw: (p) => { // the dark rough stone at the foot of the Largo
    p.wall('#8b7868', 0.95);
    p.blocks(7, 2, 'rgba(40,32,26,0.75)');
    p.poly(arch(1.6, 1.3, 0, 1.72), '#9a8676', { z: 0.14 });
    p.poly(arch(1.6, 1.02, 0, 1.72), '#2b2521', { z: -0.3, r: 0.6, k: OWN });
    for (const [x, w] of [[0.76, 0.5], [1.34, 0.52], [1.94, 0.5]]) p.pane(x, 0.3, w, 1.4);
    p.rect(1.4, 2.72, 0.4, 0.4, '#a08c7b', { z: 0.2 });
    p.rect(0, 3.12, BAY, 0.18, '#cfc5b3', { z: 0.16 });
  } },
  { name: 'arcade', cities: ['sofia'], draw: (p) => { // shops behind rusticated arches
    p.wall('#e6dfd0', 0.9);
    p.blocks(7, 2, 'rgba(70,62,50,0.6)');
    p.poly(arch(1.6, 1.14, 0, 1.75), '#eee8db', { z: 0.08 });
    p.poly(arch(1.6, 0.96, 0, 1.75), '#4a3d31', { z: -0.05, r: 0.5, k: OWN });
    for (const [x, w] of [[0.72, 0.56], [1.34, 0.52], [1.92, 0.56]]) p.pane(x, 0.35, w, 1.4);
    p.poly(arch(1.6, 0.84, 1.84, 1.86), '#1b2329', { z: -0.08, r: 0.08, k: GLASS });
    p.rect(1.58, 1.84, 0.04, 0.86, '#4a3d31', { k: OWN });
    p.rect(1.42, 2.78, 0.36, 0.3, '#e9e2d3', { z: 0.14 });
    p.shade(0, 0, BAY, 0.4, 0, -0.35);
  } },
];
