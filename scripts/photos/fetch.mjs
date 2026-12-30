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
  for (let i = 0; i < 2; i++) {
    const d = (await (await get(API + q))?.json()) ?? {};
    if (d.query || d.batchcomplete) return d;
    console.log('answer without results', JSON.stringify(d).slice(0, 200));
    await sleep(5000);
  }
  return {};
}
const BAD = /\bmap\b|postcard|portrait|logo|diagram|\bplan\b|interior|lobby|concert|parade|protest|police|bird|iguana|fish|aircraft|wedding|festival|1[89]\d\d|saks|marker|women/i;
const SKIP = /cc-|license|self-published|upload|flickr|taken (with|on)|photograph|images|files|media|pages|\bby\b|people|\d{4}|unsplash|quality|user|gfdl|location|coordinates|structured|cars|automobiles|chevrolet|sashes|saks|signs|markers|births/i;
const credits = JSON.parse(await readFile(`${out}/credits.json`, 'utf8').catch(() => '[]'));
const taken = new Set(credits.map((c) => c.title)), usable = [];
// The search is overloaded, so walk the categories instead, from those of the photos found so far.
const queue = ['Category:Ocean Drive (Miami Beach)', 'Category:Art Deco architecture in Miami Beach, Florida', 'Category:Miami Beach Architectural District', 'Category:Española Way', 'Category:Lummus Park (Miami Beach)', 'Category:Lifeguard towers in Miami Beach, Florida', 'Category:Lifeguard towers in Miami Beach', 'Category:Colony Hotel (Miami Beach)', 'Category:Metromover', 'Category:Metromover stations', 'Category:Miami Tower', 'Category:Brickell City Centre', 'Category:Bayfront Park', 'Category:Bayfront Park, Miami', 'Category:Downtown Miami', 'Category:Brickell'].map((t) => [t, 0]);
for (let i = 0; i < credits.length; i += 40) {
  const d = await query(`prop=categories&cllimit=500&clshow=!hidden&titles=${encodeURIComponent(credits.slice(i, i + 40).map((c) => c.title).join('|'))}`);
  for (const p of d.query?.pages ?? []) for (const c of p.categories ?? []) if (!SKIP.test(c.title)) queue.push([c.title, 0]);
  await sleep(1500);
}
const seen = new Set(), t1 = Date.now();
while (queue.length && seen.size < 150 && Date.now() - t1 < 9 * 60000) {
  const [cat, depth] = queue.shift();
  if (seen.has(cat)) continue;
  seen.add(cat);
  if (depth < 2) {
    const d = await query(`list=categorymembers&cmlimit=100&cmtype=subcat&cmtitle=${encodeURIComponent(cat)}`);
    for (const p of d.query?.categorymembers ?? []) if (!SKIP.test(p.title)) queue.push([p.title, depth + 1]);
    await sleep(700);
  }
  const d = await query(`generator=categorymembers&gcmlimit=40&gcmtype=file&gcmtitle=${encodeURIComponent(cat)}&prop=imageinfo|coordinates&colimit=max&iiprop=url|size|mime|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal`);
  let n = 0;
  for (const p of d.query?.pages ?? []) {
    const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const licence = txt('LicenseShortName'), c = p.coordinates?.[0];
    if (n >= 6 || taken.has(p.title) || !v || v.mime !== 'image/jpeg' || v.width < 700) continue;
    if (!/^(cc0|cc by)/i.test(licence) || /\b(nc|nd)\b/i.test(licence) || BAD.test(p.title)) continue;
    if (c && Math.hypot((c.lat - 25.772) * 110574, (c.lon + 80.16) * 100300) > 6000) continue;
    taken.add(p.title); n++;
    usable.push({ topic: cat.slice(9), url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), date: txt('DateTimeOriginal'), about: txt('ImageDescription').slice(0, 160), lat: c?.lat, lon: c?.lon });
  }
  console.log(cat, d.query?.pages?.length ?? 0, n);
  await sleep(700);
}
console.log('usable', usable.length);
async function save() {
  await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
  execSync('bash scripts/photos/commit.sh', { stdio: 'inherit' });
}
const t0 = Date.now();
for (const { url, ...u } of usable.slice(0, LIMIT - credits.length)) {
  if (Date.now() - t0 > 18 * 60000) break;
  const r = await get(url);
  if (!r) continue;
  const file = `${String(credits.length).padStart(3, '0')}.jpg`;
  await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
  credits.push({ file, ...u });
  if (credits.length % 50 === 0) await save();
  await sleep(1500);
}
await save();
console.log('saved', credits.length);
