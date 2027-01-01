import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Placement } from '../../engine/instancing';
import { box, cyl, GLOW, part } from '../propModels';
import { FLOOR } from './modules';

/** Things fixed to walls or put out on the pavement. Local +z points away from the wall; x is centred. */
export type FixtureKind = 'balconyIron' | 'balconySolid' | 'balconyBars' | 'balconyGlass' | 'balconyClosed' | 'cooler' | 'canopy' | 'fireEscape' | 'marquise' | 'awning' | 'cross' | 'spectacles';
export type PavementKind = 'terrace' | 'crates' | 'buckets' | 'aboard';
export type Fixtures = Record<FixtureKind | PavementKind, Placement[]>;

export const emptyFixtures = (): Fixtures => ({
  balconyIron: [], balconySolid: [], balconyBars: [], balconyGlass: [], balconyClosed: [], cooler: [], canopy: [], fireEscape: [], marquise: [], awning: [], cross: [], spectacles: [],
  terrace: [], crates: [], buckets: [], aboard: [],
});

const SLAB = '#c9c4b8';
const rail = (w: number, d: number, h: number, gap: number, color: string, t = 0.018) => {
  const out: THREE.BufferGeometry[] = [];
  const n = Math.round(w / gap), m = Math.round(d / gap);
  // Flat bars need only the faces that can be seen.
  const bar = (x: number, z: number) => out.push(part(new THREE.PlaneGeometry(t * 1.5, h).translate(x, h / 2, z), color, 0, 0.7), part(new THREE.PlaneGeometry(t * 1.5, h).rotateY(Math.PI / 2).translate(x, h / 2, z), color, 0, 0.7));
  for (let i = 0; i <= n; i++) bar(-w / 2 + (w * i) / n, d);
  for (const s of [-1, 1]) for (let i = 1; i < m; i++) bar((s * w) / 2, (d * i) / m);
  out.push(part(box(w + 0.05, 0.05, 0.05, 0, h, d), color, 0, 0.7));
  for (const s of [-1, 1]) out.push(part(box(0.05, 0.05, d, (s * w) / 2, h, d / 2), color, 0, 0.7));
  return out;
};
/** A scrolled stone bracket under a balcony, its back against the wall. */
const bracket = (out: number, down: number) => {
  const s = new THREE.Shape().moveTo(0, 0).lineTo(out, 0).lineTo(out, -0.09).quadraticCurveTo(out * 0.45, -0.1, out * 0.36, -down * 0.55).quadraticCurveTo(out * 0.3, -down, 0, -down);
  return new THREE.ExtrudeGeometry(s, { depth: 0.13, bevelEnabled: false, curveSegments: 3 }).rotateY(-Math.PI / 2).translate(0.065, 0, 0);
};
const slab = (w: number, d: number) => part(box(w + 0.1, 0.16, d + 0.05, 0, -0.08, d / 2), SLAB);

