// Temporary: finds openly licensed photos of five places in Varna on Wikimedia Commons and saves small copies, with their credits, for study.
import { execSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const API = 'https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&';
const out = process.argv[2], LIMIT = 620;
await mkdir(`${out}/img`, { recursive: true });
const seen = new Set(JSON.parse(await readFile(new URL('./seen.json', import.meta.url), 'utf8')).map((t) => `File:${t}`));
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

/** title -> how likely it shows one of the places, lower first */
const found = new Map();
const add = (title, rank) => { if (!seen.has(title) && /\.jpe?g$/i.test(title) && !(found.get(title) <= rank)) found.set(title, rank); };
const PLACES = { garden: [43.2038, 27.9222], cherno: [43.205, 27.9197], sevastopol: [43.2055, 27.9194], starbucks: [43.2034, 27.9169], seafront: [43.2022, 27.9244], seafront2: [43.2045, 27.9262], seafront3: [43.1995, 27.9228], garden2: [43.2065, 27.9285] };
for (const [name, [lat, lon]] of Object.entries(PLACES))
  for (const [r, rank] of [[160, 0], [350, 1], [700, 2]]) {
    const d = await query(`list=geosearch&gscoord=${lat}|${lon}&gsradius=${r}&gslimit=500&gsnamespace=6`);
    for (const p of d.query?.geosearch ?? []) add(p.title, rank);
    console.log('near', name, r, d.query?.geosearch?.length, found.size);
    await sleep(2000);
  }
for (const q of ['Sea Garden Varna', 'Морска градина Варна', 'Приморски парк Варна', 'Seaside park Varna Bulgaria', 'Приморский парк Варна', 'Hotel Cherno More Varna', 'хотел Черно море Варна', 'Slivnitsa boulevard Varna', 'бул. Сливница Варна', 'Sevastopol square Varna', 'площад Севастопол Варна', 'Knyaz Boris I Varna', 'Княз Борис I Варна', 'Крайбрежна алея Варна', 'Varna beach promenade', 'Varna beach Bulgaria', 'Плаж Варна', 'Varna Bulgaria street', 'Varna Bulgaria pedestrian', 'Варна център', 'Varna Center panoramio', 'Morska gradina Varna', 'Независимост площад Варна', 'Primorski park Varna'])
  for (let off = 0; off < 200; off += 100) {
    const d = await query(`list=search&srnamespace=6&srlimit=100&sroffset=${off}&srsearch=${encodeURIComponent(q)}`);
    for (const p of d.query?.search ?? []) if (/varna|варна|панорамио|panoramio/i.test(p.title + p.snippet)) add(p.title, 3);
    if ((d.query?.search ?? []).length < 100) break;
    await sleep(2000);
  }
const queue = ['Category:Sea Garden (Varna)', 'Category:Primorski Park, Varna', 'Category:Beaches of Varna', 'Category:Hotels in Varna', 'Category:Streets in Varna', 'Category:Squares in Varna', 'Category:Varna, Bulgaria', 'Category:Buildings in Varna'].map((t) => [t, 0]);
const cats = new Set();
while (queue.length && cats.size < 140) {
  const [t, depth] = queue.shift();
  if (cats.has(t)) continue;
  cats.add(t);
  const d = await query(`list=categorymembers&cmlimit=500&cmtype=file|subcat&cmtitle=${encodeURIComponent(t)}`);
  for (const p of d.query?.categorymembers ?? []) {
    if (p.ns === 6) add(p.title, 3);
    else if (depth < 0 && !/museum|ship|people|sport|history|football|university|airport|map|coat|naval|port of|train|bus/i.test(p.title)) queue.push([p.title, depth + 1]);
  }
  await sleep(2000);
}
console.log('titles', found.size, 'categories', cats.size);

const BAD = /BASA-|\bship|vessel|museum|necropolis|gold|coat of arms|map|football|volley|festival|concert|portrait|bird|gull|larus|cat\b|dog|insect|flower|plant|aquarium|dolphin|fish|airport|aircraft|locomotive|tram|frigate|navy|coin|stamp|manuscript|1[89]\d\d|кораб|музей|чайк/i;
const all = [...found.entries()], usable = [];
for (let i = 0; i < all.length; i += 40) {
  const part = all.slice(i, i + 40);
  const d = await query(`prop=imageinfo|coordinates&colimit=max&iiprop=url|size|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal&titles=${encodeURIComponent(part.map(([t]) => t).join('|'))}`);
  for (const p of d.query?.pages ?? []) {
    const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const licence = txt('LicenseShortName'), c = p.coordinates?.[0];
    if (!v || v.width < 700 || !/^(cc0|cc by|public domain|pd)/i.test(licence) || /\b(nc|nd)\b/i.test(licence)) continue;
    let far = Infinity;
    if (c) for (const [lat, lon] of Object.values(PLACES)) far = Math.min(far, Math.hypot((c.lat - lat) * 110574, (c.lon - lon) * 81150));
    if (c && far > 2500) continue;
    const about = `${p.title} ${txt('ImageDescription')}`;
    const rank = (found.get(p.title) ?? 3) + (BAD.test(about) ? 4 : 0) + (c ? Math.min(far / 1000, 2) : 1);
    usable.push({ rank, url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), date: txt('DateTimeOriginal'), about: txt('ImageDescription').slice(0, 160), lat: c?.lat, lon: c?.lon });
  }
  await sleep(2000);
}
usable.sort((a, b) => a.rank - b.rank);
console.log('usable', usable.length, 'without ships, exhibits and animals', usable.filter((u) => u.rank < 4).length);
/** Hand over what there is, so that a stop loses little. */
async function save() {
  await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
  execSync('bash scripts/photos/commit.sh', { stdio: 'inherit' });
}
const credits = [], t0 = Date.now();
for (const { url, rank, ...u } of usable.slice(0, LIMIT)) {
  if (Date.now() - t0 > 75 * 60000) break;
  const r = await get(url);
  if (!r) continue;
  const file = `${String(credits.length).padStart(3, '0')}.jpg`;
  await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
  credits.push({ file, rank: +rank.toFixed(2), ...u });
  if (credits.length % 100 === 0) await save();
  await sleep(1500);
}
await save();
console.log('saved', credits.length);
