import type { Area, CityMap } from './osmLoader';
import { PAVED, sidewalkWidth } from './ground';

/** What the wheels stand on before any weather is added. */
export type Surface = 'paved' | 'grass' | 'sand';
const KINDS: Surface[] = ['paved', 'grass', 'sand'];
/** Anything that knows what the wheels stand on. */
export interface Footings {
  at(x: number, z: number): Surface;
}

/** Calls `fn` for every point of a grid that lies inside rings. Points are `step` apart, the first one at (x0, z0). */
export function paint(rings: number[][], x0: number, z0: number, step: number, n: number, rows: number, fn: (index: number) => void) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < rings[0].length; i += 2) {
    lo = Math.min(lo, rings[0][i]);
    hi = Math.max(hi, rings[0][i]);
  }
  const xs: number[] = [];
  for (let j = Math.max(0, Math.ceil((lo - z0) / step)); j <= Math.min(rows - 1, Math.floor((hi - z0) / step)); j++) {
    const z = z0 + j * step;
    xs.length = 0;
    for (const r of rings)
      for (let i = 0, k = r.length - 2; i < r.length; k = i, i += 2)
        if (r[i + 1] > z !== r[k + 1] > z) xs.push(r[i] + ((z - r[i + 1]) * (r[k] - r[i])) / (r[k + 1] - r[i + 1]));
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2)
      for (let i = Math.max(0, Math.ceil((xs[q] - x0) / step)); i <= Math.min(n - 1, Math.floor((xs[q + 1] - x0) / step)); i++) fn(j * n + i);
  }
}

/** The surfaces of one tile, one byte per square metre: the index into the kinds above. */
export function drawTileSurfaces(map: CityMap, built: (x: number, z: number) => number): Uint8Array {
  const [x0, z0, x1] = map.box;
  const n = Math.round(x1 - x0);
  const cells = new Uint8Array(n * n);
  for (let j = 0; j < n; j += 16)
    for (let i = 0; i < n; i += 16) {
      if (built(x0 + i + 8, z0 + j + 8) > PAVED) continue;
      for (let k = 0; k < 16; k++) cells.fill(1, (j + k) * n + i, (j + k) * n + i + 16);
    }
  const fill = (rings: number[][], v: number) => paint(rings, x0 + 0.5, z0 + 0.5, 1, n, n, (k) => (cells[k] = v));
  const { woods, scrub, orchards, fields, yards } = map.scenery!;
  for (const a of [...fields, ...scrub, ...orchards, ...woods]) fill(a.rings, 1);
  for (const a of yards) fill(a.rings, 0);
  for (const a of map.parks) fill(a.rings, a.landmark ? 2 : 1);
  for (const a of map.beaches) fill(a.rings, 2);
  for (const a of map.plazas) fill(a.rings, 0);
  const line = (pts: number[], w: number) => {
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const [ax, az, bx, bz] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const [ux, uz] = [((bx - ax) / l) * w, ((bz - az) / l) * w];
      // A little longer than the piece, to close the bends.
      fill([[ax - uz - ux * 0.4, az + ux - uz * 0.4, ax + uz - ux * 0.4, az - ux - uz * 0.4, bx + uz + ux * 0.4, bz - ux + uz * 0.4, bx - uz + ux * 0.4, bz + ux + uz * 0.4]], 0);
    }
  };
  for (const p of map.details.paths) line(p.pts, p.width / 2);
  // Streets of the next tile may reach in here.
  const seen = new Set<number>();
  map.graph.forNearby((map.box[0] + map.box[2]) / 2, (map.box[1] + map.box[3]) / 2, n / 2 + 12, (e) => {
    if (e.ys || seen.has(e.id)) return;
    seen.add(e.id);
    line(e.pts, e.road.width / 2 + (e.road.kind === 'w' ? 0 : sidewalkWidth(e.road.kind, e.rural)));
  });
  return cells;
}
export const surfaceKind = (cell: number) => KINDS[cell];

/** Which surface covers each square metre or so of the district, drawn once so that every wheel can ask every frame. */
export class SurfaceMap {
  private constructor(readonly half: number, readonly n: number, readonly cells: Uint8Array) {}

  static draw(map: CityMap, n = 2048): SurfaceMap {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const k = n / (2 * map.half);
    g.setTransform(k, 0, 0, k, n / 2, n / 2);
    const PAVED = '#000', GRASS = '#0f0', SAND = '#f00';
    const fill = (a: Area, color: string) => {
      g.fillStyle = color;
      g.beginPath();
      for (const r of a.rings) {
        for (let i = 0; i < r.length; i += 2) g.lineTo(r[i], r[i + 1]);
        g.closePath();
        g.moveTo(0, 0);
      }
      g.fill('evenodd');
    };
    const line = (pts: number[], width: number) => {
      g.strokeStyle = PAVED;
      g.lineWidth = width;
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
      g.stroke();
    };
    g.lineJoin = g.lineCap = 'round';
    fill({ rings: [[-map.half, -map.half, map.half, -map.half, map.half, map.half, -map.half, map.half]] }, PAVED);
    // The same order in which the ground stacks its layers.
    for (const a of map.parks) if (a.landmark) fill(a, SAND);
    for (const a of map.parks) if (!a.landmark) fill(a, GRASS);
    for (const a of map.beaches) fill(a, SAND);
    for (const a of map.plazas) fill(a, PAVED);
    for (const p of map.details.paths) line(p.pts, p.width);
    for (const e of map.graph.edges) line(e.pts, e.road.width + (e.road.kind === 'w' ? 0 : 2 * sidewalkWidth(e.road.kind)));
    const px = g.getImageData(0, 0, n, n).data;
    const cells = new Uint8Array(n * n);
    for (let i = 0; i < cells.length; i++) cells[i] = px[i * 4] > 127 ? 2 : px[i * 4 + 1] > 127 ? 1 : 0;
    return new SurfaceMap(map.half, n, cells);
  }

  at(x: number, z: number): Surface {
    const k = this.n / (2 * this.half);
    const i = Math.floor((x + this.half) * k), j = Math.floor((z + this.half) * k);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? 'paved' : KINDS[this.cells[j * this.n + i]];
  }
}
