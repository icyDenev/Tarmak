#!/usr/bin/env node
/**
 * Download the bundled districts from OpenStreetMap (Overpass API) and bake them to compact GeoJSON.
 *   npm run maps:fetch            all districts
 *   npm run maps:fetch -- varna   one district
 * This is a developer tool. The game itself only ever reads the baked files.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CITIES, REGIONS } from './osm/cities.mjs';
import { downloadElevation, downloadRegion } from './osm/elevation.mjs';
import { downloadFootprints } from './osm/footprints.mjs';
import { degrees, regionQueries } from './osm/region.mjs';
import { bakeRegion } from './osm/regionBake.mjs';
import { bakeTerrain } from './osm/terrain.mjs';
import { convertDetail } from './osm/detail.mjs';
import { convert, overpassQueries } from './osm/convert.mjs';

const ENDPOINTS = (process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]);
const OUT = fileURLToPath(new URL('../src/world/cities/', import.meta.url));
/** Raw responses are kept here so a change to the converter does not download everything again. */
const CACHE = fileURLToPath(new URL('../.osm-cache/', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query) {
  let last;
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'osm-geojson-baker/1.0' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(400_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.remark?.includes('error')) throw new Error(json.remark);
      return json;
    } catch (err) {
      last = err;
      console.warn(`  ${new URL(url).host}: ${err.message}, retrying`);
      await wait(8000 * (attempt + 1));
    }
  }
  throw last;
}

async function cached(name, query, download = overpass) {
  const file = `${CACHE}${name}.json`;
  try {
    const hit = JSON.parse(await readFile(file, 'utf8'));
    if (JSON.stringify(hit.query) === JSON.stringify(query)) return hit.data;
  } catch {
    // Not downloaded yet.
  }
  const data = await download(query);
  await writeFile(file, JSON.stringify({ query, data }));
  await wait(5000); // one request at a time, with a pause: these are shared community servers
  return data;
}

const only = process.argv.slice(2);
await mkdir(OUT, { recursive: true });
await mkdir(CACHE, { recursive: true });
for (const city of CITIES.filter((c) => !only.length || only.includes(c.id))) {
  console.log(`${city.id}: loading`);
  const q = overpassQueries(city);
  const district = await cached(`${city.id}-district`, q.district);
  const water = await cached(`${city.id}-water`, q.water);
  const detail = await cached(`${city.id}-detail`, q.detail);
  const elevation = await cached(`${city.id}-elevation`, { center: city.center, source: city.elevation, v: 1 }, () => downloadElevation(city));
  const geo = convert(city, district, water);
  geo.features.push(...convertDetail(city, detail, district, water));
  const { terrain, stats } = bakeTerrain(city, geo, elevation);
  console.log(`  ${detail.elements.length} details, elevation ${elevation.ground.w} x ${elevation.ground.h}`);
  const count = (t) => geo.features.filter((f) => f.properties.t === t).length;
  if (count('road') < 50 || count('building') < 100) throw new Error(`${city.id}: the download looks incomplete`);
  console.log(`  ${['path', 'wall', 'pool', 'jet', 'statue', 'shop'].map((t) => `${count(t)} ${t}`).join(', ')}, landmarks: ${geo.features.map((f) => f.properties.lm).filter(Boolean).join(' ')}`);
  const text = JSON.stringify(geo);
  await writeFile(`${OUT}${city.id}.geojson`, text);
  await writeFile(`${OUT}${city.id}.terrain.json`, JSON.stringify(terrain));
  console.log(`  ground ${stats.low.toFixed(1)} to ${stats.high.toFixed(1)} m, street grade 95% ${(stats.grade95 * 100).toFixed(1)}%, max ${(stats.gradeMax * 100).toFixed(1)}%`);
  console.log(`${city.id}: ${count('road')} roads, ${count('building')} buildings, ${count('water')} water areas, ${(text.length / 1e6).toFixed(2)} MB`);
}

for (const region of REGIONS.filter((c) => !only.length || only.includes(c.id))) {
  console.log(`${region.id}: loading`);
  const raw = {};
  for (const [name, query] of Object.entries(regionQueries(region))) {
    raw[name] = await cached(`${region.id}-region-${name}`, query);
    console.log(`  ${name}: ${raw[name].elements.length}`);
  }
  raw.elevation = await cached(`${region.id}-region-elevation`, { box: region.box, center: region.center, v: 1 }, () => downloadRegion(degrees(region, 2900)));
  console.log(`  elevation ${raw.elevation.ground.w} x ${raw.elevation.ground.h}`);
  raw.footprints = await cached(`${region.id}-region-footprints`, { box: region.box, center: region.center, v: 1 }, () => downloadFootprints(degrees(region)));
  console.log(`  footprints ${raw.footprints.length}`);
  const { file, log } = bakeRegion(region, raw);
  for (const l of log) console.log(`  ${l}`);
  await writeFile(`${OUT}${region.id}.region`, file);
}
