// Temporary: finds openly licensed photos of Ocean Drive and Brickell on Wikimedia Commons and saves small copies, with their credits, for study.
import { execSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const API = 'https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&';
const out = process.argv[2], LIMIT = 300;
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
async function query(q) {
  for (let i = 0; i < 5; i++) {
    const d = (await (await get(API + q))?.json()) ?? {};
    if (d.query || d.batchcomplete) return d;
    console.log('answer without results', JSON.stringify(d).slice(0, 200));
    await sleep(20000 * (i + 1));
  }
  return {};
}
/** What to look for, and how many photos each may take. */
const TOPICS = [
  ['ocean-drive', 26, 'Ocean Drive Miami Beach'], ['ocean-night', 14, 'Ocean Drive Miami Beach night neon'], ['deco', 24, 'Art Deco Historic District Miami Beach hotel'],
  ['colony', 6, 'Colony Hotel Miami Beach'], ['breakwater', 6, 'Breakwater Hotel Miami Beach'], ['clevelander', 5, 'Clevelander Hotel Miami Beach'], ['carlyle', 6, 'Carlyle Miami Beach Ocean Drive'],
  ['cardozo', 5, 'Cardozo Hotel Miami Beach'], ['leslie', 5, 'Leslie Hotel Ocean Drive'], ['tides', 4, 'Tides Hotel Miami Beach'], ['avalon', 4, 'Avalon Hotel Miami Beach'], ['park-central', 5, 'Park Central Hotel Miami Beach'],
  ['beacon', 4, 'Beacon Hotel Miami Beach'], ['waldorf', 5, 'Waldorf Towers Miami Beach'], ['pelican', 4, 'Pelican Hotel Miami Beach'], ['congress', 5, 'Congress Hotel Miami Beach'], ['edison', 4, 'Edison Hotel Miami Beach'],
  ['victor', 5, 'Hotel Victor Miami Beach'], ['betsy', 5, 'Betsy Hotel Miami Beach'], ['winter-haven', 5, 'Winter Haven Hotel Miami Beach'], ['crescent', 5, 'Crescent McAlpin Hotel Miami Beach'], ['essex', 4, 'Essex House Miami Beach'],
  ['news-cafe', 4, 'News Cafe Miami Beach'], ['casuarina', 6, 'Casa Casuarina Versace mansion'], ['lifeguard', 12, 'lifeguard tower Miami Beach'], ['patrol', 6, 'Beach Patrol Headquarters Miami Beach'], ['lummus', 8, 'Lummus Park Miami Beach'],
  ['old-hall', 5, 'Old City Hall Miami Beach'], ['espanola', 12, 'Espanola Way Miami Beach'],
  ['brickell', 20, 'Brickell Avenue Miami'], ['brickell-key', 5, 'Brickell Key Miami'], ['bcc', 8, 'Brickell City Centre'], ['icon', 7, 'Icon Brickell'], ['500', 4, '500 Brickell'], ['mover', 14, 'Metromover Miami station'], ['rail', 6, 'Metrorail Miami Brickell station'],
  ['tower', 7, 'Miami Tower'], ['court', 6, 'Dade County Courthouse Miami'], ['bridge', 8, 'Brickell Avenue Bridge Miami River'], ['downtown', 14, 'Downtown Miami street'], ['bayfront', 8, 'Bayfront Park Miami torch'], ['four', 4, 'Four Seasons Hotel Miami Brickell'],
];
const BAD = /\bmap\b|postcard|portrait|logo|diagram|\bplan\b|interior|lobby|concert|parade|protest|police|bird|iguana|fish|aircraft|wedding|festival|1[89]\d\d|carlyle group/i;
const NEAR = /miami|brickell|south beach|ocean drive|lummus|espa/i;
const credits = JSON.parse(await readFile(`${out}/credits.json`, 'utf8').catch(() => '[]'));
const usable = [], taken = new Set(credits.map((c) => c.title)), done = new Set(credits.map((c) => c.topic));
for (const [topic, quota, words] of TOPICS) {
  if (done.has(topic)) continue;
  const d = await query(`generator=search&gsrnamespace=6&gsrlimit=50&gsrsearch=${encodeURIComponent(`${words} filetype:bitmap`)}&prop=imageinfo|coordinates&colimit=max&iiprop=url|size|mime|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal`);
  let n = 0;
  for (const p of (d.query?.pages ?? []).sort((a, b) => a.index - b.index)) {
    const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const licence = txt('LicenseShortName'), about = `${p.title} ${txt('ImageDescription')}`, c = p.coordinates?.[0];
    if (n >= quota || taken.has(p.title) || !v || v.mime !== 'image/jpeg' || v.width < 700) continue;
    if (!/^(cc0|cc by)/i.test(licence) || /\b(nc|nd)\b/i.test(licence) || !NEAR.test(about) || BAD.test(p.title)) continue;
    if (c && Math.hypot((c.lat - 25.772) * 110574, (c.lon + 80.16) * 100300) > 9000) continue;
    taken.add(p.title); n++;
    usable.push({ topic, url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), date: txt('DateTimeOriginal'), about: txt('ImageDescription').slice(0, 160), lat: c?.lat, lon: c?.lon });
  }
  console.log(topic, d.query?.pages?.length, n);
  await sleep(5000);
}
console.log('usable', usable.length);
async function save() {
  await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
  execSync('bash scripts/photos/commit.sh', { stdio: 'inherit' });
}
const t0 = Date.now();
for (const { url, ...u } of usable.slice(0, LIMIT - credits.length)) {
  if (Date.now() - t0 > 60 * 60000) break;
  const r = await get(url);
  if (!r) continue;
  const file = `${String(credits.length).padStart(3, '0')}.jpg`;
  await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
  credits.push({ file, ...u });
  if (credits.length % 100 === 0) await save();
  await sleep(1500);
}
await save();
console.log('saved', credits.length);
