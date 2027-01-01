import credits from '../audio/sounds/credits.json';
import carCredits from '../vehicles/models/credits.json';
import { h } from './dom';

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
/** The short name of a Creative Commons licence. */
const licence = (url: string) => (url.includes('/zero/') ? 'CC0' : `CC ${url.includes('/by-sa/') ? 'BY-SA' : 'BY'} ${url.match(/\/([\d.]+)/)?.[1] ?? ''}`.trim());

/** Who made the maps. Also on the loading screen, where OpenStreetMap asks games to show it. */
export const mapCredit = () => link('https://www.openstreetmap.org/copyright', 'Map data © OpenStreetMap contributors');

/** Everyone whose work is in the game, as their licences ask. Real car names appear only here, as titles of those works. */
export function aboutScreen() {
  const before = document.activeElement as HTMLElement | null;
  const close = () => {
    el.remove();
    before?.focus();
  };
  const done = h('button.small.primary', { type: 'button', onclick: close }, 'Close');
  const el = h('div.modal.about', { role: 'dialog', ariaLabel: 'About and credits', ariaModal: 'true', onkeydown: (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  } }, h('div.box', {},
    h('div.head', {}, h('h2', {}, 'About and credits'), done),
    h('p', {}, 'Tarmak lets you drive the real streets of Miami, New York, Sofia and Varna, also without a connection.'),
    h('h3', {}, 'Maps and terrain'),
    h('ul', {},
      h('li', {}, mapCredit(), ', ', link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL')),
      h('li', {}, link('https://doi.org/10.5281/zenodo.18887460', 'Terrain: GEDTM30 © OpenGeoHub'), ', ', link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')),
      h('li', {}, link('https://www.usgs.gov/3d-elevation-program', 'Terrain in the United States: USGS 3DEP')),
      h('li', {}, link('https://github.com/microsoft/GlobalMLBuildingFootprints', 'Some houses: Microsoft building footprints'))),
    h('h3', {}, 'Cars'),
    h('p.hint', {}, 'Each car was redesigned and rebuilt for the game from the work named here. The game is not connected with any car maker.'),
    h('ul', {}, ...carCredits.map((c) => h('li', {}, `${c.car}: based on `, link(c.url, c.title), ` by ${c.author}, `, link(c.licence, licence(c.licence)), ', modified'))),
    h('h3', {}, 'Sounds'),
    h('p.hint', {}, 'Recordings from Freesound, cut, filtered, looped and pitched for the game.'),
    h('ul', {}, ...credits.map((c) => h('li', {}, link(c.url, c.title), ` by ${c.author}, `, link(c.licence, licence(c.licence)))))));
  queueMicrotask(() => done.focus());
  return el;
}
