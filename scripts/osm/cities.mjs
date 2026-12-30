/**
 * The playable districts. `center` is [lat, lon]; every district is `size` metres square.
 * `elevation` names the source of the terrain (see elevation.mjs), `grid` its spacing in metres.
 * `levels` is the range used for buildings that carry no height or level tag in OpenStreetMap.
 */
export const CITIES = [
  { id: 'miami', center: [25.7690, -80.1890], size: 2000, levels: [2, 7], elevation: 'usgs', grid: 25 },
  { id: 'miami-beach', center: [25.7800, -80.1345], size: 2000, levels: [2, 4], elevation: 'usgs', grid: 25 },
  { id: 'nyc', center: [40.7560, -73.9800], size: 2000, levels: [5, 16], elevation: 'usgs', grid: 20 },
  { id: 'sofia', center: [42.6945, 23.3265], size: 2000, levels: [3, 6], elevation: 'global', grid: 16, inland: true },
];

/**
 * Whole cities, loaded tile by tile while driving. `box` is west, south, east, north in metres from the centre;
 * see region.mjs. Varna reaches from the Hemus motorway beyond the airport to St. Constantine and Helena, and
 * from Vinitsa to Zvezditsa, Galata and Borovets.
 */
export const REGIONS = [
  { id: 'varna', center: [43.2040, 27.9185], box: [-14848, -8704, 9728, 6656], levels: [3, 6], elevation: 'global',
    // Squares that lie level, which the coarse heights show as slopes: middle, radius and how far it takes to blend in, in metres.
    // The cathedral's.
    pads: [{ x: -691, y: 139, r: 30, blend: 26 }] },
];
