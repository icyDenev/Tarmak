import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Placement } from '../engine/instancing';
import { makeRng } from '../util';
import { pointInArea, type CityMap } from './osmLoader';
import { box, cyl, part } from './propModels';
import { groundAt } from './terrain';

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
  const festival = map.buildings.find((b) => b.landmark === 'festival');
  if (festival) parts.push(...finsAndRoof(festival.rings[0], festival.y, festival.height));
  return { geometry: parts.length ? mergeGeometries(parts) : null, chairs };
}

const MARBLE = '#d9d3c4';
const SHADE = '#8f8a7e';

/** Three arches between paired columns above a wide flight of steps, facing Fifth Avenue. */
function libraryPortico(): THREE.BufferGeometry[] {
  const at = { x: -148.4, z: 331.6, yaw: Math.atan2(0.873, 0.488) };
  const out: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string) => out.push(part(g, color));
  // Local +z faces the avenue.
  for (let i = 0; i < 9; i++) add(box(30 - i * 0.5, 0.34, 9 - i * 0.75, 0, 0.17 + i * 0.3, 5.5 - i * 0.37), i % 2 ? '#cbc5b7' : MARBLE);
  const floor = 2.9;
  add(box(28, 13, 1, 0, floor + 6.5, 0.2), SHADE);
  for (const x of [-8.4, 0, 8.4]) {
    add(box(4.6, 8, 0.4, x, floor + 4, 0.85), '#3b3a38');
    add(new THREE.CylinderGeometry(2.3, 2.3, 0.4, 18, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, floor + 8, 0.85), '#3b3a38');
  }
  for (const x of [-12.6, -4.2, 4.2, 12.6])
    for (const s of [-0.95, 0.95]) {
      add(box(1.5, 1.2, 1.5, x + s, floor + 0.6, 3), MARBLE);
      add(cyl(0.6, 0.5, 9.4, x + s, floor + 1.2, 3, 12), '#e4dfd2');
      add(box(1.4, 1.1, 1.4, x + s, floor + 11.1, 3), MARBLE);
    }
  add(box(29, 1.5, 4, 0, floor + 12.4, 2), MARBLE);
  add(box(30, 0.5, 4.8, 0, floor + 13.4, 2.1), '#e4dfd2');
  add(box(27, 3.2, 3, 0, floor + 15.2, 1.6), MARBLE);
  add(box(28, 0.5, 3.6, 0, floor + 17, 1.6), '#e4dfd2');
  // Reclining lions on their plinths, in a few simple volumes.
  for (const s of [-1, 1]) {
    const x = s * 17.5;
    add(box(1.9, 1.7, 4.4, x, 0.85, 8), '#c9c2b2');
    add(box(1.05, 1.0, 3, x, 2.2, 7.6), '#ddd6c8');
    add(new THREE.SphereGeometry(0.62, 7, 5).scale(1, 1.15, 0.8).translate(x, 2.85, 9), '#c4bbaa');
    add(box(0.5, 0.5, 0.6, x, 2.8, 9.6), '#ddd6c8');
    for (const k of [-0.38, 0.38]) add(box(0.32, 0.3, 1.5, x + k, 1.85, 9.6), '#ddd6c8');
  }
  const y = groundAt(at.x + 0.873 * 8, at.z + 0.488 * 8);
  for (const g of out) g.rotateY(at.yaw).translate(at.x, y - 0.15, at.z);
  return out;
}

/** White concrete fins in front of the glass and a deep white roof edge. */
function finsAndRoof(ring: number[], y: number, height: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  let cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i += 2) {
    cx += (ring[i] * 2) / ring.length;
    cz += (ring[i + 1] * 2) / ring.length;
  }
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const [ax, az, bx, bz] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1.5) continue;
    const [ux, uz] = [(bx - ax) / len, (bz - az) / len];
    let [nx, nz] = [-uz, ux];
    if ((ax - cx) * nx + (az - cz) * nz < 0) [nx, nz] = [-nx, -nz];
    const yaw = Math.atan2(nx, nz);
    const mid = [(ax + bx) / 2, (az + bz) / 2];
    out.push(part(new THREE.BoxGeometry(len + 1.6, 1.5, 1.7).rotateY(yaw).translate(mid[0] + nx * 0.6, y + height - 0.2, mid[1] + nz * 0.6), '#e6e3dc'));
    const n = Math.max(1, Math.round(len / 4.2));
    for (let k = 0; k <= n; k++) {
      const d = (len * k) / n;
      out.push(part(new THREE.BoxGeometry(0.4, height - 4.3, 1.1).rotateY(yaw).translate(ax + ux * d + nx * 0.5, y + 4.2 + (height - 4.3) / 2, az + uz * d + nz * 0.5), '#efece5'));
    }
  }
  return out;
}
