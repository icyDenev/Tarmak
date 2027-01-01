import type { Layout } from '../../mechanics/layout';
import type { Slot } from '../../mechanics/parts';

/** Cutaways of the twelve kinds of parts, drawn on a stage of 320 by 180. `t` is in seconds and `k` is the slider, 0..1. */
export type Scene = (c: CanvasRenderingContext2D, t: number, k: number, l: Layout) => void;
export const STAGE = [320, 180] as const;

const METAL = '#aab1b8', DARK = '#3b4147', EDGE = '#15181b', FORCE = '#ffc629', HOT = '#ff6a4d', COLD = '#74b6ff', TEXT = '#f3f1ea', DIM = '#a9aba6', RUBBER = '#22262a';
const TAU = Math.PI * 2;
type C = CanvasRenderingContext2D;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const beat = (t: number, every: number) => (t % every) / every;
const ease = (x: number) => x * x * (3 - 2 * x);

function shape(c: C, fill: string, path: () => void, line = EDGE, width = 1.5) {
  c.beginPath();
  path();
  c.fillStyle = fill;
  c.fill();
  if (width) {
    c.strokeStyle = line;
    c.lineWidth = width;
    c.stroke();
  }
}
const disc = (c: C, x: number, y: number, r: number, fill: string, width = 1.5) => shape(c, fill, () => c.arc(x, y, Math.max(0.1, r), 0, TAU), EDGE, width);
const box = (c: C, x: number, y: number, w: number, h: number, fill: string, r = 3) => shape(c, fill, () => c.roundRect(x, y, w, h, r));
function line(c: C, points: readonly (readonly [number, number])[], color: string, width: number, dash?: number[]) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineJoin = c.lineCap = 'round';
  c.setLineDash(dash ?? []);
  c.stroke();
  c.setLineDash([]);
}
function arrow(c: C, x: number, y: number, dx: number, dy: number, color = FORCE, width = 5) {
  const l = Math.hypot(dx, dy);
  if (l < 3) return;
  const ux = dx / l, uy = dy / l, head = Math.min(l, width * 2.1), ex = x + dx, ey = y + dy;
  line(c, [[x, y], [ex - ux * head, ey - uy * head]], color, width);
  shape(c, color, () => {
    c.moveTo(ex, ey);
    c.lineTo(ex - ux * head - uy * head * 0.7, ey - uy * head + ux * head * 0.7);
    c.lineTo(ex - ux * head + uy * head * 0.7, ey - uy * head - ux * head * 0.7);
    c.closePath();
  }, color, 0);
}
function label(c: C, text: string, x: number, y: number, align: CanvasTextAlign = 'center', color = TEXT) {
  c.font = "600 12px 'Overpass Variable', Arial, sans-serif";
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.lineWidth = 3;
  c.strokeStyle = '#101214';
  c.strokeText(text, x, y);
  c.fillStyle = color;
  c.fillText(text, x, y);
}
function gear(c: C, x: number, y: number, r: number, teeth: number, turn: number, fill: string) {
  const deep = 5;
  shape(c, fill, () => {
    for (let i = 0; i < teeth; i++) for (const [s, q] of [[0, r - deep / 2], [0.28, r - deep / 2], [0.38, r + deep / 2], [0.66, r + deep / 2], [0.76, r - deep / 2]] as const) {
      const a = turn + ((i + s) / teeth) * TAU;
      c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    c.closePath();
  });
  disc(c, x, y, r * 0.24, DARK);
  for (let i = 0; i < 3; i++) disc(c, x + Math.cos(turn + (i * TAU) / 3) * r * 0.56, y + Math.sin(turn + (i * TAU) / 3) * r * 0.56, r * 0.13, DARK, 1);
}
/** A wheel from the side. */
function wheel(c: C, x: number, y: number, r: number, turn: number, rim = 0.66) {
  disc(c, x, y, r, RUBBER);
  disc(c, x, y, r * rim, METAL);
  for (let i = 0; i < 5; i++) {
    const a = turn + (i / 5) * TAU;
    line(c, [[x, y], [x + Math.cos(a) * r * rim * 0.9, y + Math.sin(a) * r * rim * 0.9]], DARK, r * 0.1);
  }
  disc(c, x, y, r * 0.13, DARK);
}
/** A wheel from above, or from the front or back. */
function tyre(c: C, x: number, y: number, w: number, h: number, run: number, color = RUBBER) {
  box(c, x - w / 2, y - h / 2, w, h, color, Math.min(w, h) * 0.3);
  const long = h > w, n = 5, size = long ? h : w;
  for (let i = 0; i < n; i++) {
    const p = (((i + run) / n) % 1 + 1) % 1, s = (p - 0.5) * size * 0.88;
    line(c, long ? [[x - w * 0.34, y + s], [x + w * 0.34, y + s]] : [[x + s, y - h * 0.34], [x + s, y + h * 0.34]], '#4a5056', 2);
  }
}
function coil(c: C, x: number, top: number, bottom: number, r: number, wire: number, color: string, turns = 6) {
  const pts: [number, number][] = [[x, top]];
  for (let i = 0; i <= turns * 2; i++) pts.push([x + (i % 2 ? r : -r), mix(top + 3, bottom - 3, i / (turns * 2))]);
  pts.push([x, bottom]);
  line(c, pts, color, wire);
}
/** Dots that run along a path, coloured by how far along they are. */
function flow(c: C, points: readonly (readonly [number, number])[], t: number, n: number, r: number, color: (p: number) => string, closed = false) {
  const all = closed ? [...points, points[0]] : points;
  const len = all.slice(1).map((p, i) => Math.hypot(p[0] - all[i][0], p[1] - all[i][1])), sum = len.reduce((a, b) => a + b, 0);
  for (let i = 0; i < n; i++) {
    const p = (((i / n + t) % 1) + 1) % 1;
    let d = p * sum, s = 0;
    while (s < len.length - 1 && d > len[s]) d -= len[s++];
    const f = d / len[s];
    disc(c, mix(all[s][0], all[s + 1][0], f), mix(all[s][1], all[s + 1][1], f), r, color(p), 0);
  }
}
const warm = (k: number) => `rgb(${Math.round(mix(116, 255, k))} ${Math.round(mix(182, 96, k))} ${Math.round(mix(255, 72, k))})`;
const road = (c: C, y: number) => {
  c.fillStyle = '#2b2e32';
  c.fillRect(0, y, 320, 180 - y);
  line(c, [[0, y], [320, y]], '#6b6f73', 2);
};

const engine: Scene = (c, t, k, l) => {
  // One cylinder through its four strokes: in, squeeze, burn, out.
  const turn = t * 3.2, phase = Math.floor((turn % (TAU * 2)) / Math.PI), within = (turn % Math.PI) / Math.PI;
  const x = 118, crank = 138, throwR = 22, px = x + Math.sin(turn) * throwR, py = crank - Math.cos(turn) * throwR, head = py - Math.sqrt(62 ** 2 - (px - x) ** 2), top = 18, piston = head - 10;
  const charge = mix(0.35, 1, k);
  box(c, x - 40, top - 8, 80, 104, DARK);
  c.fillStyle = phase === 2 ? `rgb(255 ${Math.round(190 - within * 110)} ${Math.round(90 - within * 60)} / ${(1 - within * 0.7) * mix(0.55, 1, k)})` : '#101214';
  c.fillRect(x - 28, top, 56, Math.max(0, piston - top));
  if (phase !== 2) {
    const n = Math.round(mix(7, 24, k)), h = Math.max(4, piston - top - 6);
    for (let i = 0; i < n; i++) disc(c, x - 23 + ((i * 17.3) % 46), top + 3 + ((i * 29.7 + t * 30) % h), 2, phase === 3 ? '#8b8580' : COLD, 0);
  }
  // Valves: the left one opens for air, the right one for smoke.
  for (const [s, open] of [[-1, phase === 0], [1, phase === 3]] as const) {
    const y = top + (open ? 8 * Math.sin(within * Math.PI) : 0);
    line(c, [[x + s * 14, y - 22], [x + s * 14, y]], METAL, 3);
    line(c, [[x + s * 14 - 9, y + 1], [x + s * 14 + 9, y + 1]], METAL, 4);
  }
  box(c, x - 27, piston, 54, 24, METAL);
  line(c, [[x - 26, piston + 6], [x + 26, piston + 6]], DARK, 1.5);
  line(c, [[x, piston + 14], [px, py]], '#8b9299', 9);
  disc(c, x, crank, 30, '#555b61');
  line(c, [[x, crank], [px, py]], METAL, 13);
  disc(c, x, crank, 7, DARK);
  disc(c, px, py, 5, DARK);
  if (phase === 2) arrow(c, x, piston - 6, 0, 14 + charge * 24, FORCE, 6);
  label(c, ['Air and fuel in', 'Squeezed', 'Burns and pushes', 'Smoke out'][phase], 240, 34);
  // The crank shows how much comes out.
  c.beginPath();
  c.arc(240, 92, 30, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * mix(0.3, 1, k)));
  c.strokeStyle = FORCE;
  c.lineWidth = 9;
  c.stroke();
  label(c, 'Turning force', 240, 136);
  label(c, `${l.cylinders} of these take turns`, 240, 156, 'center', DIM);
};

