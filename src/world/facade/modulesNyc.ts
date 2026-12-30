import type { CityId } from '../../config';
import { BAY, FLOOR, OWN, type ModulePainter, type ModuleSpec } from './modules';

/** Facades of Midtown Manhattan. Masonry is painted pale, so that it takes the building's own colour. */
const brick = (p: ModulePainter) => p.bricks(0, 0, BAY, FLOOR, [232, 226, 217], 0.16, '#cbc3b7');
const granite = (p: ModulePainter, color = '#4a4644') => {
  p.rect(0, 0, BAY, FLOOR, color, { r: 0.28, k: OWN });
  for (const y of [1.1, 2.2, 3.28]) p.rect(0, y, BAY, 0.015, '#1f1d1c', { z: -0.02, r: 0.5, k: OWN });
  p.rect(0, 0, 0.015, FLOOR, '#1f1d1c', { z: -0.02, r: 0.5, k: OWN });
  p.shade(0, 0, BAY, 0.5, 0, -0.3);
};
/** Double-hung window: the upper sash stands in front of the lower one. */
const hung = (p: ModulePainter, x: number, y: number, w: number, h: number, frame: string) => {
  p.sash(x, y, w, h, frame, 1);
  p.rect(x, y + h * 0.49, w, 0.06, frame, { z: 0.02, r: 0.5, k: OWN });
  p.shade(x, y, w, h * 0.49, -0.2, -0.05);
  p.shade(x - 0.02, y + h - 0.14, w + 0.04, 0.14, -0.1, -0.55);
};
/** Steel shutter, rolled down. */
const shutter = (p: ModulePainter, color: string) => {
  granite(p, '#6d6a64');
  p.rect(0.2, 0, 2.8, 2.75, color, { z: -0.04, r: 0.5, k: OWN });
  for (let y = 0.05; y < 2.7; y += 0.11) p.shade(0.2, y, 2.8, 0.1, 0.12, -0.25);
  p.rect(0.2, 2.7, 2.8, 0.36, '#55585a', { z: 0.14, r: 0.5, k: OWN });
};

type NycModule = 'nySash' | 'nyWide' | 'nyLoft' | 'nyLot' | 'nyDeco' | 'nyPlain' | 'nyMullion' | 'nyPier' | 'nyRibbon' | 'nyPunched' | 'nyGlass' | 'nyTenement' | 'nyBrownstone' | 'nyLobby' | 'nyLobbyDoor' | 'nyGranite' | 'nyGate' | 'nyEntry';
export type { NycModule };

