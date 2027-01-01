import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { box, cyl, GLOW, part } from '../propModels';
import { chamfered, figure, join, type Outline, squared, tube, turned } from './shapes';

const IRON = '#262b2e', STEEL = '#6b7074', CAST = '#2b3134', GRANITE = '#97928a', PALE = '#b5aea2', BRONZE = '#5a4630', WOOD = '#8a5f3b';

/** Four bolts round a foot, `r` from its middle. */
const bolts = (r: number, y: number, n = 4) => Array.from({ length: n }, (_, i) => {
  const a = (i + 0.5) * ((Math.PI * 2) / n);
  return part(new THREE.CylinderGeometry(0.018, 0.022, 0.035, 5, 1).translate(Math.cos(a) * r, y + 0.017, Math.sin(a) * r), '#8d9294', 0, 1);
});

/** Street lamp. The arm of the American kind reaches over the road along +x. */
export function lampGeometry(american: boolean): THREE.BufferGeometry {
  if (american) {
    return mergeGeometries([
      // A cast shoe bolted to its footing, a tapered pole, an arm with a brace, and the lantern with its light sensor.
      part(turned([[0.21, 0], [0.21, 0.04], [0.17, 0.06], [0.165, 0.42], [0.11, 0.52]], 8), '#565b5e', 0, 1), ...bolts(0.185, 0.04),
      part(turned([[0.1, 0.5], [0.066, 8.35], [0, 8.4]], 9), STEEL, 0, 1), part(box(0.12, 0.3, 0.02, 0, 1, 0.095), '#5c6164', 0, 1),
      part(tube([[0, 7.75, 0], [0.7, 8.12, 0], [2.1, 8.26, 0]], [0.055, 0.05, 0.042], 6, 2), STEEL, 0, 1), part(cyl(0.085, 0.085, 0.12, 0, 7.68, 0, 9), '#565b5e', 0, 1),
      part(new THREE.SphereGeometry(0.5, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.86, 0.34, 0.36).translate(2.3, 8.2, 0), '#5c6166', 0, 1), part(cyl(0.05, 0.045, 0.07, 2.2, 8.36, 0, 6), '#31363a'),
      part(new THREE.SphereGeometry(0.3, 10, 3, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.05, 0.3, 0.5).translate(2.34, 8.2, 0), '#fff2dc', GLOW.lamp),
    ]);
  }
  const post: Outline = [[0.25, 0], [0.25, 0.05], [0.205, 0.08], [0.2, 0.2], [0.165, 0.26], [0.15, 0.66], [0.17, 0.72], [0.17, 0.77], [0.105, 0.86], [0.08, 1]];
  const parts = [part(turned(post, 10), CAST, 0, 1), ...bolts(0.222, 0.05), part(turned([[0.078, 1], [0.056, 6.35]], 9), IRON, 0, 1),
    ...[1.02, 3.4, 5.9].map((y) => part(turned([[0.075, y], [0.1, y + 0.025], [0.07, y + 0.07]], 9), CAST, 0, 1)),
    // Door to the wiring, and what people stick to a lamp post.
    part(box(0.12, 0.3, 0.03, 0, 0.46, 0.15), '#353d40', 0, 1), part(cyl(0.08, 0.077, 0.28, 0, 1.45, 0, 9), '#d9d5c8'), part(cyl(0.079, 0.078, 0.16, 0, 1.78, 0, 9), '#c9b13e'), part(cyl(0.075, 0.075, 0.2, 0, 2.05, 0, 9), '#e6e4dd'),
    part(turned([[0.056, 6.35], [0.095, 6.42], [0.06, 6.5], [0.075, 6.62], [0.02, 6.74], [0, 6.86]], 8), CAST, 0, 1)];
  for (const s of [1, -1]) {
    // A scrolled arm, a cup, an opal globe and its cap.
    parts.push(part(tube([[0, 6.1, 0], [0.34 * s, 6.05, 0], [0.72 * s, 6.14, 0], [0.9 * s, 6.28, 0]], [0.034, 0.03, 0.027, 0.03], 5, 2), IRON, 0, 1));
    parts.push(part(turned([[0.03, 6.24], [0.1, 6.32], [0.115, 6.37]], 9).translate(0.9 * s, 0, 0), CAST, 0, 1));
    parts.push(part(new THREE.SphereGeometry(0.175, 10, 7).scale(1, 1.08, 1).translate(0.9 * s, 6.5, 0), '#fff0d8', GLOW.lamp));
    parts.push(part(turned([[0.15, 6.6], [0.11, 6.68], [0.03, 6.73], [0, 6.79]], 9).translate(0.9 * s, 0, 0), CAST, 0, 1));
  }
  return mergeGeometries(parts);
}