const cooling: Scene = (c, t, k) => {
  const hot = mix(0.95, 0.3, ease(k)), wide = mix(16, 34, k);
  const loop = [[84, 50], [150, 32], [232, 32], [232, 142], [150, 142], [84, 124]] as const;
  line(c, [...loop, loop[0]], '#4a5056', 15);
  box(c, 34, 42, 74, 92, DARK);
  box(c, 46, 54, 50, 30, warm(hot));
  label(c, 'Engine', 71, 110);
  box(c, 232 - wide / 2, 34, wide, 106, '#555b61');
  for (let y = 42; y < 136; y += 9) line(c, [[233 - wide / 2, y], [231 + wide / 2, y]], METAL, 2);
  flow(c, loop, t * 0.16, 22, 4, (p) => warm(p < 0.3 ? hot : p > 0.62 ? hot * 0.35 : mix(hot, hot * 0.35, (p - 0.3) / 0.32)), true);
  for (let i = 0; i < 4; i++) arrow(c, 306 - beat(t + i * 0.3, 1.2) * 20, 50 + i * 25, -24, 0, COLD, 3);
  label(c, 'Radiator', 232, 160);
  // Thermometer.
  box(c, 12, 46, 9, 84, '#101214', 4);
  c.fillStyle = warm(hot);
  c.fillRect(14, 128 - 78 * hot, 5, 78 * hot);
  label(c, 'Coolant carries the heat away', 150, 12);
};

