import { makeRng, type Rng } from '../../util';

/** Trades a shop can have, in the order of their pictures. */
export const TRADES = ['cafe', 'optician', 'book', 'bar', 'food', 'fast', 'pharmacy', 'bank', 'hotel', 'show', 'museum', 'clothes', 'beauty', 'grocery', 'bakery', 'jewelry', 'phone', 'wine', 'flowers', 'home', 'other'] as const;
export type Trade = (typeof TRADES)[number];

/** Each picture is 6.4 m wide and 3.2 m high, and repeats sideways. */
export const GOODS_W = 6.4;
export const GOODS_H = 3.2;

/** Draws in metres from the lower left corner. */
export class Stage {
  readonly k: number;
  constructor(readonly g: CanvasRenderingContext2D, readonly n: number, readonly rng: Rng) {
    this.k = n / GOODS_H;
  }
  box(x: number, y: number, w: number, h: number, c: string) {
    this.g.fillStyle = c;
    this.g.fillRect(x * this.k, this.n - (y + h) * this.k, w * this.k, h * this.k);
  }
  /** A box with a lit top edge and a shaded foot, so it reads as solid. */
  solid(x: number, y: number, w: number, h: number, c: string) {
    this.box(x, y, w, h, c);
    this.box(x, y + h - Math.min(0.03, h * 0.15), w, Math.min(0.03, h * 0.15), 'rgba(255,255,255,0.28)');
    this.box(x, y, w, h * 0.25, 'rgba(0,0,0,0.18)');
    this.box(x + w * 0.82, y, w * 0.18, h, 'rgba(0,0,0,0.14)');
  }
  oval(x: number, y: number, a: number, b: number, c: string) {
    this.g.fillStyle = c;
    this.g.beginPath();
    this.g.ellipse(x * this.k, this.n - y * this.k, a * this.k, b * this.k, 0, 0, 7);
    this.g.fill();
  }
  ring(x: number, y: number, a: number, b: number, c: string, w: number) {
    this.g.strokeStyle = c;
    this.g.lineWidth = Math.max(1, w * this.k);
    this.g.beginPath();
    this.g.ellipse(x * this.k, this.n - y * this.k, a * this.k, b * this.k, 0, 0, 7);
    this.g.stroke();
  }
  poly(p: [number, number][], c: string) {
    this.g.fillStyle = c;
    this.g.beginPath();
    for (const [x, y] of p) this.g.lineTo(x * this.k, this.n - y * this.k);
    this.g.fill();
  }
  text(s: string, x: number, y: number, size: number, c: string, font = '700') {
    this.g.fillStyle = c;
    this.g.font = `${font} ${size * this.k}px sans-serif`;
    this.g.textAlign = 'center';
    this.g.textBaseline = 'middle';
    this.g.fillText(s, x * this.k, this.n - y * this.k);
  }
  pick<T>(a: readonly T[]) {
    return a[Math.floor(this.rng() * a.length)];
  }
  /** Shelving filled by `item`, which is told where it stands and how high the shelf is. */
  shelves(x: number, w: number, y: number, rows: number, gap: number, wood: string, item: (x: number, y: number, h: number) => number) {
    this.box(x, y - 0.05, w, rows * gap + 0.1, 'rgba(0,0,0,0.35)');
    for (let r = 0; r < rows; r++) {
      const base = y + r * gap;
      for (let q = x + 0.04; q < x + w - 0.05; ) q += item(q, base + 0.03, gap - 0.07);
      this.box(x, base, w, 0.035, wood);
    }
    for (const q of [x, x + w - 0.04]) this.box(q, y - 0.05, 0.04, rows * gap + 0.1, wood);
  }
  /** Hanging lamp with its glow. */
  lamp(x: number, y: number, c = '#ffdca0') {
    this.box(x - 0.008, y, 0.016, GOODS_H - y, '#222');
    this.poly([[x - 0.17, y - 0.02], [x + 0.17, y - 0.02], [x + 0.05, y + 0.15], [x - 0.05, y + 0.15]], '#24211f');
    this.oval(x, y - 0.04, 0.12, 0.06, c);
    const g = this.g.createRadialGradient(x * this.k, this.n - y * this.k, 0, x * this.k, this.n - y * this.k, 0.7 * this.k);
    g.addColorStop(0, 'rgba(255,214,140,0.5)');
    g.addColorStop(1, 'rgba(255,214,140,0)');
    this.g.fillStyle = g;
    this.g.fillRect((x - 0.7) * this.k, this.n - (y + 0.7) * this.k, 1.4 * this.k, 1.4 * this.k);
  }
  person(x: number, h: number, c: string) {
    this.poly([[x - 0.2, 0.75], [x + 0.2, 0.75], [x + 0.23, h - 0.35], [x + 0.1, h - 0.25], [x - 0.1, h - 0.25], [x - 0.23, h - 0.35]], c);
    this.box(x - 0.16, 0, 0.14, 0.8, '#26282e');
    this.box(x + 0.02, 0, 0.14, 0.8, '#26282e');
    this.oval(x, h - 0.12, 0.1, 0.13, '#b98d72');
    this.oval(x, h - 0.05, 0.11, 0.09, '#33261e');
  }
  poster(x: number, y: number, w: number, h: number, a: string, b: string) {
    this.box(x - 0.02, y - 0.02, w + 0.04, h + 0.04, '#e9e6de');
    this.box(x, y, w, h, a);
    this.box(x, y, w, h * 0.4, b);
  }
  glasses(x: number, y: number, w: number, c: string) {
    for (const s of [-1, 1]) {
      this.oval(x + s * w * 0.27, y, w * 0.2, w * 0.15, 'rgba(190,215,225,0.45)');
      this.ring(x + s * w * 0.27, y, w * 0.2, w * 0.15, c, w * 0.045);
    }
    this.box(x - w * 0.08, y + w * 0.03, w * 0.16, w * 0.04, c);
  }
  table(x: number, seat = '#5a3b26') {
    this.box(x - 0.02, 0, 0.05, 0.72, '#22201f');
    this.solid(x - 0.4, 0.72, 0.8, 0.05, '#7a5333');
    for (const s of [-1, 1]) {
      this.solid(x + s * 0.62 - 0.2, 0.42, 0.4, 0.06, seat);
      this.box(x + s * 0.8 - 0.03, 0, 0.05, 0.92, seat);
      this.box(x + s * 0.46 - 0.02, 0, 0.04, 0.42, seat);
    }
    this.solid(x - 0.12, 0.77, 0.09, 0.08, '#f1ede4');
    this.solid(x + 0.12, 0.77, 0.09, 0.08, '#f1ede4');
  }
}

