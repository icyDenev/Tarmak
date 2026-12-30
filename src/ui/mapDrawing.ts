import type { CityMap } from '../world/osmLoader';
import type { Road } from '../world/roadGraph';

export interface MapStyle {
  land: string;
  water: string;
  park: string;
  building?: string;
  casing?: string;
  road: string;
  walk?: string;
  minWidth: number;
}

/** The square that a drawing shows: its middle and half its side, in metres. */
export interface MapView {
  x: number;
  z: number;
  half: number;
}
/** All of a district, or the built-up part of a whole city. */
const overview = (map: CityMap): MapView => (map.region ? { x: -1000, z: 200, half: 7000 } : { x: 0, z: 0, half: map.half });

/** Draw a real street plan, north up, to fill a square canvas. */
export function drawCityMap(map: CityMap, size: number, style: MapStyle): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  for (const _ of drawing(map, c, style, overview(map), { buildings: map.buildings.map((b) => b.rings), parks: map.parks.map((p) => p.rings) })) { /* all at once */ }
  return c;
}

/** The same in small steps, for a map that moves along with the player. */
export function* drawing(map: CityMap, c: HTMLCanvasElement, style: MapStyle, view: MapView, { buildings, parks }: { buildings: number[][][]; parks: number[][][] }): Generator<void> {
  const g = c.getContext('2d')!;
  const size = c.width;
  const k = size / (view.half * 2);
  const px = (v: number) => (v - view.x + view.half) * k, pz = (v: number) => (v - view.z + view.half) * k;
  function* fill(areas: number[][][], color: string) {
    let n = 0;
    for (const rings of areas) {
      g.fillStyle = color;
      g.beginPath();
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo'](px(r[i]), pz(r[i + 1]));
        g.closePath();
      }
      g.fill('evenodd');
      if (++n % 150 === 0) yield;
    }
  }
  g.clearRect(0, 0, size, size);
  if (style.land !== 'none') {
    g.fillStyle = style.land;
    g.fillRect(0, 0, size, size);
  }
  if (style.park !== 'none') yield* fill(parks, style.park);
  if (style.water !== 'none') yield* fill(map.water.map((w) => w.rings), style.water);
  if (style.building) yield* fill(buildings, style.building);
  yield;
  const shown = new Set<Road>();
  if (map.region) map.graph.forNearby(view.x, view.z, view.half * 1.1, (e) => shown.add(e.road));
  else for (const r of map.roads) shown.add(r);
  g.lineCap = g.lineJoin = 'round';
  // Seen from far up, side streets would run into each other.
  const main = k < 0.1;
  function* roads(color: string, extra: number, walk: boolean) {
    let n = 0;
    for (const r of shown) {
      if ((r.kind === 'w') !== walk || (main && (r.kind === 'r' || walk))) continue;
      g.strokeStyle = color;
      g.lineWidth = Math.max(style.minWidth * (main ? 0.7 : 1) * (r.kind === 'p' || r.kind === 'm' ? 1.7 : r.kind === 's' ? 1.3 : 1), r.width * k) + extra;
      g.beginPath();
      for (let i = 0; i < r.pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](px(r.pts[i]), pz(r.pts[i + 1]));
      g.stroke();
      if (++n % 100 === 0) yield;
    }
  }
  if (style.walk) yield* roads(style.walk, 0, true);
  if (style.casing) yield* roads(style.casing, 3, false);
  yield* roads(style.road, 0, false);
}