const clutch: Scene = (c, t, k) => {
  const cycle = beat(t, 3.6), shut = cycle < 0.3 ? 0 : cycle < 0.5 ? ease((cycle - 0.3) / 0.2) : 1, thick = mix(12, 38, k);
  const gap = (1 - shut) * 22, spin = t * 9, slow = Math.max(0, cycle - 0.4) * shut * 30;
  const striped = (x: number, w: number, h: number, a: number, fill: string) => {
    box(c, x, 88 - h / 2, w, h, fill);
    for (let i = 0; i < 4; i++) {
      const p = Math.cos(a + (i * TAU) / 4), front = Math.sin(a + (i * TAU) / 4) > 0;
      if (front) line(c, [[x + 2, 88 + (p * h) / 2.1], [x + w - 2, 88 + (p * h) / 2.1]], '#5c6268', 2);
    }
  };
  striped(20, 74, 16, spin, METAL);
  striped(94, thick, 116, spin, METAL);
  const at = 94 + thick + gap + 2;
  striped(at, 8, 96, slow, '#a5713c');
  striped(at + 8, 10, 92, slow, DARK);
  striped(at + 18, 280 - at, 14, slow, METAL);
  if (shut > 0.9) arrow(c, at + 50, 62, 54, 0);
  for (const s of [-1, 1]) arrow(c, at + 46 - (1 - shut) * 8, 88 + s * 36, -24, 0, shut > 0.3 ? FORCE : DIM, 4);
  label(c, 'Engine', 52, 66);
  label(c, 'To the gearbox', 262, 112);
  label(c, 'Flywheel', 94 + thick / 2, 164);
  label(c, shut > 0.9 ? 'Closed: both turn together' : shut > 0 ? 'Slipping into step' : 'Open: the engine turns alone', 160, 14);
};

