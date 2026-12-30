import { pointInArea, type Building, type CityMap } from '../osmLoader';
import type { BuildingIndex } from './plan';

/**
 * Tall American buildings come from the map as stacks of outlines: a base, a tower on it, a crown.
 * The outlines that stand on or in each other form one family and get one look.
 */
export interface Family {
  /** Same for all parts, and the same in every run. */
  id: number;
  /** Highest point above the pavement. */
  height: number;
  /** Footprint of the largest part. */
  area: number;
  /** What the map knows of any part, the largest first. */
  color?: string;
  kind?: Building['kind'];
  /** Middle of the largest part. */
  x: number;
  z: number;
  parts: number;
}

export function middle(r: number[]): [number, number] {
  let x = 0, z = 0;
  for (let i = 0; i < r.length; i += 2) {
    x += r[i];
    z += r[i + 1];
  }
  return [(x * 2) / r.length, (z * 2) / r.length];
}
function areaOf(r: number[]) {
  let s = 0;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    s += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return Math.abs(s / 2);
}

/** The family of each building, by its number in the map. */
export function findFamilies(map: Pick<CityMap, 'buildings'>, index: BuildingIndex): Family[] {
  const { buildings } = map;
  const up = buildings.map((_, i) => i);
  const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  const join = (i: number, j: number) => {
    const [a, b] = [root(i), root(j)];
    if (a !== b) up[Math.max(a, b)] = Math.min(a, b);
  };
  const mids = buildings.map((b) => middle(b.rings[0]));
  buildings.forEach((_, i) => {
    const [x, z] = mids[i];
    for (const o of index.near(x, z)) if (o !== i && pointInArea(x, z, buildings[o])) join(i, o);
  });
  const sized = buildings.map((b, i) => [i, areaOf(b.rings[0])] as const).sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  const by = new Map<number, Family>();
  for (const [i, area] of sized) {
    const id = root(i), b = buildings[i];
    let f = by.get(id);
    if (!f) by.set(id, (f = { id, height: 0, area, x: mids[i][0], z: mids[i][1], parts: 0 }));
    f.parts++;
    f.height = Math.max(f.height, b.height - (b.roof ? Math.min(b.roofHeight ?? 0, b.height * 0.5) : 0));
    f.color ??= b.color;
    f.kind ??= b.kind;
  }
  return buildings.map((_, i) => by.get(root(i))!);
}
