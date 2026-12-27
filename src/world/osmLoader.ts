import type { CityId } from '../config';
import { flatTerrain, parseTerrain, type Terrain, type TerrainFile } from './terrain';
import { RoadGraph, type Road, type RoadKind } from './roadGraph';

/** Rings are flat x, z arrays without a repeated end point. */
export interface Area {
  rings: number[][];
}
/** Water lies level, `level` metres above the district's zero. */
export interface Water extends Area {
  level: number;
}
export interface Building extends Area {
  /** Ground-floor height. */
  y: number;
  height: number;
  base: number;
  roof?: 'd' | 'y' | 'h';
  roofHeight?: number;
  color?: string;
  name?: string;
}
export interface CityMap {
  half: number;
  attribution: string;
  roads: Road[];
  buildings: Building[];
  water: Water[];
  parks: Area[];
  beaches: Area[];
  plazas: Area[];
  signals: { x: number; z: number }[];
  graph: RoadGraph;
  terrain: Terrain;
}

type Position = [number, number];
export interface CityGeoJson {
  type: string;
  properties: { center: Position; size: number; attribution: string };
  features: {
    type: string;
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown };
  }[];
}

/** Turn a bundled district (GeoJSON, lon/lat) into metres around its centre: x east, z south. */
export function parseCity(geo: CityGeoJson, terrain: Terrain = flatTerrain(geo.properties.size / 2)): CityMap {
  const [lat0, lon0] = geo.properties.center;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kz = -110574;
  const flat = (coords: Position[]) => {
    const out: number[] = [];
    for (const [lon, lat] of coords) out.push((lon - lon0) * kx, (lat - lat0) * kz);
    return out;
  };
  const rings = (coords: unknown) => (coords as Position[][]).map((r) => flat(r.slice(0, -1)));
  const map: Omit<CityMap, 'graph' | 'terrain'> = {
    half: geo.properties.size / 2, attribution: geo.properties.attribution,
    roads: [], buildings: [], water: [], parks: [], beaches: [], plazas: [], signals: [],
  };
  for (const f of geo.features) {
    const p = f.properties;
    const c = f.geometry.coordinates;
    switch (p.t) {
      case 'road':
        map.roads.push({
          pts: flat(c as Position[]), kind: p.k as RoadKind, width: p.w as number, lanes: p.l as number,
          oneway: !!p.o, parking: !!p.p, cobble: !!p.c, name: (p.n as string) ?? '', localName: (p.nl as string) ?? '',
        });
        break;
      case 'building':
        map.buildings.push({
          rings: rings(c), y: (p.y as number) ?? 0, height: p.h as number, base: (p.mh as number) ?? 0, roof: p.r as Building['roof'],
          roofHeight: p.rh as number | undefined, color: p.c as string | undefined, name: p.n as string | undefined,
        });
        break;
      case 'water': map.water.push({ rings: rings(c), level: (p.lv as number) ?? 0 }); break;
      case 'park': map.parks.push({ rings: rings(c) }); break;
      case 'beach': map.beaches.push({ rings: rings(c) }); break;
      case 'plaza': map.plazas.push({ rings: rings(c) }); break;
      case 'signal': {
        const [x, z] = flat([c as Position]);
        map.signals.push({ x, z });
      }
    }
  }
  return { ...map, terrain, graph: new RoadGraph(map.roads, map.signals) };
}

const files = import.meta.glob<string>('./cities/*.geojson', { query: '?url', import: 'default', eager: true });
const heights = import.meta.glob<string>('./cities/*.terrain.json', { query: '?url', import: 'default', eager: true });
const cache = new Map<CityId, Promise<CityMap>>();

export const hasCity = (id: CityId) => `./cities/${id}.geojson` in files;

/** Load a bundled district. After the first visit it comes from the service worker's cache. */
export function loadCity(id: CityId): Promise<CityMap> {
  let job = cache.get(id);
  if (!job) {
    const get = async <T>(url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`The ${id} map could not be loaded (${res.status}).`);
      return (await res.json()) as T;
    };
    job = Promise.all([get<CityGeoJson>(files[`./cities/${id}.geojson`]), get<TerrainFile>(heights[`./cities/${id}.terrain.json`])])
      .then(([geo, terrain]) => parseCity(geo, parseTerrain(terrain)));
    job.catch(() => cache.delete(id));
    cache.set(id, job);
  }
  return job;
}

export function pointInArea(x: number, z: number, area: Area) {
  let inside = false;
  for (const r of area.rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  return inside;
}
