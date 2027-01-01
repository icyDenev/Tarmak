import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Placement } from '../engine/instancing';
import { makeRng } from '../util';
import { pointInArea, type CityMap } from './osmLoader';
import { box, GLOW, part } from './propModels';
import { ball, chamfered, fluted, sculpted, squared, tube, turned } from './props/shapes';
import { landAt as groundAt } from './terrain';

/**
 * Finishing touches for a few well-known places, on top of what the map data gives. They are
 * original, simplified models: recognisable from the road, not copies of anyone's plans.
 */
export interface Landmarks {
  /** Fixed geometry in the prop material's format, in world coordinates. */
  geometry: THREE.BufferGeometry | null;
  chairs: Placement[];
}

/** The great lawn of Bryant Park, which the map leaves blank between its terraces. */
const LAWN = [-310, 206.5, -250, 241, -279, 295, -341, 260.5];

/** Fill gaps in the map data. Runs before anything is built. */
export function completeMap(map: CityMap) {
  if (map.parks.some((p) => p.landmark === 'bryant') && !map.parks.some((p) => p.rings[0] === LAWN)) map.parks.push({ rings: [LAWN] });
  // Walls end where a street passes through them.
  const { graph, details } = map;
  const clear = (x: number, z: number) => graph.clearance(x, z, 6) > 0.4;
  details.walls = details.walls.flatMap((w) => {
    const runs: number[][] = [];
    let run: number[] = [];
    for (let i = 0; i + 3 < w.pts.length; i += 2) {
      const [ax, az, bx, bz] = w.pts.slice(i, i + 4);
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 3));
      for (let k = 0; k < n; k++) {
        const p = (t: number) => [ax + ((bx - ax) * t) / n, az + ((bz - az) * t) / n];
        const [a, m, b] = [p(k), p(k + 0.5), p(k + 1)];
        if (clear(a[0], a[1]) && clear(m[0], m[1]) && clear(b[0], b[1])) {
          if (!run.length) run.push(...a);
          run.push(...b);
        } else if (run.length) {
          runs.push(run);
          run = [];
        }
      }
    }
    if (run.length) runs.push(run);
    return runs.map((pts) => ({ ...w, pts }));
  });
}

export function buildLandmarks(map: CityMap): Landmarks {
  const parts: THREE.BufferGeometry[] = [];
  const chairs: Placement[] = [];
  const bryant = map.parks.find((p) => p.landmark === 'bryant');
  if (bryant) {
    parts.push(...libraryPortico());
    // Loose green bistro chairs all over the gravel.
    const rng = makeRng(1911);
    const r = bryant.rings[0];
    const beds = map.parks.filter((p) => p !== bryant);
    for (let tries = 0; tries < 2600 && chairs.length < 420; tries++) {
      const k = Math.floor(rng() * (r.length / 2)) * 2;
      const [tx, tz] = [r[k] + (LAWN[0] + LAWN[4] - 2 * r[k]) * 0.5 * rng(), r[k + 1] + (LAWN[1] + LAWN[5] - 2 * r[k + 1]) * 0.5 * rng()];
      const x = tx + (rng() - 0.5) * 60, z = tz + (rng() - 0.5) * 60;
      if (!pointInArea(x, z, bryant) || beds.some((b) => pointInArea(x, z, b)) || map.buildings.some((b) => pointInArea(x, z, b)) || map.graph.clearance(x, z, 6) < 3) continue;
      chairs.push({ x, y: 0, z, yaw: rng() * 6.28, sx: 1, sy: 1 });
    }
  }
  return { geometry: parts.length ? mergeGeometries(parts) : null, chairs };
}

const MARBLE = '#d9d3c4';
const SHADE = '#8f8a7e';

