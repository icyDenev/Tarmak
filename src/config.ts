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
  /** Facade texture layers with weights, by building height. */
  facades: { low: number[]; mid: number[]; tower: number[] };
  wallTints: string[];
  roofTints: string[];
  hipRoofs: boolean;
  signs: string[];
  signColors: string[];
  signDensity: number;
  litWindows: number;
  taxi: string;
  taxiShare: number;
  lamp: string;
  grade: Grade;
  sign: { bg: string; fg: string };
}

/** Facade layers in the texture atlas. */
export const FACADE = { glass: 0, brick: 1, plaster: 2, stone: 3, deco: 4, panel: 5, shop: 6, grid: 7 } as const;
const F = FACADE;

const miamiBase = {
  name: 'Miami',
  american: true,
  tree: 'palm' as const,
  wallTints: ['#f4ead8', '#f7d9cf', '#cfe8e4', '#f6efb9', '#e3dcef', '#ffffff', '#d9e6ee'],
  roofTints: ['#b9b3a6', '#8f8c86', '#d8d4ca'],
  hipRoofs: false,
  signs: ['HOTEL', 'BAR', 'CAFÉ', 'OCEAN', 'DINER', 'SURF', 'CLUB', 'OPEN'],
  signColors: ['#ff2fa0', '#19e6e0', '#ff7a2f', '#8f5bff', '#ffe25a'],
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
    facades: { low: [F.deco, F.deco, F.plaster, F.panel], mid: [F.panel, F.deco, F.grid, F.glass], tower: [F.glass, F.glass, F.grid, F.panel] },
    signDensity: 0.55, litWindows: 0.42,
  },
  {
    ...miamiBase, id: 'miami-beach', district: 'Ocean Drive', blurb: 'Neon art deco by the Atlantic',
    facades: { low: [F.deco, F.deco, F.deco, F.plaster], mid: [F.deco, F.panel], tower: [F.panel, F.grid] },
    signDensity: 1, litWindows: 0.5,
  },
  {
    id: 'nyc', name: 'New York', district: 'Midtown Manhattan', blurb: 'Avenue canyons and steam',
    american: true, tree: 'street',
    facades: { low: [F.brick, F.brick, F.stone], mid: [F.brick, F.stone, F.stone, F.grid], tower: [F.glass, F.grid, F.stone, F.glass] },
    wallTints: ['#ffffff', '#e9dfd2', '#d8c9b8', '#cfd4d8', '#c7b8a6', '#e6e2da'],
    roofTints: ['#5d5a57', '#77716a', '#4a4a4c'], hipRoofs: false,
    signs: ['PIZZA', 'DELI', 'PARKING', 'BROADWAY', 'LIVE', 'HOTEL', 'BAGELS', '24 HR'],
    signColors: ['#ff3b30', '#ffb020', '#ffffff', '#3aa0ff', '#ff5fa8'], signDensity: 0.7, litWindows: 0.5,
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
    facades: { low: [F.plaster, F.plaster, F.stone], mid: [F.plaster, F.stone, F.plaster, F.panel], tower: [F.panel, F.grid, F.glass] },
    wallTints: ['#f3dfb0', '#ecd0a0', '#f5ead2', '#dcc7a9', '#e9c9b4', '#d5d6c4'],
    roofTints: ['#a5492f', '#93422c', '#b25a3a', '#6f5a50'], hipRoofs: true,
    signs: ['АПТЕКА', 'КАФЕ', 'ХОТЕЛ', 'БАНИЦА', 'КИНО', 'БАР', 'ОПЕРА', 'КНИГИ'],
    signColors: ['#38e07b', '#ffb648', '#ff5a4a', '#ffe9c0', '#57b7ff'], signDensity: 0.4, litWindows: 0.36,
    taxi: '#f5c400', taxiShare: 0.16, lamp: '#ffbf7a',
    grade: {
      lift: [0.006, 0.0, -0.008], gamma: [1.04, 1.01, 0.97], gain: [1.09, 1.02, 0.9],
      contrast: 1.06, saturation: 1.08, vignette: 0.34,
    },
    sign: { bg: '#1450a3', fg: '#ffffff' },
  },
  {
    id: 'varna', name: 'Varna', district: 'Centre and the Sea Garden', blurb: 'Primorski Blvd above the Black Sea',
    american: false, tree: 'boulevard',
    facades: { low: [F.plaster, F.plaster, F.stone], mid: [F.plaster, F.panel, F.stone], tower: [F.panel, F.grid] },
    wallTints: ['#f2ead8', '#dfe6ea', '#f0d9b5', '#cddbe0', '#efe3c6', '#e7cfc0'],
    roofTints: ['#a84f33', '#9a4a33', '#b8623f', '#77675e'], hipRoofs: true,
    signs: ['МОРЕ', 'КАФЕ', 'ХОТЕЛ', 'РИБА', 'АПТЕКА', 'БАР', 'ПОРТ', 'КИНО'],
    signColors: ['#46c8ff', '#ffb55a', '#38e07b', '#ffffff', '#ff6a55'], signDensity: 0.4, litWindows: 0.34,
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
  ground: number;
  /** Stations from tail to nose: [z as -1..1 of half length, shoulder height, centre height, half-width factor]. */
  profile: [number, number, number, number][];
  belt: { z0: number; z1: number; w: number; y: number };
  roof: { z0: number; z1: number; w: number };
  spoiler: 'none' | 'lip' | 'wing' | 'roof';
  stripes?: boolean;
  spokes: number;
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
}