/** What the wall looks like, then what stands in front of it (clear where nothing does). */
export interface Scene {
  wall: string;
  back: (s: Stage) => void;
  front: (s: Stage) => void;
}

export const BRIGHT = ['#c43d33', '#e2a93b', '#3d7a4e', '#2f5f97', '#d9d3c4', '#7a4a86', '#d9743a', '#469aa0', '#222b38', '#efe7d3'];
export const CLOTH = ['#2d3440', '#a8412f', '#d9cfbd', '#53684e', '#79879a', '#c79a6a', '#17191d', '#8d5566', '#efece4'];

const books = (s: Stage) => (x: number, y: number, h: number) => {
  const w = 0.03 + s.rng() * 0.035, t = h * (0.62 + s.rng() * 0.3);
  s.box(x, y, w, t, s.pick(BRIGHT));
  s.box(x + w * 0.2, y + t * 0.7, w * 0.6, 0.02, 'rgba(255,255,255,0.6)');
  return w + 0.004;
};
const packs = (s: Stage, colors: readonly string[], w0 = 0.08, w1 = 0.12) => (x: number, y: number, h: number) => {
  const w = w0 + s.rng() * w1, t = h * (0.5 + s.rng() * 0.42), c = s.pick(colors), n = 1 + Math.floor(s.rng() * 3);
  for (let i = 0; i < n; i++) {
    s.solid(x + i * (w + 0.008), y, w, t, c);
    s.box(x + i * (w + 0.008) + w * 0.15, y + t * 0.45, w * 0.7, t * 0.25, 'rgba(255,255,255,0.7)');
  }
  return n * (w + 0.008) + 0.02;
};
const bottles = (s: Stage) => (x: number, y: number, h: number) => {
  const c = s.pick(['#17301f', '#3a1418', '#6b4a1c', '#c9b98a', '#1d2b45', '#7d2230']), t = h * 0.9;
  s.solid(x, y, 0.075, t * 0.62, c);
  s.box(x + 0.024, y + t * 0.6, 0.027, t * 0.38, c);
  s.box(x + 0.008, y + t * 0.16, 0.06, t * 0.26, '#e9e2cf');
  return 0.1;
};

