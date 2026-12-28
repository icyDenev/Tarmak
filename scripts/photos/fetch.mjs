// Temporary: saves small copies of chosen, openly licensed photos of Varna for study, with their credits.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const out = process.argv[2];
await mkdir(`${out}/img`, { recursive: true });
const pick = JSON.parse(await readFile(new URL('./pick.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (r.ok) return r;
      console.log(r.status, url.slice(0, 120));
      if (r.status !== 429 && r.status < 500) return null;
      await sleep((Number(r.headers.get('retry-after')) || 5 * (i + 1)) * 1000);
    } catch (e) { console.log(String(e)); await sleep(3000); }
  }
  return null;
}
const pages = [];
for (let i = 0; i < pick.length; i += 40) {
  const r = await get(`https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&prop=imageinfo|coordinates&colimit=max&iiprop=url|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist&titles=${encodeURIComponent(pick.slice(i, i + 40).map((t) => `File:${t}`).join('|'))}`);
  pages.push(...((await r?.json())?.query?.pages ?? []));
}
const credits = [];
for (const p of pages) {
  const i = p.imageinfo?.[0], txt = (k) => (i?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').trim();
  const licence = txt('LicenseShortName');
  if (!i || !/^(cc0|cc by|public domain|pd)/i.test(licence) || /\b(nc|nd)\b/i.test(licence)) continue;
  const r = await get(i.thumburl);
  if (!r) continue;
  const file = `${String(credits.length).padStart(3, '0')}.jpg`;
  await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
  credits.push({ file, title: p.title, page: i.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), lat: p.coordinates?.[0]?.lat, lon: p.coordinates?.[0]?.lon });
  await sleep(500);
}
await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
console.log('saved', credits.length, 'of', pick.length);
