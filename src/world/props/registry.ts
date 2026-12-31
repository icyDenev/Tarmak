import type * as THREE from 'three';
import type { CityConfig, QualityConfig } from '../../config';
import { type LodSet, oneShape } from '../../contracts/lodSet';
import type { PassMask } from '../../contracts/passes';
import type { PostKind } from '../collision';
import { FIXTURE_REACH, fixtureGeometry, type FixtureKind, ON_PAVEMENT, type PavementKind } from '../facade/furniture';
import { meshBin, NYC_PROPS, type StreetProp } from '../nyc/street';
import { placeProps, type PlaceProp } from '../places';
import { lampGeometry, signalGeometry, simpleTree, smallProps, treeGeometry } from '../propModels';
import { fenceGeometry, mastGeometry } from '../streetKit';

/** Every kind of prop that a whole city may have. */
export const PROP_KINDS = ['lamp', 'mast', 'fence', 'bush', 'signal', 'tree', 'parkTree', 'conifer', 'bollard', 'bin', 'extra', 'barrier', 'railing', 'aircon', 'statue', 'fountain', 'chair', ...Object.keys(placeProps), ...Object.keys(FIXTURE_REACH)];

/** In a whole city, a tile is built in full when it comes this close, by the scale of the props. */
export const nearReach = (q: QualityConfig) => 220 + 240 * q.propScale;

/** One kind of prop: its shapes and material, how far away it is drawn and into which pictures. */
export interface PropSpec {
  shapes: LodSet;
  material: THREE.Material;
  /** Metres from the camera at which the last of them are gone. */
  radius: number;
  passes: PassMask;
  /** How it stands in the way of a car, and breaks. */
  post?: PostKind;
  coloured?: boolean;
}
/** What the shape of a prop depends on. */
export interface PropPlace {
  config: CityConfig;
  propScale: number;
  /** Metres up to which trees are drawn. In a whole city, a tile that has come within reach still needs a moment to be built. */
  treeReach: number;
  /** Woods come right up to the road, which takes more trees than a street does. */
  wooded: boolean;
  materials: Record<'prop' | 'fixture' | 'leaf', THREE.Material>;
}

const NEITHER: PassMask = { mirror: 'none', shadow: 'none' };
const SHADOW: PassMask = { mirror: 'none', shadow: 'full' };
const MIRROR: PassMask = { mirror: 'full', shadow: 'none' };
const BOTH: PassMask = { mirror: 'full', shadow: 'full' };
const shadowIf = (on: boolean) => (on ? SHADOW : NEITHER);

export function propSpec(kind: string, { config, propScale: k, treeReach, wooded, materials }: PropPlace): PropSpec {
  const woods = wooded ? 1.5 : 1;
  const wood = (kind: Parameters<typeof simpleTree>[0], full: number, cap: number): PropSpec => ({
    shapes: [{ geometry: treeGeometry(kind), from: 0, cap: full }, { geometry: simpleTree(kind), from: 40 + 70 * k, cap: Math.round(cap * k) }],
    material: materials.leaf, radius: treeReach, passes: SHADOW, post: 'tree', coloured: true,
  });
  switch (kind) {
    case 'lamp': return { shapes: oneShape(lampGeometry(config.american), 420), material: materials.prop, radius: 420 * k, passes: BOTH, post: 'lamp' };
    case 'mast': return { shapes: oneShape(mastGeometry(), 420), material: materials.prop, radius: 520 * k, passes: BOTH, post: 'lamp' };
    case 'fence': return { shapes: oneShape(fenceGeometry(), 220), material: materials.prop, radius: 130 * k, passes: SHADOW, post: 'bollard' };
    case 'bush': return { shapes: oneShape(treeGeometry('bush'), Math.round(620 * k)), material: materials.leaf, radius: 150 * k, passes: SHADOW, coloured: true };
    case 'signal': return { shapes: oneShape(signalGeometry(config.american), 200), material: materials.prop, radius: 380 * k, passes: MIRROR, post: 'signal' };
    case 'tree': return { ...wood(config.tree, 420 * woods, 2800), passes: BOTH };
    case 'parkTree': return wood('boulevard', 260, 1000);
    case 'conifer': return wood('conifer', 160 * woods, 1000);
    case 'bollard': return { shapes: oneShape(smallProps.bollard(), 160), material: materials.prop, radius: 90, passes: NEITHER, post: 'bollard' };
    case 'bin': return { shapes: oneShape(config.id === 'nyc' ? meshBin() : smallProps.bin(), 70), material: materials.prop, radius: 110, passes: NEITHER, post: 'bin' };
    case 'extra': return { shapes: oneShape(config.american ? smallProps.hydrant() : smallProps.bench(), 70), material: materials.prop, radius: 110, passes: NEITHER, post: config.american ? 'hydrant' : 'bench' };
    case 'barrier': return { shapes: oneShape(smallProps.barrier(), 120), material: materials.prop, radius: 400, passes: MIRROR };
    case 'railing': return { shapes: oneShape(smallProps.railing(), 420), material: materials.prop, radius: 260, passes: NEITHER };
    case 'aircon': return { shapes: oneShape(smallProps.aircon(), 260), material: materials.prop, radius: 380 * k, passes: NEITHER };
    case 'tank': return { shapes: oneShape(smallProps.tank(), 160), material: materials.prop, radius: 420 * k, passes: SHADOW };
    case 'statue': return { shapes: oneShape(smallProps.statue(), 40), material: materials.prop, radius: 200, passes: SHADOW };
    case 'fountain': return { shapes: oneShape(smallProps.fountain(), 30), material: materials.prop, radius: 220, passes: SHADOW };
    case 'chair': return { shapes: oneShape(smallProps.chair(), 260), material: materials.prop, radius: 90, passes: NEITHER, post: 'bin' };
  }
  if (kind in placeProps) {
    const beach = kind === 'parasol' || kind === 'straw' || kind === 'lounger' || kind === 'table';
    return { shapes: oneShape(placeProps[kind as PlaceProp](), Math.round((beach ? 170 : 90) * k)), material: materials.prop, radius: (kind === 'lounger' || kind === 'table' ? 80 : 170) * k, passes: shadowIf(kind !== 'lounger'), post: beach ? 'bin' : undefined };
  }
  if (kind in NYC_PROPS) {
    const p = NYC_PROPS[kind as StreetProp];
    return { shapes: oneShape(p.model(), Math.round(p.cap * k)), material: materials.prop, radius: p.reach * k, passes: shadowIf(p.shadow), post: p.breaks };
  }
  const fixture = kind as FixtureKind | PavementKind;
  const [radius, cap] = FIXTURE_REACH[fixture];
  const street = ON_PAVEMENT.has(fixture);
  return { shapes: oneShape(fixtureGeometry[fixture](), Math.round(cap * k)), material: street ? materials.prop : materials.fixture, radius: radius * k, passes: shadowIf(fixture === 'balconySolid' || fixture === 'balconyClosed' || fixture === 'awning'), post: street ? 'bin' : undefined };
}