/** Three arches between paired columns above a wide flight of steps, facing Fifth Avenue. */
function libraryPortico(): THREE.BufferGeometry[] {
  const at = { x: -148.4, z: 331.6, yaw: Math.atan2(0.873, 0.488) };
  const out: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, glow: number = GLOW.none) => out.push(part(g, color, glow));
  const slab = (w: number, h: number, d: number, x: number, y: number, z: number, color = MARBLE, cut = 0.05) => add(chamfered(w, h, d, cut).translate(x, y, z), color);
  // Local +z faces the avenue.
  for (let i = 0; i < 9; i++) slab(30 - i * 0.5, 0.36, 9 - i * 0.75, 0, i * 0.3 - 0.03, 5.5 - i * 0.37, i % 2 ? '#cbc5b7' : MARBLE, 0.03);
  const floor = 2.9;
  add(box(28, 13, 1, 0, floor + 6.5, 0.2), SHADE, GLOW.stone);
  for (const x of [-8.4, 0, 8.4]) {
    // Each doorway: the dark opening, its frame, a round arch in two steps and the keystone.
    add(box(4.6, 8, 0.4, x, floor + 4, 0.85), '#2b2a29');
    add(new THREE.CylinderGeometry(2.3, 2.3, 0.4, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, floor + 8, 0.85), '#2b2a29');
    for (const [r, t, z] of [[2.45, 0.2, 1.05], [2.8, 0.16, 0.95]]) add(new THREE.TorusGeometry(r, t, 6, 20, Math.PI).translate(x, floor + 8, z), MARBLE);
    for (const s of [-1, 1]) {
      slab(0.55, 7.7, 0.45, x + s * 2.6, floor, 1, MARBLE, 0.04);
      slab(0.85, 0.35, 0.65, x + s * 2.6, floor + 7.7, 1.02, '#e4dfd2');
    }
    add(squared([[0.24, 0], [0.42, 1.15], [0.34, 1.2], [0, 1.2]], 1.2).translate(x, floor + 10, 1.15), '#e4dfd2');
    // A bronze door with its panels, and the lamp above it.
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) add(chamfered(0.95, 0.06, 1.25, 0.03).rotateX(Math.PI / 2).translate(x + s * 0.68, floor + 0.95 + k * 1.5, 1.03), '#4c3c28', GLOW.bronze);
    add(turned([[0.05, 0], [0.3, 0.2], [0.3, 0.7], [0, 0.95]], 8).translate(x, floor + 7.2, 1.7), '#fff0d8', GLOW.lamp);
  }
  for (const x of [-12.6, -4.2, 4.2, 12.6])
    for (const s of [-0.95, 0.95]) {
      add(squared([[0.82, 0], [0.82, 0.16], [0.75, 0.24], [0.75, 0.95], [0.82, 1.05], [0.82, 1.2], [0, 1.2]]).translate(x + s, floor, 3), MARBLE);
      add(turned([[0.72, 0], [0.74, 0.1], [0.72, 0.2], [0.63, 0.24], [0.63, 0.3], [0.68, 0.38], [0.62, 0.46], [0.6, 0.55]], 18).translate(x + s, floor + 1.2, 3), MARBLE);
      add(fluted(0.59, 0.5, 8.55, floor + 1.75, 12).translate(x + s, 0, 3), '#e4dfd2');
      // Two rows of leaves and the corners that curl out under the slab.
      add(turned([[0.5, 0], [0.56, 0.05], [0.52, 0.1], [0.66, 0.45], [0.56, 0.47], [0.72, 0.85], [0.6, 0.9]], 10).translate(x + s, floor + 10.3, 3), '#e4dfd2');
      for (const [i, j] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) add(ball(0.15, x + s + i * 0.55, floor + 11.15, 3 + j * 0.55, 6, 5), MARBLE);
      slab(1.46, 0.24, 1.46, x + s, floor + 11.3, 3, MARBLE, 0.07);
    }
  // Beam, frieze, a row of dentils, the cornice, and the attic over it.
  add(squared([[14.5, 0], [14.5, 0.45], [14.56, 0.47], [14.56, 0.85], [14.66, 0.95], [14.6, 1], [14.6, 1.62]], 4 / 29).translate(0, floor + 11.54, 2), MARBLE);
  for (let i = -29; i <= 29; i++) add(box(0.26, 0.24, 0.3, i * 0.49, floor + 13.28, 4.08), '#e4dfd2');
  add(squared([[14.7, 0], [14.85, 0.25], [15.1, 0.34], [15.1, 0.55], [14.9, 0.68], [0, 0.72]], 4.8 / 30).translate(0, floor + 13.3, 2.1), '#e4dfd2');
  add(box(27, 3, 3, 0, floor + 15.4, 1.6), MARBLE, GLOW.stone);
  for (const x of [-12.6, -4.2, 4.2, 12.6]) slab(2.6, 2.3, 0.3, x, floor + 14.25, 3.15, '#e4dfd2', 0.08);
  add(squared([[13.6, 0], [13.9, 0.2], [14.05, 0.28], [14.05, 0.48], [0, 0.55]], 3.7 / 28).translate(0, floor + 16.75, 1.6), '#e4dfd2');
  for (const s of [-1, 1]) for (const g of lion()) out.push(g.translate(s * 17.5, 0, 8));
  const y = groundAt(at.x + 0.873 * 8, at.z + 0.488 * 8);
  for (const g of out) g.rotateY(at.yaw).translate(at.x, y - 0.15, at.z);
  return out;
}

