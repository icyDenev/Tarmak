import type { CityId, QualityId } from '../config';
import type { Trade } from './facade/goods';
import type { Portrait } from './facade/portraits';
import { flatTerrain, parseTerrain, type Terrain, type TerrainFile } from './terrain';
import { type GraphEdge, type GraphNode, RoadGraph, type Road, type RoadKind } from './roadGraph';
import { openRegion, type Region } from './region';

/** Rings are flat x, z arrays without a repeated end point. */
export interface Area {
  rings: number[][];
  /** Key of a place that gets its own finishing touches; see landmarks.ts. */
  landmark?: string;
}
/** Water lies level, `level` metres above the district's zero. */
export interface Water extends Area {
  level: number;
}
/** church, kiosk, or the facade's material: glass, brick, stone, panels */
export type BuildingKind = 'c' | 'k' | 'g' | 'b' | 's' | 'p';
export interface Building extends Area {
  kind?: BuildingKind;
  /** Ground-floor height. */
  y: number;
  height: number;
  base: number;
  roof?: 'd' | 'y' | 'h';
  roofHeight?: number;
  color?: string;
  /** What photos show of it; see facade/portraits.ts. */
  portrait?: Portrait;
  /** Stands in the next tile and is drawn with that; here it is only in the way. */
  guest?: boolean;
  /** Stands on a shopping street, with one shop beside the other. */
  shops?: boolean;
  /** Colour of its walls and whether they are mostly glass, once it has been built; the car mirrors these. */
  tint?: { r: number; g: number; b: number };
  glazed?: boolean;
}
export interface Path {
  pts: number[];
  width: number;
  steps: boolean;
}
export interface FreeWall {
  pts: number[];
  height: number;
  hedge: boolean;
}
export interface Pool extends Area {
  swim: boolean;
}
/** A business at its real position, under an invented name. */
export interface Shop {
  x: number;
  z: number;
  name: string;
  back: string;
  letters: string;
  trade: Trade;
}
/** Smaller things surveyed by OpenStreetMap. Points are flat x, z lists. */
export interface Details {
  trees: number[];
  conifers: number[];
  jets: number[];
  /** x, z, size (1 or 2) */
  statues: number[];
  paths: Path[];
  walls: FreeWall[];
  pools: Pool[];
  shops: Shop[];
}
/** Left, top, right and bottom edge in metres. */
export type Bounds = readonly [x0: number, z0: number, x1: number, z1: number];
export const inBounds = (b: Bounds, x: number, z: number, margin = 0) => x > b[0] + margin && x < b[2] - margin && z > b[1] + margin && z < b[3] - margin;