/** The same from afar, and on weak phones everywhere. */
export function lampFar(american: boolean): THREE.BufferGeometry {
  if (american) return mergeGeometries([part(turned([[0.2, 0], [0.165, 0.42], [0.1, 0.5], [0.066, 8.35]], 6), STEEL, 0, 1), part(tube([[0, 7.75, 0], [0.8, 8.16, 0], [2.1, 8.26, 0]], 0.05, 4), STEEL, 0, 1),
    part(chamfered(0.85, 0.15, 0.34, 0.05, 8.2).translate(2.3, 0, 0), '#5c6166', 0, 1), part(box(0.6, 0.06, 0.26, 2.34, 8.17, 0), '#fff2dc', GLOW.lamp)]);
  const g = [part(turned([[0.25, 0], [0.2, 0.2], [0.15, 0.3], [0.16, 0.76], [0.08, 1], [0.056, 6.35], [0.08, 6.6], [0, 6.86]], 6), IRON, 0, 1), part(cyl(0.08, 0.077, 0.28, 0, 1.45, 0, 6), '#d9d5c8'), part(cyl(0.079, 0.078, 0.16, 0, 1.78, 0, 6), '#c9b13e')];
  for (const s of [1, -1]) g.push(part(tube([[0, 6.1, 0], [0.6 * s, 6.08, 0], [0.9 * s, 6.34, 0]], 0.032, 3), IRON, 0, 1), part(new THREE.SphereGeometry(0.175, 7, 5).translate(0.9 * s, 6.5, 0), '#fff0d8', GLOW.lamp), part(turned([[0.15, 6.6], [0, 6.79]], 6).translate(0.9 * s, 0, 0), CAST, 0, 1));
  return mergeGeometries(g);
}

/** What stays in the pavement when a lamp is torn off: the footing, sheared bolts and the cable. */
export const footing = () => mergeGeometries([
  part(chamfered(0.62, 0.07, 0.62, 0.025, 0), '#a7a298'), ...bolts(0.2, 0.06), part(turned([[0.09, 0.06], [0.085, 0.15], [0.07, 0.13], [0.06, 0.07]], 8), '#4b5053', 0, 1),
  part(tube([[0, 0.05, 0], [0.03, 0.2, 0.02], [0.13, 0.22, 0.06], [0.19, 0.1, 0.09]], 0.014, 4, 2), '#b3392c'), part(tube([[0, 0.05, 0], [-0.04, 0.17, 0.03], [-0.1, 0.12, 0.1]], 0.014, 4, 2), '#2f5f9e'),
]);

