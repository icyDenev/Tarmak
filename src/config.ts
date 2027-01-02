import type { CarModel } from './vehicles/carFormat';
import type { StyleId } from './world/facade/plan';
import type { Paving } from './world/ground';
import { SOFIA_PAVING } from './world/sofiaStreets';

export type CityId = 'miami' | 'miami-beach' | 'nyc' | 'sofia' | 'varna';
export type TimeId = 'day' | 'golden' | 'night';
export type WeatherId = 'clear' | 'rain' | 'snow';
export type ModeId = 'drive' | 'wanted';
export type QualityId = 'high' | 'medium' | 'low';
export type SteeringId = 'tilt' | 'buttons' | 'wheel';

export interface Grade {
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  contrast: number;
  saturation: number;
  vignette: number;
}

export interface CityConfig {
  id: CityId;
  name: string;
  district: string;
  blurb: string;
  /** Yellow centre lines and US-style mast signals. */
  american: boolean;
  tree: 'palm' | 'boulevard' | 'street';
  /** Building styles with weights, by height. European districts use them for the distant scenery only; see `styleOf`. */
  facades: Record<'low' | 'mid' | 'tower', StyleId[]>;
  /** Circle around the historic centre, in local metres. */
  oldTown?: { x: number; z: number; r: number };
  /** Building styles of the old town by height: above 20 m, above 13.5 m and lower. */
  oldTownMix?: Record<'high' | 'mid' | 'low', [StyleId, number][]>;
  /** Wall colours that differ from what is usual for a style. */
  tints?: Partial<Record<StyleId, string[]>>;
  /** Houses of the 1930s have bay windows over the pavement. */
  bayWindows?: boolean;
  /** Mountains on the horizon. */
  mountains?: boolean;
  wallTints: string[];
  roofTints: string[];
  hipRoofs: boolean;
  litWindows: number;
  taxi: string;
  taxiShare: number;
  lamp: string;
  grade: Grade;
  sign: { bg: string; fg: string };
  /** Slabs instead of cobbles on pedestrian streets and squares. */
  paving?: Paving;
  /** Colour cast of the pavements, and streets with yellow kerbs. */
  dress?: { walk?: [number, number, number]; yellowKerbs?: string[] };
}

const miamiBase = {
  name: 'Miami',
  american: true,
  tree: 'palm' as const,
  wallTints: ['#f4ead8', '#f7d9cf', '#cfe8e4', '#f6efb9', '#e3dcef', '#ffffff', '#d9e6ee'],
  roofTints: ['#b9b3a6', '#8f8c86', '#d8d4ca'],
  hipRoofs: false,
  taxi: '#f2c21a',
  taxiShare: 0.05,
  lamp: '#ffc890',
  grade: {
    lift: [0.0, 0.008, 0.014], gamma: [1.03, 1.02, 1.03], gain: [1.08, 1.01, 1.03],
    contrast: 1.07, saturation: 1.2, vignette: 0.32,
  } as Grade,
  sign: { bg: '#0b6b3a', fg: '#ffffff' },
};