/** Open land outside the town. */
export interface Scenery {
  /** `kind` 1 for conifers. */
  woods: (Area & { kind: number })[];
  scrub: Area[];
  /** `kind` 1 for vines. */
  orchards: (Area & { kind: number })[];
  /** `kind` picks the crop. */
  fields: (Area & { kind: number })[];
  /** Paved yards; `kind` 1 for car parks. */
  yards: (Area & { kind: number })[];
  masts: { x: number; z: number; kind: 'pylon' | 'water' | 'chimney' | 'light' | 'crane'; height?: number }[];
  /** Big signs over the motorway. */
  boards: { x: number; z: number; yaw: number; text: string; edge: number }[];
}
/** The part of a map that is built in one go: all of a small district, or one tile of a whole city. */
export interface CityMap {
  /** Where a car can get to. */
  bounds: Bounds;
  /** What this part covers. */
  box: Bounds;
  /** Streets and junctions of this part. The graph itself is that of the whole map. */
  edges: GraphEdge[];
  nodes: GraphNode[];
  /** Set for a tile of a whole city. */
  scenery?: Scenery;
  /** Set for a whole city, which is loaded tile by tile. */
  region?: Region;
  /** Latitude and longitude of the origin. */
  center: [number, number];
  half: number;
  attribution: string;
  roads: Road[];
  buildings: Building[];
  water: Water[];
  parks: Area[];
  beaches: Area[];
  plazas: Area[];
  signals: { x: number; z: number }[];
  details: Details;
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
  const half = geo.properties.size / 2;
  const box: Bounds = [-half, -half, half, half];
  const map: Omit<CityMap, 'graph' | 'terrain' | 'edges' | 'nodes'> = {
    box, bounds: box,
    center: [lat0, lon0], half, attribution: geo.properties.attribution,
    roads: [], buildings: [], water: [], parks: [], beaches: [], plazas: [], signals: [],
    details: { trees: [], conifers: [], jets: [], statues: [], paths: [], walls: [], pools: [], shops: [] },
  };
  const d = map.details;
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
          roofHeight: p.rh as number | undefined, color: p.c as string | undefined,
          kind: p.b as BuildingKind | undefined, landmark: p.lm as string | undefined,
        });
        break;
      case 'water': map.water.push({ rings: rings(c), level: (p.lv as number) ?? 0 }); break;
      case 'park': map.parks.push({ rings: rings(c), landmark: p.lm as string | undefined }); break;
      case 'beach': map.beaches.push({ rings: rings(c) }); break;
      case 'plaza': map.plazas.push({ rings: rings(c) }); break;
      case 'trees': d.trees = flat(c as Position[]); break;
      case 'conifers': d.conifers = flat(c as Position[]); break;
      case 'jet': d.jets.push(...flat([c as Position])); break;
      case 'statue': d.statues.push(...flat([c as Position]), p.s as number); break;
      case 'path': d.paths.push({ pts: flat(c as Position[]), width: p.w as number, steps: !!p.s }); break;
      case 'wall': d.walls.push({ pts: flat(c as Position[]), height: p.h as number, hedge: !!p.g }); break;
      case 'pool': d.pools.push({ rings: rings(c), swim: !!p.s }); break;
      case 'shop': {
        const [x, z] = flat([c as Position]);
        d.shops.push({ x, z, name: p.n as string, back: p.b as string, letters: p.f as string, trade: (p.k as Trade) ?? 'other' });
        break;
      }
      case 'signal': {
        const [x, z] = flat([c as Position]);
        map.signals.push({ x, z });
      }
    }
  }
  // Ground floors stand clear of the highest ground around them, or a hill would bury their windows.
  for (const b of map.buildings) {
    if (b.base >= 1) continue;
    for (const r of b.rings)
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length;
        b.y = Math.max(b.y, terrain.grid.at(r[i], r[i + 1]) + 0.05, terrain.grid.at((r[i] + r[j]) / 2, (r[i + 1] + r[j + 1]) / 2) + 0.05);
      }
  }
  const graph = new RoadGraph(map.roads, map.signals);
  return { ...map, terrain, graph, edges: graph.edges, nodes: graph.nodes };
}

const files = import.meta.glob<string>('./cities/*.geojson', { query: '?url', import: 'default', eager: true });
const heights = import.meta.glob<string>('./cities/*.terrain.json', { query: '?url', import: 'default', eager: true });
const regions = import.meta.glob<string>('./cities/*.region', { query: '?url', import: 'default', eager: true });
const cache = new Map<CityId, { coarse: number; job: Promise<CityMap> }>();

export const hasCity = (id: CityId) => `./cities/${id}.geojson` in files || `./cities/${id}.region` in regions;

async function fetchBytes(url: string, id: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The ${id} map could not be loaded (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Load a bundled district. After the first visit it comes from the service worker's cache.
 * Low draws the ground of a whole city on a 16 m grid, which the districts have anyway, and not on the 8 m one of the file. */
export function loadCity(id: CityId, quality: QualityId): Promise<CityMap> {
  const coarse = quality === 'low' ? 2 : 1, had = cache.get(id);
  let job = had?.coarse === coarse ? had.job : null;
  if (!job) {
    const get = async <T>(url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`The ${id} map could not be loaded (${res.status}).`);
      return (await res.json()) as T;
    };
    const whole = regions[`./cities/${id}.region`];
    job = whole ? fetchBytes(whole, id).then((b) => openRegion(b, new URL(whole, location.href).href, coarse)).then((r) => r.map) : Promise.all([get<CityGeoJson>(files[`./cities/${id}.geojson`]), get<TerrainFile>(heights[`./cities/${id}.terrain.json`])])
      .then(([geo, terrain]) => parseCity(geo, parseTerrain(terrain)));
    const entry = { coarse, job };
    job.catch(() => cache.get(id) === entry && cache.delete(id));
    cache.set(id, entry);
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
