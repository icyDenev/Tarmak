import { pick, type Rng } from '../../util';
import type { Building, CityMap } from '../osmLoader';
import type { CityConfig } from '../../config';
import type { Family } from './families';
import type { ModuleName } from './modules';
import { NYC_STYLES, nycStyle } from './planNyc';

/** What a building looks like, from the age and trade it most likely has. */
export type StyleId = 'old' | 'inter' | 'flats' | 'panel' | 'new' | 'stone' | 'church' | 'brick' | 'banded' | 'grid' | 'glass' | 'deco' | 'garage' | 'timber' | 'tower' | 'mimo' | 'medit' | 'condo' | 'office'
  | 'nyTenement' | 'nyBrownstone' | 'nyPrewar' | 'nyLoft' | 'nyDeco' | 'nyFlats' | 'nyMullion' | 'nyRibbon' | 'nyPunched' | 'nyGlass' | 'nyGarage';
export type BalconyKind = 'iron' | 'solid' | 'bars' | 'glass';

export interface Style {
  /** Columns of an upper floor, repeated and mirrored about the middle of the wall. */
  motifs: ModuleName[][];
  /** Upper floors of a wall that looks at a neighbour. */
  blank: ModuleName;
  ground: readonly ModuleName[];
  entry: ModuleName | null;
  shops: 'wood' | 'metal' | 'dark';
  tints: string[] | null;
  /** Balconies in front of the columns with this module, and how many of those columns have them. */
  balcony?: { on: ModuleName; kinds: BalconyKind[]; share: number };
  /** Flats insulated one by one, each in its owner's colour. */
  patchwork?: boolean;
  /** Air conditioners on the wall. */
  coolers: number;
  cornice: number;
  /** Parking decks under tall houses: the module, on how many floors, and in houses of what height. */
  podium?: { on: ModuleName; floors: number; above: number };
  /** Share of the street walls that carry a fire escape. */
  escape?: number;
}

