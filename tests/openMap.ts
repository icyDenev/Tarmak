import { existsSync, readFileSync } from 'node:fs';
import type { CityId } from '../src/config';
import { CITIES } from '../src/config';
import { type Bounds, type CityMap, parseCity } from '../src/world/osmLoader';
import { openRegion, type Region } from '../src/world/region';
import { parseTerrain } from '../src/world/terrain';

const file = (name: string) => new URL(`../src/world/cities/${name}`, import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));

export const isRegion = (id: CityId) => existsSync(file(`${id}.region`));
export const openWhole = (id: CityId, coarse = 1): Promise<Region> => openRegion(new Uint8Array(readFileSync(file(`${id}.region`))), id, coarse);

/** Several tiles of a whole city as one map. */
async function join(region: Region, box: Bounds): Promise<CityMap> {
  const tiles: CityMap[] = [];
  for (let c = region.col(box[0]); c < region.col(box[2]); c++) for (let r = region.row(box[1]); r < region.row(box[3]); r++) tiles.push(await region.tileMap(c, r));
  const all = <K extends 'parks' | 'beaches' | 'plazas' | 'edges' | 'nodes'>(k: K) => tiles.flatMap((t) => t[k] as unknown[]) as CityMap[K];
  const details = structuredClone(tiles[0].details);
  for (const t of tiles.slice(1)) for (const [k, list] of Object.entries(t.details) as [keyof typeof details, never[]][]) for (const v of list) (details[k] as unknown[]).push(v);
  return { ...region.map, region: undefined, box, buildings: tiles.flatMap((t) => t.buildings.filter((b) => !b.guest)), parks: all('parks'), beaches: all('beaches'), plazas: all('plazas'), edges: all('edges'), nodes: all('nodes'), details };
}

/** A bundled district, or the middle of a city that is there as a whole. */
export async function openMap(id: CityId): Promise<CityMap> {
  if (isRegion(id)) return join(await openWhole(id), [-1024, -1024, 1024, 1024]);
  return parseCity(read(`${id}.geojson`), parseTerrain(read(`${id}.terrain.json`)));
}
export async function openMaps() {
  return Object.fromEntries(await Promise.all(CITIES.map(async (c) => [c.id, await openMap(c.id)]))) as Record<CityId, CityMap>;
}