const gearbox: Scene = (c, t, k) => {
  // Short gears: a large wheel at the output, which turns slowly and pushes hard.
  const a = 24, b = mix(68, 34, k), x = 92, y = 88, turn = t * 2.4, far = a + b + 1;
  gear(c, x, y, a, 12, turn, METAL);
  const teeth = Math.round((12 * b) / a);
  gear(c, x + far, y, b, teeth, (-turn * 12) / teeth + (Math.PI / teeth) * (teeth % 2 ? 1 : 1.3), '#8b9299');
  label(c, 'Engine', x - 4, y + 42);
  label(c, 'Wheels', x + far, y + b + 14 > 168 ? 168 : y + b + 14);
  arrow(c, x + far + b + 10, y + mix(36, 16, k), 0, -mix(72, 30, k), FORCE, mix(9, 5, k));
  label(c, 'Push', x + far + b + 12, y + mix(50, 32, k));
  line(c, [[22, 20], [298, 20]], '#4a5056', 5);
  line(c, [[22, 20], [22 + mix(110, 276, k), 20]], COLD, 5);
  label(c, 'How far this gear reaches', 160, 36);
};

const diff: Scene = (c, t, k) => {
  // Left wheel on ice, right wheel on dry road, seen from above.
  c.fillStyle = '#2b2e32';
  c.fillRect(0, 0, 320, 180);
  c.fillStyle = '#5d8fb5';
  c.fillRect(20, 0, 84, 180);
  label(c, 'Ice', 62, 166);
  label(c, 'Dry road', 258, 166);
  const ice = t * mix(5, 1.1, k), dry = t * mix(0.15, 1.1, k);
  line(c, [[62, 84], [258, 84]], METAL, 9);
  tyre(c, 62, 84, 34, 88, ice);
  tyre(c, 258, 84, 34, 88, dry);
  disc(c, 160, 84, 34, DARK);
  gear(c, 160, 62, 9, 8, t * 2 * (1 - k), METAL);
  gear(c, 160, 106, 9, 8, -t * 2 * (1 - k), METAL);
  gear(c, 138, 84, 11, 9, ice, '#8b9299');
  gear(c, 182, 84, 11, 9, -dry, '#8b9299');
  arrow(c, 90, 102, 0, -14, FORCE, 4);
  arrow(c, 294, 116, 0, -mix(14, 76, k), FORCE, mix(4, 9, k));
  if (k > 0.1) for (const s of [-1, 1]) line(c, [[160 + s * 26, 84 - 13], [160 + s * 26, 84 + 13]], `rgb(255 198 41 / ${k})`, 5);
  label(c, k < 0.35 ? 'The push leaks away on the ice' : k < 0.75 ? 'Part of it reaches the dry wheel' : 'Both wheels turn together', 160, 12);
};