const list: (Omit<ModuleSpec, 'cities'>)[] = [
  // ---- brick and limestone, 1900 to 1940
  { name: 'nySash', draw: (p) => { // apartment houses and hotels: pairs of double-hung windows
    brick(p);
    for (const x of [0.38, 1.86]) { p.rect(x - 0.05, 2.62, 1.06, 0.2, '#e4dccd', { z: 0.03 }); hung(p, x, 0.82, 0.96, 1.8, '#5d5a52'); p.sill(x, 0.82, 0.96, '#d8d0c0', 0.09); }
  } },
  { name: 'nyWide', draw: (p) => { // white-brick flats of the 1960s, each with the grille of its air conditioner
    brick(p); p.window(0.4, 0.95, 2.4, 1.55, '#b9bcbc', 3, 0, 0.1); p.sill(0.4, 0.95, 2.4, '#c9c6bd', 0.05);
    p.rect(1.2, 0.38, 0.8, 0.4, '#8e9090', { z: 0.04, r: 0.5, k: OWN }); for (let y = 0.42; y < 0.76; y += 0.06) p.rect(1.22, y, 0.76, 0.02, '#4f5252', { z: 0, k: OWN });
  } },
  { name: 'nyLoft', draw: (p) => { // garment lofts: as much glass as the piers allow
    brick(p);
    p.rect(0, 0, 0.36, FLOOR, '#efe8da', { z: 0.1 }); p.rect(2.84, 0, 0.36, FLOOR, '#efe8da', { z: 0.1 }); p.shade(0.36, 0, 0.12, FLOOR, -0.35, 0, true);
    p.rect(0.36, 0, 2.48, 0.78, '#cdbfa6', { z: 0.02 }); p.rect(0.62, 0.18, 1.96, 0.42, '#b9a98e', { z: -0.03 }); p.rect(1.36, 0.27, 0.48, 0.24, '#e6dcc6', { z: 0.04 });
    p.window(0.42, 0.86, 2.36, 2.12, '#3f4543', 3, 0.3, 0.16); p.sill(0.42, 0.86, 2.36, '#cfc4b0', 0.07);
    p.rect(0.36, 2.98, 2.48, 0.22, '#d9cfbc', { z: 0.06 });
  } },
  { name: 'nyLot', alts: 4, draw: (p) => { brick(p); p.streaks(0, FLOOR, BAY, FLOOR, 0.22); } }, // walls on the lot line are mostly blank
  { name: 'nyLotSeams', draw: (p) => { brick(p); p.rect(0, 0, BAY, 0.12, '#bdb6aa', { z: 0.01 }); p.streaks(0, FLOOR, BAY, FLOOR, 0.3); } },
  { name: 'nyLotPatch', draw: (p) => { brick(p); p.rect(0.9, 0.9, 1.3, 1.7, '#c9c0b2', { z: -0.02 }); p.streaks(0, FLOOR, BAY, FLOOR, 0.25); } },
  { name: 'nyLotWindow', draw: (p) => { brick(p); hung(p, 1.1, 0.95, 0.95, 1.55, '#77766f'); p.sill(1.1, 0.95, 0.95, '#c4bcae', 0.07); p.streaks(0, FLOOR, BAY, 1.5, 0.2); } },
  { name: 'nyPlain', office: true, draw: (p) => { // smooth limestone with steel windows and no trim
    p.wall('#e9e3d6', 0.9); p.grain = 0.04; for (const y of [0.55, 1.65, 2.75]) p.rect(0, y, BAY, 0.018, '#b9b2a3', { z: -0.01 });
    for (const x of [0.36, 1.84]) { hung(p, x, 0.85, 1.0, 1.75, '#4a4c4c'); p.rect(x - 0.02, 0.79, 1.04, 0.06, '#d8d1c2', { z: 0.02 }); } p.streaks(0, 0.8, 0.4, 2, 0.12);
  } },
  { name: 'nyDeco', office: true, draw: (p) => { // unbroken limestone piers with windows and metal panels between them
    p.wall('#ece6da', 0.88); p.grain = 0.04;
    p.rect(0.55, 0, 2.1, FLOOR, '#6f6d68', { z: -0.1, r: 0.45, k: OWN });
    for (const x of [0.6, 1.66]) {
      hung(p, x, 1.18, 0.94, 2.0, '#6b6a66');
      p.rect(x + 0.06, 0.1, 0.82, 0.95, '#7d7b75', { z: -0.06, r: 0.4, k: OWN });
      p.poly([[x + 0.47, 0.95], [x + 0.8, 0.5], [x + 0.47, 0.18], [x + 0.14, 0.5]], '#8f8d86', { z: -0.02, r: 0.4, k: OWN });
    }
    p.rect(1.55, 0, 0.1, FLOOR, '#a9a69e', { z: 0.02, r: 0.4, k: OWN });
    p.shade(0.55, 0, 0.14, FLOOR, -0.45, 0, true); p.shade(0.0, 0, 0.55, FLOOR, 0.05, 0, true); p.streaks(0, FLOOR, 0.5, 2, 0.1);
  } },
  { name: 'nyTenement', draw: (p) => { // walk-ups: brick, arched stone lintels, a course between the floors
    brick(p); p.rect(0, 0, BAY, 0.14, '#efe6d6', { z: 0.06 });
    p.poly(Array.from({ length: 11 }, (_, i): [number, number] => [1.6 - Math.cos((i / 10) * Math.PI) * 0.74, 2.6 + Math.sin((i / 10) * Math.PI) * 0.32]), '#d9cdb8', { z: 0.08, k: OWN });
    p.rect(1.5, 2.72, 0.2, 0.34, '#e6dbc7', { z: 0.13, k: OWN }); hung(p, 1.02, 0.72, 1.16, 1.92, '#d2cab8');
    p.recess = [1.02, 0.72, 1.16, 1.92]; p.depth = 0.16; p.sill(0.96, 0.72, 1.28, '#d9cdb8', 0.11);
  } },
  { name: 'nyBrownstone', draw: (p) => {
    p.wall('#d8d0c8', 0.95); p.grain = 0.08; p.blocks(4, 2, 'rgba(70,56,48,0.35)');
    p.rect(0.8, 0.62, 1.6, 2.34, '#efe6dc', { z: 0.06 }); p.rect(0.68, 2.92, 1.84, 0.2, '#f4ece2', { z: 0.2 }); p.shade(0.68, 2.72, 1.84, 0.2, -0.45, 0);
    for (const x of [0.76, 2.24]) p.rect(x, 2.62, 0.2, 0.3, '#f0e8de', { z: 0.14 });
    hung(p, 0.98, 0.72, 1.24, 2.1, '#3a332d'); p.recess = [0.98, 0.72, 1.24, 2.1]; p.depth = 0.2; p.sill(0.86, 0.72, 1.48, '#cbbfb2', 0.12);
  } },
  // ---- offices since 1950
  { name: 'nyMullion', office: true, draw: (p) => { // curtain wall with raised metal posts
    p.rect(0, 0, BAY, FLOOR, '#c9cbcb', { r: 0.4 }); p.rect(0, 0.06, BAY, 0.86, '#b4b7b8', { z: -0.03, r: 0.25 });
    for (let i = 0; i < 2; i++) p.pane(0.05 + i * 1.6, 0.98, 1.5, 2.26);
    for (const x of [0, 1.6]) { p.rect(x - 0.06, 0, 0.12, FLOOR, '#e6e8e8', { z: 0.16, r: 0.35 }); p.shade(x + 0.06, 0, 0.12, FLOOR, -0.4, 0, true); } p.rect(BAY - 0.06, 0, 0.06, FLOOR, '#e6e8e8', { z: 0.16, r: 0.35 });
  } },
  { name: 'nyPier', office: true, draw: (p) => { // stone ribs from the pavement to the roof, dark glass in the slots between
    p.wall('#e4e0d6', 0.85); p.rect(0, 0, BAY, FLOOR, '#33383b', { z: -0.1, r: 0.4, k: OWN });
    for (const x of [0.36, 1.96]) p.pane(x, 0.34, 0.88, 2.84);
    for (const x of [0, 1.24, 2.84]) { const w = x === 1.24 ? 0.72 : 0.36; p.rect(x, 0, w, FLOOR, '#e4e0d6', { z: 0.2, r: 0.85 }); if (x < 2.8) p.shade(x + w, 0, 0.2, FLOOR, -0.45, 0, true); }
  } },
  { name: 'nyRibbon', office: true, draw: (p) => { // bands of brick or metal, and windows from corner to corner
    p.wall('#e4e2dc', 0.7); p.rect(0, 0, BAY, 0.05, '#a8a59d', { z: -0.03 }); p.rect(0, 1.3, BAY, 1.8, '#5b5f61', { z: 0, r: 0.4, k: OWN });
    for (let i = 0; i < 3; i++) p.pane(0.03 + (i * BAY) / 3, 1.36, BAY / 3 - 0.06, 1.68);
    p.shade(0, 2.9, BAY, 0.2, -0.1, -0.5); p.streaks(0, 1.28, BAY, 0.9, 0.12); p.recess = [0, 1.3, BAY, 1.8]; p.depth = 0.12;
  } },
  { name: 'nyPunched', office: true, draw: (p) => { // precast concrete frames, deep like egg crates
    p.wall('#e0ddd5', 0.92); p.grain = 0.09; p.rect(0, 0, BAY, 0.05, '#8f8b82', { z: -0.05 }); p.rect(0, 0, 0.05, FLOOR, '#8f8b82', { z: -0.05 });
    p.poly([[0.2, 0.42], [3.0, 0.42], [2.7, 0.75], [0.5, 0.75]], '#f2f0ea', { z: 0.02 }); p.poly([[0.2, 0.42], [0.5, 0.75], [0.5, 2.78], [0.2, 3.1]], '#cbc7bd', { z: 0 }); p.poly([[3.0, 0.42], [3.0, 3.1], [2.7, 2.78], [2.7, 0.75]], '#d9d5cb', { z: 0 });
    p.poly([[0.2, 3.1], [0.5, 2.78], [2.7, 2.78], [3.0, 3.1]], '#a39f95', { z: 0 }); p.window(0.5, 0.75, 2.2, 2.03, '#33363a', 2, 0, 0.3);
  } },
  { name: 'nyGlass', office: true, draw: (p) => { // flush panes from floor to floor, the slab behind a darker one
    p.rect(0, 0, BAY, FLOOR, '#5d676d', { z: 0.01, r: 0.3, k: OWN });
    for (const x of [0.02, 1.62]) { p.pane(x, 0.03, 1.56, 0.6); p.pane(x, 0.67, 1.56, 2.6); }
    p.shade(0, 0.03, BAY, 0.6, -0.35, -0.35);
  } },
  // ---- at the pavement
  { name: 'nyLobby', office: true, draw: (p) => { granite(p); p.window(0.16, 0.12, 2.88, 2.9, '#6c5a3e', 2, 0, 0.35); p.shade(0, 3.05, BAY, 0.25, 0.1, -0.1); } },
  { name: 'nyLobbyDoor', office: true, draw: (p) => { // revolving door between two plain ones
    granite(p); p.rect(0.12, 0, 2.96, 3.0, '#8d7548', { z: 0.03, r: 0.3, k: OWN }); p.pane(0.2, 2.42, 2.8, 0.5);
    for (const x of [0.18, 2.42]) { p.pane(x + 0.05, 0.1, 0.5, 2.1); p.rect(x + 0.08, 1.0, 0.04, 0.4, '#d9c48e', { z: 0.1, r: 0.2, k: OWN }); }
    p.rect(0.82, 0, 1.56, 2.36, '#a98c55', { z: 0.08, r: 0.25, k: OWN }); p.pane(0.9, 0.06, 0.66, 2.12); p.pane(1.64, 0.06, 0.66, 2.12); p.rect(1.57, 0, 0.06, 2.2, '#c9ad72', { z: 0.12, r: 0.2, k: OWN });
    p.shade(0.82, 0, 0.3, 2.3, -0.4, 0, true); p.shade(2.1, 0, 0.28, 2.3, 0, -0.4, true);
  } },
  { name: 'nyGranite', draw: (p) => { granite(p, '#6b6661'); p.window(0.7, 0.75, 1.8, 2.0, '#4b4a45', 2, 0.25, 0.22); p.sill(0.7, 0.75, 1.8, '#8b857d', 0.08); } },
  { name: 'nyGate', alts: 3, draw: (p) => shutter(p, '#8b8f90') },
  { name: 'nyGatePainted', draw: (p) => { // somebody's tag
    shutter(p, '#4d5c55');
    const g = p.g, n = p.n;
    for (const [w, c] of [[0.075, '#e9e6dc'], [0.04, '#b0304a']] as const) {
      g.strokeStyle = c; g.lineWidth = w * n; g.lineCap = g.lineJoin = 'round'; g.beginPath();
      [[0.16, 0.7], [0.24, 0.48], [0.3, 0.72], [0.38, 0.5], [0.44, 0.74], [0.56, 0.52], [0.5, 0.62], [0.64, 0.7], [0.72, 0.46], [0.84, 0.6]].forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * n, y * n)); g.stroke();
    }
  } },
  { name: 'nyLoading', draw: (p) => { // loading bay
    granite(p, '#7a756d'); p.rect(0.12, 0, 2.96, 2.95, '#2b2d2e', { z: -0.08, r: 0.9, k: OWN }); p.rect(0.2, 0.9, 2.8, 2.0, '#6f7577', { z: -0.05, r: 0.5, k: OWN });
    for (let y = 0.95; y < 2.9; y += 0.4) p.rect(0.2, y, 2.8, 0.03, '#4a4f51', { z: -0.08, k: OWN });
    p.rect(0.12, 0.72, 2.96, 0.16, '#d9b21f', { z: 0.02, r: 0.6, k: OWN }); for (let x = 0.12; x < 3; x += 0.4) p.poly([[x, 0.72], [x + 0.2, 0.72], [x + 0.32, 0.88], [x + 0.12, 0.88]], '#1d1d1c', { z: 0.02, r: 0.6, k: OWN });
  } },
  { name: 'nyEntry', draw: (p) => { // front door of a walk-up, with its number in the fanlight
    granite(p, '#7b6a5e'); p.rect(0.72, 0, 1.76, 2.95, '#cfc2ac', { z: 0.08, r: 0.8, k: OWN }); p.rect(0.62, 2.9, 1.96, 0.22, '#e0d4be', { z: 0.2, r: 0.8, k: OWN });
    p.rect(0.94, 0, 1.32, 2.72, '#2c2a28', { r: 0.5, k: OWN }); p.door(1.0, 1.2, 2.1, '#3b241a', 0.6); p.pane(1.0, 2.2, 1.2, 0.46); p.text('342', 1.6, 2.43, 0.3, '#d8b45a', 'Georgia, serif');
    p.intercom(2.62, 1.2); p.recess = [0.94, 0, 1.32, 2.72]; p.depth = 0.35;
  } },
];

const NYC: CityId[] = ['nyc'];
export const NYC_MODULES: ModuleSpec[] = list.map((m) => ({ ...m, cities: NYC }));

/** Bulgarian building styles, which New York has no use for. */
export const NOT_IN_NYC = /^(inter|flat|loggia|glazed|panel|timber|cellar|entryAlu|entryIron|oldDoor|oldArch|decoWindow|decoFin|columnWhite|garage$|newWindow|newDoor)/;
