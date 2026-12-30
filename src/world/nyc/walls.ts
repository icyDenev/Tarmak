import * as THREE from 'three';
import type { CityMap } from '../osmLoader';
import { part } from '../propModels';

/** Manhattan's grid is turned: unit vectors across town (eastwards) and up town. */
export const EAST: [number, number] = [0.875, 0.484];
export const UPTOWN: [number, number] = [0.484, -0.875];

/** Collects fixed geometry in the prop material's format. */
export class Parts {
  readonly list: THREE.BufferGeometry[] = [];
  /** A place to build at: local +z points along (dx, dz), and +x to the right of whoever looks at the front. `plain` is the glow of parts that name none. */
  frame(x: number, y: number, z: number, dx: number, dz: number, plain = 0) {
    const yaw = Math.atan2(dx, dz);
    return (g: THREE.BufferGeometry, color: string, glow = 0, metal = 0) => {
      this.list.push(part(g, color, glow || (metal ? 0 : plain), metal).rotateY(yaw).translate(x, y, z));
    };
  }
}

export interface Wall {
  /** Middle of the wall, unit vector along it, and the one pointing away from the building. */
  x: number; z: number; ux: number; uz: number; nx: number; nz: number;
  len: number;
  /** Ground floor and top. */
  y: number; top: number;
}

/** The street wall closest to a point, or null when none is within `reach` metres. */
export function wallAt(map: Pick<CityMap, 'buildings'>, x: number, z: number, shortest = 3, reach = 9): Wall | null {
  let best: Wall | null = null, close = reach;
  for (const b of map.buildings) {
    if (b.base > 1) continue;
    const r = b.rings[0];
    if (Math.abs(r[0] - x) > 260 || Math.abs(r[1] - z) > 260) continue;
    let area = 0;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      area += r[i] * r[j + 1] - r[j] * r[i + 1];
    }
    const s = Math.sign(area);
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      const [dx, dz] = [r[j] - r[i], r[j + 1] - r[i + 1]];
      const len = Math.hypot(dx, dz);
      if (len < shortest) continue;
      const t = Math.min(1, Math.max(0, ((x - r[i]) * dx + (z - r[i + 1]) * dz) / (len * len)));
      const d = Math.hypot(x - r[i] - dx * t, z - r[i + 1] - dz * t);
      // Of walls in one plane, the tallest counts.
      if (d > close + 0.3 || (best && d > close - 0.3 && b.y + b.height <= best.top)) continue;
      close = Math.min(d, close);
      best = { x: (r[i] + r[j]) / 2, z: (r[i + 1] + r[j + 1]) / 2, ux: dx / len, uz: dz / len, nx: (dz / len) * s, nz: (-dx / len) * s, len, y: b.y, top: b.y + b.height };
    }
  }
  return best;
}
