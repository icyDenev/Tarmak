import type { Mass, Look, Portrait } from './facade/portraits';

/** Lead and copper roofs, gilding. */
const COPPER = '#7ba08e', LEAD = '#858b8c', GOLD = '#d9a531';
const NEVSKY = { style: 'church', wall: '#ffffff', columns: ['churchTwin'], shops: false, flat: true, roof: COPPER } as const;
const LARGO = { style: 'stone', wall: '#f2eada', columns: ['stoneWindow', 'pilaster', 'pilaster'], ground: ['arcadeDark'], flat: true, roof: '#7a7468', shops: false } as const;
const PARTY = { style: 'stone', wall: '#f3ecdc', columns: ['pilaster'], flat: true, roof: '#7a7468', shops: false } as const;
const THEATRE = { style: 'old', wall: '#a85a50', columns: ['theatreBay'], balcony: null, shops: false, roof: '#6d7f74' } as const;
const PALACE = { style: 'old', wall: '#ecdcae', columns: ['oldWindowWhite', 'oldArchWhite'], balcony: null, shops: false } as const;
const UNIVERSITY = { style: 'stone', wall: '#f6f0e2', columns: ['stoneWindow', 'stoneWindow', 'pilaster'], shops: false, mansard: COPPER, roof: COPPER } as const;
const BATHS = { style: 'church', wall: '#f3e8cc', columns: ['bandArch'], ground: ['bandArch'], shops: false } as const;
const OCTAGON = { ...BATHS, storeys: 1, sides: 8, roof: '#857b70' } as const;
const SYNOD = { ...BATHS, columns: ['synodArch'], ground: ['synodArch'], roof: '#8a5a48' } as const;
const SYNAGOGUE = { ...BATHS, wall: '#efe9de', roof: '#45494c' } as const;
const NEDELYA = { style: 'church', wall: '#c9c0b1', columns: ['stoneBlank', 'churchRow', 'stoneBlank'], ground: ['stoneBlank'], shops: false, roof: '#8fae9c' } as const;
const RUSSIAN = { style: 'church', wall: '#ffffff', columns: ['churchRow'], ground: ['plain'], shops: false, flat: true, roof: '#4f8a68' } as const;
const BRICK = { style: 'brick', wall: '#ffffff', columns: ['brickArch'], ground: ['brickArch'], shops: false, flat: true, roof: '#8fae9c' } as const;
const SEVEN = { ...BRICK, style: 'banded', columns: ['sevenArch', 'sevenBlank'], ground: ['sevenArch', 'sevenBlank'], roof: LEAD } as const;
const SEVEN_ROW = { style: 'church', wall: '#e4dccd', columns: ['churchRow'], ground: ['churchRow'], shops: false, storeys: 1, roof: LEAD } as const;
const PARLIAMENT = { style: 'old', wall: '#fffdf6', columns: ['oldWindowWhite'], balcony: null, shops: false, flat: true, roof: '#8f9793' } as const;
const GLAZED = { style: 'glass', wall: '#c9d6d8', shops: false, roof: '#9fb4b8', top: 3, rise: 2 } as const;
const ACADEMY = { style: 'old', wall: '#f8e2ac', columns: ['oldArchWhite'], balcony: null, shops: false, roof: '#8a4a3a' } as const;
const CLUB = { style: 'old', wall: '#f6e3b4', columns: ['oldArchWhite', 'oldWindowWhite'], balcony: null, shops: false, roof: '#8b8f90' } as const;
const GALLERY = { style: 'stone', wall: '#fbf8ee', columns: ['stoneWindow', 'pilaster'], flat: true, shops: false, roof: '#4a5154' } as const;
const CIVIC = { style: 'stone', flat: true, shops: false } as const;

/** A drum with a dome. */
const domed = (x: number, z: number, d: number, from: number, to: number, rise: number, look: Look): Mass => ({ at: [x, z], size: [d, d], sides: 14, from, to, cap: ['d', rise], ...look });