export const fixtureGeometry: Record<FixtureKind | PavementKind, () => THREE.BufferGeometry> = {
  balconyIron: () => mergeGeometries([slab(2.1, 0.75), ...rail(2.1, 0.75, 0.95, 0.12, '#25282a'), ...[-0.85, 0.85].map((x) => part(bracket(0.6, 0.42).translate(x, -0.16, 0), SLAB))]),
  balconySolid: () => mergeGeometries([slab(2.9, 1.05), part(box(3, 0.95, 0.12, 0, 0.47, 1.02), '#ffffff'), ...[-1, 1].map((s) => part(box(0.12, 0.95, 1, s * 1.44, 0.47, 0.5), '#ffffff')), part(box(3.06, 0.05, 0.18, 0, 0.97, 1.02), SLAB)]),
  balconyBars: () => mergeGeometries([slab(2.9, 1.05), ...rail(2.9, 1.05, 0.98, 0.14, '#707b7f'), part(box(1.9, 0.02, 0.02, 0, 0.8, 0.9), '#d9d9d6'),
    ...[[-0.7, '#c9d3dc'], [-0.25, '#8a3f3a'], [0.2, '#e7e4da'], [0.62, '#4a6079']].map(([x, c]) => part(new THREE.BoxGeometry(0.34, 0.5, 0.01).translate(x as number, 0.55, 0.9), c as string))]),
  balconyGlass: () => mergeGeometries([slab(2.8, 1.1), part(box(2.8, 0.85, 0.025, 0, 0.5, 1.08), '#7f9196', 0, 2), ...[-1, 1].map((s) => part(box(0.025, 0.85, 1.05, s * 1.4, 0.5, 0.54), '#7f9196', 0, 2)), part(box(2.86, 0.04, 0.06, 0, 0.98, 1.08), '#c2c6c8', 0, 1), ...[-1.4, -0.47, 0.47, 1.4].map((x) => part(box(0.04, 1, 0.04, x, 0.48, 1.1), '#c2c6c8', 0, 1))]),
  balconyClosed: () => {
    const g = [slab(2.9, 1.05), part(box(3, 0.95, 1.05, 0, 0.47, 0.52), '#ffffff'), part(box(2.94, 1.72, 1, 0, 1.8, 0.5), '#20292f', 0, 2), part(box(3.04, 0.1, 1.1, 0, 2.7, 0.54), '#dfe1df'), part(box(3.02, 0.06, 1.08, 0, 0.96, 0.53), '#eceeee')];
    for (const x of [-1.47, -0.74, 0, 0.74, 1.47]) g.push(part(box(0.07, 1.7, 0.05, x, 1.8, 1.02), '#eceeee'));
    for (const s of [-1, 1]) g.push(part(box(0.05, 1.7, 0.07, s * 1.49, 1.8, 0.5), '#eceeee'));
    g.push(part(box(2.94, 0.05, 0.04, 0, 2.22, 1.02), '#eceeee'));
    return mergeGeometries(g);
  },
  cooler: () => mergeGeometries([part(box(0.82, 0.56, 0.3, 0, 0, 0.24), '#dcddd8'), part(new THREE.CircleGeometry(0.21, 14).translate(-0.12, 0, 0.395), '#6c7072'), part(new THREE.CircleGeometry(0.06, 8).translate(-0.12, 0, 0.4), '#c9cbc7'), part(box(0.04, 0.05, 0.42, -0.3, -0.3, 0.2), '#7b8082'), part(box(0.04, 0.05, 0.42, 0.3, -0.3, 0.2), '#7b8082'), part(box(0.035, 1.1, 0.035, 0.46, -0.6, 0.03), '#d3d1c8')]),
  canopy: () => mergeGeometries([part(box(2.6, 0.14, 1.15, 0, 2.95, 0.56), '#b9b4a8'), part(box(2.62, 0.03, 1.17, 0, 3.03, 0.56), '#4d4f50'), part(box(2.2, 0.13, 0.95, 0, 0.065, 0.47), '#9a958a'), part(box(0.24, 0.07, 0.24, 0, 2.85, 0.5), '#fff2dc', GLOW.lamp)]),
  // One storey: a platform of flat bars in front of the windows, and a steep ladder up to the next.
  fireEscape: () => {
    const IRON = '#1d1f20', g = [...rail(3.3, 0.95, 0.95, 0.3, IRON), part(box(3.3, 0.06, 0.05, 0, 0.48, 0.95), IRON)];
    for (let z = 0.08; z < 0.95; z += 0.13) g.push(part(box(3.3, 0.03, 0.05, 0, 0, z), IRON));
    for (const x of [-1.5, 1.5]) g.push(part(new THREE.BoxGeometry(0.05, 0.05, 1.2).rotateX(0.65).translate(x, -0.38, 0.5), IRON));
    const slope = Math.atan2(FLOOR, 2.1), long = Math.hypot(FLOOR, 2.1);
    for (const z of [0.42, 0.86]) g.push(part(new THREE.BoxGeometry(long, 0.1, 0.035).rotateZ(slope).translate(0, FLOOR / 2, z), IRON));
    for (let i = 1; i < 11; i++) g.push(part(box(0.2, 0.025, 0.44, -1.05 + (i * 2.1) / 11, (i * FLOOR) / 11, 0.64), IRON));
    return mergeGeometries(g);
  },
  // The cloth roof from a grand door to the kerb. White cloth, which takes a colour.
  marquise: () => {
    const g = [part(new THREE.CylinderGeometry(1.05, 1.05, 3.4, 12, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).scale(1, 0.42, 1).translate(0, 2.65, 1.75), '#ffffff')];
    for (const s of [-1, 1]) g.push(part(box(0.03, 0.34, 3.4, s * 1.05, 2.5, 1.75), '#f2f2f2'), part(cyl(0.03, 0.03, 2.6, s * 0.98, 0, 3.38, 8), '#b08d4a', 0, 1));
    g.push(part(box(2.1, 0.34, 0.03, 0, 2.5, 3.45), '#f2f2f2'), part(box(1.6, 0.03, 3.4, 0, 0.05, 1.75), '#5c1f22'), part(box(0.3, 0.06, 0.3, 0, 2.95, 1.6), '#fff2dc', GLOW.lamp));
    return mergeGeometries(g);
  },
  // One metre wide: stretched to the shop. White, so that it takes the shop's colour.
  awning: () => mergeGeometries([part(new THREE.PlaneGeometry(1, 1.42).rotateX(-1.02).translate(0, 2.78, 0.62), '#ffffff'), part(new THREE.PlaneGeometry(1, 1.42).rotateX(-1.02 + Math.PI).translate(0, 2.77, 0.62), '#b5b5b5'), part(box(1, 0.2, 0.015, 0, 2.31, 1.24), '#f1f1f1'), ...[-0.5, 0.5].map((x) => part(box(0.012, 0.03, 1.2, x, 2.42, 0.62), '#9a9d9f', 0, 1))]),
  cross: () => mergeGeometries([part(box(0.05, 0.05, 0.3, 0, 0, 0.15), '#54595c'), part(box(0.16, 0.78, 0.28, 0, 0, 0.62), '#18b45c', GLOW.neon), part(box(0.16, 0.28, 0.78, 0, 0, 0.62), '#18b45c', GLOW.neon)]),
  spectacles: () => mergeGeometries([part(box(0.04, 0.04, 0.28, 0, 0.1, 0.14), '#54595c'), ...[0.48, 1.02].flatMap((z) => [part(new THREE.TorusGeometry(0.22, 0.035, 6, 16).rotateY(Math.PI / 2).translate(0, 0, z), '#17191b'), part(new THREE.CircleGeometry(0.21, 14).rotateY(Math.PI / 2).translate(0.01, 0, z), '#5f8fa6', GLOW.neon), part(new THREE.CircleGeometry(0.21, 14).rotateY(-Math.PI / 2).translate(-0.01, 0, z), '#5f8fa6', GLOW.neon)]), part(box(0.04, 0.05, 0.12, 0, 0.05, 0.75), '#17191b')]),
  terrace: () => {
    const g = [part(cyl(0.02, 0.02, 0.72, 0, 0, 0, 6), '#2c2f31', 0, 1), part(cyl(0.22, 0.22, 0.03, 0, 0, 0, 10), '#2c2f31', 0, 1), part(cyl(0.38, 0.38, 0.03, 0, 0.72, 0, 14), '#8b6240'), part(cyl(0.035, 0.03, 0.09, 0.12, 0.75, 0.05, 7), '#f2efe8'), part(cyl(0.035, 0.03, 0.09, -0.12, 0.75, -0.08, 7), '#f2efe8')];
    for (const s of [-1, 1]) {
      g.push(part(box(0.42, 0.04, 0.42, s * 0.72, 0.45, 0), '#a98458'), part(box(0.04, 0.42, 0.42, s * 0.92, 0.72, 0), '#a98458'));
      for (const [a, b] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) g.push(part(box(0.025, 0.45, 0.025, s * 0.72 + a, 0.22, b), '#2c2f31', 0, 1));
    }
    return mergeGeometries(g);
  },
  crates: () => {
    const g: THREE.BufferGeometry[] = [];
    [['#c9402f', -0.7], ['#e58f2d', -0.1], ['#6f9a3e', 0.5]].forEach(([c, x]) => {
      g.push(part(new THREE.BoxGeometry(0.55, 0.3, 0.42).rotateX(0.35).translate(x as number, 0.62, 0), '#a27a4c'), part(box(0.5, 0.5, 0.36, x as number, 0.25, -0.05), '#7f6242'));
      for (let i = 0; i < 9; i++) g.push(part(new THREE.IcosahedronGeometry(0.075, 0).translate((x as number) - 0.17 + (i % 3) * 0.17, 0.8 - Math.floor(i / 3) * 0.05, -0.13 + Math.floor(i / 3) * 0.13), c as string));
    });
    return mergeGeometries(g);
  },
  buckets: () => {
    const g: THREE.BufferGeometry[] = [];
    ['#d13b52', '#f0c23c', '#f4eef0', '#c96fae'].forEach((c, i) => {
      const x = -0.75 + i * 0.5, z = (i % 2) * 0.28;
      g.push(part(cyl(0.12, 0.16, 0.36, x, 0, z, 9), '#7f888b', 0, 0.6), part(new THREE.IcosahedronGeometry(0.2, 0).translate(x, 0.5, z), '#3d6b35'));
      for (let k = 0; k < 8; k++) g.push(part(new THREE.IcosahedronGeometry(0.06, 0).translate(x + Math.cos(k * 2.4) * 0.14, 0.64 + (k % 3) * 0.05, z + Math.sin(k * 2.4) * 0.14), c));
    });
    return mergeGeometries(g);
  },
  aboard: () => mergeGeometries([-1, 1].flatMap((s) => [part(new THREE.BoxGeometry(0.55, 0.95, 0.03).rotateX(-0.2 * s).translate(0, 0.47, 0.1 * s), '#5c3c26'), part(new THREE.BoxGeometry(0.46, 0.8, 0.032).rotateX(-0.2 * s).translate(0, 0.49, 0.103 * s), '#23282a'), ...[0.7, 0.56, 0.42].map((y, i) => part(new THREE.BoxGeometry(0.34 - i * 0.05, 0.035, 0.034).rotateX(-0.2 * s).translate(0, y, (0.104 + (0.49 - y) * 0.2) * s), i ? '#d9d4c4' : '#e6b65c'))])),
};

/** How far away each kind is still drawn, and at most how many. */
export const FIXTURE_REACH: Record<FixtureKind | PavementKind, [number, number]> = {
  balconyIron: [150, 420], balconySolid: [200, 700], balconyBars: [170, 500], balconyGlass: [170, 500], balconyClosed: [230, 800], cooler: [110, 420], canopy: [150, 160], fireEscape: [190, 420], marquise: [170, 40], awning: [170, 220], cross: [200, 40], spectacles: [160, 40],
  terrace: [80, 90], crates: [80, 40], buckets: [80, 40], aboard: [80, 60],
};
export const ON_PAVEMENT: ReadonlySet<string> = new Set<PavementKind>(['terrace', 'crates', 'buckets', 'aboard']);
