import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarBody } from '../config';
import type { StreetModel } from './carFormat';

/** Surfaces a car is made of. The numbers are stored per vertex for traffic cars. */
export const SURF = { paint: 0, trim: 1, glass: 2, head: 3, tail: 4, red: 5, blue: 6, metal: 7, tyre: 8, signal: 9, white: 10, paint2: 11, dark: 12, cabin: 13, accent: 14, mirror: 15, rim: 16, disc: 17, caliper: 18, carbon: 19 } as const;
type Surf = keyof typeof SURF;

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

const FLEET_COLORS: Record<Surf, string> = {
  paint: '#ffffff', trim: '#0d0e10', glass: '#07090c', head: '#e9edf2', tail: '#5a0709', red: '#c01010', blue: '#1030c0', metal: '#6f7478', tyre: '#101011', signal: '#a55a10', white: '#e8e8e6',
  paint2: '#2a2c2f', dark: '#08090a', cabin: '#141517', accent: '#501010', mirror: '#c8ccd0', rim: '#6f7478', disc: '#77797b', caliper: '#a01016', carbon: '#141518',
};

/**
 * One merged geometry for an instanced car. `aSurf` holds the surface code, and for wheels the
 * position of the axle so the shader can spin them.
 */
export function fleetGeometry(body: CarBody, police: boolean, taxi: boolean, model: StreetModel): THREE.BufferGeometry {
  const extras: [THREE.BufferGeometry, Surf][] = [];
  const z = body.roof;
  if (police) {
    const y = body.height + 0.02;
    const nose = body.length / 2;
    extras.push([box(1.12, 0.05, 0.3, 0, y, z), 'trim'], [box(0.5, 0.1, 0.24, 0.29, y + 0.07, z), 'red'], [box(0.5, 0.1, 0.24, -0.29, y + 0.07, z), 'blue'], [box(0.07, 0.09, 0.22, 0, y + 0.07, z), 'white']);
    // Push bar.
    for (const [w, h, d, x, py, pz] of [[1.0, 0.07, 0.08, 0, 0.42, 0.12], [1.0, 0.07, 0.08, 0, 0.62, 0.1], [0.07, 0.36, 0.12, 0.42, 0.5, 0.08], [0.07, 0.36, 0.12, -0.42, 0.5, 0.08]]) extras.push([box(w, h, d, x, py, nose + pz), 'trim']);
  }
  if (taxi) extras.push([box(0.62, 0.17, 0.2, 0, body.height + 0.09, z), 'white']);
  const out: THREE.BufferGeometry[] = [];
  const tag = (g: THREE.BufferGeometry, surf: Surf, hub?: THREE.Vector3) => {
    const n = g.getAttribute('position').count;
    const c = new THREE.Color(FLEET_COLORS[surf]);
    const col = new Float32Array(n * 3);
    const code = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3);
      code.set([SURF[surf] + (hub ? 100 : 0), hub?.y ?? 0, hub?.z ?? 0], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(code, 3));
    out.push(g);
  };
  for (const [g, surf] of extras) {
    const n = g.toNonIndexed();
    n.deleteAttribute('uv');
    tag(n, surf);
  }
  for (const [g, surf] of bySurface(model.body)) tag(g, surf);
  const wheel = bySurface(model.wheel);
  model.hubs.forEach((h, i) => {
    for (const [g, surf] of wheel) {
      const c = g.clone();
      if (i % 2) c.rotateY(Math.PI);
      tag(c.translate(h.x, h.y, h.z), surf, h);
    }
  });
  return mergeVertices(mergeGeometries(out), 1e-4);
}

/** Split a modelled car into one plain triangle soup per surface. */
function bySurface(src: THREE.BufferGeometry): [THREE.BufferGeometry, Surf][] {
  const flat = src.toNonIndexed();
  const pos = flat.getAttribute('position').array, nor = flat.getAttribute('normal').array, info = flat.getAttribute('aInfo').array;
  const names = Object.keys(SURF) as Surf[];
  const at = new Map<number, { p: number[]; n: number[] }>();
  for (let t = 0; t < pos.length / 9; t++) {
    const code = info[t * 12];
    let g = at.get(code);
    if (!g) at.set(code, (g = { p: [], n: [] }));
    for (let k = 0; k < 9; k++) {
      g.p.push(pos[t * 9 + k]);
      g.n.push(nor[t * 9 + k]);
    }
  }
  return [...at].map(([code, { p, n }]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return [g, names.find((k) => SURF[k] === code)!];
  });
}
