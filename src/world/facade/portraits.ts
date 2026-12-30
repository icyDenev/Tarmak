import type { ModuleName } from './modules';
import type { BalconyKind, StyleId } from './plan';
import { MIAMI_PORTRAITS } from '../miamiDowntown';
import { BEACH_PORTRAITS } from '../miamiBeach';
import { middle } from './families';
import { SOFIA_PORTRAITS } from '../sofiaPortraits';
import { type Building, type CityMap, pointInArea } from '../osmLoader';

/** What photos show of the walls and roof. Anything left out is guessed as usual. */
export interface Look {
  style: StyleId;
  /** Colour of the walls. */
  wall?: string;
  /** Columns of an upper floor, from the edge to the middle. */
  columns?: readonly ModuleName[];
  ground?: readonly ModuleName[];
  balcony?: BalconyKind | null;
  /** Storeys above the ground floor, where they are higher or lower than usual. */
  storeys?: number;
  /** Colour of the roof. */
  roof?: string;
  /** No tiles, whatever its height. */
  flat?: boolean;
}

/** A tower, turret or oriel that the map data leaves out. */
export interface Mass extends Look {
  /** Middle, in metres east and south of the map's centre. */
  at: [number, number];
  /** Width and depth, and the direction of the width in degrees from east towards south. */
  size: [number, number];
  turn?: number;
  /** Corners: 4 for a box, 8 for a box with its corners cut off, more for a round one. */
  sides?: number;
  /** Bottom and top above the ground floor of the building. */
  from: number;
  to: number;
  /** Dome or pointed roof on top of the walls, and its height. */
  cap?: ['d' | 'y', number];
}

export interface Portrait extends Look {
  /** A point inside the building, in metres east and south of the map's centre. */
  at: [number, number];
  /** Height of the walls, where the map data only has a guess. */
  height?: number;
  /** Colour of a steep roof with dormer windows. */
  mansard?: string;
  /** Shops all along the ground floor, or none that the survey doesn't know; 'none' for a private house, whatever the survey says. */
  shops?: boolean | 'none';
  /** Every part of a tower that the map draws in several pieces looks like this. */
  whole?: boolean;
  /** A bar on the beach. */
  beach?: boolean;
  add?: Mass[];
}

const TOWN_HALL = { style: 'tower', wall: '#a9a59d', roof: '#5a5650' } as const;
const BLACK_SEA = { style: 'panel', wall: '#dfe0dc', balcony: null, roof: '#c9c5ba' } as const;
const THEATRE = { wall: '#a7625e', roof: '#46544c' } as const;
const MINT = { style: 'old', wall: '#b9cdc0', roof: '#c9d2c4' } as const;
const PINK = { style: 'old', wall: '#e4cdcc', balcony: null, roof: '#a5573f' } as const;
const MUSEUM: Look = { style: 'old', wall: '#d6cfb5', columns: ['oldArch'] };

/**
 * Buildings drawn after openly licensed photos on Wikimedia Commons. Only facts are taken from the
 * photos: the kind of building, its parts, the rhythm of its windows and its colours.
 */