const OLD_TINTS = ['#e3c68d', '#ecdcb6', '#d9b98f', '#e6cdbb', '#cfd8c4', '#d5dadb', '#efe6d2', '#d8a98a', '#e2d3a6'];
export const STYLES: Record<StyleId, Style> = {
  old: {
    motifs: [['oldWindow', 'oldDoor', 'oldWindow'], ['oldWindow', 'oldWindow', 'oldDoor'], ['oldArch', 'oldDoor', 'oldArch'], ['oldArch', 'oldArch', 'oldDoor', 'oldArch'], ['oldWindowWhite', 'oldDoorWhite', 'oldWindowWhite'], ['oldArchWhite', 'oldWindowWhite']],
    blank: 'plain', ground: ['groundOld'], entry: 'entryOld', shops: 'wood', tints: OLD_TINTS, balcony: { on: 'oldDoor', kinds: ['iron'], share: 0.75 }, coolers: 0.05, cornice: 0.55,
  },
  inter: {
    motifs: [['interWide', 'interDoor', 'interWide'], ['interWindow', 'interWide', 'interDoor'], ['interDoor', 'interWindow', 'interWindow'], ['interWide', 'interWindow']],
    blank: 'plain', ground: ['groundWindow', 'groundBlank', 'groundWindow'], entry: 'entryAlu', shops: 'dark', tints: ['#cfc6b4', '#c4bba9', '#d9d0bd', '#bdb8ac', '#d8c8a8', '#c9c4b8', '#cbbfa6'],
    balcony: { on: 'interDoor', kinds: ['solid', 'iron'], share: 0.95 }, coolers: 0.12, cornice: 0.4,
  },
  flats: {
    motifs: [['loggia', 'flatWindow', 'flatWindow'], ['flatWindow', 'loggia', 'loggia', 'flatWindow'], ['loggia', 'flatWindow', 'flatSmall', 'flatStair'], ['interDoor', 'flatWindow', 'flatWindow'], ['interDoor', 'interDoor', 'flatWindow']],
    blank: 'plain', ground: ['groundWindow', 'groundWindow', 'groundBlank'], entry: 'entryAlu', shops: 'metal', tints: ['#cfcabd', '#d8d0ba', '#c8c5bb', '#d9cfb0', '#bfc3c0', '#d6c4ab', '#e0dccf'],
    balcony: { on: 'interDoor', kinds: ['bars', 'solid'], share: 1 }, patchwork: true, coolers: 0.2, cornice: 0.25,
  },
  panel: {
    motifs: [['panelWindow', 'loggia', 'loggia', 'panelWindow'], ['loggia', 'panelWindow', 'panelWindow'], ['panelWindow', 'loggia', 'panelWindow', 'flatStair']],
    blank: 'panelBlank', ground: ['groundWindow', 'groundBlank'], entry: 'entryAlu', shops: 'metal', tints: ['#c9c7be', '#d3cdbd', '#bfc4c4', '#d0c6b2'], patchwork: true, coolers: 0.2, cornice: 0.2,
  },
  new: {
    motifs: [['newDoor', 'newWindow', 'newDoor'], ['newWindow', 'newDoor', 'newDoor', 'newWindow'], ['newDoor', 'newDoor', 'newWindow']],
    blank: 'plain', ground: ['groundWindow', 'groundBlank'], entry: 'entryNew', shops: 'dark', tints: ['#f1ede2', '#f0dfc0', '#e8c9a4', '#e9e9e6', '#dfb48e', '#d5dccb', '#f3e3a9', '#c98f6c'],
    balcony: { on: 'newDoor', kinds: ['glass', 'bars', 'solid'], share: 0.85 }, coolers: 0.12, cornice: 0.3,
  },
  stone: { motifs: [['stoneWindow']], blank: 'stoneBlank', ground: ['groundOld'], entry: 'entryOld', shops: 'dark', tints: null, coolers: 0, cornice: 0.6 },
  church: { motifs: [['churchWindow', 'stoneBlank'], ['churchWindow']], blank: 'stoneBlank', ground: ['stoneBlank'], entry: 'entryOld', shops: 'wood', tints: ['#efe6d0', '#e8dcc2', '#f3eee2'], coolers: 0, cornice: 0.5 },
  brick: { motifs: [['brickWindow'], ['brickWindow', 'brickWindow', 'brickBlank']], blank: 'brickBlank', ground: ['brickWindow'], entry: 'entryNew', shops: 'dark', tints: null, coolers: 0.03, cornice: 0.45 },
  banded: { motifs: [['sevenArch', 'sevenBlank']], blank: 'sevenBlank', ground: ['sevenBlank'], entry: 'entryOld', shops: 'dark', tints: null, coolers: 0, cornice: 0.45 },
  grid: { motifs: [['grid']], blank: 'plain', ground: ['grid'], entry: 'entryNew', shops: 'dark', tints: null, coolers: 0, cornice: 0 },
  glass: { motifs: [['glass']], blank: 'glass', ground: ['glass'], entry: null, shops: 'dark', tints: ['#ffffff'], coolers: 0, cornice: 0 },
  deco: {
    motifs: [['decoBrow', 'decoBlock'], ['decoBand', 'decoBrow', 'decoBlock'], ['decoBrow', 'decoBrow', 'decoPort'], ['decoBand', 'decoBrow'], ['decoBrow']],
    blank: 'decoPlain', ground: ['decoPorch', 'decoGround'], entry: 'entryDeco', shops: 'metal', tints: null, coolers: 0.04, cornice: 0.12,
  },
  mimo: {
    motifs: [['mimoWalk'], ['mimoWindow', 'mimoWalk', 'mimoWalk'], ['mimoWindow'], ['mimoWindow', 'mimoWindow', 'decoPort']],
    blank: 'plain', ground: ['decoGround', 'groundBlank'], entry: 'entryDeco', shops: 'metal', tints: ['#f3efe6', '#e6ede9', '#f4e6cf', '#f0dcd2', '#e9e9e4'], coolers: 0.1, cornice: 0.3,
  },
  medit: {
    motifs: [['medWindow', 'medDoor', 'medWindow'], ['medArch', 'medWindow'], ['medWindow', 'medArch', 'medArch'], ['medWindow']],
    blank: 'plain', ground: ['medGround'], entry: 'entryOld', shops: 'wood', tints: ['#f1e3c6', '#ecd3b0', '#f0dcc8', '#f3ecdc', '#e8c9a6'], balcony: { on: 'medDoor', kinds: ['iron'], share: 0.9 }, coolers: 0.03, cornice: 0.45,
  },
  condo: {
    motifs: [['condoOpen'], ['condoOpen', 'condoOpen', 'condoWall'], ['condoWall', 'condoOpen', 'condoOpen']],
    blank: 'condoWall', ground: ['lobby'], entry: 'entryNew', shops: 'dark', tints: ['#ffffff'], coolers: 0, cornice: 0, podium: { on: 'deck', floors: 4, above: 60 },
  },
  office: {
    motifs: [['officeBand'], ['officePier'], ['towerGlass'], ['towerGlass']],
    blank: 'officeBand', ground: ['lobby'], entry: null, shops: 'dark', tints: ['#efe7da', '#e7e4de', '#e3d6c4', '#dcdedd'], coolers: 0, cornice: 0, podium: { on: 'deck', floors: 3, above: 70 },
  },
  timber: { motifs: [['timberWindow']], blank: 'timberBlank', ground: ['groundWindow', 'groundBlank'], entry: 'entryOld', shops: 'wood', tints: ['#f4f1ea'], coolers: 0, cornice: 0.7 },
  tower: { motifs: [['ribs']], blank: 'concrete', ground: ['concrete'], entry: null, shops: 'dark', tints: ['#a9a59d'], coolers: 0, cornice: 0 },
  garage: { motifs: [['groundBlank']], blank: 'plain', ground: ['garage', 'groundBlank'], entry: null, shops: 'metal', tints: ['#c4bfb3', '#b8b6ae', '#cfc5b0', '#a9aca8'], coolers: 0, cornice: 0.1 },
  ...NYC_STYLES,
};