const shafts: Scene = (c, t, k) => {
  const load = 0.5 - 0.5 * Math.cos(t * 2), h = mix(13, 34, k), twist = load * mix(2.6, 0.5, k), y = 88, hurt = load * (1 - k) > 0.62;
  box(c, 12, 46, 44, 84, DARK);
  label(c, 'Axle', 34, 88);
  box(c, 56, y - h / 2, 196, h, hurt ? '#c9756a' : METAL);
  // Lines that were straight show how far it has wound up.
  for (let i = 0; i < 5; i++) {
    const pts: [number, number][] = [];
    for (let s = 0; s <= 24; s++) {
      const a = (i / 5) * TAU + t * 0.6 + (s / 24) * twist;
      if (Math.sin(a) > 0) pts.push([60 + (s / 24) * 188, y + Math.cos(a) * h * 0.46]);
      else if (pts.length) break;
    }
    if (pts.length > 1) line(c, pts, '#565c62', 2);
  }
  for (const x of [64, 244]) disc(c, x, y, h * 0.5 + 7, '#2a2e32');
  wheel(c, 282, y, 34, t * 1.4);
  arrow(c, 120, 140, 70 * load + 4, 0, FORCE, 5);
  label(c, 'Force from the engine', 154, 160);
  label(c, hurt ? 'Close to its limit' : 'It winds up like a spring', 154, 24, 'center', hurt ? HOT : TEXT);
};

const springs: Scene = (c, t, k) => {
  const bump = (x: number) => (Math.sin(x * 0.045) + 0.5 * Math.sin(x * 0.11)) * 8, go = t * 90;
  c.beginPath();
  c.moveTo(0, 180);
  for (let x = 0; x <= 320; x += 5) c.lineTo(x, 158 - bump(x + go));
  c.lineTo(320, 180);
  c.closePath();
  c.fillStyle = '#2b2e32';
  c.fill();
  c.strokeStyle = '#6b6f73';
  c.lineWidth = 2;
  c.stroke();
  // A soft spring swallows what a stiff one passes on.
  const follow = mix(0.14, 0.95, k), lag = mix(1.1, 0.1, k);
  const at = (x: number) => bump(x + go - lag * 20) * follow;
  const ys = [88, 232].map((x) => [x, 132 - bump(x + go), 74 - at(x)] as const);
  const [[, , a], [, , b]] = ys;
  c.save();
  c.translate(160, (a + b) / 2 - 20);
  c.rotate(Math.atan2(b - a, 144));
  shape(c, '#b3452f', () => {
    c.moveTo(-122, 22);
    c.lineTo(-118, 2);
    c.quadraticCurveTo(-60, -6, -44, -26);
    c.quadraticCurveTo(10, -36, 46, -24);
    c.quadraticCurveTo(66, -6, 112, 0);
    c.lineTo(120, 22);
    c.closePath();
  });
  c.restore();
  for (const [x, w, y] of ys) {
    line(c, [[x, y], [x, w]], DARK, 5);
    coil(c, x, y, w - 4, 11, mix(3, 5.5, k), FORCE);
    wheel(c, x, w, 24, go / 24);
  }
  label(c, k < 0.35 ? 'Soft: the body floats' : k > 0.7 ? 'Stiff: every bump comes through' : 'Firm, but still gives', 160, 14);
};

const bars: Scene = (c, t, k) => {
  // From behind, in a bend: the bar twists and pulls the light side down.
  const swing = Math.sin(t * 1.3), stiff = Math.abs(k - 0.5) * 2, lean = swing * mix(0.13, 0.05, 0.4 + stiff * 0.6);
  road(c, 146);
  c.save();
  c.translate(104, 84);
  c.rotate(lean);
  shape(c, '#b3452f', () => {
    c.moveTo(-66, 30);
    c.quadraticCurveTo(-70, 0, -52, -8);
    c.lineTo(-38, -36);
    c.lineTo(38, -36);
    c.lineTo(52, -8);
    c.quadraticCurveTo(70, 0, 66, 30);
    c.closePath();
  });
  c.restore();
  const l = 30 - lean * 90, r = 30 + lean * 90;
  for (const [x, d] of [[46, l], [162, r]] as const) {
    tyre(c, x, 126, 22, 40, 0);
    coil(c, x + (x < 100 ? 17 : -17), 122 - d, 124, 7, 3, DIM, 4);
  }
  line(c, [[46, 124], [62, 118 + lean * 40], [146, 118 - lean * 40], [162, 124]], FORCE, mix(3, 7, stiff));
  label(c, 'The bar ties both sides together', 104, 168);
  // What that does to the grip of each end.
  box(c, 236, 34, 34, 104, '#b3452f', 9);
  const ends = [mix(0.45, 1, k), mix(1, 0.45, k)];
  ends.forEach((g, i) => {
    for (const s of [-1, 1]) tyre(c, 253 + s * 23, i ? 118 : 54, 11, 26, 0);
    arrow(c, 282, i ? 118 : 54, 32 * g, 0, FORCE, 5);
  });
  label(c, k < 0.4 ? 'The nose runs wide' : k > 0.6 ? 'The tail swings out' : 'Even grip', 253, 168);
  label(c, 'Grip', 296, 86, 'center', DIM);
};

