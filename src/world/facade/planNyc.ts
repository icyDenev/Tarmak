import * as THREE from 'three';
import type { Rng } from '../../util';
import type { Family } from './families';
import type { Style, StyleId } from './plan';

/** Building styles of Midtown Manhattan. */
type NycStyle = Extract<StyleId, `ny${string}`>;
const LIMESTONE = ['#ddd4c2', '#d3c9b6', '#e3dccd', '#cbbfa9'];
export const NYC_STYLES: Record<NycStyle, Style> = {
  nyTenement: {
    motifs: [['nyTenement']], blank: 'nyLot', ground: ['nyGate', 'nyGranite'], entry: 'nyEntry', shops: 'metal',
    tints: ['#b4705a', '#a4634e', '#c29678', '#9a5848', '#d2b498', '#8a5648', '#ddd0bd', '#b98268'], coolers: 0.1, cornice: 0.75, escape: 0.8,
  },
  nyBrownstone: { motifs: [['nyBrownstone']], blank: 'nyLot', ground: ['nyGranite'], entry: 'nyEntry', shops: 'wood', tints: ['#a07a66', '#8f6a58', '#b3917c', '#c9b8a4'], coolers: 0.06, cornice: 0.6, escape: 0.1 },
  nyPrewar: {
    motifs: [['nySash']], blank: 'nyLot', ground: ['nyGranite', 'groundOld'], entry: 'nyLobbyDoor', shops: 'dark',
    tints: ['#dccdb4', '#cfbc9e', '#e2d6c1', '#c4a78a', '#ceb194', '#b48e74', '#e4dccd'], coolers: 0.07, cornice: 0.6,
  },
  nyLoft: {
    motifs: [['nyLoft']], blank: 'nyLot', ground: ['nyGate', 'nyGranite'], entry: 'nyLobbyDoor', shops: 'metal',
    tints: ['#e0d5c0', '#d2c3a8', '#c7ab8d', '#e6dfd0', '#b99a80', '#d9cdb9'], coolers: 0.03, cornice: 0.7, escape: 0.12,
  },
  nyDeco: { motifs: [['nyDeco']], blank: 'nyLot', ground: ['nyLobby', 'nyGranite'], entry: 'nyLobbyDoor', shops: 'dark', tints: LIMESTONE, coolers: 0, cornice: 0.12 },
  nyFlats: {
    motifs: [['nyWide', 'nyWide', 'nySash'], ['nyWide']], blank: 'nyLot', ground: ['nyLobby', 'nyGranite'], entry: 'nyLobbyDoor', shops: 'dark',
    tints: ['#eceae2', '#e6e2d6', '#d8c4ac', '#c9a78c', '#d3ccc0', '#b98a70'], balcony: { on: 'nySash', kinds: ['bars', 'solid'], share: 0.7 }, coolers: 0, cornice: 0,
  },
  nyMullion: { motifs: [['nyMullion']], blank: 'nyMullion', ground: ['nyLobby'], entry: 'nyLobbyDoor', shops: 'dark', tints: ['#4b4a48', '#5d5347', '#6f7d80', '#3c4044', '#8f979a', '#a9adae'], coolers: 0, cornice: 0 },
  nyRibbon: { motifs: [['nyRibbon']], blank: 'nyLot', ground: ['nyLobby'], entry: 'nyLobbyDoor', shops: 'dark', tints: ['#e4e2da', '#d8d2c4', '#c9c6bd', '#b9a996', '#cfd2d2'], coolers: 0, cornice: 0 },
  nyPunched: { motifs: [['nyPunched']], blank: 'nyLot', ground: ['nyLobby'], entry: 'nyLobbyDoor', shops: 'dark', tints: ['#d8d3c7', '#c9c2b4', '#bdb5a6', '#e0dcd2'], coolers: 0, cornice: 0 },
  nyGlass: { motifs: [['nyGlass']], blank: 'nyGlass', ground: ['nyLobby'], entry: 'nyLobbyDoor', shops: 'dark', tints: ['#8ea3ad', '#7f939c', '#9aa7ab'], coolers: 0, cornice: 0 },
  nyGarage: { motifs: [['nyLot']], blank: 'nyLot', ground: ['nyGate'], entry: null, shops: 'metal', tints: ['#b9aa98', '#a88672', '#cfc6b6'], coolers: 0, cornice: 0.15 },
};