/** What the parts of the well-known buildings really look like; see `clearPlaces` for the Varna ones. Found by the middle of their corners and their height in the map data. */
export interface Piece extends Look {
  of: [x: number, z: number, h: number];
  /** New bottom, top and rise of the dome. */
  base?: number;
  top?: number;
  rise?: number;
  /** Not there in reality. */
  gone?: boolean;
  mansard?: string;
  shops?: boolean;
  add?: Mass[];
}
export const SOFIA_PIECES: readonly Piece[] = [
  // Alexander Nevsky: gilded domes over the bell tower and the middle, green copper on the rest.
  {
    of: [522, -144, 15], ...NEVSKY, top: 8.8, storeys: 1, columns: ['churchRow'],
    add: [
      { at: [527, -144.5], size: [28, 33], turn: 10, from: 8.6, to: 16, storeys: 1, ...NEVSKY },
      { at: [526, -144], size: [25, 25], turn: 10, sides: 8, from: 15.8, to: 27.4, storeys: 2, ...NEVSKY, columns: ['stoneBlank'] },
      { at: [489.5, -151.3], size: [11, 17], turn: 10, from: 8.6, to: 17, storeys: 1, ...NEVSKY },
      ...([[495, -139.8], [498.6, -160]] as const).map(([x, z]): Mass => ({ at: [x, z], size: [8.6, 8.6], turn: 10, sides: 8, from: 8.6, to: 20.5, cap: ['d', 4], storeys: 2, ...NEVSKY })),
    ],
  },
  { of: [493, -150, 20], ...NEVSKY, top: 12.4, storeys: 2, columns: ['churchRow'] },
  { of: [505, -148, 31], ...NEVSKY, base: 12.2, top: 18, storeys: 1, columns: ['churchRow'] },
  { of: [494, -150, 41.5], ...NEVSKY, base: 12.2, top: 38.6, storeys: 3 },
  { of: [493, -151, 50.5], ...NEVSKY, base: 38.4, top: 50.5, rise: 4.6, storeys: 1, columns: ['churchRow'], roof: GOLD },
  { of: [526, -144, 40], ...NEVSKY, base: 27.2, top: 43.5, rise: 9.4, storeys: 1, columns: ['churchRow'], roof: GOLD },
  { of: [524, -138, 26], ...NEVSKY, base: 15.8, top: 27, rise: 6.4, storeys: 1, columns: ['churchRow'] },
  { of: [527, -151, 31], ...NEVSKY, base: 15.8, top: 27, rise: 6.4, storeys: 1, columns: ['churchRow'] },
  { of: [533, -142, 31], ...NEVSKY, base: 15.8, top: 27, rise: 6.4, storeys: 1, columns: ['churchRow'] },
  { of: [540, -141, 20], ...NEVSKY, base: 8.6, top: 17.5, rise: 4, storeys: 1, columns: ['churchRow'] },
  { of: [532, -126, 19], ...NEVSKY, base: 8.6, top: 17, rise: 4, storeys: 1, columns: ['churchRow'] },
  { of: [538, -157, 19], ...NEVSKY, base: 8.6, top: 17, rise: 4, storeys: 1, columns: ['churchRow'] },
  { of: [488, -131, 11], gone: true, style: 'church' },
  { of: [495, -169, 11], gone: true, style: 'church' },
  // The former party headquarters: columns in front, a stepped tower with a spire behind them.
  { of: [-106, -320, 24.1], ...PARTY, top: 24 },
  { of: [-116, -310, 24.1], ...PARTY, top: 24, gone: true },
  { of: [-154, -319, 27.4], ...PARTY, top: 27.4 },
  { of: [-154, -319, 34], ...PARTY, top: 34 },
  { of: [-154, -319, 37.3], ...PARTY, top: 38 },
  { of: [-154, -319, 43.9], ...PARTY, top: 45 },
  // Glass domes over the Roman streets below the Largo.
  { of: [-255, -344, 17.5], ...GLAZED }, { of: [-273, -348, 17.5], ...GLAZED }, { of: [-290, -353, 4.3], ...GLAZED },
  { of: [193, -119, 4.3], gone: true, style: 'church' },
  // A terrace that the map has as a building.
  { of: [508, 20, 4.3], ...PARLIAMENT, top: 8.4, storeys: 1 },
  // Old mosque, now the archaeological museum: nine low domes of lead.
  { of: [-159, -213, 10], ...CIVIC, wall: '#cfc0a6', columns: ['churchWindow'], roof: LEAD, top: 11 },
  ...([[-172, -216], [-162, -221], [-151, -225], [-168, -206], [-158, -210], [-147, -214], [-164, -195], [-153, -199], [-142, -203]] as const).map(([x, z]): Piece => ({ of: [x, z, 11], style: 'church', wall: '#cfc0a6', roof: LEAD, base: 10.5, top: 14.6, rise: 3 })),
  // Banya Bashi mosque.
  {
    of: [-319, -553, 7.6], ...SEVEN, columns: ['sevenBlank'], base: 14.4, top: 21, rise: 5.6, storeys: 1,
    add: [
      { at: [-319, -553], size: [19.4, 19.4], turn: 10, from: 0, to: 11.2, ...SEVEN, storeys: 2 },
      { at: [-319, -553], size: [17.8, 17.8], turn: 10, sides: 8, from: 11, to: 14.6, ...SEVEN, storeys: 1 },
    ],
  },
  { of: [-327, -555, 4.3], ...SEVEN, top: 6, flat: true },
  { of: [-338, -557, 27.4], gone: true, style: 'brick' },
  // Ends of the university's wings.
  { of: [676, 109, 17.5], ...UNIVERSITY, columns: ['pilaster'], mansard: undefined, flat: true, top: 22 },
  { of: [680, 129, 17.5], ...UNIVERSITY, mansard: undefined, top: 24, rise: 3.5 },
  { of: [674, 88, 17.5], ...UNIVERSITY, mansard: undefined, top: 24, rise: 3.5 },
  { of: [716, 179, 10.9], ...UNIVERSITY, columns: ['pilaster'], mansard: undefined, flat: true, top: 19.5 },
  // Academy of sciences.
  { of: [448, 27, 14.2], ...ACADEMY, top: 21, rise: 5, storeys: 3, roof: '#46484c' },
  { of: [464, -42, 14.2], ...ACADEMY, top: 21, rise: 5, storeys: 3, roof: '#46484c' },
  { of: [461, -8, 10.9], ...ACADEMY, top: 18.6, storeys: 3, flat: true },
  // Holy Seven church: brown brick with a wide low dome, a turret on each corner and a tall belfry over the door.
  { of: [91, 505, 10.9], gone: true, ...SEVEN },
  { of: [91, 505, 17.5], ...SEVEN, storeys: 1, top: 11.6, add: [
    domed(91.3, 505.4, 17.6, 11.4, 15.6, 5, SEVEN_ROW),
    domed(90.4, 518.5, 4.8, 11.4, 17.6, 1.9, SEVEN_ROW),
    domed(78.2, 504.5, 4.8, 11.4, 17.6, 1.9, SEVEN_ROW),
    domed(104.4, 506.3, 4.8, 11.4, 17.6, 1.9, SEVEN_ROW),
    domed(92.2, 492.3, 4.8, 11.4, 17.6, 1.9, SEVEN_ROW),
    { at: [80.8, 493.3], size: [17.5, 7.6], turn: -41, from: 0, to: 7.2, storeys: 1, ...SEVEN },
    domed(75.6, 497.4, 6.4, 7, 10.6, 2.4, SEVEN_ROW),
    domed(85.5, 488.7, 6.4, 7, 10.6, 2.4, SEVEN_ROW),
    domed(99.7, 515.1, 11, 0, 8.6, 3.2, { ...SEVEN_ROW, storeys: 1, ground: ['sevenBlank'] }),
  ] },
  { of: [78, 491, 18], ...SEVEN, storeys: 2, columns: ['sevenBlank'], ground: ['sevenBlank'], top: 14.4, add: [domed(78.4, 491, 6.6, 14.2, 19.4, 2.8, SEVEN_ROW)] },
  // The towers over the crossing of St Sofia, and the small parts of the rotunda.
  { of: [411, -222, 14.2], storeys: 1, ...BRICK, top: 14.5 },
  { of: [411, -222, 17.5], storeys: 1, ...BRICK, top: 17 },
  { of: [-298, -266, 15], ...BRICK, flat: false, columns: ['brickBlank', 'brickArch', 'brickBlank'], top: 13.4, rise: 3.2, storeys: 2, roof: '#a5573f' },
  { of: [-292, -269, 4.3], ...BRICK, top: 5, flat: true },
  { of: [-295, -259, 4.3], ...BRICK, top: 5, flat: true },
  { of: [-295, -265, 8], ...BRICK, columns: ['brickBlank', 'brickArch', 'brickBlank'], ground: ['brickBlank'], top: 7, rise: 1, roof: '#7a5a48' },
  { of: [-34, 16, 4.3], ...THEATRE, top: 7, flat: true },
  { of: [-23, 2, 4.3], ...THEATRE, top: 7, flat: true },
];

