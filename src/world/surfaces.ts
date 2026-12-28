import type { Area, CityMap } from './osmLoader';
import { sidewalkWidth } from './ground';

/** What the wheels stand on before any weather is added. */
export type Surface = 'paved' | 'grass' | 'sand';
const KINDS: Surface[] = ['paved', 'grass', 'sand'];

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