/** Weighted choice from [style, weight] pairs. */
const draw = (rng: Rng, list: [StyleId, number][]) => {
  let roll = rng() * list.reduce((s, [, w]) => s + w, 0);
  for (const [id, w] of list) if ((roll -= w) <= 0) return id;
  return list[0][0];
};

/**
 * Bulgarian town centres grew in rings: town houses of around 1900 in the middle, apartment houses
 * of the 1930s among them, flats of the 1960s to 80s wherever something was pulled down, new
 * blocks in the gaps. A building's height says a good deal about which of these it is.
 */
export function styleOf(b: Building, x: number, z: number, area: number, city: CityConfig, rng: Rng, family?: Family): StyleId {
  if (b.landmark === 'festival') return 'glass';
  if (b.landmark === 'nypl') return 'stone';
  const kind = family?.kind ?? b.kind;
  if (kind === 'c') return 'church';
  if (city.id === 'nyc') return nycStyle(family, x, z, rng);
  if (kind === 'g') return 'glass';
  if (kind === 'b') return 'brick';
  if (kind === 's') return 'stone';
  const h = family?.height ?? b.height;
  if (city.american) {
    if (kind === 'k' || h < 4) return 'garage';
    return kind === 'p' ? 'panel' : pick(rng, city.facades[h > 55 ? 'tower' : h > 21 ? 'mid' : 'low']);
  }
  if (b.kind === 'k' || (h < 4.6 && area < 130)) return 'garage';
  const old = city.oldTown;
  const core = !!old && Math.hypot(x - old.x, z - old.z) < old.r;
  if (core && city.oldTownMix && b.kind !== 'p' && h < 32) return draw(rng, city.oldTownMix[h > 20 ? 'high' : h > 13.5 ? 'mid' : 'low']);
  if (b.kind === 'p' || h > 27) return draw(rng, [['panel', 5], ['flats', 3], ['new', 1], ['grid', 1]]);
  if (h > 20) return draw(rng, core ? [['flats', 6], ['inter', 3], ['new', 2]] : [['flats', 6], ['panel', 2], ['new', 3]]);
  if (h > 13.5) return draw(rng, core ? [['inter', 5], ['flats', 3], ['old', 2], ['new', 2]] : [['flats', 5], ['inter', 2], ['new', 4]]);
  return draw(rng, core ? [['old', 7], ['inter', 3], ['new', 1]] : [['old', 2], ['inter', 3], ['flats', 2], ['new', 3]]);
}

/** Upper-floor modules for a wall of `n` bays. */
export function planColumns(n: number, motif: readonly ModuleName[]): ModuleName[] {
  // Mirrored about the middle, as nearly every facade is.
  return Array.from({ length: n }, (_, i) => motif[Math.min(i, n - 1 - i) % motif.length]);
}

/** Squares of the city with the buildings that reach into them. */
export class BuildingIndex {
  private cells = new Map<number, number[]>();
  private readonly size = 40;
  constructor(readonly map: CityMap, pad = 1) {
    map.buildings.forEach((b, i) => {
      const r = b.rings[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let k = 0; k < r.length; k += 2) {
        x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]);
        z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]);
      }
      const c = (v: number) => Math.floor(v / this.size);
      for (let x = c(x0 - pad); x <= c(x1 + pad); x++)
        for (let z = c(z0 - pad); z <= c(z1 + pad); z++) {
          const list = this.cells.get(x * 8192 + z);
          if (list) list.push(i);
          else this.cells.set(x * 8192 + z, [i]);
        }
    });
  }
  near(x: number, z: number): readonly number[] {
    return this.cells.get(Math.floor(x / this.size) * 8192 + Math.floor(z / this.size)) ?? [];
  }
}