export const CARS: CarConfig[] = [
  {
    id: 'norda', name: 'Norda S', kind: 'Sport sedan', blurb: 'The all-rounder. Forgiving, quick, quiet.',
    topKmh: 250, accel: 7.6, brake: 11.5, grip: 1.12, drift: 0.45, mass: 1580, redline: 7000, cylinders: 6, gears: 7,
    colors: ['#1c4fb8', '#c9ced6', '#101216', '#b3121d', '#e9ecef', '#2f5d50'],
    body: {
      length: 4.72, width: 1.88, height: 1.42, wheelbase: 2.84, wheelRadius: 0.345, ground: 0.2,
      profile: [[-1, 0.78, 0.84, 0.8], [-0.94, 0.92, 1.0, 0.92], [-0.72, 0.95, 1.03, 0.99], [-0.35, 0.93, 1.0, 1], [0, 0.9, 0.97, 0.985], [0.35, 0.88, 0.97, 0.99], [0.7, 0.84, 0.93, 0.985], [0.92, 0.75, 0.83, 0.95], [1, 0.66, 0.72, 0.87]],
      belt: { z0: -1.72, z1: 0.98, w: 0.8, y: 0.93 }, roof: { z0: -1.0, z1: 0.18, w: 0.58 }, spoiler: 'lip', spokes: 10,
    },
  },
  {
    id: 'bulwark', name: 'Bulwark 427', kind: 'V8 muscle coupe', blurb: 'Huge torque, heavy tail, loud.',
    topKmh: 265, accel: 8.6, brake: 10.2, grip: 0.98, drift: 0.85, mass: 1760, redline: 6400, cylinders: 8, gears: 6,
    colors: ['#d1480f', '#14161a', '#8c1118', '#e7b416', '#3b4a54', '#f1f1ee'],
    body: {
      length: 4.82, width: 1.94, height: 1.36, wheelbase: 2.76, wheelRadius: 0.36, ground: 0.2,
      profile: [[-1, 0.86, 0.9, 0.86], [-0.95, 0.97, 1.02, 0.95], [-0.7, 0.99, 1.04, 1], [-0.45, 0.97, 1.01, 1], [-0.05, 0.9, 0.96, 0.97], [0.35, 0.92, 1.0, 0.985], [0.75, 0.91, 0.98, 0.99], [0.95, 0.85, 0.91, 0.96], [1, 0.77, 0.83, 0.92]],
      belt: { z0: -1.75, z1: 0.6, w: 0.8, y: 0.95 }, roof: { z0: -0.92, z1: -0.1, w: 0.58 }, spoiler: 'lip', stripes: true, spokes: 5,
    },
  },
  {
    id: 'vento', name: 'Vento LR', kind: 'Mid-engine supercar', blurb: 'Fastest here. Light, low and sharp.',
    topKmh: 325, accel: 10.8, brake: 13.5, grip: 1.36, drift: 0.35, mass: 1390, redline: 8600, cylinders: 10, gears: 7,
    colors: ['#e8c500', '#c5121b', '#0c8f6a', '#f4f5f6', '#5b2bb5', '#111317'],
    body: {
      length: 4.5, width: 2.08, height: 1.18, wheelbase: 2.88, wheelRadius: 0.395, ground: 0.1,
      profile: [[-1, 0.8, 0.83, 0.88], [-0.93, 0.88, 0.94, 0.97], [-0.6, 0.88, 1.0, 1], [-0.25, 0.8, 0.95, 0.97], [0.05, 0.7, 0.82, 0.94], [0.4, 0.81, 0.77, 0.985], [0.68, 0.82, 0.7, 0.99], [0.92, 0.6, 0.58, 0.95], [1, 0.46, 0.49, 0.86]],
      belt: { z0: -1.9, z1: 1.35, w: 0.8, y: 0.8 }, roof: { z0: -0.5, z1: 0.2, w: 0.52 }, spoiler: 'none', spokes: 7,
    },
  },
  {
    id: 'pip', name: 'Pip Turbo', kind: 'Hot hatch', blurb: 'Small, eager and easy to thread through traffic.',
    topKmh: 232, accel: 7.4, brake: 11.8, grip: 1.2, drift: 0.55, mass: 1240, redline: 7200, cylinders: 4, gears: 6,
    colors: ['#e33b2e', '#f2f3f4', '#1796c9', '#8bbf1f', '#23262b', '#ef8a17'],
    body: {
      length: 4.02, width: 1.8, height: 1.46, wheelbase: 2.55, wheelRadius: 0.33, ground: 0.19,
      profile: [[-1, 0.86, 0.9, 0.84], [-0.96, 0.96, 1.0, 0.95], [-0.7, 0.98, 1.04, 1], [-0.3, 0.95, 1.02, 0.99], [0.1, 0.92, 0.99, 0.98], [0.45, 0.9, 0.99, 0.985], [0.75, 0.86, 0.95, 0.98], [0.94, 0.77, 0.85, 0.94], [1, 0.68, 0.74, 0.87]],
      belt: { z0: -1.9, z1: 1.0, w: 0.77, y: 0.95 }, roof: { z0: -1.62, z1: 0.24, w: 0.59 }, spoiler: 'roof', spokes: 8,
    },
  },
  {
    id: 'massif', name: 'Massif X', kind: 'Performance SUV', blurb: 'Two tonnes. Shoves police cars aside.',
    topKmh: 248, accel: 7.1, brake: 10.6, grip: 1.02, drift: 0.4, mass: 2240, redline: 6600, cylinders: 8, gears: 8,
    colors: ['#2d3b2f', '#0f1114', '#dfe3e6', '#6d1f27', '#1f3a5f', '#b08d57'],
    body: {
      length: 4.86, width: 2.0, height: 1.72, wheelbase: 2.93, wheelRadius: 0.395, ground: 0.27,
      profile: [[-1, 1.0, 1.04, 0.88], [-0.96, 1.12, 1.16, 0.96], [-0.7, 1.15, 1.2, 1], [-0.3, 1.13, 1.18, 0.99], [0.1, 1.1, 1.16, 0.985], [0.45, 1.08, 1.17, 0.99], [0.78, 1.05, 1.14, 0.99], [0.95, 0.97, 1.05, 0.95], [1, 0.88, 0.94, 0.9]],
      belt: { z0: -2.2, z1: 0.98, w: 0.86, y: 1.12 }, roof: { z0: -1.85, z1: 0.18, w: 0.66 }, spoiler: 'roof', spokes: 6,
    },
  },
];
export const carById = (id: string) => CARS.find((c) => c.id === id) ?? CARS[0];

