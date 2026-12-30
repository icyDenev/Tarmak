import { makeRng, pick } from '../../util';
import { GOODS_W, TRADES, type Trade } from './goods';
import type { ModuleName } from './modules';
import type { StyleId } from './plan';
import { ROOMS, type Room } from './rooms';

/** Number of a room's picture: shops count from 0, all other rooms from -1 down. */
export function pictureOf(what: Trade | Room): number {
  const shop = TRADES.indexOf(what as Trade);
  return shop >= 0 ? shop : -1 - ROOMS.indexOf(what as Room);
}

/** Where a shop's picture begins, in metres, for the seed in its facade. The same sum as in `shopRoom`. */
export const shopSlide = (seed: number) => (Math.floor(((seed * 0.137) % 1) * 7) * GOODS_W) / 2;

const fract = (v: number) => v - Math.floor(v);
/** Whether a shop is still open at night, for the seed in its facade. The same sum as `open` in the wall's shader. */
export function shopOpen(seed: number) {
  const a = fract(seed * 0.1031), b = fract(5 * 0.1031);
  const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  return fract((a + b + 2 * d) * (a + d)) >= 0.22;
}

const HOME: Room[] = ['living', 'kitchen', 'bedroom'];
const USE: Partial<Record<StyleId, Room[]>> = {
  nyDeco: ['office'], nyMullion: ['office'], nyRibbon: ['office'], nyPunched: ['office'], nyGlass: ['office'], nyLoft: ['workshop', 'office'], nyGarage: ['workshop'],
  church: ['church'], garage: ['workshop'], glass: ['office'], grid: ['office'], tower: ['office'], stone: ['office'],
};

/** The room behind each bay of a ground floor without shops: the stairs behind the front door, rooms two bays wide elsewhere. */
export function housePlan(style: StyleId, bays: readonly ModuleName[], seed: number): number[] {
  const rng = makeRng(seed * 31 + 5);
  const rooms = USE[style] ?? HOME;
  const out: number[] = [];
  while (out.length < Math.max(1, bays.length)) {
    if (bays[out.length]?.startsWith('entry') && style !== 'church') {
      out.push(pictureOf('hall'));
      continue;
    }
    const others = rooms.filter((r) => pictureOf(r) !== out.at(-1));
    const room = pictureOf(pick(rng, others.length ? others : rooms));
    out.push(room);
    if (out.length < bays.length && !bays[out.length].startsWith('entry')) out.push(room);
  }
  return out;
}