function signalHead(x: number, y: number, z: number): THREE.BufferGeometry[] {
  const out = [part(chamfered(0.34, 1.0, 0.26, 0.03, y - 0.5).translate(x, 0, z), '#1a1b1c'), part(box(0.5, 1.16, 0.03, x, y, z + 0.1), '#111112')];
  [GLOW.red, GLOW.amber, GLOW.green].forEach((g, i) => {
    out.push(part(new THREE.CircleGeometry(0.115, 12).rotateY(Math.PI).translate(x, y + 0.31 - i * 0.31, z - 0.135), '#201c18', g));
    // A hood like a cut pipe over each lamp.
    out.push(part(new THREE.CylinderGeometry(0.13, 0.13, 0.19, 8, 1, true, Math.PI * 0.5, Math.PI).rotateX(-Math.PI / 2).rotateZ(-Math.PI / 2).translate(x, y + 0.31 - i * 0.31, z - 0.22), '#161718'));
  });
  return out;
}
/** Traffic signal at the right-hand kerb. Heads face local -z, towards arriving cars; the arm reaches over the road along +x. */
export function signalGeometry(american: boolean): THREE.BufferGeometry {
  if (american)
    return mergeGeometries([
      part(turned([[0.24, 0], [0.24, 0.05], [0.19, 0.08], [0.17, 0.3], [0.13, 0.38], [0.09, 6.2], [0, 6.28]], 9), '#b08a1c', 0, 0.4), ...bolts(0.21, 0.05), part(new THREE.CylinderGeometry(0.05, 0.07, 5.4, 7).rotateZ(Math.PI / 2).translate(2.7, 5.9, 0), '#b08a1c', 0, 0.4),
      part(tube([[0, 5.1, 0], [1.1, 5.86, 0]], 0.03, 5), '#b08a1c', 0, 0.4), ...signalHead(5.0, 5.3, 0), ...signalHead(2.6, 5.3, 0), ...signalHead(0.35, 3.0, 0),
    ]);
  return mergeGeometries([part(turned([[0.17, 0], [0.17, 0.04], [0.12, 0.07], [0.09, 0.3], [0.07, 3.4], [0, 3.46]], 9), '#3b4043', 0, 1), ...bolts(0.145, 0.04), part(box(0.2, 0.3, 0.12, 0, 1.1, -0.1), '#c9a92b'), part(box(0.05, 0.05, 0.16, 0, 3.2, -0.08), '#3b4043', 0, 1), part(box(0.05, 0.05, 0.16, 0, 2.55, -0.08), '#3b4043', 0, 1), ...signalHead(0, 2.9, -0.2)]);
}

/** One end of a bench, of cast iron: two curved legs, the arm and the back. */
const benchEnd = (x: number) => {
  const bar = (p: number[][], r: number | number[], steps = 3) => part(tube(p.map(([y, z]) => [x, y, z]), r, 5, steps), CAST, 0, 1);
  return [bar([[0.02, -0.25], [0.2, -0.2], [0.42, -0.22]], [0.032, 0.022, 0.028]), bar([[0.02, 0.3], [0.2, 0.2], [0.42, 0.2], [0.66, 0.27], [0.9, 0.33]], [0.032, 0.022, 0.026, 0.022, 0.018], 2),
    bar([[0.41, -0.24], [0.4, 0.22]], 0.024, 1), bar([[0.42, -0.22], [0.64, -0.24], [0.66, -0.12], [0.63, 0.25]], [0.02, 0.02, 0.024, 0.018]),
    part(box(0.09, 0.02, 0.12, x, 0.01, -0.25), CAST, 0, 1), part(box(0.09, 0.02, 0.12, x, 0.01, 0.3), CAST, 0, 1)];
};
const slat = (w = 1.7) => part(squared([[0, 0], [w / 2, 0], [w / 2, 0.033], [w / 2 - 0.009, 0.042], [0, 0.042]], 0.088 / w), WOOD);
/** Where the slats of a bench lie: height, depth and tilt. */
export const BENCH_SLATS = [[0.43, -0.2, 0], [0.43, -0.1, 0], [0.43, 0, 0], [0.43, 0.1, 0], [0.6, 0.235, -1.28], [0.72, 0.27, -1.28], [0.84, 0.305, -1.28]] as const;
/** Loose parts, with their middle at the origin. */
export const benchPiece = { slat: () => slat(1).translate(0, -0.021, 0), end: () => join(benchEnd(0)).translate(0, -0.45, 0) };