const draw = (rng: Rng, list: [StyleId, number][]) => {
  let roll = rng() * list.reduce((s, [, w]) => s + w, 0);
  for (const [id, w] of list) if ((roll -= w) <= 0) return id;
  return list[0][0];
};
const hsl = { h: 0, s: 0, l: 0 };
const probe = new THREE.Color();

/**
 * What a building in Midtown most likely looks like. The map gives the colour of many walls, which says
 * what they are made of; height and district say when they went up.
 */
export function nycStyle(f: Family | undefined, x: number, z: number, rng: Rng): StyleId {
  if (!f) return 'nyLoft';
  const { height: h, kind, color } = f;
  if (kind === 'k' || h < 5) return 'nyGarage';
  let wall: 'red' | 'pale' | 'dark' | 'cool' | null = null;
  if (color) {
    probe.set(color).getHSL(hsl, THREE.SRGBColorSpace);
    const hue = hsl.h * 360;
    wall = hsl.l < 0.3 ? 'dark' : hue > 75 && hue < 270 && hsl.s > 0.03 ? 'cool' : hue < 34 && hsl.s > 0.16 && hsl.l < 0.62 ? 'red' : 'pale';
  }
  // Garment lofts south-west of Bryant Park; walk-ups and white flats towards the rivers.
  const garment = x < -350 && z > 60, east = x > 560, west = x < -640;
  if (kind === 'g' || ((wall === 'cool' || wall === 'dark') && kind !== 'b' && h > 30)) {
    if (h < 14) return 'nyRibbon';
    return draw(rng, wall === 'dark' ? [['nyMullion', 8], ['nyGlass', 2]] : [['nyGlass', 5], ['nyMullion', 4], ['nyRibbon', 1]]);
  }
  if (kind === 'p' && h > 40) return draw(rng, [['nyPunched', 6], ['nyRibbon', 3]]);
  if (h < 23) return draw(rng, wall === 'pale' ? [['nyTenement', 4], ['nyLoft', 3], ['nyBrownstone', 1]] : garment ? [['nyLoft', 4], ['nyTenement', 4]] : [['nyTenement', 8], ['nyBrownstone', east || (x > 60 && z > 450) ? 3 : 1], ['nyLoft', 1]]);
  if (h < 48) return draw(rng, garment ? [['nyLoft', 8], ['nyPrewar', 1]] : wall === 'red' || kind === 'b' ? [['nyPrewar', 5], ['nyLoft', 3]] : [['nyPrewar', 4], ['nyLoft', 5], ['nyRibbon', 1]]);
  if (h < 90) return draw(rng, garment ? [['nyLoft', 7], ['nyPrewar', 2], ['nyDeco', 1]] : wall === 'red' || kind === 'b' ? [['nyPrewar', 7], ['nyFlats', east || west ? 4 : 1]] : [['nyPrewar', 4], ['nyDeco', 2], ['nyRibbon', 2], ['nyFlats', east || west ? 5 : 0.5], ['nyLoft', 2]]);
  if (wall === 'red' || kind === 'b') return draw(rng, [['nyPrewar', 5], ['nyFlats', 2], ['nyPunched', 1]]);
  if (wall === 'pale') return draw(rng, [['nyDeco', 5], ['nyPunched', 3], ['nyRibbon', 1]]);
  return draw(rng, [['nyMullion', 4], ['nyGlass', 4], ['nyPunched', 2], ['nyRibbon', 2], ['nyFlats', east || west ? 3 : 0]]);
}
