import type { Area, CityMap } from '../world/osmLoader';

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

/** Draw a district's real street plan, north up, to fill a square canvas. */
export function drawCityMap(map: CityMap, size: number, style: MapStyle): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const k = size / (map.half * 2);
  const px = (v: number) => (v + map.half) * k;
  const fill = (areas: Area[], color: string) => {
    g.fillStyle = color;
    for (const a of areas) {
      g.beginPath();
      for (const r of a.rings) {
        for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo'](px(r[i]), px(r[i + 1]));
        g.closePath();
      }
      g.fill('evenodd');
    }
  };
  if (style.land !== 'none') {
    g.fillStyle = style.land;
    g.fillRect(0, 0, size, size);
  }
  if (style.park !== 'none') fill(map.parks, style.park);
  if (style.water !== 'none') fill(map.water, style.water);
  if (style.building) fill(map.buildings, style.building);
  g.lineCap = g.lineJoin = 'round';
  const roads = (color: string, extra: number, walk: boolean) => {
    g.strokeStyle = color;
    for (const r of map.roads) {
      if ((r.kind === 'w') !== walk) continue;
      g.lineWidth = Math.max(style.minWidth * (r.kind === 'p' || r.kind === 'm' ? 1.7 : r.kind === 's' ? 1.3 : 1), r.width * k) + extra;
      g.beginPath();
      for (let i = 0; i < r.pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](px(r.pts[i]), px(r.pts[i + 1]));
      g.stroke();
    }
  };
  if (style.walk) roads(style.walk, 0, true);
  if (style.casing) roads(style.casing, 3, false);
  roads(style.road, 0, false);
  return c;
}
