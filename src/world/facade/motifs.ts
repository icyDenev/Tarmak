import { NYC_LOOKS } from '../nyc/looks';
import { SOFIA_PIECES } from '../sofiaPortraits';
import { layerOf, type ModuleName } from './modules';
import { STYLES } from './plan';
import { PORTRAITS } from './portraits';

/**
 * Most walls repeat a short row of modules, mirrored about the middle. The shader can look that row up by itself,
 * so that such a wall is one rectangle however many windows it has.
 */
export const MOTIF = 2000;
/** Most bays in one rectangle. */
export const WIDEST = 63;
/** Most modules in one row. */
export const LONGEST = 7;

let list: (readonly ModuleName[])[] | null = null;
let index: Map<string, number>;
/** Every row that the styles and the rebuilt places use. The same on every thread. */
export function motifs(): readonly (readonly ModuleName[])[] {
  if (list) return list;
  list = [];
  index = new Map();
  const add = (m?: readonly ModuleName[]) => {
    if (!m || m.length > LONGEST || index.has(m.join())) return;
    index.set(m.join(), list!.length);
    list!.push(m);
  };
  type Row = { columns?: readonly ModuleName[]; ground?: readonly ModuleName[]; add?: readonly Row[] };
  const all = (r: Row) => {
    add(r.columns);
    add(r.ground);
    r.add?.forEach(all);
  };
  for (const s of Object.values(STYLES)) {
    s.motifs.forEach(add);
    add(s.ground);
  }
  for (const p of Object.values(PORTRAITS)) p.forEach(all);
  SOFIA_PIECES.forEach(all);
  NYC_LOOKS.forEach(all);
  ([['medWindow', 'medDoor'], ['medArch', 'medWindow'], ['medDoor', 'medArch'], ['terrace']] as ModuleName[][]).forEach(add);
  return list;
}

/** What `aFac.x` holds for a wall of `n` bays, or null if it has to be put together from single modules. */
export function motifCode(row: readonly ModuleName[], n: number): number | null {
  if (row.every((m) => m === row[0])) return layerOf(row[0]);
  motifs();
  const id = index.get(row.join());
  return id === undefined || n > WIDEST ? null : MOTIF + id * 64 + n;
}