const brakes: Scene = (c, t, k) => {
  const on = beat(t, 3) < 0.62, press = on ? 1 : 0, r = mix(46, 68, k), heat = (on ? ease(beat(t, 3) / 0.62) : 1 - ease((beat(t, 3) - 0.62) / 0.38)) * mix(1, 0.28, k);
  const turn = on ? Math.sin(Math.min(1, beat(t, 3) / 0.62) * 1.57) * 9 : beat(t, 3) * 26;
  disc(c, 110, 92, 78, RUBBER);
  disc(c, 110, 92, r, `rgb(${Math.round(mix(160, 255, heat))} ${Math.round(mix(166, 92, heat))} ${Math.round(mix(172, 40, heat))})`);
  for (let i = 0; i < 18; i++) for (const q of [0.62, 0.84]) {
    const a = turn + (i / 18) * TAU + q * 2;
    disc(c, 110 + Math.cos(a) * r * q, 92 + Math.sin(a) * r * q, 2.1, '#2a2e32', 0);
  }
  disc(c, 110, 92, r * 0.44, DARK);
  shape(c, '#b3261e', () => {
    c.arc(110, 92, r + 8, -0.55, 0.55);
    c.arc(110, 92, r * 0.58, 0.55, -0.55, true);
    c.closePath();
  });
  // Edge on: the pads squeeze the disc from both sides.
  box(c, 240, 92 - r, 14, r * 2, `rgb(${Math.round(mix(160, 255, heat))} ${Math.round(mix(166, 92, heat))} ${Math.round(mix(172, 40, heat))})`, 2);
  for (const s of [-1, 1]) {
    const x = 247 + s * (17 + (1 - press) * 6);
    box(c, x - 6, 92 - r + 4, 12, 40, '#a5713c', 2);
    if (on) arrow(c, x + s * 32, 92 - r + 24, -s * 22, 0);
  }
  if (heat > 0.72) for (let i = 0; i < 3; i++) line(c, [0, 1, 2, 3].map((j) => [236 + i * 11 + Math.sin(t * 5 + j + i) * 2.5, 92 - r - 6 - j * 6] as const), HOT, 1.8);
  label(c, 'Pads squeeze, motion turns into heat', 160, 10);
  label(c, heat > 0.72 ? 'Too hot: the pads slip' : 'Cool enough to bite', 247, 172, 'center', heat > 0.72 ? HOT : TEXT);
};