export const CITIES: CityConfig[] = [
  {
    ...miamiBase, id: 'miami', district: 'Brickell and Biscayne Blvd', blurb: 'Glass towers, palms and the bay',
    facades: { low: ['mimo', 'mimo', 'medit', 'deco'], mid: ['condo', 'office', 'condo', 'office', 'mimo'], tower: ['condo', 'condo', 'office'] },
    litWindows: 0.42,
  },
  {
    ...miamiBase, id: 'miami-beach', district: 'Ocean Drive', blurb: 'Neon art deco by the Atlantic',
    facades: { low: ['deco', 'deco', 'deco', 'medit', 'mimo'], mid: ['deco', 'mimo', 'condo'], tower: ['condo'] },
    litWindows: 0.5,
    dress: { walk: [1.12, 0.86, 0.8], yellowKerbs: ['Ocean Drive'] },
  },
  {
    id: 'nyc', name: 'New York', district: 'Midtown Manhattan', blurb: 'Avenue canyons and steam',
    american: true, tree: 'street', paving: { red: [] },
    facades: { low: ['nyTenement', 'nyTenement', 'nyBrownstone', 'nyLoft'], mid: ['nyPrewar', 'nyLoft', 'nyFlats'], tower: ['nyGlass', 'nyFlats', 'nyDeco', 'nyMullion', 'nyPunched'] },
    wallTints: ['#ffffff', '#e9dfd2', '#d8c9b8', '#cfd4d8', '#c7b8a6', '#e6e2da'],
    roofTints: ['#5d5a57', '#77716a', '#4a4a4c'], hipRoofs: false,
    litWindows: 0.5,
    taxi: '#f7b500', taxiShare: 0.38, lamp: '#ffd2a0',
    grade: {
      lift: [-0.012, -0.008, 0.002], gamma: [0.99, 0.99, 1.02], gain: [1.06, 1.01, 0.95],
      contrast: 1.15, saturation: 0.95, vignette: 0.42,
    },
    sign: { bg: '#0a5c36', fg: '#ffffff' },
  },
  {
    id: 'sofia', name: 'Sofia', district: 'Vitosha Blvd to Alexander Nevsky', blurb: 'Boulevards, domes and yellow paving',
    american: false, tree: 'boulevard',
    facades: { low: ['old', 'inter', 'flats'], mid: ['inter', 'flats', 'flats', 'new'], tower: ['panel'] },
    paving: SOFIA_PAVING,
    oldTown: { x: 0, z: 0, r: 1100 }, mountains: true, bayWindows: true,
    // The centre was built up anew with apartment houses in the 1930s.
    oldTownMix: { high: [['inter', 8], ['flats', 3], ['new', 1]], mid: [['inter', 7], ['old', 4], ['flats', 1], ['new', 1]], low: [['old', 7], ['inter', 3], ['new', 1]] },
    tints: {
      inter: ['#e2ded4', '#dcd7cd', '#ebe5d7', '#e6d9bd', '#d8d5ce', '#e6d5c4', '#d9dbcd', '#ede8dd', '#ded2c5', '#d2d0c9'],
      old: ['#f3e6c6', '#f5eddb', '#e8d2b4', '#efdcce', '#e0e4d4', '#e6e5de', '#efe4d3', '#e5c4b4', '#dbe0e0'],
    },
    wallTints: ['#f3dfb0', '#ecd0a0', '#f5ead2', '#dcc7a9', '#e9c9b4', '#d5d6c4'],
    roofTints: ['#a5492f', '#93422c', '#b25a3a', '#6f5a50'], hipRoofs: true,
    litWindows: 0.36,
    taxi: '#f5c400', taxiShare: 0.16, lamp: '#ffbf7a',
    grade: {
      lift: [0.006, 0.0, -0.008], gamma: [1.04, 1.01, 0.97], gain: [1.09, 1.02, 0.9],
      contrast: 1.06, saturation: 1.08, vignette: 0.34,
    },
    sign: { bg: '#1450a3', fg: '#ffffff' },
  },
  {
    id: 'varna', name: 'Varna', district: 'The whole city', blurb: 'From Hemus to St. Constantine and Helena',
    american: false, tree: 'boulevard',
    facades: { low: ['old', 'inter', 'new'], mid: ['flats', 'inter', 'new'], tower: ['panel'] },
    paving: { red: ['бул. Княз Борис I'] },
    oldTown: { x: -150, z: 250, r: 750 },
    wallTints: ['#f2ead8', '#dfe6ea', '#f0d9b5', '#cddbe0', '#efe3c6', '#e7cfc0'],
    roofTints: ['#a84f33', '#9a4a33', '#b8623f', '#77675e'], hipRoofs: true,
    litWindows: 0.34,
    taxi: '#f5c400', taxiShare: 0.14, lamp: '#ffc98c',
    grade: {
      lift: [-0.004, 0.002, 0.012], gamma: [0.99, 1.01, 1.05], gain: [1.05, 1.02, 1.0],
      contrast: 1.09, saturation: 1.08, vignette: 0.32,
    },
    sign: { bg: '#1450a3', fg: '#ffffff' },
  },
];
export const cityById = (id: CityId) => CITIES.find((c) => c.id === id) ?? CITIES[0];

export interface CarBody {
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  wheelRadius: number;
  /** Foot of the windscreen, where the bonnet camera sits. */
  cowl: { z: number; y: number };
  /** Middle of the roof, where light bars and taxi signs go. */
  roof: number;
}

export interface CarConfig {
  id: string;
  name: string;
  kind: string;
  blurb: string;
  topKmh: number;
  /** Peak acceleration, m/s². */
  accel: number;
  brake: number;
  /** Lateral grip in g. */
  grip: number;
  /** 0 = planted, 1 = tail-happy. */
  drift: number;
  mass: number;
  redline: number;
  cylinders: number;
  gears: number;
  colors: string[];
  body: CarBody;
  /** For a player's own car: the built-in car it sounds like, where its model comes from, and whose work it is. */
  sound?: string;
  load?: () => Promise<CarModel>;
  credit?: { title: string; author: string; licence: string; url: string } | null;
}

