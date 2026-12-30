import type { CityMap } from '../osmLoader';
import { pointInArea } from '../osmLoader';
import { findFamilies } from '../facade/families';
import { BuildingIndex } from '../facade/plan';
import type { Portrait } from '../facade/portraits';

/**
 * What the best-known buildings of Midtown are made of. The map has their outlines, heights and
 * setbacks; this adds the walls. A look goes to every part of the building at `at`, which is in
 * metres east and south of the map's centre.
 */
type Look = Omit<Portrait, 'add' | 'height' | 'beach' | 'storeys'>;
export const NYC_LOOKS: Look[] = [
  // The Art Deco towers: limestone piers from the setbacks to the top.
  { at: [-478, 838], style: 'nyDeco', wall: '#d3cab8', roof: '#8f897c' }, // Fifth Avenue and 34th Street, 443 m with its mast
  { at: [394, 486], style: 'nyPrewar', wall: '#dcdad4', columns: ['nySash'], ground: ['nyLobby'], balcony: null, roof: '#8d9094' }, // Lexington and 42nd, with the steel crown
  { at: [61, -331], style: 'nyDeco', wall: '#dccfb4', roof: '#a89d86' }, // the slab at Rockefeller Plaza
  { at: [-45, -300], style: 'nyDeco', wall: '#dccfb4' },
  { at: [35, -265], style: 'nyDeco', wall: '#dccfb4' },
  { at: [210, -350], style: 'nyDeco', wall: '#dccfb4' },
  { at: [205, -285], style: 'nyDeco', wall: '#dccfb4' },
  { at: [180, -247], style: 'nyDeco', wall: '#dccfb4' },
  // The low buildings on both sides of the gardens, and the wings behind the bronze giant.
  ...([[181, -277], [198, -279], [190, -293], [172, -293], [169, -287], [175, -298], [171, -259], [179, -244], [162, -243], [153, -258], [150, -253], [156, -264], [208, -323], [201, -313], [223, -350], [227, -361], [237, -336], [227, -318], [225, -332], [209, -359]] as [number, number][]).map((at): Look => ({ at, style: 'nyDeco', wall: '#ddd2ba', columns: ['nyPlain'], ground: ['nyLobby', 'nyPlain'] })),
  { at: [248, -228], style: 'nyLoft', wall: '#b9ab92', columns: ['nySash'], shops: true }, // the department store beside the cathedral
  { at: [12, -449], style: 'nyDeco', wall: '#d8c9ab' }, // the music hall on Sixth Avenue
  { at: [60, -420], style: 'nyDeco', wall: '#d8c9ab', columns: ['nyLot'] },
  { at: [565, -68], style: 'nyDeco', wall: '#dbd4bf', roof: '#7f8f80' }, // the twin-towered hotel on Park Avenue
  { at: [548, 672], style: 'nyDeco', wall: '#e8e4da' }, // white brick stripes on 42nd Street
  { at: [636, -121], style: 'nyPrewar', wall: '#b98463' }, // the brick tower with a Gothic crown behind St Bartholomew's
  { at: [338, 179], style: 'nyPrewar', wall: '#d9cdb0', roof: '#5e7f66' }, // astride Park Avenue under a gilt and green roof
  { at: [-317, 349], style: 'nyDeco', wall: '#2f2a28' },
  { at: [93, 67], style: 'nyPrewar', wall: '#c98d66' },
  { at: [-307, 827], style: 'nyPrewar', wall: '#e2dac6', columns: ['nySash'], shops: true }, // the former store at Fifth Avenue and 34th
  // Glass and metal of the 1950s to 70s.
  { at: [-143, -449], style: 'nyMullion', wall: '#cfc8b6', columns: ['nyPier'] }, // three neighbours on Sixth Avenue with limestone ribs from top to bottom
  { at: [-181, -375], style: 'nyMullion', wall: '#c9beb0', columns: ['nyPier'] },
  { at: [-197, -293], style: 'nyMullion', wall: '#cfc9ba', columns: ['nyPier'] },
  { at: [667, -268], style: 'nyMullion', wall: '#54432f', roof: '#2b2825' }, // bronze, on Park Avenue at 52nd
  { at: [596, -409], style: 'nyMullion', wall: '#8fbdb0', roof: '#7f8d88' }, // its green neighbour across the avenue
  { at: [277, 286], style: 'nyPunched', wall: '#d2ccbf', roof: '#8c877c' }, // the eight-sided slab above Grand Central
  { at: [834, -266], style: 'nyRibbon', wall: '#e1e4e6', roof: '#c9ccce' }, // aluminium bands on tall stilts, Lexington at 53rd
  { at: [939, -208], style: 'nyRibbon', wall: '#b06a62' }, // the oval one on Third Avenue
  { at: [649, -836], style: 'nyMullion', wall: '#eeece6' },
  { at: [-245, 145], style: 'nyPunched', wall: '#efece4' }, // the white slope on 42nd Street
  { at: [559, -600], style: 'nyDeco', wall: '#d9b69c' },
  { at: [-957, -121], style: 'nyRibbon', wall: '#8a5b43', columns: ['nyRibbon'], ground: ['nyLobby', 'nyGate'] }, // the bus terminal
  // Towers of this century.
  { at: [688, -621], style: 'nyPunched', wall: '#f3f1eb', roof: '#e6e3da' },
  { at: [361, 14], style: 'nyMullion', wall: '#a67c49' },
  { at: [125, 335], style: 'nyGlass', wall: '#c4d6de', roof: '#9fb1ba' },
  { at: [-371, 58], style: 'nyGlass', wall: '#b9cdd4', roof: '#a9bcc2' },
  { at: [-853, -8], style: 'nyRibbon', wall: '#e6e7e6', roof: '#b9bcbd' },
  { at: [222, -594], style: 'nyGlass', wall: '#7d8a92' },
  // Grand hotels, stores and terraces.
  { at: [505, -935], style: 'nyPrewar', wall: '#f0ece1', roof: '#7f9c89', mansard: '#7f9c89' },
  { at: [447, -916], style: 'nyPrewar', wall: '#f0ece1', roof: '#7f9c89', mansard: '#7f9c89' },
  { at: [-740, 560], style: 'nyLoft', wall: '#cdb394', shops: true },
  { at: [-712, 711], style: 'nyRibbon', wall: '#8d9896', shops: true },
  { at: [-546, -34], style: 'nyRibbon', wall: '#e6e5e0' }, // the narrow tower with the ball
  { at: [-553, -10], style: 'nyRibbon', wall: '#e6e5e0' },
];

/** Give the outlines of each building its look. Returns how many looks found their building. */
export function dressNyc(map: CityMap): number {
  const index = new BuildingIndex(map);
  const families = findFamilies(map, index);
  const ids = map.buildings.map((_, i) => i);
  let found = 0;
  for (const look of NYC_LOOKS) {
    const here = ids.filter((i) => pointInArea(look.at[0], look.at[1], map.buildings[i]));
    if (!here.length) continue;
    found++;
    const kin = new Set(here.map((i) => families[i].id));
    for (const i of ids) if (kin.has(families[i].id)) map.buildings[i].portrait ??= { balcony: null, ...look };
  }
  return found;
}