export const PORTRAITS: Record<string, Portrait[]> = {
  miami: MIAMI_PORTRAITS,
  'miami-beach': BEACH_PORTRAITS,
  varna: [
    // Drama theatre: dark red with white columns round the entrance, under a dark dome.
    {
      at: [-537, 38], style: 'old', ...THEATRE, height: 13, storeys: 2, columns: ['oldWindowWhite'], balcony: null, mansard: '#4a524e',
      add: [
        { at: [-503, 50], size: [15, 15], sides: 12, from: 3.4, to: 12.4, storeys: 1, style: 'old', ...THEATRE, columns: ['columnWhite'] },
        { at: [-503, 50], size: [16.4, 16.4], sides: 12, from: 12.2, to: 14.4, cap: ['d', 6], style: 'old', ...THEATRE, wall: '#e6ddd2', columns: ['plain'] },
        ...([[-506.5, 38.8], [-509, 58.6]] as const).map(([x, z]): Mass => ({ at: [x, z], size: [4.4, 4.4], turn: 20, sides: 8, from: 3.4, to: 14.6, storeys: 2, cap: ['d', 3.4], style: 'old', ...THEATRE, columns: ['oldArchWhite'], balcony: null })),
        { at: [-531, 40], size: [22, 17], turn: 8, from: 12, to: 24, cap: ['y', 3], style: 'old', ...THEATRE, columns: ['plain'] },
      ],
    },
    { at: [-560, 50], style: 'old', ...THEATRE, height: 13, storeys: 2, columns: ['oldWindowWhite'], balcony: null },
    // Naval club: white and pale blue, dark mansard, round corner turret.
    {
      at: [-600, -131], style: 'old', wall: '#e4e8e8', height: 13, storeys: 2, columns: ['oldArchWhite'], balcony: null, mansard: '#4b4e50',
      add: [{ at: [-609.5, -118.5], size: [5.6, 5.6], sides: 8, from: 1.2, to: 17, storeys: 4, cap: ['d', 4.5], style: 'old', wall: '#e6ebe9', columns: ['oldDoorWhite'], balcony: null, roof: '#3f4443' }],
    },
    // Hotel opposite the cathedral.
    { at: [-600, -166], style: 'old', wall: '#e2dabb', height: 18.5, columns: ['oldWindowWhite', 'oldWindowWhite', 'oldDoorWhite'], balcony: 'iron', mansard: '#4c4f55' },
    // Archaeological museum.
    {
      at: [-309, -362], ...MUSEUM, storeys: 2, height: 13.5, balcony: null, ground: ['stoneBlank', 'groundOld'], roof: '#8f8878',
      add: [
        { at: [-309, -360.5], size: [11, 11], turn: -29, from: 13, to: 17.6, cap: ['y', 1.6], ...MUSEUM, roof: '#8f8878' },
        { at: [-261, -386.5], size: [11, 11], turn: -29, from: 13, to: 17.6, cap: ['y', 1.6], ...MUSEUM, roof: '#8f8878' },
      ],
    },
    // Town hall: a concrete tower of the 1970s on a low base.
    {
      at: [-113, -430], ...TOWN_HALL, height: 50,
      add: [{ at: [-113.5, -427], size: [16, 16], turn: 45, from: 49.5, to: 54, ...TOWN_HALL, wall: '#6d5d55', columns: ['concrete'] }],
    },
    { at: [-113, -450], ...TOWN_HALL, height: 9 },
    { at: [-93, -450], ...TOWN_HALL, height: 12 },
    // Hotel tower on the boulevard: rows of balconies and a restaurant under the roof.
    { at: [95, -110], ...BLACK_SEA, height: 66, columns: ['loggiaSolid'] },
    { at: [130, -90], style: 'glass', wall: '#7b8285', height: 10.6, roof: '#b9b4a8' },
    // Hotel by the Sea Garden: a white grid of loggias.
    { at: [232, 35], style: 'panel', wall: '#eef0ee', height: 15, columns: ['loggiaOpen'], balcony: null },
    // Knyaz Boris I, from the square eastwards.
    {
      at: [-128, 38], ...PINK, wall: '#e0c1c2', height: 8.6, columns: ['oldWindowWhite'], shops: true, mansard: '#a5573f',
      add: [{ at: [-129.6, 45], size: [4.6, 4.6], sides: 12, from: 3.9, to: 9.8, storeys: 1, cap: ['y', 2.4], ...PINK, wall: '#e0c1c2', columns: ['oldWindowWhite'] }],
    },
    // The red and the beige old house on the south side of the square with the fisherman.
    {
      at: [-94, 82], style: 'old', wall: '#d18a82', height: 8.8, storeys: 1, columns: ['oldWindowWhite'], shops: true, balcony: null, mansard: '#8f3f38',
      add: [{ at: [-95, 79.2], size: [4, 2.6], turn: -5, sides: 8, from: 4.1, to: 11.6, storeys: 2, cap: ['d', 1.3], style: 'old', wall: '#d18a82', columns: ['oldWindowWhite'], roof: '#8f3f38' }],
    },
    { at: [-85, 85], style: 'old', wall: '#b8a898', height: 9.4, storeys: 1, columns: ['oldDoorWhite', 'oldArchWhite'], shops: true, balcony: 'iron', roof: '#8d5a45', add: [{ at: [-85.5, 78.9], size: [4, 1.4], turn: -5, from: 9, to: 10.4, cap: ['d', 1.4], style: 'old', wall: '#b8a898', columns: ['plain'], roof: '#8d5a45' }] },
    // Department store on Nezavisimost square; `places.ts` adds its tiles.
    { at: [-405, 122], style: 'tower', wall: '#b4b5b2', height: 12.4, columns: ['plain'], ground: ['glass'], shops: true, balcony: null, roof: '#8a8a86' },
    // Festival complex: the low part in dark glass round the hall.
    { at: [320, -45], style: 'glass', wall: '#6f665e', height: 5.6, roof: '#a39c90' },
    { at: [297, -60], style: 'tower', wall: '#857a70', columns: ['plain'], balcony: null, height: 17, roof: '#8a9a86' },
    { at: [-92, 51], style: 'inter', wall: '#ebe9e4', height: 14.6, columns: ['oldArch', 'flatWindow', 'interDoor'], balcony: 'iron' },
    { at: [-55, 1], style: 'inter', wall: '#ba947f', height: 12, columns: ['decoWindowWhite'], balcony: 'solid' },
    { at: [-38, -15], style: 'old', wall: '#d8b0a8', height: 11.4, columns: ['oldWindowWhite', 'oldDoorWhite'], balcony: 'iron' },
    {
      at: [-45, -6], ...MINT, height: 12.8, storeys: 2, columns: ['oldWindowWhite', 'oldDoorWhite', 'oldDoorWhite', 'oldWindowWhite'], balcony: 'iron',
      add: [
        { at: [-52.2, -7.5], size: [3.4, 2.4], turn: -46, sides: 8, from: 3.9, to: 13.6, storeys: 2, cap: ['d', 1.5], ...MINT, columns: ['oldWindowWhite'] },
        { at: [-46.8, -13.2], size: [3.4, 2.4], turn: -46, sides: 8, from: 3.9, to: 13.6, storeys: 2, cap: ['d', 1.5], ...MINT, columns: ['oldWindowWhite'] },
      ],
    },
    // Further west: the turquoise corner house, the ochre and pink fronts, the round yellow end.
    {
      at: [-260, 102], style: 'old', wall: '#7eb9b5', height: 9.5, columns: ['oldWindowWhite'], balcony: 'iron', mansard: '#4f8f8b',
      add: [{ at: [-254.5, 97.5], size: [5, 5], sides: 8, from: 9, to: 14, cap: ['d', 3], style: 'old', wall: '#7eb9b5', columns: ['oldWindowWhite'], roof: '#7a3b36' }],
    },
    { at: [-270, 68], style: 'old', wall: '#c2a777', height: 13.6, columns: ['oldWindowWhite', 'oldWindowWhite', 'decoWindowWhite'], balcony: null },
    { at: [-257, 71], style: 'old', wall: '#d1a8ab', height: 12.8, columns: ['oldWindowWhite', 'oldWindowWhite', 'oldDoorWhite'], balcony: 'iron' },
    { at: [-233, 61], style: 'old', wall: '#d8bcbf', columns: ['oldWindowWhite'], balcony: null },
    { at: [-233, 32], style: 'old', wall: '#b46369', columns: ['columnWhite'], balcony: null },
    { at: [-319, 108], style: 'old', wall: '#ddcfab', height: 20, columns: ['oldWindowWhite'], balcony: null },
    // Churches.
    { at: [-55, -53], style: 'church', wall: '#d9d5cb', roof: '#6d9484', columns: ['churchWindow'], add: [{ at: [-49, -54], size: [8, 8], sides: 12, from: 9, to: 14, cap: ['d', 3.6], style: 'church', wall: '#dfdcd1', roof: '#5f8a78' }] },
    { at: [-44, 161], style: 'church', wall: '#f2f0eb', roof: '#7d6a58', add: [{ at: [-54, 164.5], size: [4.4, 4.4], turn: -20, sides: 8, from: 6, to: 14.5, cap: ['y', 3.4], style: 'church', wall: '#f2f0eb', roof: '#5f8a78' }] },
    { at: [-219, 297], style: 'church', wall: '#d3c9b1', add: [{ at: [-224.5, 281.5], size: [5.4, 5.4], turn: -18, from: 6, to: 19.5, cap: ['y', 9], style: 'church', wall: '#d6ccae', roof: '#3f4348' }] },
    { at: [35, -346], style: 'brick', columns: ['brickWindow', 'brickBlank'], roof: '#5a5f63' },
    { at: [287, -362], style: 'church', wall: '#c6ac7b', height: 10.5, add: [{ at: [295.5, -370], size: [2.6, 2.6], turn: 45, from: 9, to: 15, cap: ['y', 7], style: 'church', wall: '#946759', roof: '#7f938c' }] },
    // Schools, the gallery, the station and single houses.
    { at: [305, -374], style: 'old', wall: '#c8ad7a', columns: ['oldWindow'], balcony: null },
    { at: [323, -356], style: 'old', wall: '#c8ad7a', columns: ['oldWindow'], balcony: null },
    { at: [-1, 200], style: 'old', wall: '#d0ae7e', height: 9, columns: ['oldWindow'], balcony: null },
    { at: [61, -321], style: 'brick', height: 14, columns: ['brickWindow'], roof: '#7d9486' },
    // Pink corner house on Sevastopol square: a round corner that rises above the roof, and a gable on each front.
    {
      at: [68, -168], ...PINK, height: 14.4, storeys: 3, columns: ['oldWindowWhite', 'oldWindowWhite', 'decoWindowWhite'], shops: true,
      add: [
        { at: [74.1, -171.3], size: [8, 8], sides: 14, from: 3.9, to: 17.4, storeys: 4, cap: ['d', 1.1], ...PINK, columns: ['oldWindowWhite'] },
        { at: [69.4, -164.2], size: [8, 3.2], turn: -41, from: 13.8, to: 15.8, cap: ['y', 2.2], ...PINK, columns: ['plain'] },
        { at: [69.7, -177.6], size: [6, 3.2], turn: 44, from: 13.8, to: 15.8, cap: ['y', 2.2], ...PINK, columns: ['plain'] },
      ],
    },
    {
      at: [-412, 681], style: 'old', wall: '#a35955', height: 10.5, storeys: 1, columns: ['columnWhite', 'oldArchWhite'], ground: ['stoneBlank', 'groundOld'], balcony: null, roof: '#b0573c',
      add: [
        { at: [-421, 677.5], size: [5.4, 5.4], turn: 2, from: 1.2, to: 31, storeys: 5, style: 'old', wall: '#a35955', columns: ['columnWhite'], balcony: null, cap: ['d', 4], roof: '#8b9597' },
        { at: [-410, 679], size: [14, 10], turn: 2, from: 1.2, to: 14, style: 'stone', cap: ['y', 2.4], columns: ['churchWindow'], roof: '#8b9597' },
      ],
    },
    { at: [-662, 109], style: 'old', wall: '#b2bca6', height: 9.5, columns: ['oldWindowWhite', 'oldArchWhite'], balcony: 'iron', mansard: '#5b4a40' },
    { at: [-18, 26], style: 'timber', height: 7, storeys: 1, roof: '#8d5a41' },
    { at: [324, -394], style: 'old', wall: '#dbc9a9', columns: ['oldArchWhite', 'oldWindowWhite'], balcony: 'iron', add: [{ at: [316.5, -394.5], size: [3.6, 3.6], sides: 8, from: 3.9, to: 13.5, cap: ['y', 3.6], style: 'old', wall: '#dbc9a9', columns: ['oldWindowWhite'], roof: '#6b625a' }] },
  ],
  sofia: SOFIA_PORTRAITS,
};