/** A reclining stone lion on its plinth, looking along +z. */
function lion(): THREE.BufferGeometry[] {
  const PINK = '#d8cfbe', lying = (g: THREE.BufferGeometry, y: number, z: number) => g.rotateX(Math.PI / 2).translate(0, y, z);
  return [
    part(squared([[1.05, 0], [1.05, 0.2], [0.98, 0.3], [0.93, 1.4], [1.02, 1.5], [1.02, 1.66], [0.98, 1.7], [0, 1.7]], 2.25), '#c9c2b2'),
    // Body from the haunches to the chest; what was its height now points forwards.
    part(lying(sculpted([[-1.75, 0.05, 0.05, 0, 0.2], [-1.6, 0.4, 0.42, 0, 0.1], [-1.1, 0.52, 0.5, 0, 0.02], [-0.4, 0.43, 0.43, 0, 0], [0.3, 0.46, 0.5, 0, -0.08], [0.9, 0.5, 0.64, 0, -0.22], [1.15, 0.36, 0.5, 0, -0.34], [1.3, 0.05, 0.08, 0, -0.36]], 14), 2.18, 0), PINK),
    ...[-1, 1].flatMap((s) => [
      part(new THREE.SphereGeometry(0.42, 10, 7).scale(0.6, 0.95, 1.2).translate(s * 0.42, 2.08, -1.15), PINK), part(tube([[s * 0.5, 1.85, -1], [s * 0.56, 1.83, -0.45], [s * 0.54, 1.82, -0.15]], [0.17, 0.14, 0.15], 7, 2), PINK),
      part(tube([[s * 0.36, 2.15, 0.85], [s * 0.4, 1.86, 1.1], [s * 0.38, 1.83, 1.95]], [0.2, 0.15, 0.13], 8, 3), PINK), part(ball(0.17, s * 0.38, 1.84, 1.98, 8, 6), PINK), part(ball(0.085, s * 0.27, 3.34, 1.06, 6, 5), PINK),
    ]),
    // The mane in three rough collars, the face, the muzzle and the tail.
    part(new THREE.IcosahedronGeometry(0.6, 2).scale(0.98, 1.12, 0.78).translate(0, 2.86, 0.95), '#c8bda9'), part(new THREE.IcosahedronGeometry(0.47, 1).scale(1, 1.05, 0.8).translate(0, 2.45, 1.1), '#c3b8a4'), part(new THREE.IcosahedronGeometry(0.42, 1).scale(1.1, 0.8, 0.9).translate(0, 3.14, 0.9), '#cdc2ae'),
    part(ball(0.34, 0, 2.98, 1.3, 12, 8), PINK), part(chamfered(0.34, 0.28, 0.34, 0.08).translate(0, 2.74, 1.6), PINK), part(box(0.13, 0.07, 0.05, 0, 3, 1.78), '#8f8677'), part(tube([[0, 2.1, -1.7], [0.5, 1.83, -1.6], [0.78, 1.8, -0.9], [0.72, 1.8, -0.3]], [0.07, 0.06, 0.05, 0.08], 6, 3), PINK),
  ];
}
