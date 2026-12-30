import * as THREE from 'three';
import type { Scenery } from './osmLoader';
import { box, cyl, part } from './propModels';
import type { GraphEdge } from './roadGraph';
import type { Board } from './shops';
import { landAt } from './terrain';

/** A bar between two points. */
function bar(a: [number, number, number], b: [number, number, number], w: number, color: string) {
  const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const d = q.clone().sub(p), l = d.length();
  return part(new THREE.BoxGeometry(w, l, w).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), color, 0, 0.6);
}

/** Lattice mast of a power line, water tower, factory chimney, lighthouse or harbour crane. */
export function mastParts(m: Scenery['masts'][number]): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const STEEL = '#8b9194';
  if (m.kind === 'pylon') {
    const h = m.height ?? 28;
    const at = (t: number, s: number[]): [number, number, number] => {
      const w = 2.2 - 1.75 * Math.min(1, t * 1.15);
      return [s[0] * w, h * t, s[1] * w];
    };
    const legs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    legs.forEach((l, i) => {
      out.push(bar(at(0, l), at(0.87, l), 0.17, STEEL), bar(at(0.87, l), [0, h, 0], 0.12, STEEL));
      const next = legs[(i + 1) % 4];
      for (let k = 0; k < 6; k++) out.push(bar(at(k * 0.145, k % 2 ? l : next), at((k + 1) * 0.145, k % 2 ? next : l), 0.08, STEEL));
    });
    for (const [t, w] of [[0.68, 5.2], [0.8, 6.4], [0.92, 4.4]]) {
      out.push(bar([-w, h * t, 0], [w, h * t, 0], 0.16, STEEL), bar([-w, h * t, 0], [0, h * t + 1.5, 0], 0.09, STEEL), bar([w, h * t, 0], [0, h * t + 1.5, 0], 0.09, STEEL));
      for (const x of [-w, w]) out.push(part(cyl(0.09, 0.09, 1.3, x, h * t - 1.35, 0, 5), '#4e3a30'));
    }
  } else if (m.kind === 'water') {
    const h = m.height ?? 26;
    out.push(part(cyl(2.4, 1.9, h * 0.72, 0, 0, 0, 14), '#c4beb0'), part(cyl(1.9, 5.2, h * 0.12, 0, h * 0.72, 0, 18), '#b6b0a2'), part(cyl(5.2, 5.2, h * 0.13, 0, h * 0.84, 0, 18), '#cfc9bb'), part(new THREE.ConeGeometry(5.5, h * 0.05, 18).translate(0, h * 0.995, 0), '#8d7f72'));
  } else if (m.kind === 'chimney') {
    const h = m.height ?? 45;
    const bands = 8;
    for (let i = 0; i < bands; i++) {
      const r = (t: number) => 2.1 - 0.95 * t;
      out.push(part(cyl(r(i / bands), r((i + 1) / bands), h / bands, 0, (i * h) / bands, 0, 14), i < bands - 4 ? '#b9b2a6' : i % 2 ? '#b5382c' : '#e4dfd5'));
    }
  } else if (m.kind === 'light') {
    const h = m.height ?? 14;
    out.push(part(cyl(1.7, 1.1, h * 0.8, 0, 0, 0, 14), '#eceae2'), part(cyl(1.6, 1.6, 0.25, 0, h * 0.8, 0, 14), '#b5382c'), part(cyl(0.8, 0.8, h * 0.13, 0, h * 0.82, 0, 10), '#d9e3e4'), part(new THREE.ConeGeometry(1.05, h * 0.07, 12).translate(0, h * 0.985, 0), '#b5382c'));
  } else {
    const h = m.height ?? 34, BLUE = '#2f5f97', YELLOW = '#d9a22b';
    for (const [x, z] of [[4, 4], [4, -4], [-4, 4], [-4, -4]]) out.push(bar([x, 0, z], [x * 0.45, h * 0.5, z * 0.45], 0.6, BLUE));
    out.push(part(box(8.6, 0.7, 0.7, 0, 3.4, 4), BLUE), part(box(8.6, 0.7, 0.7, 0, 3.4, -4), BLUE), part(box(5, 3.6, 7, -1, h * 0.5 + 1.8, 0), YELLOW), part(box(1.8, 2, 2, 2.6, h * 0.5 + 1.2, 2.4), '#2b3338', 0, 1));
    out.push(bar([1.5, h * 0.5 + 3, 0], [20, h, 0], 0.8, YELLOW), bar([-1, h * 0.5 + 3.4, 0], [-1, h * 0.86, 0], 0.7, YELLOW), bar([-1, h * 0.86, 0], [20, h, 0], 0.18, STEEL), bar([20, h, 0], [20, h * 0.42, 0], 0.1, '#2b3338'));
  }
  const y = landAt(m.x, m.z), yaw = ((m.x * 0.37 + m.z * 0.11) % 3.14) + 0.4;
  for (const g of out) g.rotateY(yaw).translate(m.x, y, m.z);
  return out;
}

/** A green sign on a gantry over a motorway, facing the cars that come towards it. */
export function boardFrame(b: Scenery['boards'][number], e: GraphEdge, aspect: (name: string) => number): { parts: THREE.BufferGeometry[]; board: Board; feet: [number, number][] } {
  const [s, c] = [Math.sin(b.yaw), Math.cos(b.yaw)];
  const y = landAt(b.x, b.z);
  const half = e.road.width / 2 + 1.7;
  const feet: [number, number][] = [-1, 1].map((k) => [b.x - c * half * k, b.z + s * half * k]);
  const GREY = '#8f979b', parts: THREE.BufferGeometry[] = [];
  for (const [x, z] of feet) parts.push(bar([x, landAt(x, z) - 0.3, z], [x, y + 7.6, z], 0.28, GREY));
  for (const h of [6, 7.5]) parts.push(bar([feet[0][0], y + h, feet[0][1]], [feet[1][0], y + h, feet[1][1]], 0.2, GREY));
  const wide = Math.min(half * 1.7, 1.5 * aspect(b.text)), height = wide / aspect(b.text);
  const panel = part(new THREE.BoxGeometry(wide + 0.5, 2.5, 0.12), '#1c6b3c').rotateY(b.yaw + Math.PI).translate(b.x - s * 0.2, y + 6.75, b.z - c * 0.2);
  parts.push(panel, part(new THREE.BoxGeometry(wide + 0.7, 2.7, 0.08), '#e9ebe6').rotateY(b.yaw + Math.PI).translate(b.x - s * 0.16, y + 6.75, b.z - c * 0.16));
  return { parts, feet, board: { x: b.x - s * 0.28, y: y + 6.75, z: b.z - c * 0.28, yaw: b.yaw + Math.PI, width: wide, height, shop: { x: b.x, z: b.z, name: b.text, back: '#1c6b3c', letters: '#f4f6f0', trade: 'other' } } };
}