/** Well-known buildings of Sofia. Positions are metres east and south of the map's centre. */
export const SOFIA_PORTRAITS: Portrait[] = [
  // The Largo.
  { at: [-302, -461], ...LARGO, height: 26 },
  { at: [-230, -382], ...LARGO, height: 26 },
  { at: [-270, -300], ...LARGO, height: 25 },
  { at: [-350, -290], ...LARGO, height: 25 },
  { at: [-320, -240], ...LARGO, height: 25 },
  { at: [-363, -284], ...LARGO, height: 5 },
  // National Theatre.
  { at: [-10, 20], ...THEATRE, height: 14.2, storeys: 1, flat: true },
  { at: [-5, 49], ...THEATRE, height: 14.2, storeys: 1, flat: true }, { at: [16, 24], ...THEATRE, height: 14.4, storeys: 1, mansard: '#66756b' }, { at: [6, 36], ...THEATRE, height: 18, columns: ['plain'], mansard: '#66756b' },
  // Royal palace, now the National Gallery.
  { at: [60, -190], ...PALACE, height: 9.6, storeys: 1, mansard: '#737b7c' },
  { at: [-178, 0], ...PALACE, wall: '#ddd2b6', height: 10, flat: true },
  // St Nedelya: one wide dome, a bell tower over the west door, small domes at the corners.
  {
    at: [-420, -245], ...NEDELYA, height: 11, storeys: 1,
    add: [
      // The body steps up to a wide drum whose sixteen white arches carry a shallow dome.
      { at: [-416, -245], size: [23, 24.6], turn: 6.7, from: 10.8, to: 15, storeys: 1, ...NEDELYA, columns: ['stoneBlank'] },
      { at: [-416, -245], size: [18.6, 18.6], turn: 6.7, sides: 8, from: 14.8, to: 18.2, storeys: 1, ...NEDELYA, columns: ['stoneBlank'] },
      { at: [-416, -245], size: [17.6, 17.6], sides: 16, from: 18, to: 22.4, cap: ['d', 4.6], storeys: 1, ...NEDELYA, wall: '#efe6d4', columns: ['churchRow'] },
      { at: [-436.5, -247], size: [7.4, 7.4], turn: 6, from: 3, to: 17.6, cap: ['d', 2.4], storeys: 3, ...NEDELYA, columns: ['stoneBlank'] },
    ],
  },
  // Russian church of St Nicholas.
  {
    at: [199, -132], ...RUSSIAN, height: 8.4, storeys: 1,
    add: [
      { at: [199, -132], size: [10.6, 10.6], turn: -63, from: 8.2, to: 13, storeys: 1, ...RUSSIAN, columns: ['plain'] },
      { at: [199, -132], size: [5.8, 5.8], sides: 12, from: 12.8, to: 18.4, cap: ['y', 5.6], storeys: 1, ...RUSSIAN },
      ...([[194.5, -130], [201, -127.2], [197.2, -137], [203.6, -133.8]] as const).map(([x, z]): Mass => ({ at: [x, z], size: [2.3, 2.3], sides: 10, from: 12.8, to: 15, storeys: 1, ...RUSSIAN, columns: ['plain'] })),
    ],
  },
  // St Sofia, the red basilica that gave the city its name.
  { at: [395, -226], ...BRICK, height: 9.6, storeys: 1, add: [{ at: [393, -225.7], size: [25, 11.5], turn: 9.5, from: 9.4, to: 13.6, storeys: 1, ...BRICK }] },
  // Synagogue: an eight-sided dome with a turret at each corner.
  {
    at: [-455, -636], ...SYNAGOGUE, height: 14.5, storeys: 1, flat: true,
    add: [
      { at: [-455, -636], size: [24, 24], turn: 12, sides: 8, from: 14, to: 17.6, cap: ['d', 9.4], storeys: 1, ...SYNAGOGUE, columns: ['churchRow'] },
      { at: [-455, -636], size: [5, 5], sides: 10, from: 25.6, to: 28.4, cap: ['d', 2], storeys: 1, ...SYNAGOGUE, columns: ['churchRow'] },
      ...([[-442.5, -621.5], [-436.8, -642.8], [-467.4, -649.6], [-473, -629]] as const).map(([x, z]): Mass => ({ at: [x, z], size: [7.4, 7.4], turn: 12, sides: 8, from: 3, to: 15.6, cap: ['d', 3.4], storeys: 1, ...SYNAGOGUE })),
    ],
  },
  // Market hall with its clock tower.
  { at: [-385, -607], ...BATHS, height: 9.4, storeys: 1, roof: '#8d5140' },
  // Central baths, now the museum of the city.
  // One tall storey under red tiles, an octagon with a dome behind the great arch of the entrance, a small one at each corner.
  {
    at: [-212, -531], ...BATHS, height: 10.4, storeys: 1, columns: ['bathBay'], ground: ['bandBlank'], roof: '#a4483a',
    add: [
      domed(-234, -535.4, 11.4, 10, 17.6, 5, { ...OCTAGON, storeys: 2 }),
      { at: [-242, -537], size: [16.4, 8], turn: -78, from: 0, to: 11.6, ...BATHS, columns: ['bandBlank'], ground: ['bandBlank'], flat: true, storeys: 2, roof: '#6d665c' },
      domed(-245.5, -506.5, 9.6, 10, 13.6, 3.6, OCTAGON), domed(-231.5, -567, 9.6, 10, 13.6, 3.6, OCTAGON),
    ],
  },
  // Palace of the Holy Synod.
  { at: [394, -105], ...SYNOD, height: 13.5, storeys: 2, add: [{ at: [390.8, -122], size: [11.4, 5], turn: 10.5, from: 0, to: 15.6, ...SYNOD, columns: ['synodBlank'], storeys: 3, flat: true }] },
  { at: [-330, -176], ...BATHS, wall: '#eadfce', height: 14, roof: '#8d5140' },
  // Courts.
  { at: [-531, -90], ...CIVIC, wall: '#f6f0e4', columns: ['pilaster'], height: 24, roof: '#8f897c' },
  // University and the National Library behind it.
  { at: [700, 112], ...UNIVERSITY, height: 20.5 }, { at: [713, 160.5], ...UNIVERSITY, height: 17 }, { at: [672, 60], ...UNIVERSITY, height: 17 },
  { at: [780, 0], ...CIVIC, wall: '#f7ecd2', columns: ['pilaster'], height: 15.5, roof: '#a39f94' },
  // Parliament.
  { at: [524, -13], ...PARLIAMENT, height: 13.6, storeys: 2 },
  // Academy of sciences.
  { at: [453, -25], ...ACADEMY, height: 11.6, storeys: 1 }, { at: [412, -15.5], ...ACADEMY, height: 14 },
  // The hotel that bends round the square.
  { at: [500, 170], style: 'grid', wall: '#e9e6dd', height: 9, flat: true, shops: false }, { at: [480, 143], style: 'grid', wall: '#efece4', height: 28, flat: true, shops: false },
  { at: [326, -355], ...CIVIC, wall: '#e6decc', height: 19, columns: ['stoneWindow', 'pilaster'], roof: '#8f897c' },
  // Military club: a square tower with a balustrade at the crossing, a two-storey loggia on the boulevard.
  { at: [275, -82], ...CLUB, height: 14.6, storeys: 3, add: [{ at: [305.6, -83.2], size: [9.4, 9.4], turn: 26, from: 3, to: 21, storeys: 4, ...CLUB, flat: true }] },
  // National Bank.
  {
    at: [-110, -190], ...CIVIC, wall: '#efe4cb', columns: ['bankWindow'], ground: ['bankWindow'], storeys: 4, height: 21, roof: '#7a7468',
    add: [{ at: [-121.5, -219.5], size: [15.6, 14], turn: 37.8, from: 17, to: 30, storeys: 3, ...CIVIC, wall: '#efe4cb', columns: ['bankWindow', 'bankWindow'], roof: '#7a7468' }],
  },
  // Round corners with domes along the yellow boulevard.
  {
    at: [207, -61], style: 'old', wall: '#f0d6ab', height: 20.8, storeys: 4, columns: ['oldWindowWhite'], balcony: null, shops: true, roof: '#7f8688', flat: true,
    add: [{ at: [216.6, -69], size: [10, 10], sides: 16, from: 3.6, to: 23, storeys: 5, cap: ['d', 4], style: 'old', wall: '#f0d6ab', columns: ['oldWindowWhite'], balcony: null, roof: '#767f84' }],
  },
  {
    at: [170, -79], style: 'old', wall: '#e4dccf', height: 24.1, columns: ['oldWindowWhite', 'oldDoorWhite'], balcony: 'iron', shops: true, mansard: '#7d878b',
    add: [{ at: [170.2, -94.2], size: [10.4, 10.4], sides: 12, from: 3.6, to: 26, storeys: 6, style: 'old', wall: '#e4dccf', columns: ['oldDoorWhite'], balcony: null, flat: true, roof: '#7d878b' }],
  },
  { at: [-170, -188], ...CIVIC, wall: '#cdc7b8', height: 19 },
  // Hotels and offices round the City Garden.
  { at: [-137, 42], style: 'grid', wall: '#d9d2bf', height: 29, flat: true, shops: true },
  { at: [109, -122], style: 'stone', wall: '#e4dac4', height: 20, flat: true, shops: true, columns: ['stoneWindow'] },
  { at: [-207, 88], ...CIVIC, wall: '#d5ccb9', height: 19, columns: ['pilaster', 'stoneWindow'] },
  { at: [-120.5, 157], ...CIVIC, wall: '#c9c5ba', height: 22 },
  { at: [-190, 330], style: 'stone', wall: '#d9cfba', height: 21, flat: true, shops: true, columns: ['stoneWindow'] },
  // National Gallery's white wing, and the Academy of Arts.
  {
    at: [628, -188], ...GALLERY, height: 20, storeys: 3,
  },
  {
    at: [655, -222], ...GALLERY, height: 14, storeys: 2,
    add: [{ at: [634.8, -229.5], size: [14.6, 14.6], turn: 10.4, from: 0, to: 18, storeys: 3, ...GALLERY }, { at: [619.9, -147.4], size: [14.6, 14.6], turn: 10.4, from: 0, to: 18, storeys: 3, ...GALLERY }],
  },
  { at: [637, -31], style: 'old', wall: '#e9cf97', columns: ['oldArchWhite'], balcony: null, shops: false, height: 14.5, roof: '#a5573f' },
];