function massRing(m: Mass): number[] {
  const [w, d] = [m.size[0] / 2, m.size[1] / 2];
  const n = m.sides ?? 4;
  const cut = Math.min(w, d) * 0.36;
  const pts: [number, number][] = n === 4 ? [[-w, -d], [w, -d], [w, d], [-w, d]]
    : n === 8 ? [[-w + cut, -d], [w - cut, -d], [w, -d + cut], [w, d - cut], [w - cut, d], [-w + cut, d], [-w, d - cut], [-w, -d + cut]]
      : Array.from({ length: n }, (_, i) => [Math.cos((i / n) * 2 * Math.PI) * w, Math.sin((i / n) * 2 * Math.PI) * d]);
  const a = ((m.turn ?? 0) * Math.PI) / 180;
  return pts.flatMap(([x, z]) => [m.at[0] + x * Math.cos(a) - z * Math.sin(a), m.at[1] + x * Math.sin(a) + z * Math.cos(a)]);
}

export const masses = (b: Building, add: readonly Mass[] = []): Building[] => add.map((m) => {
  const [roof, rise] = m.cap ?? [undefined, 0];
  return { rings: [massRing(m)], y: b.y, base: m.from, height: m.to + rise, roof, roofHeight: rise || undefined, portrait: { ...m, height: undefined }, guest: b.guest };
});

/** Give the buildings of a map their portraits, and add the parts that are missing. Returns how many portraits found their building. */
export function applyPortraits(map: Pick<CityMap, 'buildings'>, list: Portrait[]): number {
  // A map is kept between runs.
  if (map.buildings.some((b) => b.portrait && list.includes(b.portrait))) return 0;
  const parts: Building[] = [];
  let found = 0;
  for (const p of list) {
    const b = map.buildings.find((q) => q.base < 1 && !q.portrait && pointInArea(p.at[0], p.at[1], q));
    if (!b) continue;
    found++;
    b.portrait = p;
    b.roof = p.style === 'church' ? b.roof : undefined;
    if (p.height) b.height = p.height;
    if (p.whole)
      for (const q of map.buildings)
        if (!q.portrait && (pointInArea(p.at[0], p.at[1], q) || pointInArea(...middle(q.rings[0]), b))) q.portrait = { ...p, height: undefined, storeys: undefined, add: undefined };
    parts.push(...masses(b, p.add));
  }
  map.buildings.push(...parts);
  return found;
}