export interface QualityConfig {
  pixelRatio: number;
  msaa: number;
  /** Reflection target as a fraction of the drawing buffer; 0 turns planar reflections off. */
  reflection: number;
  shadow: number;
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
  rain: number;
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
  rain: { wet: 1, rain: 1, snow: 0, overcast: 0.85, haze: 1.6, grip: 0.9 },
  snow: { wet: 0.3, rain: 0, snow: 1, overcast: 1, haze: 3.2, grip: 0.68 },
};

export const QUALITY: Record<QualityId, QualityConfig> = {
  high: { pixelRatio: 2, msaa: 4, reflection: 0.5, shadow: 2048, volumetric: 0.5, shafts: true, bloomLevels: 6, viewDistance: 1500, propScale: 1, traffic: 22, lampMap: 2048, facade: 512, interiors: true, aberration: true, rain: 900 },
  medium: { pixelRatio: 1.5, msaa: 2, reflection: 0.33, shadow: 1024, volumetric: 0.4, shafts: true, bloomLevels: 6, viewDistance: 1100, propScale: 0.75, traffic: 16, lampMap: 1024, facade: 512, interiors: true, aberration: true, rain: 500 },
  low: { pixelRatio: 1, msaa: 0, reflection: 0, shadow: 0, volumetric: 0.33, shafts: false, bloomLevels: 5, viewDistance: 700, propScale: 0.5, traffic: 10, lampMap: 1024, facade: 256, interiors: false, aberration: false, rain: 160 },
};