/** Back wall (3 m behind the glass) and window display (half a metre behind it; clear where nothing stands). */
export const SHOP_SCENES: Record<Trade, Scene> = {
  cafe: {
    wall: '#6e5138',
    back: (s) => {
      for (let y = 1.5; y < 3; y += 0.12) for (let x = (y * 8.33) % 2 ? 0 : 0.12; x < 6.4; x += 0.245) s.box(x, y, 0.235, 0.11, `rgb(${120 + s.rng() * 30},${70 + s.rng() * 16},${50 + s.rng() * 10})`);
      for (const x of [0.35, 1.5]) {
        s.box(x, 1.95, 1.05, 0.8, '#1d211f');
        s.text(x < 1 ? 'COFFEE' : 'TODAY', x + 0.52, 2.62, 0.13, '#f3ead6');
        for (let i = 0; i < 5; i++) { s.box(x + 0.1, 2.44 - i * 0.1, 0.45 + s.rng() * 0.15, 0.03, '#cfc8b4'); s.box(x + 0.82, 2.44 - i * 0.1, 0.13, 0.03, '#e6b65c'); }
      }
      s.shelves(3.1, 2.9, 1.65, 2, 0.45, '#8a5f3a', (x, y) => { s.solid(x, y, 0.09, 0.11, s.pick(['#f2eee4', '#c9a36a', '#36503f'])); return 0.13; });
      s.solid(0, 0, 6.4, 1.08, '#4a3222');
      for (let x = 0; x < 6.4; x += 0.2) s.box(x, 0, 0.012, 1.05, 'rgba(0,0,0,0.35)');
      s.solid(0, 1.05, 6.4, 0.07, '#d8cbb3');
      // Espresso machine, grinder, cake case and till.
      s.solid(0.6, 1.12, 0.95, 0.5, '#c4c8ca'); s.box(0.68, 1.2, 0.8, 0.2, '#33373a'); for (const x of [0.82, 1.05, 1.28]) { s.box(x, 1.2, 0.07, 0.1, '#17191a'); s.solid(x, 1.12, 0.06, 0.06, '#fff'); }
      s.solid(1.72, 1.12, 0.2, 0.45, '#2a2b2c'); s.oval(1.82, 1.66, 0.12, 0.1, 'rgba(80,50,30,0.9)');
      s.box(2.6, 1.12, 1.5, 0.5, 'rgba(235,240,236,0.75)'); for (let r = 0; r < 2; r++) for (let x = 2.7; x < 4; x += 0.2) s.solid(x, 1.15 + r * 0.23, 0.14, 0.1, s.pick(['#8a4a2a', '#e8c98b', '#5a2a22', '#f0dfd0', '#d9864f']));
      s.solid(4.6, 1.12, 0.35, 0.3, '#24272a'); s.person(5.3, 1.75, '#2f4a3a'); s.solid(0, 0, 0.01, 0.01, '#000');
      for (const x of [0.9, 2.5, 4.1, 5.7]) s.lamp(x, 2.35);
    },
    front: (s) => { s.table(1.5); s.table(4.7); s.person(3.95, 1.32, '#7d3b34'); s.lamp(1.5, 2.1); s.lamp(4.7, 2.1); },
  },
  optician: {
    wall: '#eef0ef',
    back: (s) => {
      for (const x of [0.25, 2.25]) {
        s.box(x, 0.85, 1.8, 1.8, '#fbfcfc'); s.box(x, 0.85, 1.8, 0.03, '#b9c4c8');
        for (let r = 0; r < 7; r++) { s.box(x + 0.05, 0.98 + r * 0.23, 1.7, 0.012, '#bcd3da'); for (let c = 0; c < 6; c++) s.glasses(x + 0.2 + c * 0.28, 1.06 + r * 0.23, 0.22, s.pick(['#17191b', '#5a3420', '#8a1f2a', '#22406b', '#b08d4a', '#17191b'])); }
      }
      // Eye chart.
      s.box(4.35, 1.15, 0.7, 1.4, '#ffffff'); s.box(4.35, 1.15, 0.7, 0.02, '#777');
      ['Ш', 'Б М', 'Н К Ы', 'И М Б Ш', 'К Н Ш М Ы'].forEach((t, i) => s.text(t, 4.7, 2.38 - i * 0.23, 0.24 - i * 0.04, '#15181a'));
      s.poster(5.3, 1.2, 0.85, 1.35, '#c7a48b', '#5f8aa0'); s.oval(5.72, 1.95, 0.24, 0.32, '#e2b698'); s.glasses(5.72, 1.98, 0.5, '#17191b');
      s.solid(0.6, 0, 3.2, 0.8, '#dfe4e5'); s.solid(0.5, 0.8, 3.4, 0.05, '#ffffff'); s.person(4.1, 1.7, '#f4f6f7');
      for (let x = 0.5; x < 6.4; x += 1) s.oval(x, 3.12, 0.09, 0.03, '#ffffff');
    },
    front: (s) => {
      for (const x of [0.3, 3.5]) { s.solid(x, 0.4, 2.4, 0.25, '#f6f7f7'); for (let c = 0; c < 6; c++) { const h = 0.12 + (c % 3) * 0.13; s.solid(x + 0.1 + c * 0.38, 0.65, 0.28, h, '#dbe4e7'); s.glasses(x + 0.24 + c * 0.38, 0.73 + h, 0.3, s.pick(['#141618', '#6b3a1f', '#9a2230', '#28507f'])); } }
      s.glasses(4.7, 2.35, 1.5, '#1c4f7a');
    },
  },
  book: {
    wall: '#8a6a48',
    back: (s) => { for (const x of [0.05, 2.2, 4.35]) s.shelves(x, 2, 0.12, 7, 0.37, '#6b4527', books(s)); s.person(3.2, 1.72, '#53616b'); for (const x of [1, 3.2, 5.4]) s.lamp(x, 2.65); },
    front: (s) => {
      for (const x of [0.2, 3.4]) { s.solid(x, 0.4, 2.6, 0.22, '#7d5636'); for (let r = 0; r < 2; r++) for (let c = 0; c < 6 - r; c++) { const [bx, by, col] = [x + 0.08 + r * 0.2 + c * 0.42, 0.62 + r * 0.42, s.pick(BRIGHT)]; s.solid(bx, by, 0.28, 0.38, col); s.box(bx + 0.04, by + 0.24, 0.2, 0.05, '#fff'); s.box(bx + 0.07, by + 0.08, 0.14, 0.1, 'rgba(0,0,0,0.3)'); } }
    },
  },
  bar: {
    wall: '#2c2320',
    back: (s) => { s.shelves(0.6, 5.2, 1.35, 3, 0.42, '#7a4b28', bottles(s)); s.solid(0, 0, 6.4, 1.1, '#3a2418'); s.solid(0, 1.08, 6.4, 0.07, '#8a5a34'); for (const x of [1, 1.8, 2.6, 4.4, 5.2]) { s.solid(x, 0.72, 0.34, 0.07, '#7a2a22'); s.box(x + 0.15, 0, 0.04, 0.72, '#8d9295'); } s.solid(3.3, 1.15, 0.5, 0.42, '#c2a45a'); for (let i = 0; i < 4; i++) s.box(3.36 + i * 0.12, 1.5, 0.05, 0.22, s.pick(BRIGHT)); s.person(2.9, 1.76, '#1b1d20'); for (const x of [0.8, 2.4, 4, 5.6]) s.lamp(x, 2.75, '#ffb45c'); },
    front: (s) => { s.table(1.5, '#3b2519'); s.table(4.8, '#3b2519'); s.text('BEER', 3.2, 2.45, 0.34, '#ff8a3c'); },
  },
  food: {
    wall: '#d9c4a0',
    back: (s) => { s.box(0, 0, 6.4, 1.1, '#7b4b2c'); for (let x = 0; x < 6.4; x += 0.4) s.box(x, 0, 0.015, 1.1, 'rgba(0,0,0,0.3)'); s.box(0, 1.1, 6.4, 0.05, '#5c3620'); for (const [x, a, b] of [[0.7, '#5d7d93', '#c9b27a'], [3, '#a8583a', '#6d7a45'], [5.1, '#87a0a3', '#d6cfb8']] as const) s.poster(x, 1.5, 0.8, 0.6, a, b); for (const x of [1.2, 3.6, 5.6]) { s.table(x, '#4a2f1f'); s.box(x - 0.4, 0.6, 0.8, 0.17, '#f4efe4'); } s.person(2.4, 1.74, '#f1efe8'); for (const x of [1.2, 3.6, 5.6]) s.lamp(x, 2.2); },
    front: (s) => { for (const x of [1.4, 4.8]) { s.table(x, '#4a2f1f'); s.box(x - 0.42, 0.56, 0.84, 0.21, '#a8322b'); s.box(x - 0.02, 0.77, 0.04, 0.2, '#3a1418'); } for (const x of [0.2, 3.2, 6]) { s.solid(x - 0.14, 0.4, 0.28, 0.25, '#a5542f'); for (let i = 0; i < 14; i++) s.oval(x - 0.2 + s.rng() * 0.4, 0.7 + s.rng() * 0.5, 0.09, 0.05, s.pick(['#3b6b33', '#53843f', '#2d5429'])); } },
  },
  fast: {
    wall: '#efe5cf',
    back: (s) => { for (const [i, x] of [0.3, 1.8, 3.3, 4.8].entries()) { s.box(x, 2, 1.35, 0.75, '#2a2320'); s.oval(x + 0.35, 2.38, 0.24, 0.2, ['#d8923c', '#c9472f', '#e0b04f', '#8a5a2c'][i]); s.oval(x + 0.35, 2.43, 0.18, 0.09, '#6d8f3a'); for (let r = 0; r < 4; r++) s.box(x + 0.7, 2.55 - r * 0.13, 0.5, 0.04, r % 2 ? '#ffd35a' : '#fff'); } s.solid(0, 0, 6.4, 1.05, '#b9322a'); s.solid(0, 1.03, 6.4, 0.08, '#d9dcdd'); s.solid(0.6, 1.1, 0.5, 0.8, '#9a9ea0'); s.poly([[0.72, 1.2], [0.98, 1.2], [1.06, 1.8], [0.64, 1.8]], '#9a5a2c'); s.solid(1.6, 1.1, 1.8, 0.4, '#dfe6e6'); for (let x = 1.7; x < 3.3; x += 0.25) s.solid(x, 1.14, 0.2, 0.13, s.pick(['#c0392b', '#6d9a3f', '#e0b04f', '#f2e9d6'])); s.person(4.2, 1.74, '#22252a'); },
    front: (s) => { s.box(0.3, 1.0, 5.8, 0.06, '#8a5f3a'); for (const x of [0.9, 2.1, 4.3, 5.5]) { s.solid(x, 0.68, 0.34, 0.06, '#c63a2e'); s.box(x + 0.15, 0.05, 0.04, 0.63, '#777b7d'); } },
  },
  pharmacy: {
    wall: '#f3f6f3',
    back: (s) => { for (const x of [0.1, 2.2, 4.3]) s.shelves(x, 2, 0.95, 5, 0.36, '#dfe8e2', packs(s, ['#ffffff', '#cfe3ef', '#e9f1ea', '#7fb79a', '#e3b9b0', '#5f94bd', '#f1e3a8'], 0.07, 0.07)); s.solid(0.4, 0, 5.6, 0.95, '#ffffff'); s.box(0.4, 0.55, 5.6, 0.12, '#2f9a5f'); s.solid(1.3, 0.95, 0.35, 0.28, '#2a2d30'); s.solid(4.4, 0.95, 0.35, 0.28, '#2a2d30'); s.person(1.95, 1.7, '#ffffff'); s.person(4, 1.66, '#ffffff'); s.box(3, 2.86, 0.12, 0.32, '#23a05a'); s.box(2.9, 2.96, 0.32, 0.12, '#23a05a'); },
    front: (s) => { for (const x of [0.25, 3.45]) { s.solid(x, 0.4, 2.5, 0.2, '#f4f7f5'); for (let i = 0; i < 9; i++) s.solid(x + 0.1 + i * 0.27, 0.6, 0.2, 0.16 + s.rng() * 0.22, s.pick(['#fff', '#8cc3a4', '#7aa7cc', '#eac2b7'])); } s.poster(4.2, 1.35, 0.9, 1.2, '#9fd0b4', '#ffffff'); },
  },
  bank: {
    wall: '#dfe3e6',
    back: (s) => { s.box(0, 1.9, 6.4, 0.9, '#33506e'); for (const x of [0.4, 2.4, 4.4]) { s.solid(x, 0, 1.7, 1.05, '#f1f1ee'); s.box(x, 0.98, 1.7, 0.05, '#7a5b3e'); s.solid(x + 0.95, 1.05, 0.42, 0.32, '#22262a'); s.box(x, 1.05, 0.02, 0.6, '#aebbc0'); s.person(x + 0.5, 1.5, '#2c3a4d'); } for (let x = 0.4; x < 6.4; x += 0.8) s.box(x, 3.08, 0.5, 0.06, '#fff'); },
    front: (s) => { s.poster(0.5, 0.9, 1.3, 1.7, '#5f8bb0', '#f2f4f5'); s.text('4,2%', 1.15, 1.2, 0.34, '#24496f'); s.poster(4, 0.9, 1.3, 1.7, '#d3a96b', '#f2f4f5'); s.text('0%', 4.65, 1.2, 0.36, '#24496f'); },
  },
  hotel: {
    wall: '#b89d78',
    back: (s) => { s.solid(1.4, 0, 3.4, 1.12, '#3d2b20'); s.solid(1.3, 1.1, 3.6, 0.07, '#d9cdb7'); s.box(1.9, 1.6, 2.4, 1, '#4c382a'); for (let r = 0; r < 3; r++) for (let c = 0; c < 8; c++) { s.box(1.98 + c * 0.29, 1.68 + r * 0.3, 0.23, 0.23, '#2a1d15'); if (s.rng() < 0.5) s.box(2.07 + c * 0.29, 1.72 + r * 0.3, 0.04, 0.1, '#d0a955'); } s.person(3.1, 1.76, '#24272d'); for (const x of [0.6, 5.7]) { s.solid(x - 0.35, 0, 0.7, 0.45, '#7a3b34'); s.solid(x - 0.35, 0.45, 0.7, 0.45, '#8a463e'); } s.lamp(2.2, 2.5); s.lamp(4, 2.5); },
    front: (s) => { for (const x of [0.4, 5.9]) { s.solid(x - 0.2, 0.05, 0.4, 0.45, '#dcd6ca'); for (let i = 0; i < 18; i++) s.oval(x - 0.35 + s.rng() * 0.7, 0.55 + s.rng() * 1, 0.05, 0.2, s.pick(['#33602f', '#44783b'])); } },
  },
  show: {
    wall: '#5a1f22',
    back: (s) => { for (const [i, x] of [0.3, 1.5, 2.7, 3.9, 5.1].entries()) { s.poster(x, 1.1, 0.95, 1.4, ['#b5822e', '#234a63', '#7d2430', '#3f5a3a', '#51386b'][i], '#14161a'); s.box(x + 0.15, 1.2, 0.65, 0.08, '#f1e4c2'); s.oval(x + 0.47, 1.95, 0.18, 0.24, 'rgba(255,240,210,0.6)'); } s.box(0, 0, 6.4, 0.9, '#3a1416'); for (let x = 0.2; x < 6.4; x += 0.35) s.oval(x, 2.85, 0.05, 0.05, '#ffe0a0'); },
    front: (s) => { for (let x = 0; x < 6.4; x += 0.12) if (x < 0.7 || x > 5.7) s.box(x, 0, 0.09, 3.2, '#8a2329'); },
  },
  museum: {
    wall: '#ece8df',
    back: (s) => { for (const [i, x] of [0.4, 2.1, 4.1].entries()) { s.box(x - 0.05, 1.15, 1.3, 1.1, '#8a6a35'); s.box(x, 1.2, 1.2, 1, ['#5f7f8c', '#b7885a', '#44563d'][i]); s.box(x, 1.2, 1.2, 0.35, ['#33505c', '#6d4a2f', '#8c8a52'][i]); s.oval(x + 0.7, 1.75, 0.16, 0.14, '#e9d8a6'); } s.solid(5.6, 0, 0.5, 1, '#d9d4c8'); s.oval(5.85, 1.22, 0.14, 0.2, '#a8a294'); },
    front: (s) => { s.solid(1.3, 0, 0.5, 0.95, '#f4f1ea'); s.poly([[1.4, 0.95], [1.7, 0.95], [1.78, 1.25], [1.6, 1.5], [1.5, 1.5], [1.32, 1.25]], '#a5603a'); s.solid(4.6, 0, 0.5, 0.95, '#f4f1ea'); s.oval(4.85, 1.25, 0.16, 0.28, '#c2bcae'); },
  },
  clothes: {
    wall: '#e4dfd6',
    back: (s) => { for (const x of [0.2, 2.35, 4.5]) for (const y of [0.55, 1.75]) { s.box(x, y + 0.98, 1.7, 0.03, '#8d9194'); for (let q = x + 0.05; q < x + 1.6; q += 0.1) s.solid(q, y + s.rng() * 0.15, 0.085, 0.93 - s.rng() * 0.05, s.pick(CLOTH)); } s.person(3.2, 1.7, '#22252a'); for (let x = 0.4; x < 6.4; x += 0.9) s.oval(x, 3.1, 0.08, 0.03, '#fff'); },
    front: (s) => {
      for (const x of [0.75, 1.75, 4, 5.1]) { const c = s.pick(CLOTH), d = s.pick(CLOTH); s.oval(x, 0.42, 0.24, 0.04, '#9ca1a4'); s.box(x - 0.015, 0.42, 0.03, 0.5, '#9ca1a4'); s.poly([[x - 0.17, 0.62], [x + 0.17, 0.62], [x + 0.15, 1.25], [x - 0.15, 1.25]], d); s.poly([[x - 0.16, 1.2], [x + 0.16, 1.2], [x + 0.25, 1.8], [x + 0.08, 1.93], [x - 0.08, 1.93], [x - 0.25, 1.8]], c); s.box(x - 0.29, 1.15, 0.08, 0.66, c); s.box(x + 0.21, 1.15, 0.08, 0.66, c); s.oval(x, 2.07, 0.085, 0.12, '#e6dccd'); }
      s.text('-30%', 2.95, 1.75, 0.3, '#c0282d');
    },
  },
  beauty: {
    wall: '#f0e6e4',
    back: (s) => { for (const x of [0.5, 2.6, 4.7]) { s.box(x, 0.95, 1.1, 1.6, '#c9b48c'); s.box(x + 0.05, 1, 1, 1.5, '#b9ccd2'); s.poly([[x + 0.1, 1.05], [x + 0.55, 1.05], [x + 1, 2.45], [x + 0.6, 2.45]], 'rgba(255,255,255,0.35)'); s.solid(x, 0.82, 1.1, 0.07, '#fff'); for (let i = 0; i < 6; i++) s.solid(x + 0.1 + i * 0.16, 0.89, 0.06, 0.12 + s.rng() * 0.12, s.pick(['#c98a9a', '#22252a', '#e0c08a', '#8aa9b5'])); s.solid(x + 0.27, 0.45, 0.56, 0.14, '#1d1f22'); s.solid(x + 0.27, 0.59, 0.56, 0.5, '#26282b'); s.box(x + 0.52, 0, 0.06, 0.45, '#b9bec1'); } s.person(3.95, 1.72, '#2b2d31'); },
    front: (s) => { s.poster(0.4, 1, 0.9, 1.3, '#b98a78', '#3c2a26'); s.oval(0.85, 1.8, 0.2, 0.28, '#e6bda4'); for (const x of [3.7, 4.2, 4.7, 5.2]) s.solid(x, 0.42, 0.14, 0.3 + s.rng() * 0.15, s.pick(['#c98a9a', '#22252a', '#e0c08a'])); },
  },
  grocery: {
    wall: '#e9ece6',
    back: (s) => { for (const x of [0.05, 2.2]) s.shelves(x, 2, 0.1, 6, 0.42, '#c3c8c6', packs(s, BRIGHT)); s.box(4.35, 0.05, 1.95, 2.3, '#cdd3d4'); for (const x of [4.4, 5.04, 5.68]) { s.box(x, 0.15, 0.58, 1.95, '#e8f2f4'); for (let r = 0; r < 5; r++) for (let q = x + 0.03; q < x + 0.52; q += 0.085) s.solid(q, 0.2 + r * 0.38, 0.07, 0.25, s.pick(['#c0282d', '#e08a2c', '#2f7a4a', '#23262b', '#f1f1ee', '#2a6aa8'])); } for (let x = 0; x < 6.4; x += 1.2) s.box(x, 3.06, 0.9, 0.06, '#fff'); s.person(3.9, 1.7, '#a8322b'); },
    front: (s) => { for (const x of [0.3, 1.25, 3.5, 4.5]) { s.solid(x, 0.4, 0.85, 0.3, '#8a6238'); const c = s.pick([['#c0342b', '#d9543a'], ['#e08a2c', '#f0a53c'], ['#5f8f3a', '#7dab4c'], ['#e3c23c', '#efd45c']]); for (let i = 0; i < 22; i++) s.oval(x + 0.07 + s.rng() * 0.7, 0.72 + s.rng() * 0.13, 0.055, 0.055, s.pick(c)); } s.poster(4.6, 1.5, 1.2, 0.8, '#ffd84a', '#ffffff'); s.text('2,99', 5.2, 1.7, 0.3, '#c0282d'); },
  },
  bakery: {
    wall: '#c79a64',
    back: (s) => { s.shelves(0.3, 5.8, 1.25, 4, 0.36, '#8a5a30', (x, y) => { const c = s.pick(['#b8743a', '#a0602c', '#d09a55', '#8a4f26']), w = 0.18 + s.rng() * 0.16; s.oval(x + w / 2, y + 0.07, w / 2, 0.08, c); s.oval(x + w / 2, y + 0.1, w / 3, 0.025, 'rgba(255,230,180,0.5)'); return w + 0.03; }); s.solid(0, 0, 6.4, 1.05, '#ece2cf'); s.solid(0, 1.03, 6.4, 0.06, '#7a5030'); s.person(4.6, 1.7, '#ffffff'); for (const x of [1, 3.2, 5.4]) s.lamp(x, 2.85); },
    front: (s) => { for (const x of [0.25, 3.45]) { s.solid(x, 0.4, 2.6, 0.12, '#e9dcc4'); for (let i = 0; i < 9; i++) { const q = x + 0.2 + i * 0.27; if (i % 3 === 1) { s.solid(q - 0.11, 0.52, 0.22, 0.16, s.pick(['#f3e7da', '#5a2c22', '#e9b9b9'])); s.oval(q, 0.71, 0.035, 0.035, '#b8232c'); } else { s.oval(q, 0.6, 0.12, 0.07, '#c0803f'); s.oval(q, 0.64, 0.08, 0.03, '#e0ac68'); } } } },
  },
  jewelry: {
    wall: '#2b3038',
    back: (s) => { for (const x of [0.4, 2.5, 4.6]) { s.box(x, 0.95, 1.4, 1.6, '#e9e2d2'); for (let r = 0; r < 4; r++) { s.box(x, 0.98 + r * 0.38, 1.4, 0.02, '#b99a58'); for (let c = 0; c < 6; c++) s.ring(x + 0.16 + c * 0.22, 1.14 + r * 0.38, 0.05, 0.07, s.pick(['#d9b04c', '#c9ced1']), 0.018); } } s.solid(0.4, 0, 5.6, 0.9, '#3a2c24'); s.box(0.4, 0.7, 5.6, 0.2, 'rgba(230,240,240,0.7)'); s.person(3.2, 1.7, '#15171b'); for (let x = 0.5; x < 6.4; x += 0.7) s.oval(x, 3.1, 0.07, 0.03, '#fff3d0'); },
    front: (s) => { for (const x of [0.25, 3.45]) { s.solid(x, 0.4, 2.6, 0.5, '#1f2731'); for (let c = 0; c < 7; c++) { const q = x + 0.2 + c * 0.36; s.poly([[q - 0.11, 0.9], [q + 0.11, 0.9], [q + 0.07, 1.2], [q, 1.28], [q - 0.07, 1.2]], '#efe9dc'); s.ring(q, 1.1, 0.055, 0.09, s.pick(['#dcb24b', '#d6dadd']), 0.018); } } },
  },
  phone: {
    wall: '#e6eaee',
    back: (s) => { for (const x of [0.2, 3.3]) { s.box(x, 1, 2.8, 1.6, '#f9fafb'); for (let r = 0; r < 4; r++) for (let c = 0; c < 11; c++) { s.solid(x + 0.1 + c * 0.245, 1.08 + r * 0.39, 0.13, 0.27, '#16181b'); s.box(x + 0.115 + c * 0.245, 1.1 + r * 0.39, 0.1, 0.22, s.pick(['#3d7fc2', '#c25d8a', '#4aa58a', '#e0a23c', '#e9eef2'])); } } s.solid(0.6, 0, 5, 0.9, '#ffffff'); s.box(0.6, 0.86, 5, 0.05, '#2b6cb0'); s.person(3.1, 1.7, '#2b3a4a'); },
    front: (s) => { s.solid(0.3, 0.4, 2.5, 0.35, '#fff'); for (let c = 0; c < 8; c++) s.solid(0.4 + c * 0.3, 0.75, 0.13, 0.27, '#17191c'); s.poster(3.9, 0.95, 1.1, 1.6, '#3f79b5', '#f3f6f8'); s.solid(4.25, 1.35, 0.4, 0.85, '#111316'); s.box(4.29, 1.4, 0.32, 0.74, '#7fd0c4'); },
  },
  wine: {
    wall: '#4d3426',
    back: (s) => { for (const x of [0.05, 2.2, 4.35]) s.shelves(x, 2, 0.1, 6, 0.42, '#7d5230', bottles(s)); s.person(3.2, 1.72, '#4a1b22'); for (const x of [1, 3.2, 5.4]) s.lamp(x, 2.75); },
    front: (s) => { for (const x of [0.9, 4.4]) { s.oval(x, 0.72, 0.4, 0.36, '#6d4526'); s.ring(x, 0.72, 0.4, 0.36, '#2a2624', 0.05); s.oval(x, 0.72, 0.32, 0.28, '#8a5c34'); for (let i = 0; i < 4; i++) bottles(s)(x - 0.25 + i * 0.13, 1.08, 0.36); } },
  },
  flowers: {
    wall: '#dfe5d6',
    back: (s) => { for (let i = 0; i < 260; i++) s.oval(s.rng() * 6.4, 0.7 + s.rng() * 2, 0.1, 0.06, s.pick(['#2f5a2c', '#447a3a', '#5d9148', '#27491f'])); for (let i = 0; i < 170; i++) s.oval(s.rng() * 6.4, 0.9 + s.rng() * 1.6, 0.055, 0.055, s.pick(['#d13b52', '#f0c23c', '#f4f0ea', '#c96fae', '#e8743b', '#8a5fc0'])); s.solid(3.6, 0, 1.7, 0.95, '#a57b4f'); s.person(4.4, 1.7, '#4c7a4a'); },
    front: (s) => { for (let x = 0.3; x < 6.3; x += 0.5) { if (x > 2.6 && x < 3.4) continue; s.solid(x, 0.1, 0.34, 0.42, s.pick(['#8f979a', '#b0613a', '#59656a'])); for (let i = 0; i < 9; i++) s.box(x + 0.03 + s.rng() * 0.28, 0.5, 0.015, 0.35, '#3c6b33'); const c = s.pick(['#d13b52', '#f0c23c', '#f7f3ee', '#d983b8', '#e8743b', '#9a72cc']); for (let i = 0; i < 16; i++) s.oval(x + s.rng() * 0.36, 0.78 + s.rng() * 0.32, 0.055, 0.055, c); } },
  },
  home: {
    wall: '#d9d3c6',
    back: (s) => { s.shelves(0.05, 2.6, 0.1, 5, 0.5, '#7c8587', packs(s, ['#d9822b', '#2f5f97', '#c0392b', '#e9e6de', '#4b5a52', '#e0b83c'], 0.12, 0.16)); s.box(2.9, 0.9, 3.3, 1.8, '#b99a6d'); for (let i = 0; i < 26; i++) { const x = 3 + s.rng() * 3, y = 1.1 + s.rng() * 1.3; s.box(x, y, 0.035, 0.28, '#6b4326'); s.solid(x - 0.05, y + 0.26, 0.14, 0.07, '#7f878b'); } s.person(3.3, 1.72, '#33539a'); },
    front: (s) => { for (const x of [0.3, 0.9, 1.5]) for (let r = 0; r < 3; r++) { s.solid(x, 0.4 + r * 0.29, 0.3, 0.27, '#e9ebeb'); s.box(x, 0.47 + r * 0.29, 0.3, 0.12, s.pick(['#c0392b', '#2f5f97', '#3d7a4e', '#e0a23c'])); } s.solid(3.8, 0.42, 1.8, 0.4, '#8a98a0'); s.solid(3.8, 0.8, 1.8, 0.5, '#9aa8b0'); s.lamp(4.7, 2.1); },
  },
  other: {
    wall: '#e2d8c6',
    back: (s) => { for (const x of [0.05, 2.2, 4.35]) s.shelves(x, 2, 0.12, 5, 0.46, '#a58560', packs(s, BRIGHT, 0.1, 0.18)); s.person(3.3, 1.72, '#5b5145'); for (const x of [1, 3.2, 5.4]) s.lamp(x, 2.65); },
    front: (s) => { for (const x of [0.25, 3.45]) { s.solid(x, 0.4, 2.5, 0.2, '#c9b08a'); for (let i = 0; i < 9; i++) { const q = x + 0.1 + i * 0.27; if (i % 3) s.solid(q, 0.6, 0.18, 0.14 + s.rng() * 0.3, s.pick(BRIGHT)); else s.oval(q + 0.09, 0.72, 0.1, 0.12, s.pick(BRIGHT)); } } },
  },
};

/** Two pictures of every scene, twice as wide as high: back, then front. */
export function drawScenes(scenes: readonly Scene[], n: number): Uint8Array<ArrayBuffer> {
  const w = n * 2;
  const out = new Uint8Array(w * n * 4 * scenes.length * 2);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  scenes.forEach((scene, i) => {
    for (const half of [0, 1]) {
      g.clearRect(0, 0, w, n);
      const s = new Stage(g, n, makeRng(i * 53 + half * 7 + 3));
      if (half) scene.front(s);
      else {
        s.box(0, 0, GOODS_W, GOODS_H, scene.wall);
        scene.back(s);
      }
      const d = g.getImageData(0, 0, w, n).data;
      const base = (i * 2 + half) * w * n * 4;
      for (let y = 0; y < n; y++) out.set(d.subarray((n - 1 - y) * w * 4, (n - y) * w * 4), base + y * w * 4);
    }
  });
  return out;
}