const wheels: Scene = (c, t, k) => {
  road(c, 152);
  // Rolls up to a kerb and hits it, again and again.
  const p = beat(t, 2.6), R = 56, rim = mix(0.56, 0.84, k), hit = Math.max(0, 1 - Math.abs(p - 0.5) * 9), x = p < 0.5 ? mix(20, 142, p * 2) : mix(142, 210, (p - 0.5) * 2), up = p > 0.5 ? 14 * ease(Math.min(1, (p - 0.5) * 5)) : 0;
  box(c, 190, 138, 140, 50, '#77736c', 2);
  const y = 152 - R - up, wall = R * (1 - rim);
  // The side wall gives way by as much as there is of it.
  const give = hit * Math.min(wall * 0.55, 14);
  c.save();
  c.translate(x, y);
  shape(c, RUBBER, () => {
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * TAU, near = Math.max(0, Math.cos(a - 0.72)) ** 10, q = R - give * near;
      c.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    }
    c.closePath();
  });
  c.restore();
  disc(c, x, y, R * rim, hit > 0.5 && wall < 15 ? HOT : METAL);
  for (let i = 0; i < 5; i++) {
    const a = x / R + (i / 5) * TAU;
    line(c, [[x, y], [x + Math.cos(a) * R * rim * 0.9, y + Math.sin(a) * R * rim * 0.9]], DARK, 6);
  }
  disc(c, x, y, R * 0.14, DARK);
  if (hit > 0.3) arrow(c, x + R * 0.86, y + R * 0.72, -22 * hit, -18 * hit, wall < 15 ? HOT : FORCE, 5);
  label(c, wall < 15 ? 'Thin tyre: the kerb reaches the rim' : 'The tyre soaks up the kerb', 160, 14);
  label(c, 'Side wall', 268, 84);
  line(c, [[268, 96], [268, 96 + wall]], FORCE, 7);
};

const tyres: Scene = (c, t, k) => {
  // Slider to the right: deeper grooves. Seen from the front, on a wet road.
  road(c, 140);
  const grooves = Math.round(mix(0, 5, k)), lift = mix(9, 0, ease(k)), x = 100, w = 128, y = 140 - lift;
  c.fillStyle = 'rgb(116 182 255 / 0.75)';
  c.fillRect(0, 133, 320, 9);
  box(c, x - w / 2, y - 112, w, 112, RUBBER, 12);
  for (let i = 0; i < grooves; i++) {
    const gx = x - w / 2 + (w * (i + 1)) / (grooves + 1);
    c.fillStyle = '#0b0c0e';
    c.fillRect(gx - 5, y - 112, 10, 112);
    c.fillStyle = COLD;
    c.fillRect(gx - 5, y - 12, 10, 12);
    for (let j = 0; j < 4; j++) disc(c, gx + Math.sin(j * 7 + i) * 2, y - 8 - ((t * 60 + j * 26) % 96), 2.4, COLD, 0);
  }
  for (let j = 0; j < 4; j++) {
    const ry = y - 104 + (((t * 40 + j * 26) % 104));
    line(c, [[x - w / 2 + 5, ry], [x + w / 2 - 5, ry]], '#33383d', 1.5);
  }
  const wet = mix(0.35, 1, k), dry = mix(1, 0.72, k);
  [['Wet grip', wet, COLD], ['Dry grip', dry, FORCE]].forEach(([name, g, color], i) => {
    label(c, name as string, 190, 52 + i * 42, 'left');
    line(c, [[192, 68 + i * 42], [300, 68 + i * 42]], '#4a5056', 7);
    line(c, [[192, 68 + i * 42], [192 + 108 * (g as number), 68 + i * 42]], color as string, 7);
  });
  label(c, lift > 5 ? 'Floats on the water' : 'Grooves let the water out', 100, 12);
};

