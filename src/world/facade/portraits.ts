import type { ModuleName } from './modules';
import type { BalconyKind, StyleId } from './plan';
import { type CityMap, pointInArea } from '../osmLoader';

/** What photos show of one building. Anything left out is guessed as usual. */
export interface Portrait {
  /** Latitude and longitude of a point inside the building. */
  at: [number, number];
  style: StyleId;
  /** Colour of the walls. */
  wall?: string;
  /** Columns of an upper floor, from the edge to the middle. */
  columns?: ModuleName[];
  balcony?: BalconyKind | null;
  roof?: string;
}

/**
 * Buildings drawn after openly licensed photos. Only facts are taken from the photos: the kind of
 * building, the rhythm of its windows and its colours.
 */
export const PORTRAITS: Record<string, Portrait[]> = {
  varna: [],
};

/** The portraits of this map's buildings, by building number. */
export function findPortraits(map: Pick<CityMap, 'buildings' | 'center'>, list: Portrait[]): Map<number, Portrait> {
  const [lat0, lon0] = map.center;
  const out = new Map<number, Portrait>();
  for (const p of list) {
    const x = (p.at[1] - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), z = (p.at[0] - lat0) * -110574;
    // Parts of one building share its portrait.
    map.buildings.forEach((b, i) => { if (pointInArea(x, z, b)) out.set(i, p); });
  }
  return out;
}
