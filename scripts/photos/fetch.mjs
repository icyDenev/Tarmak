// Temporary: finds openly licensed photos of well-known places in Midtown Manhattan on Wikimedia Commons and saves small copies, with their credits, for study.
import { execSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const API = 'https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&';
const out = process.argv[2], LIMIT = 400;
await mkdir(`${out}/img`, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000) });
      if (r.ok) return r;
      console.log(r.status, url.slice(0, 140));
      if (r.status !== 429 && r.status < 500) return null;
      await sleep((Number(r.headers.get('retry-after')) || 15 * (i + 1)) * 1000);
    } catch (e) { console.log(String(e)); await sleep(3000); }
  }
  return null;
}
const query = async (q) => (await (await get(API + q))?.json()) ?? {};

/** Place: how many photos, what to search for, and where it is with a radius in metres for photos that carry a position. */
const PLACES = {
  tsnorth: [28, ['Times Square New York day', 'Times Square Duffy Square red steps', 'Two Times Square'], [40.7588, -73.9851, 90]],
  tssouth: [26, ['One Times Square', 'Times Square looking south', 'Times Square 43rd Street'], [40.7566, -73.9863, 90]],
  tsnight: [14, ['Times Square night billboards'], null],
  grandcentral: [24, ['Grand Central Terminal facade 42nd Street', 'Grand Central Terminal exterior', 'Park Avenue Viaduct Pershing Square'], [40.7521, -73.9778, 70]],
  chrysler: [16, ['Chrysler Building crown', 'Chrysler Building Lexington Avenue entrance', 'Chrysler Building'], null],
  rockefeller: [26, ['Rockefeller Center plaza ice rink', 'Rockefeller Center Prometheus', 'Rockefeller Center Channel Gardens', 'Rockefeller Center Christmas tree'], [40.7587, -73.9786, 60]],
  stpatrick: [18, ["St. Patrick's Cathedral New York facade", "St. Patrick's Cathedral Fifth Avenue"], [40.7585, -73.9768, 60]],
  radiocity: [14, ['Radio City Music Hall marquee', 'Radio City Music Hall exterior'], [40.76, -73.98, 60]],
  herald: [22, ["Macy's Herald Square building", 'Herald Square New York', 'Greeley Square New York'], [40.7503, -73.9878, 110]],
  empire: [16, ['Empire State Building Fifth Avenue entrance', 'Empire State Building 34th Street', 'Empire State Building top night'], [40.7484, -73.985, 60]],
  bryant: [14, ['Bryant Park New York lawn', 'New York Public Library Fifth Avenue facade'], [40.7536, -73.983, 90]],
  plaza: [14, ['Apple Fifth Avenue glass cube', 'Grand Army Plaza Manhattan Plaza Hotel'], [40.7638, -73.973, 80]],
  busterminal: [10, ['Port Authority Bus Terminal Eighth Avenue exterior'], [40.7568, -73.9905, 90]],
  theatres: [24, ['Broadway theatre marquee 45th Street', 'Shubert Alley', 'West 44th Street theatres', '42nd Street theatre New York'], [40.7585, -73.9875, 90]],
  parkave: [18, ['Park Avenue Manhattan Midtown', 'MetLife Building Park Avenue', 'Seagram Building', 'Lever House'], [40.7575, -73.9735, 120]],
  sixth: [16, ['Sixth Avenue Manhattan Midtown', 'Avenue of the Americas skyscrapers', 'Bank of America Tower Bryant Park'], [40.7595, -73.9815, 110]],
  fifth: [20, ['Fifth Avenue Manhattan street', 'Fifth Avenue 57th Street'], [40.7602, -73.9755, 120]],
  seventh: [16, ['Seventh Avenue Manhattan Garment District', 'Fashion Avenue New York', 'Garment District Manhattan buildings'], [40.7535, -73.989, 150]],
  eighth: [14, ['Eighth Avenue Manhattan Midtown', "Hell's Kitchen Manhattan street"], [40.76, -73.988, 130]],
  lexington: [14, ['Lexington Avenue Manhattan', 'Third Avenue Manhattan Midtown'], [40.7545, -73.973, 130]],
  murray: [14, ['Murray Hill Manhattan street brownstone', 'Tudor City Manhattan'], [40.7485, -73.978, 150]],
  side: [18, ['West 46th Street Manhattan', 'East 50th Street Manhattan', 'Midtown Manhattan side street', 'Restaurant Row Manhattan'], null],
  furniture: [22, ['New York street steam pipe orange', 'New York City subway entrance Midtown', 'sidewalk shed scaffolding Manhattan', 'New York street food cart Midtown', 'New York City street sign Manhattan traffic light', 'New York newspaper boxes', 'New York City LinkNYC kiosk'], null],
};
const BAD = /map\b|logo|plan of|diagram|portrait|protest|parade|marathon|concert|interior|inside|concourse|lobby|platform|station interior|mosaic|painting|postcard|stereo|drawing|18\d\d|19[0-8]\d|\bnaked|cowboy|bird|dog|cat\b|cosplay|people|crowd|police officer|soldier|army|navy|marine|wedding|election|rally|vigil|press|interview|award|museum|exhibit|museu|LOC|Detroit Publishing|HABS/i;
const all = [];
const seen = new Set();
for (const [place, [most, searches, spot]] of Object.entries(PLACES)) {
  const rank = new Map();
  for (const q of searches) {
    const d = await query(`list=search&srnamespace=6&srlimit=60&srsearch=${encodeURIComponent(`${q} filetype:bitmap fileres:>1000`)}`);
    (d.query?.search ?? []).forEach((p, i) => rank.set(p.title, Math.min(rank.get(p.title) ?? 99, i)));
    await sleep(1500);
  }
  if (spot) {
    const d = await query(`list=geosearch&gscoord=${spot[0]}|${spot[1]}&gsradius=${spot[2]}&gslimit=80&gsnamespace=6`);
    (d.query?.geosearch ?? []).forEach((p, i) => rank.set(p.title, Math.min(rank.get(p.title) ?? 99, 6 + i * 0.7)));
    await sleep(1500);
  }
  const titles = [...rank.keys()].filter((t) => /\.jpe?g$/i.test(t) && !BAD.test(t) && !seen.has(t)), usable = [];
  for (let i = 0; i < titles.length; i += 40) {
    const d = await query(`prop=imageinfo|coordinates&colimit=max&iiprop=url|size|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal&titles=${encodeURIComponent(titles.slice(i, i + 40).join('|'))}`);
    for (const p of d.query?.pages ?? []) {
      const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const licence = txt('LicenseShortName'), c = p.coordinates?.[0], about = txt('ImageDescription').slice(0, 200), year = +(txt('DateTimeOriginal').match(/(19|20)\d\d/)?.[0] ?? 2010);
      if (!v || !/^(cc0|cc by|public domain|pd)/i.test(licence) || /\b(nc|nd)\b/i.test(licence) || year < 2005 || BAD.test(about)) continue;
      // The game shows the streets of today.
      usable.push({ rank: rank.get(p.title) + Math.max(0, 2016 - year), place, url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), year, about, lat: c?.lat, lon: c?.lon });
    }
    await sleep(1500);
  }
  usable.sort((a, b) => a.rank - b.rank);
  // At most three by one author for a place, or a single walk fills it.
  const by = {}, picked = usable.filter((u) => (by[u.author] = (by[u.author] ?? 0) + 1) <= 3).slice(0, most);
  for (const u of picked) seen.add(u.title);
  all.push(...picked);
  console.log(place, titles.length, usable.length, picked.length);
}
async function save() {
  await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
  execSync('bash scripts/photos/commit.sh', { stdio: 'inherit' });
}
const credits = [], t0 = Date.now();
for (const { url, rank, ...u } of all.slice(0, LIMIT)) {
  if (Date.now() - t0 > 50 * 60000) break;
  const r = await get(url);
  if (!r) continue;
  const file = `${u.place}-${String(credits.length).padStart(3, '0')}.jpg`;
  await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
  credits.push({ file, ...u });
  if (credits.length % 130 === 0) await save();
  await sleep(1200);
}
await save();
console.log('saved', credits.length);