export const CARS: CarConfig[] = [
  {
    id: 'norda', name: 'Norda S', kind: 'Sport coupe', blurb: 'The all-rounder. Forgiving, quick, quiet.',
    topKmh: 250, accel: 7.6, brake: 11.5, grip: 1.12, drift: 0.45, mass: 1580, redline: 7000, cylinders: 6, gears: 7,
    colors: ['#1c4fb8', '#c9ced6', '#101216', '#b3121d', '#e9ecef', '#2f5d50'],
    body: { length: 4.53, width: 1.85, height: 1.29, wheelbase: 2.49, wheelRadius: 0.335, cowl: { z: 0.98, y: 0.93 }, roof: -0.41 },
  },
  {
    id: 'bulwark', name: 'Bulwark 427', kind: 'V8 muscle coupe', blurb: 'Huge torque, heavy tail, loud.',
    topKmh: 265, accel: 8.6, brake: 10.2, grip: 0.98, drift: 0.85, mass: 1760, redline: 6400, cylinders: 8, gears: 6,
    colors: ['#d1480f', '#14161a', '#8c1118', '#e7b416', '#3b4a54', '#f1f1ee'],
    body: { length: 4.53, width: 1.88, height: 1.24, wheelbase: 2.71, wheelRadius: 0.36, cowl: { z: 0.6, y: 0.95 }, roof: -0.51 },
  },
  {
    id: 'vento', name: 'Vento LR', kind: 'Mid-engine supercar', blurb: 'Fastest here. Light, low and sharp.',
    topKmh: 325, accel: 10.8, brake: 13.5, grip: 1.36, drift: 0.35, mass: 1390, redline: 8600, cylinders: 10, gears: 7,
    colors: ['#e8c500', '#c5121b', '#0c8f6a', '#f4f5f6', '#5b2bb5', '#111317'],
    body: { length: 4.5, width: 2.08, height: 1.18, wheelbase: 2.88, wheelRadius: 0.395, cowl: { z: 1.35, y: 0.8 }, roof: -0.15 },
  },
  {
    id: 'pip', name: 'Pip Turbo', kind: 'Hot hatch', blurb: 'Small, eager and easy to thread through traffic.',
    topKmh: 232, accel: 7.4, brake: 11.8, grip: 1.2, drift: 0.55, mass: 1240, redline: 7200, cylinders: 4, gears: 6,
    colors: ['#e33b2e', '#f2f3f4', '#1796c9', '#8bbf1f', '#23262b', '#ef8a17'],
    body: { length: 3.98, width: 1.72, height: 1.5, wheelbase: 2.58, wheelRadius: 0.29, cowl: { z: 1, y: 0.95 }, roof: -0.4 },
  },
  {
    id: 'massif', name: 'Massif X', kind: 'Performance SUV', blurb: 'Two tonnes. Shoves police cars aside.',
    topKmh: 248, accel: 7.1, brake: 10.6, grip: 1.02, drift: 0.4, mass: 2240, redline: 6600, cylinders: 8, gears: 8,
    colors: ['#2d3b2f', '#0f1114', '#dfe3e6', '#6d1f27', '#1f3a5f', '#b08d57'],
    body: { length: 4.86, width: 1.9, height: 1.71, wheelbase: 2.87, wheelRadius: 0.369, cowl: { z: 0.98, y: 1.12 }, roof: -0.35 },
  },
];
/** Cars the player brought along; see src/own. */
export const OWN_CARS: CarConfig[] = [];
export const carById = (id: string) => CARS.find((c) => c.id === id) ?? OWN_CARS.find((c) => c.id === id) ?? CARS[0];

