import * as THREE from 'three';
import { cityMaterial } from '../../engine/cityMaterial';
import { makeRng } from '../../util';

/** The lit advertising screens of Times Square. All brands are made up. */
export interface Screen {
  x: number; y: number; z: number;
  /** Direction it faces, in radians, as for a prop. */
  yaw: number;
  width: number;
  height: number;
  /** Radius of a screen that is wrapped round a corner tower. */
  round?: number;
}

const W = 2048, H = 1024;
/** Cells in the picture: eight wide ones, then eight tall ones. */
const WIDE = 8;
const cell = (i: number): [number, number, number, number] => (i < WIDE ? [(i % 4) * 512, (i >> 2) * 256, 512, 256] : [(i - WIDE) * 256, 512, 256, 512]);

type G = CanvasRenderingContext2D;
const text = (g: G, s: string, x: number, y: number, size: number, color: string, font = '900', most = 9999) => {
  g.fillStyle = color;
  g.font = `${font} ${size}px "Overpass Variable", "Arial Narrow", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s, x, y, most);
};
const fade = (g: G, w: number, h: number, colors: string[], across = false) => {
  const f = g.createLinearGradient(0, 0, across ? w : 0, across ? 0 : h);
  colors.forEach((c, i) => f.addColorStop(i / (colors.length - 1), c));
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
};
const blob = (g: G, x: number, y: number, rx: number, ry: number, color: string, turn = 0) => {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, turn, 0, 7);
  g.fill();
};
const line = (g: G, pts: number[], color: string, w: number) => {
  g.strokeStyle = color;
  g.lineWidth = w;
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.stroke();
};
/** A low coupe seen from the side. */
const coupe = (g: G, x: number, y: number, s: number, color: string) => {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-100, 0); g.lineTo(-104, -20); g.bezierCurveTo(-80, -32, -62, -34, -44, -34); g.bezierCurveTo(-24, -56, 18, -60, 44, -36); g.bezierCurveTo(74, -32, 98, -28, 102, -12); g.lineTo(100, 0);
  g.fill();
  g.fillStyle = '#0c1118';
  g.beginPath();
  g.moveTo(-32, -34); g.bezierCurveTo(-16, -50, 14, -52, 33, -35);
  g.fill();
  for (const w of [-62, 62]) { blob(g, w, 0, 18, 18, '#0a0a0b'); blob(g, w, 0, 11, 11, '#c9ced4'); blob(g, w, 0, 4, 4, '#33373b'); }
  g.fillStyle = '#ff3b30';
  g.fillRect(-103, -20, 12, 5);
  g.restore();
};

const WIDES: ((g: G, w: number, h: number, rng: () => number) => void)[] = [
  (g, w, h) => { fade(g, w, h, ['#ffd54a', '#ff6b35']); for (let i = 0; i < 9; i++) line(g, [i * 70 - 40, h, i * 70 + 60, h * 0.62], '#ffffff55', 8); coupe(g, w * 0.5, h * 0.8, 1.7, '#12326e'); text(g, 'TARMAK', w / 2, 58, 92, '#1a1330'); },
  (g, w, h) => { fade(g, w, h, ['#a10f2b', '#e0234a']); blob(g, w * 0.82, h * 0.5, 62, 92, '#5a0818'); blob(g, w * 0.82, h * 0.42, 34, 60, '#fff3e6'); text(g, 'KOLA KARMA', w * 0.4, h * 0.42, 74, '#fff3e6', 'italic 900', 330); text(g, 'what goes round', w * 0.4, h * 0.68, 34, '#ffd6c9', '500'); },
  (g, w, h) => { fade(g, w, h, ['#2b0a6b', '#c21d8b', '#ff9b3d'], true); text(g, 'CATTITUDE', w / 2, h * 0.4, 96, '#fff'); text(g, 'THE MUSICAL', w / 2, h * 0.72, 50, '#ffe27a', '700'); },
  (g, w, h) => { fade(g, w, h, ['#05253a', '#0a6f8f']); blob(g, w * 0.24, h * 0.5, 78, 78, '#0fd3c4'); blob(g, w * 0.24, h * 0.5, 50, 50, '#05253a'); text(g, 'ORBITEL', w * 0.66, h * 0.42, 74, '#eafffb', '800', 280); text(g, 'five bars, one bar', w * 0.66, h * 0.66, 30, '#8fe9df', '500'); },
  (g, w, h, rng) => { g.fillStyle = '#04070c'; g.fillRect(0, 0, w, h); for (let r = 0; r < 4; r++) { const up = rng() < 0.6; text(g, ['TRMK', 'BNKO', 'OOPS', 'YOLO', 'MEH', 'HMMM', 'WOW', 'NOPE'][r * 2 + (rng() < 0.5 ? 1 : 0)], 120, 40 + r * 58, 50, '#f2f4f5', '800', 200); text(g, `${up ? '+' : '-'}${(rng() * 9).toFixed(2)}%`, 370, 40 + r * 58, 50, up ? '#39e08a' : '#ff5a4f', '700'); } },
  (g, w, h, rng) => { fade(g, w, h, ['#0fae6e', '#0b6b7d']); for (let i = 0; i < 26; i++) blob(g, rng() * w, rng() * h, 10 + rng() * 26, 10 + rng() * 26, `rgba(255,255,255,${0.08 + rng() * 0.16})`); text(g, 'FIZZ-TERIA', w / 2, h * 0.42, 88, '#fff', 'italic 900'); text(g, 'POP OPEN 24 HOURS', w / 2, h * 0.72, 36, '#d9ffe9', '600'); },
  (g, w, h) => { g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h); for (let i = 0; i < 4; i++) { blob(g, 74 + i * 122, h * 0.6, 44, 84, ['#1d3f8f', '#d23c2e', '#1b1b1d', '#e0a52b'][i]); blob(g, 74 + i * 122, h * 0.2, 24, 28, ['#7a4a32', '#e8b999', '#c98f6a', '#54331f'][i]); } g.fillStyle = '#111'; g.fillRect(0, h - 62, w, 62); text(g, 'DENIM & ADAM', w / 2, h - 28, 50, '#fff'); },
  (g, w, h) => { fade(g, w, h, ['#0a0f2c', '#33206b', '#0a0f2c'], true); for (let i = 0; i < 40; i++) blob(g, (i * 97) % w, (i * 53) % h, 2, 2, '#fff'); blob(g, w * 0.8, h * 0.45, 60, 60, '#ff7a2f'); line(g, [w * 0.62, h * 0.62, w * 0.98, h * 0.28], '#ffd9a8', 9); text(g, 'PLANET SNACK', w * 0.37, h * 0.45, 62, '#fff', '900', 330); text(g, 'SEASON 9', w * 0.37, h * 0.7, 34, '#b9a8ff', '600'); },
];
const TALLS: typeof WIDES = [
  (g, w, h) => { fade(g, w, h, ['#ffb52e', '#f2542d', '#7a1147']); text(g, 'LEOPOLD!', w / 2, 74, 62, '#fff7df', '900', 230); for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283; line(g, [w / 2 + Math.cos(a) * 62, h * 0.52 + Math.sin(a) * 62, w / 2 + Math.cos(a) * 108, h * 0.52 + Math.sin(a) * 108], '#3a0d2a', 16); } blob(g, w / 2, h * 0.52, 66, 70, '#ffcf5a'); for (const s of [-1, 1]) blob(g, w / 2 + s * 24, h * 0.5, 7, 9, '#2a0b20'); text(g, 'a roaring musical', w / 2, h - 56, 28, '#ffe7c0', '600', 230); },
  (g, w, h) => { fade(g, w, h, ['#e9f6ff', '#7cc7ee']); blob(g, w / 2, h * 0.5, 44, 120, '#1a86c2'); blob(g, w / 2, h * 0.27, 20, 24, '#f4fbff'); g.fillStyle = '#fff'; g.fillRect(w / 2 - 44, h * 0.45, 88, 66); text(g, 'WET', w / 2, h * 0.515, 44, '#1a86c2'); text(g, 'water, but louder', w / 2, h - 50, 27, '#0e4d74', '700', 230); },
  (g, w, h) => { g.fillStyle = '#0c0c0e'; g.fillRect(0, 0, w, h); blob(g, w * 0.5, h * 0.34, 74, 92, '#c98f6a'); blob(g, w * 0.5, h * 0.23, 86, 62, '#2a1812'); for (const s of [-1, 1]) { blob(g, w * 0.5 + s * 30, h * 0.35, 22, 16, '#111'); } line(g, [w * 0.4, h * 0.35, w * 0.6, h * 0.35], '#111', 5); line(g, [w * 0.44, h * 0.44, w * 0.56, h * 0.44], '#a8322f', 8); blob(g, w / 2, h * 0.72, 118, 104, '#e2e4e6'); text(g, 'SPECS APPEAL', w / 2, h - 44, 34, '#fff', '800', 236); },
  (g, w, h) => { fade(g, w, h, ['#0b1b4d', '#1758c9']); for (let r = 0; r < 9; r++) for (let c = 0; c < 5; c++) { g.fillStyle = (r * 3 + c * 7) % 4 ? '#2f7bff' : '#bfe0ff'; g.fillRect(24 + c * 44, 120 + r * 34, 32, 22); } text(g, 'BYTE', w / 2, 56, 76, '#fff'); text(g, 'ME.', w / 2, h - 44, 60, '#8fd0ff'); },
  (g, w, h, rng) => { fade(g, w, h, ['#ff4f9a', '#ffd1e4']); for (let i = 0; i < 12; i++) blob(g, rng() * w, rng() * h, 12, 26, '#ffffff66', rng() * 3); g.fillStyle = '#8c1550'; g.fillRect(w / 2 - 34, h * 0.42, 68, 150); g.fillStyle = '#ffe9f2'; g.fillRect(w / 2 - 24, h * 0.3, 48, 68); text(g, 'LIPSCHTICK', w / 2, 80, 46, '#8c1550', 'italic 900', 236); },
  (g, w, h) => { fade(g, w, h, ['#141414', '#3b2c12']); blob(g, w / 2, h * 0.46, 92, 92, '#d9b45a'); blob(g, w / 2, h * 0.46, 78, 78, '#10131a'); for (let i = 0; i < 12; i++) { const a = i * 0.5236; line(g, [w / 2 + Math.cos(a) * 62, h * 0.46 + Math.sin(a) * 62, w / 2 + Math.cos(a) * 72, h * 0.46 + Math.sin(a) * 72], '#f3dfa8', 5); } line(g, [w / 2, h * 0.46, w / 2 + 34, h * 0.38], '#fff', 6); line(g, [w / 2, h * 0.46, w / 2 - 8, h * 0.35], '#fff', 6); text(g, 'TOCK', w / 2, 66, 64, '#f3dfa8', '700'); text(g, "it's about time", w / 2, h - 60, 30, '#f3dfa8', '500'); },
  (g, w, h) => { fade(g, w, h, ['#5ad1ff', '#2f7de0', '#f5e6b8']); for (const [x, y, s] of [[70, 150, 1], [180, 220, 0.7], [96, 300, 0.55]]) { blob(g, x, y, 54 * s, 12 * s, '#fff'); blob(g, x - 8 * s, y - 14 * s, 18 * s, 14 * s, '#fff'); } line(g, [w * 0.3, h, w * 0.42, h * 0.78, w * 0.55, h * 0.72], '#6b4a2c', 10); for (let i = 0; i < 6; i++) blob(g, w * 0.55 + Math.cos(i) * 38, h * 0.71 + Math.sin(i) * 18, 42, 10, '#1f7a43', i); text(g, 'GO SOUTH', w / 2, 60, 52, '#fff', '900', 236); },
  (g, w, h) => { fade(g, w, h, ['#fff', '#ffe6b8']); blob(g, w / 2, h * 0.36, 92, 46, '#d98a35'); blob(g, w / 2, h * 0.45, 98, 14, '#3f8f3a'); blob(g, w / 2, h * 0.49, 94, 16, '#c23b2a'); blob(g, w / 2, h * 0.54, 94, 20, '#5a2f1a'); blob(g, w / 2, h * 0.6, 92, 22, '#d98a35'); text(g, 'BUN VOYAGE', w / 2, 70, 46, '#a3261c', '900', 236); text(g, '24/7 AT 47TH', w / 2, h - 50, 36, '#a3261c', '800', 236); },
];

function drawAds(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  [...WIDES, ...TALLS].forEach((draw, i) => {
    const [x, y, w, h] = cell(i);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    draw(g, w, h, makeRng(i * 31 + 7));
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Whether a screen hides something fixed to the wall behind it. */
export function coversPoint(s: Screen, x: number, y: number, z: number) {
  if (Math.abs(y - s.y) > s.height / 2 + 2) return false;
  const [c, n] = [Math.cos(s.yaw), Math.sin(s.yaw)], [dx, dz] = [x - s.x, z - s.z];
  return Math.abs(dx * c - dz * n) < s.width / 2 + 1.5 && Math.abs(dx * n + dz * c) < 4;
}

/** One mesh with all screens. Each shows a few adverts in turn, wiping from one to the next. */
export function buildScreens(list: Screen[]): { mesh: THREE.Mesh; disposables: { dispose(): void }[] } {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], ads: number[] = [], idx: number[] = [];
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), n = new THREE.Vector3();
  // Neighbours never show the same picture: all change at the same pace, from different starts.
  const starts: number[] = [];
  list.forEach((s, k) => {
    const taken = list.slice(0, k).map((o, i) => [Math.hypot(o.x - s.x, o.y - s.y, o.z - s.z), starts[i], o.width / o.height < 1.05 === s.width / s.height < 1.05] as const).filter((o) => o[2]).sort((a, b) => a[0] - b[0]).slice(0, 7).map((o) => o[1]);
    starts.push([...Array(8).keys()].map((i) => (i + k * 3) % 8).find((i) => !taken.includes(i))!);
    m.makeRotationY(s.yaw).setPosition(s.x, s.y, s.z);
    // Pictures of the shape that fits best; a very wide screen repeats its picture.
    const ratio = s.width / s.height, tall = ratio < 1.05;
    const repeat = Math.max(1, Math.round(ratio / (tall ? 0.5 : 2)));
    const cols = s.round ? 20 : 1;
    const base = pos.length / 3;
    for (let i = 0; i <= cols; i++) for (const v of [0, 1]) {
      const t = i / cols;
      if (s.round) {
        const a = (t - 0.5) * (s.width / s.round);
        p.set(Math.sin(a) * s.round, (v - 0.5) * s.height, Math.cos(a) * s.round);
        n.set(Math.sin(a), 0, Math.cos(a));
      } else {
        p.set((t - 0.5) * s.width, (v - 0.5) * s.height, 0);
        n.set(0, 0, 1);
      }
      p.applyMatrix4(m);
      n.transformDirection(m);
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uv.push(t * repeat, v);
      ads.push(tall ? 1 : 0, starts[k], 0.3 + (k % 5) * 0.03, s.height);
    }
    for (let i = 0; i < cols; i++) idx.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 3, base + i * 2, base + i * 2 + 3, base + i * 2 + 1);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aScreen', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aAd', new THREE.Float32BufferAttribute(ads, 4));
  geo.setIndex(idx);
  const tex = drawAds();
  const mat = cityMaterial(new THREE.MeshStandardMaterial({ color: '#07080a', roughness: 0.35 }), {
    key: 'screen',
    uniforms: { uAds: { value: tex } },
    vertexPars: 'attribute vec2 aScreen; attribute vec4 aAd; varying vec2 vScreen; flat varying vec4 vAd;',
    vertexMain: 'vScreen = aScreen; vAd = aAd;',
    fragmentPars: /* glsl */ `
      varying vec2 vScreen; flat varying vec4 vAd; uniform sampler2D uAds;
      vec3 advert(float n, vec2 st, vec2 gx, vec2 gy) {
        n = mod(n, 8.0);
        vec2 size = vAd.x > 0.5 ? vec2(0.125, 0.5) : vec2(0.25, 0.25);
        vec2 at = vAd.x > 0.5 ? vec2(n * 0.125, 0.0) : vec2(mod(n, 4.0) * 0.25, 0.75 - floor(n / 4.0) * 0.25);
        // Kept off the edges, so that no neighbour bleeds in.
        return textureGrad(uAds, at + clamp(st, 0.012, 0.988) * size, gx * size, gy * size).rgb;
      }`,
    emissive: /* glsl */ `
      {
        vec2 st = vec2(fract(vScreen.x), vScreen.y);
        vec2 gx = dFdx(vScreen), gy = dFdy(vScreen);
        float turn = uTime / 8.0 + vAd.z, now = floor(turn);
        float wipe = smoothstep(0.0, 0.07, fract(turn) - vScreen.y * 0.04);
        vec3 ad = mix(advert(vAd.y + (now - 1.0) * 3.0, st, gx, gy), advert(vAd.y + now * 3.0, st, gx, gy), wipe);
        // Close by, the picture falls apart into rows of diodes.
        float rows = vScreen.y * vAd.w * 14.0;
        ad *= mix(0.72 + 0.42 * abs(sin(rows * 3.1416)), 1.0, smoothstep(0.15, 0.6, fwidth(rows)));
        totalEmissiveRadiance += ad * mix(0.95, 1.55, uNight);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.matrixAutoUpdate = false;
  return { mesh, disposables: [geo, mat, tex] };
}