const plinth: Outline = [[0.72, 0], [0.72, 0.14], [0.69, 0.17], [0.6, 0.17], [0.6, 0.32], [0.57, 0.36], [0.5, 0.4], [0.47, 0.47], [0.45, 0.52], [0.43, 1.66], [0.47, 1.71], [0.5, 1.75], [0.55, 1.8], [0.55, 1.9], [0.5, 1.94], [0.4, 1.94], [0.4, 2.02], [0, 2.02]];

/** A bowl with a rounded lip on a stem; its water stands a little below the edge. */
const bowl = (r: number, y: number, h: number, seg: number): Outline => [[r * 0.2, y], [r * 0.55, y + h * 0.16], [r * 0.9, y + h * 0.6], [r, y + h * 0.92], [r * 1.02, y + h], [r * 0.97, y + h * 1.06], [r * 0.9, y + h], [r * 0.86, y + h * (seg > 12 ? 0.8 : 0.84)]];
/** Water that falls from the edge of a bowl, and bends outwards as it does. */
const curtain = (r: number, from: number, to: number, out: number, seg: number) => turned([[r + out, to], [r + out * 0.85, from + (to - from) * 0.6], [r + out * 0.5, from + (to - from) * 0.2], [r, from]], seg, true);
const WATER = '#9fc0c6';

function fountain(rough: boolean): THREE.BufferGeometry {
  const seg = rough ? 10 : 24;
  const g = [
    part(turned([[1.32, 0], [1.32, 0.09], [1.28, 0.12], [1.0, 0.12]], seg), GRANITE),
    part(turned([[0.96, 0.12], [0.96, 0.2], [0.9, 0.24], [0.88, 0.5], [0.93, 0.56], [1.0, 0.6], [1.0, 0.68], [0.96, 0.71], [0.84, 0.71], [0.82, 0.58]], seg), PALE),
    part(turned([[0.83, 0.6], [0, 0.61]], seg), WATER, GLOW.water),
    part(turned(rough ? [[0.26, 0.55], [0.12, 1.5]] : [[0.3, 0.55], [0.3, 0.68], [0.2, 0.74], [0.15, 0.84], [0.2, 1.02], [0.21, 1.12], [0.13, 1.3], [0.11, 1.4], [0.16, 1.44], [0.16, 1.5]], rough ? 6 : 14), PALE),
    part(turned(bowl(0.68, 1.48, 0.3, seg), seg), PALE), part(turned([[0.6, 1.73], [0, 1.74]], seg), WATER, GLOW.water),
    part(turned(rough ? [[0.1, 1.7], [0.07, 2.3]] : [[0.16, 1.72], [0.12, 1.8], [0.08, 1.9], [0.12, 2.02], [0.07, 2.18], [0.09, 2.26]], rough ? 6 : 12), PALE),
    part(turned(bowl(0.36, 2.24, 0.18, rough ? 8 : 16), rough ? 8 : 16), PALE), part(turned([[0.31, 2.39], [0, 2.4]], rough ? 8 : 16), WATER, GLOW.water),
    part(curtain(0.69, 1.78, 0.62, 0.09, seg), '#e8f3f5', GLOW.water), part(curtain(0.37, 2.42, 1.76, 0.1, rough ? 8 : 18), '#e8f3f5', GLOW.water),
  ];
  // The jet, and spray that falls back into the upper bowl.
  if (!rough) g.push(part(turned([[0.05, 2.4], [0.035, 2.8], [0.06, 3.02], [0.02, 3.1]], 8, true), '#f2f8f9', GLOW.water), part(turned([[0.26, 2.42], [0.2, 2.8], [0.08, 3.06]], 12, true), '#f2f8f9', GLOW.water), ...Array.from({ length: 12 }, (_, i) => part(new THREE.TorusGeometry(0.055, 0.016, 4, 7).rotateY(-i * 0.5236).translate(Math.cos(i * 0.5236) * 0.9, 0.4, Math.sin(i * 0.5236) * 0.9), GRANITE)));
  else g.push(part(turned([[0.2, 2.42], [0.06, 3.06]], 6, true), '#f2f8f9', GLOW.water));
  return mergeGeometries(g);
}