const guard: Scene = (c, t, k) => {
  road(c, 152);
  const p = beat(t, 2.2), stone = mix(-30, 350, p), plate = mix(0, 7, k), safe = k > 0.2;
  c.save();
  if (p > 0.34 && p < 0.5 && safe) c.translate(0, -2);
  shape(c, '#b3452f', () => {
    c.moveTo(70, 126);
    c.quadraticCurveTo(56, 84, 104, 70);
    c.quadraticCurveTo(190, 52, 330, 44);
    c.lineTo(330, 126);
    c.closePath();
  });
  box(c, 92, 78, 15, 50, '#8b9299');
  for (let y = 84; y < 126; y += 7) line(c, [[93, y], [106, y]], DARK, 1.5);
  box(c, 140, 82, 84, 40, DARK);
  label(c, 'Engine', 182, 102);
  wheel(c, 266, 122, 30, t * 6);
  if (plate > 0.6) shape(c, METAL, () => c.roundRect(70, 129, 160, plate, 2));
  c.restore();
  // A stone thrown up by the road.
  const near = Math.max(0, 1 - Math.abs(stone - 100) / 60), y = 146 - near * (safe ? 12 : 26);
  disc(c, stone, y, 7, '#8d8577');
  if (near > 0.8 && safe) for (let i = 0; i < 5; i++) line(c, [[stone + i * 3, y - 8], [stone + 8 + i * 9, y - 4 + i * 3]], FORCE, 1.6);
  if (!safe) for (let i = 0; i < 4; i++) disc(c, 100 + i * 1.5, 128 + ((t * 30 + i * 7) % 24), 2, '#5fd07f', 0);
  label(c, 'Radiator', 100, 62);
  label(c, safe ? 'Stones glance off the plate' : 'A stone can hole the radiator', 160, 14, 'center', safe ? TEXT : HOT);
};

export const SCENES: Record<Slot, Scene> = { engine, cooling, clutch, gearbox, diff, shafts, springs, bars, brakes, wheels, tyres, guard };

/** Where each kind of part sits on a plan of the car, nose to the left, for its drive. */
function spots(l: Layout): Record<Slot, readonly [number, number]> {
  const mid = l.engine === 'mid', front = l.drive === 'front';
  return {
    cooling: [66, 76], guard: [66, 112], engine: mid ? [196, 76] : [94, 76], clutch: mid ? [224, 76] : front ? [88, 58] : [122, 76], gearbox: mid ? [248, 76] : front ? [88, 42] : [152, 76],
    shafts: front ? [106, 42] : mid ? [262, 52] : [202, 76], diff: front ? [110, 76] : [262, 76], wheels: front ? [80, 16] : [262, 16], tyres: front ? [104, 16] : [286, 16], brakes: front ? [56, 16] : [238, 16],
    springs: front ? [80, 136] : [262, 136], bars: front ? [110, 120] : [238, 120],
  };
}
/** What hands force, heat or weight to what. */
const LINKS: readonly (readonly [Slot, Slot])[] = [
  ['engine', 'clutch'], ['clutch', 'gearbox'], ['gearbox', 'shafts'], ['shafts', 'diff'], ['diff', 'wheels'], ['wheels', 'tyres'], ['brakes', 'wheels'], ['springs', 'wheels'], ['bars', 'springs'], ['cooling', 'engine'], ['guard', 'cooling'],
];
export const neighbours = (slot: Slot) => LINKS.filter((l) => l.includes(slot)).map(([a, b]) => (a === slot ? b : a));

/** The plan of the car with one part and its neighbours lit up. */
export const plan = (slot: Slot, names: Record<Slot, string>): Scene => (c, t, _k, l) => {
  const at = spots(l), near = neighbours(slot);
  shape(c, '#1d2124', () => c.roundRect(14, 22, 292, 108, 34), '#4a5056', 2);
  for (const x of [80, 262]) for (const y of [16, 136]) box(c, x - 20, y - 9, 40, 18, RUBBER, 5);
  for (const [a, b] of LINKS) {
    const mine = a === slot || b === slot;
    line(c, [at[a], at[b]], mine ? FORCE : '#4a5056', mine ? 4 : 2);
    if (mine) flow(c, [at[a], at[b]], t * 0.5, 3, 3, () => TEXT);
  }
  for (const s of Object.keys(at) as Slot[]) {
    const [x, y] = at[s], me = s === slot;
    disc(c, x, y, me ? 10 + Math.sin(t * 4) : near.includes(s) ? 7 : 4, me ? FORCE : near.includes(s) ? TEXT : '#6b6f73');
  }
  label(c, names[slot], 160, 154, 'center', FORCE);
  label(c, `joined to: ${near.map((s) => names[s].toLowerCase()).join(', ')}`, 160, 170);
  label(c, 'Front', 24, 76, 'left', DIM);
};
