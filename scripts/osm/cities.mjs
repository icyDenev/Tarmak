/**
 * The playable districts. `center` is [lat, lon]; every district is `size` metres square.
 * `levels` is the range used for buildings that carry no height or level tag in OpenStreetMap.
 */
export const CITIES = [
  { id: 'miami', center: [25.7690, -80.1890], size: 2000, levels: [2, 7] },
  { id: 'miami-beach', center: [25.7800, -80.1345], size: 2000, levels: [2, 4] },
  { id: 'nyc', center: [40.7560, -73.9800], size: 2000, levels: [5, 16] },
  { id: 'sofia', center: [42.6945, 23.3265], size: 2000, levels: [3, 6] },
  { id: 'varna', center: [43.2040, 27.9185], size: 2000, levels: [3, 6] },
];
