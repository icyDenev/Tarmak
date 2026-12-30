/**
 * A whole city instead of one square district. `box` is [west, south, east, north] in metres from the centre;
 * its sides are whole numbers of tiles.
 */
export const TILE = 512;
/** Spacing of the height grid in metres. */
export const STEP = 16;

/** The box in degrees, `margin` metres wider on every side: south, west, north, east. */
export function degrees({ center: [lat, lon], box: [w, s, e, n] }, margin = 0) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  return [lat + (s - margin) / 110574, lon + (w - margin) / kx, lat + (n + margin) / 110574, lon + (e + margin) / kx];
}

const ROADS = '^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$';
const area = (filter) => `way${filter};relation[type=multipolygon]${filter};`;

/** The questions for the Overpass server, split so that no single answer gets too large for it. */
export function regionQueries(region) {
  const ask = (margin, body) => `[out:json][timeout:300][maxsize:1073741824][bbox:${degrees(region, margin).map((v) => v.toFixed(6)).join(',')}];(\n${body}\n);out geom;`;
  return {
    roads: ask(30, `way[highway~"${ROADS}"];node[highway=traffic_signals];way[railway=rail];node[highway=motorway_junction];node[place];`),
    buildings: ask(30, `${area('[building]')}${area('["building:part"]')}`),
    cover: ask(30, `${area('[leisure~"^(park|garden|pitch|playground|golf_course)$"]')}
${area('[landuse~"^(grass|forest|meadow|farmland|farmyard|orchard|vineyard|allotments|cemetery|industrial|commercial|retail|port|railway|quarry|construction|residential|village_green|recreation_ground|military)$"]')}
${area('[natural~"^(wood|scrub|grassland|heath|beach|sand|bare_rock|wetland)$"]')}
${area('[place=square]')}${area('[amenity=parking]')}${area('[aeroway~"^(apron|runway|aerodrome)$"]')}way[aeroway~"^(runway|taxiway)$"];way[man_made~"^(pier|breakwater)$"];`),
    water: ask(2600, `way[natural=coastline];${area('[natural=water]')}way[waterway=riverbank];`),
    detail: ask(0, `node[natural=tree];way[natural=tree_row];
way[barrier~"^(retaining_wall|city_wall|wall|hedge)$"];way[highway=steps];
way[leisure=swimming_pool];nwr[leisure=sports_centre];
nwr[shop][name];nwr[amenity~"^(restaurant|cafe|bar|pub|fast_food|pharmacy|bank|theatre|cinema|ice_cream)$"][name];nwr[tourism~"^(hotel|hostel|museum|artwork)$"];
nwr[amenity=fountain];nwr[historic~"^(monument|memorial)$"];
way[highway~"^(footway|path|cycleway)$"];node[power=tower];nwr[man_made~"^(tower|water_tower|chimney|crane|lighthouse)$"];`),
  };
}