function statue(rough: boolean): THREE.BufferGeometry {
  const man = figure(rough).map((q) => part(q.scale(1.1, 1.1, 1.1).translate(0, 2.02, 0), BRONZE, GLOW.bronze));
  if (rough) return mergeGeometries([part(squared([[1.02, 0], [0.99, 0.13], [0.72, 0.13], [0.72, 0.17], [0.6, 0.34], [0.45, 0.5], [0.43, 1.7], [0.55, 1.82], [0.5, 1.94], [0.4, 2.02], [0, 2.02]]), GRANITE), ...man]);
  return mergeGeometries([
    part(squared([[1.02, 0], [1.02, 0.1], [0.99, 0.13], [0.7, 0.13]]), '#8b867d'), part(squared(plinth.map(([r, y]) => [r, Math.max(0.1, y)] as const)), GRANITE), ...man,
    // A bronze plate with a wreath over it, on the front.
    part(chamfered(0.5, 0.03, 0.3, 0.01).rotateX(Math.PI / 2).translate(0, 1.02, 0.445), BRONZE, GLOW.bronze), part(new THREE.TorusGeometry(0.13, 0.025, 5, 16).translate(0, 1.4, 0.445), BRONZE, GLOW.bronze),
  ]);
}

/** Things that stand about in a street. The `far` ones are the same with few faces. */
export const smallProps = {
  /** Folding bistro chair. */
  chair: () => mergeGeometries([part(box(0.42, 0.04, 0.4, 0, 0.45, 0), '#2f6b45'), part(box(0.42, 0.2, 0.03, 0, 0.8, -0.2), '#2f6b45'), ...[-0.19, 0.19].flatMap((x) => [part(tube([[x, 0, 0.2], [x, 0.45, -0.16], [x, 0.9, -0.21]], 0.014, 4), '#27583a', 0, 0.6), part(tube([[x, 0, -0.2], [x, 0.44, 0.18]], 0.014, 4), '#27583a', 0, 0.6)])]),
  fountain: () => fountain(false),
  fountainFar: () => fountain(true),
  /** A standing figure on a plinth. Deliberately nobody in particular. */
  statue: () => statue(false),
  statueFar: () => statue(true),
  /** Cast iron, on a flange that is bolted down. */
  bollard: () => mergeGeometries([part(turned([[0.15, 0], [0.15, 0.025], [0.11, 0.05], [0.095, 0.16], [0.075, 0.2], [0.068, 0.66], [0.085, 0.69], [0.085, 0.73], [0.06, 0.77], [0.085, 0.84], [0.08, 0.9], [0.04, 0.94], [0, 0.95]], 9), '#33383b', 0, 0.8), ...bolts(0.128, 0.025), part(cyl(0.074, 0.073, 0.09, 0, 0.54, 0, 9), '#e9e6da')]),
  bollardFar: () => mergeGeometries([part(turned([[0.14, 0], [0.09, 0.14], [0.07, 0.2], [0.075, 0.78], [0.085, 0.86], [0, 0.95]], 6), '#33383b', 0, 0.8), part(cyl(0.077, 0.076, 0.09, 0, 0.54, 0, 6), '#e9e6da')]),
  stoneBollardFar: () => part(turned([[0.18, 0], [0.15, 0.7], [0.145, 0.86], [0, 0.96]], 7), '#b3aea2'),
  /** Cast concrete with a chamfered head and a groove round its neck. */
  stoneBollard: () => mergeGeometries([part(turned([[0.19, 0], [0.19, 0.05], [0.165, 0.07], [0.15, 0.7], [0.13, 0.715], [0.13, 0.75], [0.148, 0.765], [0.145, 0.86], [0.1, 0.94], [0, 0.96]], 10), '#b3aea2'), part(cyl(0.133, 0.133, 0.03, 0, 0.717, 0, 10), '#d0a92f')]),
  bin: () => mergeGeometries([part(cyl(0.22, 0.22, 0.05, 0, 0, 0, 10), CAST, 0, 1), part(turned([[0.22, 0.05], [0.265, 0.8]], 10), '#1f2a25', 0, 0.3), ...Array.from({ length: 12 }, (_, i) => part(box(0.075, 0.74, 0.02, 0, 0.44, 0.262).rotateX(0.055).rotateY(i * 0.5236), '#2f4a3c')),
    part(turned([[0.28, 0.8], [0.31, 0.82], [0.31, 0.87], [0.24, 0.89], [0.2, 0.84]], 12), '#a9b0a8', 0, 1), part(turned([[0.3, 1.02], [0.26, 1.09], [0.1, 1.14], [0, 1.15]], 12), '#22332a'), ...[0, 2.094, 4.189].map((a) => part(box(0.03, 0.18, 0.02, 0, 0.95, 0.27).rotateY(a), CAST, 0, 1))]),
  binFar: () => mergeGeometries([part(cyl(0.24, 0.285, 0.82, 0, 0, 0, 8), '#2b4437'), part(cyl(0.31, 0.3, 0.07, 0, 0.82, 0, 8), '#a9b0a8', 0, 1), part(cyl(0.27, 0.27, 0.1, 0, 1.03, 0, 8), '#22332a')]),
  hydrantFar: () => mergeGeometries([part(turned([[0.17, 0], [0.12, 0.06], [0.14, 0.5]], 7), '#b3271e'), part(turned([[0.14, 0.52], [0.08, 0.67], [0, 0.755]], 7), '#c9c4b8', 0, 0.8), part(new THREE.CylinderGeometry(0.06, 0.06, 0.44, 5).rotateZ(Math.PI / 2).translate(0, 0.38, 0), '#c9c4b8', 0, 0.8)]),
  hydrant: () => mergeGeometries([part(turned([[0.19, 0], [0.19, 0.035], [0.13, 0.05], [0.115, 0.1], [0.115, 0.44], [0.15, 0.46], [0.15, 0.5], [0.13, 0.52]], 10), '#b3271e'), ...bolts(0.165, 0.035, 6), part(turned([[0.14, 0.52], [0.125, 0.6], [0.08, 0.67], [0.035, 0.69], [0.035, 0.75], [0, 0.755]], 10), '#c9c4b8', 0, 0.8),
    ...[1, -1].map((s) => part(new THREE.CylinderGeometry(0.062, 0.05, 0.12, 8).rotateZ((-Math.PI / 2) * s).translate(0.17 * s, 0.38, 0), '#c9c4b8', 0, 0.8)), part(new THREE.CylinderGeometry(0.085, 0.07, 0.13, 8).rotateX(Math.PI / 2).translate(0, 0.33, 0.17), '#c9c4b8', 0, 0.8), part(tube([[0.2, 0.34, 0], [0.19, 0.2, 0.08], [0.1, 0.24, 0.18]], 0.01, 4, 2), '#6f7476', 0, 1)]),
  bench: () => mergeGeometries([...benchEnd(0.72), ...benchEnd(-0.72), ...BENCH_SLATS.map(([y, z, a]) => slat().rotateX(a).translate(0, y, z))]),
  benchFar: () => mergeGeometries([part(box(1.7, 0.045, 0.39, 0, 0.43, -0.05), WOOD), part(new THREE.BoxGeometry(1.7, 0.33, 0.04).rotateX(0.29).translate(0, 0.72, 0.27), WOOD), ...[-0.72, 0.72].map((x) => part(box(0.045, 0.64, 0.5, x, 0.32, 0.01), CAST, 0, 1))]),
  /** Precast barrier with its sloping foot. */
  barrier: () => mergeGeometries([part(squared([[1.6, 0], [1.6, 0.08], [1.6, 0.1]], 0.194), '#aaa79f'), part(new THREE.ExtrudeGeometry(new THREE.Shape([[-0.31, 0.08], [0.31, 0.08], [0.16, 0.34], [0.1, 0.9], [0.08, 0.93], [-0.08, 0.93], [-0.1, 0.9], [-0.16, 0.34]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 3.2, bevelEnabled: false }).translate(0, 0, -1.6).rotateY(Math.PI / 2), '#c7c4bc'),
    ...[-1.2, -0.4, 0.4, 1.2].map((x) => part(box(0.38, 0.22, 0.262, x, 0.68, 0), '#d8571c')), ...[-1.3, 1.3].map((x) => part(box(0.18, 0.2, 0.1, x, 1.06, 0), '#ffab3d', GLOW.hazard)), ...[-1.3, 1.3].map((x) => part(box(0.14, 0.05, 0.14, x, 0.95, 0), '#2a2c2d'))]),
  railing: () => {
    const g = [part(chamfered(3.04, 0.2, 0.34, 0.03), '#a5a196'), part(tube([[-1.52, 1.04, 0], [1.52, 1.04, 0]], 0.035, 7), '#8f979b', 0, 1), part(box(3.04, 0.03, 0.03, 0, 0.9, 0), '#8f979b', 0, 1), part(box(3.04, 0.03, 0.03, 0, 0.3, 0), '#8f979b', 0, 1)];
    for (const x of [-1.5, 0]) g.push(part(box(0.06, 0.84, 0.06, x, 0.62, 0), '#8f979b', 0, 1), part(chamfered(0.17, 0.025, 0.17, 0.006, 0.2).translate(x, 0, 0), '#7c8488', 0, 1), ...[-0.055, 0.055].map((o) => part(cyl(0.013, 0.013, 0.03, x + o, 0.22, 0.05, 5), '#a9afb1', 0, 1)));
    // Flat bars need only the faces that can be seen.
    for (let i = 1; i < 20; i++) if (i !== 10) g.push(part(new THREE.PlaneGeometry(0.022, 0.6).translate(-1.5 + i * 0.15, 0.6, 0.009), '#8f979b', 0, 1), part(new THREE.PlaneGeometry(0.022, 0.6).rotateY(Math.PI).translate(-1.5 + i * 0.15, 0.6, -0.009), '#8f979b', 0, 1));
    return mergeGeometries(g);
  },
  railingFar: () => mergeGeometries([part(box(3.04, 0.2, 0.34, 0, 0.1, 0), '#a5a196'), part(box(3.04, 0.07, 0.07, 0, 1.04, 0), '#8f979b', 0, 1), part(box(3.04, 0.04, 0.04, 0, 0.62, 0), '#8f979b', 0, 1), ...[-1.5, 0].map((x) => part(box(0.07, 0.85, 0.07, x, 0.6, 0), '#8f979b', 0, 1))]),
  aircon: () => mergeGeometries([part(box(2.4, 1.3, 1.6, 0, 0.75, 0), '#a7aaab', 0, 0.3), part(cyl(0.55, 0.55, 0.12, -0.55, 1.4, 0, 12), '#3d4042'), part(cyl(0.55, 0.55, 0.12, 0.6, 1.4, 0, 12), '#3d4042'), part(box(0.5, 0.5, 3.0, 1.6, 0.35, 0.6), '#8f9293', 0, 0.3)]),
  tank: () => mergeGeometries([part(cyl(1.55, 1.5, 3.1, 0, 2.6, 0, 14), '#5d4433'), ...[3, 4.1, 5.2].map((y) => part(cyl(1.57, 1.57, 0.06, 0, y, 0, 14), '#33302c', 0, 1)), part(new THREE.ConeGeometry(1.75, 1.2, 14).translate(0, 6.3, 0), '#3f3730'), ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => part(box(0.16, 2.7, 0.16, x, 1.35, z), '#3a3632', 0, 0.4)), part(box(2.3, 0.14, 2.3, 0, 2.62, 0), '#4a3b2f'), ...[0, Math.PI / 2].map((a) => part(tube([[-1, 0.2, 1], [1, 2.5, 1]], 0.035, 4).rotateY(a), '#3a3632', 0, 0.4))]),
};
