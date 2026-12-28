import { BRIGHT, CLOTH, type Scene } from './goods';

/** Rooms behind walls without a shop window, in the order of their pictures. */
export const ROOMS = ['living', 'kitchen', 'bedroom', 'hall', 'office', 'workshop', 'church'] as const;
export type Room = (typeof ROOMS)[number];

/** Back wall, and the furniture that stands a metre in front of it. */
export const ROOM_SCENES: Record<Room, Scene> = {
  living: {
    wall: '#cdbd9c',
    back: (s) => {
      for (let x = 0; x < 6.4; x += 0.32) s.box(x, 0.1, 0.1, 3.1, 'rgba(255,255,255,0.10)');
      s.box(0, 0, 6.4, 0.1, '#f0eadd');
      // Television on its cabinet, a window with curtains, and pictures.
      s.solid(0.5, 0.05, 1.9, 0.5, '#6d4a30'); s.box(1.43, 0.1, 0.02, 0.4, '#3d2818');
      s.box(0.75, 0.62, 1.4, 0.82, '#121417'); s.box(0.8, 0.67, 1.3, 0.72, '#31506b'); s.poly([[0.8, 0.67], [1.5, 0.67], [1.1, 1.39], [0.8, 1.39]], 'rgba(255,255,255,0.10)');
      s.poster(0.9, 1.85, 0.5, 0.65, '#7f9a86', '#c8b98a'); s.poster(1.6, 1.95, 0.42, 0.42, '#a8583a', '#e2c9a0');
      s.box(3.1, 0.95, 1.5, 1.55, '#f4f1ea'); s.box(3.18, 1.03, 0.64, 1.39, '#a9c4d2'); s.box(3.88, 1.03, 0.64, 1.39, '#a9c4d2');
      for (const x of [2.8, 4.42]) for (let q = 0; q < 5; q++) s.box(x + q * 0.1, 0.15, 0.1, 2.5, q % 2 ? '#9a5140' : '#ac6250');
      s.box(2.7, 2.62, 2.3, 0.05, '#5b3c26');
      s.box(5.3, 0, 0.05, 1.6, '#33302c'); s.poly([[5.08, 1.55], [5.57, 1.55], [5.45, 1.9], [5.2, 1.9]], '#f3dda6');
      s.poster(5.75, 1.5, 0.45, 0.6, '#55708a', '#d9d3c4');
    },
    front: (s) => {
      // Sofa, coffee table and a pot plant.
      s.solid(2.5, 0.12, 2.3, 0.4, '#4f6670'); s.solid(2.5, 0.5, 2.3, 0.45, '#5c7681'); for (const x of [2.35, 4.7]) s.solid(x, 0.1, 0.24, 0.62, '#465b64');
      for (const [x, c] of [[2.75, '#d2a24c'], [4.2, '#b5563f']] as const) s.solid(x, 0.52, 0.38, 0.34, c);
      s.solid(0.9, 0.36, 1.1, 0.06, '#8a6040'); for (const x of [0.95, 1.9]) s.box(x, 0, 0.05, 0.36, '#6b4830'); s.solid(1.3, 0.42, 0.12, 0.15, '#e9e4d8');
      s.solid(5.55, 0, 0.36, 0.36, '#b0613a'); for (let i = 0; i < 26; i++) s.oval(5.4 + s.rng() * 0.66, 0.45 + s.rng() * 0.8, 0.05, 0.15, s.pick(['#33602f', '#44783b', '#2a4f27']));
    },
  },
  kitchen: {
    wall: '#e3dfd2',
    back: (s) => {
      for (let y = 0.92; y < 1.5; y += 0.15) for (let x = 0; x < 6.4; x += 0.15) s.box(x, y, 0.14, 0.14, s.rng() < 0.12 ? '#8fb0b5' : '#eef0ea');
      for (let x = 0.9; x < 6; x += 0.6) {
        const cooker = x > 2.6 && x < 3.2;
        s.solid(x, 0.1, 0.58, 0.76, cooker ? '#d9dcdd' : '#7d9488');
        s.box(x + 0.22, 0.74, 0.14, 0.025, '#d5d2c8');
        if (cooker) { s.box(x + 0.07, 0.2, 0.44, 0.42, '#1d2022'); s.box(x + 0.1, 2.02, 0.4, 0.9, '#c4c8ca'); s.poly([[x, 1.85], [x + 0.58, 1.85], [x + 0.45, 2.05], [x + 0.13, 2.05]], '#a9aeb1'); }
        else { s.solid(x, 1.6, 0.58, 0.75, '#8ba396'); s.box(x + 0.22, 1.66, 0.14, 0.025, '#d5d2c8'); }
      }
      s.solid(0.88, 0.86, 5.1, 0.05, '#c7a677');
      s.solid(2.75, 0.91, 0.28, 0.2, '#b23a30'); s.solid(4.3, 0.91, 0.18, 0.28, '#e9e6de'); s.solid(4.7, 0.91, 0.3, 0.2, '#2b2e31');
      // Fridge.
      s.solid(0.12, 0.02, 0.68, 1.85, '#eceeee'); s.box(0.12, 1.25, 0.68, 0.02, '#9da3a5'); s.box(0.7, 1.32, 0.03, 0.35, '#8b9193'); s.box(0.7, 0.8, 0.03, 0.35, '#8b9193');
      for (let i = 0; i < 5; i++) s.box(0.2 + s.rng() * 0.4, 1.35 + s.rng() * 0.4, 0.07, 0.07, s.pick(BRIGHT));
    },
    front: (s) => { s.table(2, '#a9814f'); s.box(1.5, 0.56, 1, 0.22, '#d8e0d4'); s.oval(2, 0.84, 0.16, 0.08, '#c9803f'); s.lamp(2, 1.95); s.table(5.2, '#a9814f'); },
  },
  bedroom: {
    wall: '#b9c2bf',
    back: (s) => {
      s.box(0, 0, 6.4, 0.1, '#efece4');
      s.solid(0.2, 0.05, 1.9, 2.25, '#8d6a49'); for (const x of [0.83, 1.46]) s.box(x, 0.1, 0.02, 2.1, '#5a3f29'); for (const x of [0.75, 0.9, 1.52]) s.box(x, 1.1, 0.02, 0.22, '#d9cfa8');
      s.solid(2.9, 0.1, 1.9, 1.15, '#6b4a33');
      for (const x of [2.45, 4.95]) { s.solid(x, 0, 0.4, 0.5, '#7b573c'); s.box(x + 0.18, 0.5, 0.04, 0.18, '#444'); s.poly([[x + 0.05, 0.66], [x + 0.35, 0.66], [x + 0.28, 0.9], [x + 0.12, 0.9]], '#f6dfa6'); }
      s.poster(3.3, 1.6, 1.1, 0.7, '#6f8fa3', '#d9c7a4');
      s.box(5.55, 0.9, 0.7, 1.5, '#f4f1ea'); s.box(5.62, 0.97, 0.56, 1.36, '#a9c4d2'); s.box(5.45, 0.4, 0.2, 2.2, '#d8c48f');
    },
    front: (s) => {
      s.solid(2.85, 0.1, 2, 0.35, '#7b573c'); s.solid(2.88, 0.42, 1.94, 0.24, '#dfe5ea'); s.box(2.88, 0.3, 1.94, 0.22, '#54708c'); for (const x of [3.05, 3.98]) s.solid(x, 0.62, 0.66, 0.2, '#ffffff');
      s.solid(0.9, 0.42, 0.45, 0.05, '#8a6040'); s.box(0.92, 0, 0.04, 0.95, '#6b4830'); s.box(1.29, 0, 0.04, 0.42, '#6b4830'); s.solid(0.86, 0.6, 0.18, 0.4, s.pick(CLOTH));
    },
  },
  hall: {
    wall: '#d6d2bf',
    back: (s) => {
      s.box(0, 0, 6.4, 1.35, '#8fa08f'); s.box(0, 1.35, 6.4, 0.03, '#5f6f61');
      // Stairs going up, letter boxes and the lift.
      for (let i = 0; i < 11; i++) { s.box(2.5 + i * 0.27, 0, 0.27, (i + 1) * 0.17, i % 2 ? '#a7a398' : '#b3afa4'); s.box(2.5 + i * 0.27, (i + 1) * 0.17 - 0.03, 0.29, 0.03, '#dcd8cc'); s.box(2.62 + i * 0.27, (i + 1) * 0.17, 0.02, 0.85, '#3a3d3f'); }
      s.poly([[2.5, 1], [2.5, 1.07], [5.6, 3.02], [5.6, 2.95]], '#6b4326');
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) { s.solid(0.25 + c * 0.2, 1.15 + r * 0.26, 0.19, 0.24, '#5e6e78'); s.box(0.29 + c * 0.2, 1.31 + r * 0.26, 0.11, 0.02, '#20262a'); }
      s.box(1.62, 0, 0.75, 2.1, '#4b5054'); s.box(1.67, 0, 0.31, 2.05, '#9ba2a6'); s.box(2.0, 0, 0.31, 2.05, '#a9b0b3'); s.oval(1.55, 1.1, 0.03, 0.03, '#d8a13c');
      s.oval(1.2, 3.05, 0.2, 0.06, '#fff6dc');
    },
    front: (s) => { s.ring(0.75, 0.33, 0.3, 0.3, '#22262a', 0.05); s.ring(1.65, 0.33, 0.3, 0.3, '#22262a', 0.05); s.poly([[0.75, 0.33], [1.0, 0.72], [1.5, 0.72], [1.2, 0.33]], '#a8322b'); s.box(1.5, 0.35, 0.04, 0.62, '#a8322b'); s.box(1.42, 0.95, 0.24, 0.04, '#22262a'); s.solid(0.85, 0.8, 0.24, 0.06, '#22262a'); },
  },
  office: {
    wall: '#dfe2e1',
    back: (s) => {
      for (const x of [0.2, 4.4]) { s.box(x, 0.9, 1.7, 1.7, '#8ea9b6'); s.box(x + 0.83, 0.9, 0.04, 1.7, '#eef0ef'); for (let y = 1.7; y < 2.6; y += 0.09) s.box(x, y, 1.7, 0.05, '#e7e9e6'); }
      s.box(2.3, 1.15, 1.7, 1.1, '#ffffff'); s.box(2.3, 1.13, 1.7, 0.03, '#8b9295');
      for (let i = 0; i < 6; i++) s.box(2.45 + i * 0.13, 1.35, 0.09, 0.15 + i * 0.09, '#3d7fc2'); for (let i = 0; i < 5; i++) s.box(3.4, 2.05 - i * 0.13, 0.25 + s.rng() * 0.25, 0.025, '#59636a');
      for (const x of [2.35, 2.9, 3.45]) for (let r = 0; r < 3; r++) { s.solid(x, 0.02 + r * 0.33, 0.52, 0.32, '#a4abae'); s.box(x + 0.18, 0.2 + r * 0.33, 0.16, 0.025, '#4c5357'); }
      for (let x = 0.4; x < 6.4; x += 1.6) s.box(x, 3.06, 1, 0.08, '#ffffff');
    },
    front: (s) => {
      for (const x of [0.35, 3.75]) {
        s.solid(x, 0.7, 2.1, 0.05, '#c9ab7e'); for (const q of [x + 0.03, x + 2.02]) s.box(q, 0, 0.05, 0.7, '#73797c'); s.solid(x + 1.45, 0.08, 0.45, 0.6, '#d8dbdb');
        for (const q of [x + 0.25, x + 0.9]) { s.solid(q, 0.88, 0.55, 0.36, '#17191c'); s.box(q + 0.03, 0.91, 0.49, 0.3, '#5f8fb8'); s.box(q + 0.25, 0.75, 0.05, 0.14, '#33373a'); }
        s.solid(x + 0.55, 0.42, 0.5, 0.08, '#2c3338'); s.solid(x + 0.58, 0.5, 0.44, 0.42, '#38424a'); s.box(x + 0.78, 0.08, 0.05, 0.36, '#777');
      }
    },
  },
  workshop: {
    wall: '#a9a699',
    back: (s) => {
      for (let y = 0; y < 3.2; y += 0.2) for (let x = (Math.round(y * 5) % 2) * 0.2; x < 6.4; x += 0.4) s.box(x, y, 0.385, 0.185, `rgba(${s.rng() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + s.rng() * 0.05})`);
      s.box(0.6, 1.25, 2.6, 1.25, '#6f7f86'); for (let i = 0; i < 9; i++) { const x = 0.75 + i * 0.27; s.box(x, 1.45 + (i % 3) * 0.1, 0.05, 0.75 - (i % 3) * 0.15, s.pick(['#c9ccce', '#8a8f92', '#d9743a'])); s.solid(x - 0.04, 2.15, 0.13, 0.12, s.pick(['#b23a30', '#23262a', '#e0a23c'])); }
      s.solid(0.4, 0.8, 3, 0.08, '#8a6238'); for (const x of [0.45, 3.25]) s.box(x, 0, 0.1, 0.8, '#5e4226'); s.solid(2.7, 0.88, 0.35, 0.22, '#3f6b8a'); s.solid(0.9, 0.05, 0.9, 0.55, '#b23a30');
      for (let r = 0; r < 4; r++) for (const x of [4.35, 5.05, 5.75]) { s.ring(x, 0.33 + r * 0.6, 0.24, 0.24, '#1d1e20', 0.13); s.oval(x, 0.33 + r * 0.6, 0.12, 0.12, '#8b9093'); }
    },
    front: (s) => {
      for (const [x, c] of [[0.5, '#2f5f97'], [1.15, '#b0522d']] as const) { s.solid(x, 0, 0.55, 0.85, c); for (const y of [0.28, 0.56]) s.box(x, y, 0.55, 0.03, 'rgba(0,0,0,0.35)'); }
      s.solid(4.7, 0, 0.7, 0.45, '#b08a58'); s.solid(4.85, 0.45, 0.5, 0.36, '#c39b66'); s.box(5, 0.45, 0.06, 0.36, '#d9c7a0');
    },
  },
  church: {
    wall: '#d8c79c',
    back: (s) => {
      // A carved screen with two rows of icons and the gate in the middle.
      s.box(0, 0, 6.4, 2.75, '#5d3d22'); s.box(0, 2.7, 6.4, 0.1, '#c79b45'); s.box(0, 1.85, 6.4, 0.06, '#c79b45');
      const icon = (x: number, y: number, w: number, h: number) => { s.box(x - 0.04, y - 0.04, w + 0.08, h + 0.08, '#c79b45'); s.box(x, y, w, h, '#b98d3c'); s.poly([[x + w * 0.15, y], [x + w * 0.85, y], [x + w * 0.65, y + h * 0.62], [x + w * 0.35, y + h * 0.62]], s.pick(['#7d2430', '#2c4a6b', '#3f5a3a'])); s.oval(x + w / 2, y + h * 0.72, w * 0.27, w * 0.27, '#e8c667'); s.oval(x + w / 2, y + h * 0.7, w * 0.14, w * 0.18, '#a9795a'); };
      for (const x of [0.3, 1.35, 4.4, 5.45]) icon(x, 0.65, 0.68, 1.05);
      for (let x = 0.2; x < 6; x += 0.62) icon(x, 2.02, 0.4, 0.55);
      s.box(2.5, 0, 1.4, 1.8, '#c79b45'); for (const x of [2.58, 3.22]) { s.box(x, 0.05, 0.6, 1.65, '#7d2430'); s.oval(x + 0.3, 1.15, 0.2, 0.3, '#e8c667'); }
      for (const x of [2.2, 4.12]) s.solid(x, 0, 0.1, 2.7, '#c79b45');
    },
    front: (s) => {
      for (const x of [1.1, 5.2]) { s.box(x - 0.02, 0, 0.05, 0.95, '#b48a3a'); s.oval(x, 0.02, 0.2, 0.04, '#b48a3a'); s.solid(x - 0.26, 0.95, 0.54, 0.06, '#c79b45'); for (let i = 0; i < 7; i++) { const h = 0.12 + s.rng() * 0.16; s.box(x - 0.22 + i * 0.07, 1.01, 0.018, h, '#f0e2b8'); s.oval(x - 0.21 + i * 0.07, 1.04 + h, 0.018, 0.035, '#ffd987'); } }
    },
  },
};
