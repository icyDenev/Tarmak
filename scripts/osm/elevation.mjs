/**
 * Bare-earth elevation for a district.
 *   US:       USGS 3D Elevation Program, public domain.
 *   Bulgaria: GEDTM30 (OpenGeoHub, CC BY 4.0).
 * Returns { ground: { bbox: [west, south, east, north], w, h, data } } with rows from north to south.
 */
import { fromArrayBuffer, fromUrl } from 'geotiff';

/** Metres fetched around the centre: the playable square plus the scenery beyond it. */
export const REACH = 2900;

const GEDTM = 'https://s3.opengeohub.org/global/dtm/v1.2/gedtm_rf_m_30m_s_20060101_20151231_go_epsg.4326.3855_v1.2.tif';
const USGS = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';

export function reachBox([lat, lon], reach = REACH) {
  const dLat = reach / 110574;
  const dLon = reach / (111320 * Math.cos((lat * Math.PI) / 180));
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

const round = (raster) => Array.from(raster, (v) => (Math.abs(v) < 9000 ? Math.round(v * 100) / 100 : null));

/** Read the pixels of a cloud-optimised GeoTIFF that cover a box. Only those tiles are downloaded. */
async function window(url, box) {
  const image = await (await fromUrl(url)).getImage();
  const [ox, oy] = image.getOrigin();
  const [rx, ry] = image.getResolution();
  const x0 = Math.floor((box[0] - ox) / rx);
  const x1 = Math.ceil((box[2] - ox) / rx);
  const y0 = Math.floor((box[3] - oy) / ry);
  const y1 = Math.ceil((box[1] - oy) / ry);
  const [data] = await image.readRasters({ window: [x0, y0, x1, y1] });
  return { bbox: [ox + x0 * rx, oy + y1 * ry, ox + x1 * rx, oy + y0 * ry], w: x1 - x0, h: y1 - y0, data: round(data) };
}

/** The USGS server often answers 502 or 504 while it is busy, so ask again after a growing pause. */
export async function patient(url, tries = 5, pause = 10_000) {
  for (let attempt = 1; ; attempt++) {
    let problem;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (res.ok) return res;
      problem = new Error(`USGS elevation: HTTP ${res.status}`);
      if (res.status < 500 && res.status !== 429) throw Object.assign(problem, { final: true });
    } catch (err) {
      if (err.final) throw err;
      problem = err;
    }
    if (attempt >= tries) throw problem;
    console.warn(`  ${problem.message}, retrying`);
    await new Promise((r) => setTimeout(r, pause * attempt));
  }
}

/** Elevation for a box in degrees: south, west, north, east. */
export const downloadRegion = async ([south, west, north, east]) => ({ ground: await window(GEDTM, [west, south, east, north]) });

export async function downloadElevation(city) {
  const box = reachBox(city.center);
  if (city.elevation === 'usgs') {
    const size = Math.round((REACH * 2) / 5);
    const q = new URLSearchParams({
      bbox: box.join(','), bboxSR: '4326', imageSR: '4326', size: `${size},${size}`, format: 'tiff', pixelType: 'F32',
      interpolation: 'RSP_BilinearInterpolation', f: 'image',
    });
    const res = await patient(`${USGS}?${q}`);
    const image = await (await fromArrayBuffer(await res.arrayBuffer())).getImage();
    const [data] = await image.readRasters();
    return { ground: { bbox: box, w: image.getWidth(), h: image.getHeight(), data: round(data) } };
  }
  return { ground: await window(GEDTM, box) };
}