export interface QualityConfig {
  pixelRatio: number;
  msaa: number;
  /** Reflection target as a fraction of the drawing buffer; 0 turns planar reflections off. */
  reflection: number;
  /** Steps of the rays that paint and glass send into the street, one ray per pixel (0 for none), and width of the panorama that rays draw for the rest. */
  rays: number;
  panorama: number;
  /** Shadow maps of growing reach, and texels along the side of each; 0 turns sun shadows off. */
  cascades: 0 | 2 | 4;
  shadow: number;
  /** Metres from the camera up to which the sun throws shadows. */
  shadowReach: number;
  /** Smooth the edges of shadows over more texels. */
  shadowSoft: boolean;
  /** Depth samples per point for ambient occlusion; 0 turns it off. */
  occlusion: number;
  volumetric: number;
  shafts: boolean;
  bloomLevels: number;
  viewDistance: number;
  propScale: number;
  traffic: number;
  lampMap: number;
  facade: number;
  interiors: boolean;
  aberration: boolean;
  /** Samples per point for depth of field and motion blur; 0 turns both off. */
  lens: number;
  rain: number;
  /** Clusters of spray in the air at once. */
  spray: number;
  /** Texels along the side of the map of ruts and wet prints, and of the waves on puddles (0 for none). */
  traces: number;
  waves: number;
  /** Steps taken to find the floor of a rut, which gives it visible depth. 0 shades it only. */
  relief: number;
  /** See `surfaceDetail` in cityMaterial.ts: 0 plain, 1 bumps under lamps and on walls, 2 raised stones as well. */
  bumps: number;
  smoke: SmokeConfig;
}

/** Simulated tyre smoke. Its cells are 3.5 cm wide near the car at every quality; see src/engine/tyreSmoke.ts. */
export interface SmokeConfig {
  /** Cells across and up in the box of small cells around the rear wheels. */
  fine: [number, number];
  /** Cells across and up in the bigger boxes around it. */
  outer: [number, number];
  /** Smoke cells to a side of each cell in which the movement of the air is worked out. */
  flow: 1 | 2;
  /** Rounds of evening out the air pressure. */
  rounds: number;
  /** Undo most of the blur that carrying smoke from cell to cell brings. */
  crisp: boolean;
  /** Most steps that a line of sight takes through the smoke. */
  steps: number;
}

export interface WeatherConfig {
  /** Water on the road, falling rain, falling and lying snow, 0..1. */
  wet: number;
  rain: number;
  snow: number;
  overcast: number;
  /** Extra haze, as a share of the clear-day amount. */
  haze: number;
  /** Tyre grip compared with a dry road. */
  grip: number;
}
export const WEATHER: Record<WeatherId, WeatherConfig> = {
  clear: { wet: 0, rain: 0, snow: 0, overcast: 0, haze: 0, grip: 1 },
  rain: { wet: 1, rain: 1, snow: 0, overcast: 0.85, haze: 1.6, grip: 0.8 },
  snow: { wet: 0.3, rain: 0, snow: 1, overcast: 1, haze: 3.2, grip: 0.45 },
};

export const QUALITY: Record<QualityId, QualityConfig> = {
  high: { pixelRatio: 2, msaa: 4, reflection: 0.5, rays: 44, panorama: 256, cascades: 4, shadow: 1536, shadowReach: 270, shadowSoft: true, occlusion: 12, volumetric: 0.5, shafts: true, bloomLevels: 6, viewDistance: 1500, propScale: 1, traffic: 22, lampMap: 2048, facade: 512, interiors: true, aberration: true, lens: 14, rain: 900, spray: 1500, traces: 2048, waves: 256, relief: 7, bumps: 2, smoke: { fine: [128, 48], outer: [96, 24], flow: 1, rounds: 14, crisp: true, steps: 80 } },
  medium: { pixelRatio: 1.5, msaa: 2, reflection: 0.33, rays: 30, panorama: 256, cascades: 2, shadow: 1024, shadowReach: 180, shadowSoft: false, occlusion: 8, volumetric: 0.4, shafts: true, bloomLevels: 5, viewDistance: 1100, propScale: 0.75, traffic: 16, lampMap: 1024, facade: 256, interiors: true, aberration: true, lens: 8, rain: 500, spray: 850, traces: 1024, waves: 256, relief: 5, bumps: 1, smoke: { fine: [112, 40], outer: [64, 20], flow: 2, rounds: 9, crisp: true, steps: 52 } },
  low: { pixelRatio: 1, msaa: 0, reflection: 0, rays: 0, panorama: 160, cascades: 0, shadow: 0, shadowReach: 0, shadowSoft: false, occlusion: 0, volumetric: 0.33, shafts: false, bloomLevels: 5, viewDistance: 700, propScale: 0.5, traffic: 10, lampMap: 1024, facade: 128, interiors: false, aberration: false, lens: 0, rain: 160, spray: 320, traces: 512, waves: 0, relief: 0, bumps: 0, smoke: { fine: [80, 32], outer: [48, 16], flow: 2, rounds: 6, crisp: false, steps: 32 } },
};
