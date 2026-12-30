import { gunzipSync } from 'node:zlib';
import { Cells } from './convert.mjs';

/**
 * Houses that OpenStreetMap lacks, from Microsoft's open building footprints, which were found in satellite pictures.
 * https://github.com/microsoft/GlobalMLBuildingFootprints
 */
const INDEX = 'https://bfppub.blob.core.windows.net/%24web/2026-11-12/dataset-links.csv';
const AGENT = { 'User-Agent': 'osm-geojson-baker/1.0' };

/** Names of the map squares at zoom 9 that a box in degrees touches: [south, west, north, east]. */
export function quadkeys([s, w, n, e], zoom = 9) {
  const size = 2 ** zoom, col = (lon) => Math.floor(((lon + 180) / 360) * size);
  const row = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * size);
  const out = [];
  for (let x = col(w); x <= col(e); x++)
    for (let y = row(n); y <= row(s); y++) {
      let k = '';
      for (let b = zoom - 1; b >= 0; b--) k += ((x >> b) & 1) + 2 * ((y >> b) & 1);
      out.push(k);
    }
  return out;
}

/** Every footprint in the box, as [height in metres or 0, lon, lat, lon, lat, ...]. */
export async function downloadFootprints(box) {
  const [s, w, n, e] = box, keys = new Set(quadkeys(box)), out = [];
  const get = async (url) => {
    const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const rows = (await get(INDEX)).toString().split('\n').map((l) => l.trim().split(',')).filter((r) => keys.has(r[1]?.padStart(9, '0')) || keys.has(r[1]));
  console.log(`  footprints: squares ${[...keys].join(' ')}, files ${rows.map((r) => `${r[0]} ${r[1]}`).join('; ')}`);
  for (const [, , url] of rows)
    for (const line of gunzipSync(await get(url)).toString().split('\n')) {
      if (!line) continue;
      const f = JSON.parse(line), ring = f.geometry.coordinates[0];
      const [lon, lat] = ring[0];
      if (lon < w || lon > e || lat < s || lat > n) continue;
      out.push([Math.max(0, +(f.properties?.height ?? 0).toFixed(1)), ...ring.slice(0, -1).flat().map((v) => +v.toFixed(7))]);
    }
  return out;
}

const area = (r) => Math.abs(r.reduce((sum, [x, y], i) => sum + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2;
const inside = ([x, y], r) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
};
const toLine = ([x, y], [ax, ay], [bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay], t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
/** Whether a street runs through a house, even where no corner is near it. */
function passes(a, b, ring) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
  for (let k = 0; k <= n; k++) if (inside([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], ring)) return true;
  return false;
}
/** Closest that two outlines come, 0 where they overlap. */
function gap(a, b) {
  if (inside(a[0], b) || inside(b[0], a)) return 0;
  let d = Infinity;
  for (const [p, q] of [[a, b], [b, a]]) for (const v of p) for (let i = 0; i < q.length; i++) d = Math.min(d, toLine(v, q[i], q[(i + 1) % q.length]));
  return d;
}

/**
 * The footprints that stand free: not on a known building, a road, water or a square.
 * `known` and `open` are outlines and `roads` { pts, width }, all in metres. Returns [{ ring, h, at, area }], the ring in degrees.
 */
export function freshHouses(footprints, toLocal, known, roads, open) {
  const cells = new Cells(50), streets = new Cells(50), closed = new Cells(200);
  const mid = (r) => [0, 1].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length);
  const spread = (c, size, r, v) => {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    for (let x = Math.min(...xs); x <= Math.max(...xs) + size; x += size) for (let y = Math.min(...ys); y <= Math.max(...ys) + size; y += size) c.add(x, y, v);
  };
  for (const r of known) spread(cells, 50, r, r);
  for (const r of open) spread(closed, 200, r, r);
  for (const { pts, width } of roads)
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 40));
      for (let k = 0; k <= n; k++) streets.add(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, [a, b, width / 2]);
    }
  const out = [];
  for (const [h, ...flat] of footprints) {
    const ring = [];
    for (let i = 0; i < flat.length; i += 2) ring.push(toLocal(flat[i], flat[i + 1]));
    const size = area(ring), m = mid(ring);
    if (size < 24 || size > 6000) continue;
    if (new Set(closed.near(...m)).size && [...new Set(closed.near(...m))].some((r) => inside(m, r))) continue;
    if ([...new Set(cells.near(...m))].some((r) => gap(ring, r) < 1.2)) continue;
    if (streets.near(...m).some(([a, b, hw]) => ring.some((p) => toLine(p, a, b) < hw + 0.8) || passes(a, b, ring))) continue;
    out.push({ ring: flat.reduce((r, v, i) => (i % 2 ? r[r.length - 1].push(v) : r.push([v]), r), []), h, at: m, area: size });
    spread(cells, 50, ring, ring);
  }
  return out;
}
