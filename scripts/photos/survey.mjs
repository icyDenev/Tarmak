// Temporary: lists openly licensed street photos in the Varna district and saves small copies for study.
import { mkdir, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const C = [43.2040, 27.9185];
const KX = 111320 * Math.cos((C[0] * Math.PI) / 180), KY = 110574;
const out = process.argv[2], only = process.argv[3];
await mkdir(`${out}/img`, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (r.ok) return r;
      if (r.status !== 429 && r.status < 500) { console.log(r.status, url.slice(0, 140), (await r.text()).slice(0, 200)); return null; }
    } catch (e) { console.log(String(e), url.slice(0, 140)); }
    await sleep(3000 * (i + 1));
  }
  return null;
}
if (only === 'commons') await commons();
else await streets();

async function commons() {
const api = 'https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query';
const info = '&prop=imageinfo|coordinates|categories&cllimit=max&colimit=max&iiprop=url|size|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal';
const photos = new Map();
const add = (pages) => { for (const p of pages ?? []) if (p.imageinfo) photos.set(p.title, { ...photos.get(p.title), ...p }); };
for (let dy = -1000; dy <= 1000; dy += 250) for (let dx = -1000; dx <= 1000; dx += 250) {
  const r = await get(`${api}&generator=geosearch&ggsnamespace=6&ggslimit=50&ggsradius=180&ggscoord=${C[0] + dy / KY}|${C[1] + dx / KX}${info}`);
  add((await r?.json())?.query?.pages);
}
console.log('commons by place', photos.size);
for (const q of ['deepcat:"Buildings in Varna"', 'deepcat:"Streets in Varna"', 'deepcat:"Architecture of Varna"', 'incategory:"Varna"', 'Varna Bulgaria street building', 'Варна улица сграда', 'Варна жилищен блок', 'Варна блок вход']) {
  const r = await get(`${api}&generator=search&gsrnamespace=6&gsrlimit=50&gsrsearch=${encodeURIComponent(q)}${info}`);
  const pages = (await r?.json())?.query?.pages;
  console.log(q, pages?.length ?? 0);
  add(pages);
}
const list = [...photos.values()].map((p) => {
  const i = p.imageinfo[0], m = i.extmetadata ?? {}, co = p.coordinates?.[0];
  const txt = (k) => (m[k]?.value ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 300);
  return { title: p.title, page: i.descriptionurl, thumb: i.thumburl, w: i.width, h: i.height, lat: co?.lat, lon: co?.lon, licence: txt('LicenseShortName'), author: txt('Artist'), about: txt('ImageDescription'), date: txt('DateTimeOriginal'), cats: (p.categories ?? []).map((c) => c.title.slice(9)) };
}).filter((p) => /\.jpe?g$/i.test(p.title) && /^(cc0|cc by|public domain|pd)/i.test(p.licence) && !/\b(nc|nd)\b/i.test(p.licence));
const tally = {};
for (const p of list) tally[p.licence] = (tally[p.licence] ?? 0) + 1;
console.log('commons photos', list.length, tally);
await writeFile(`${out}/commons.json`, JSON.stringify(list, null, 1));
let n = 0;
for (const p of list) {
  const r = await get(p.thumb);
  if (r) { p.file = `c${n++}.jpg`; await writeFile(`${out}/img/${p.file}`, Buffer.from(await r.arrayBuffer())); }
  await sleep(150);
}
await writeFile(`${out}/commons.json`, JSON.stringify(list, null, 1));
console.log('saved', n);
}

async function streets() {
const kv = [];
for (let dy = -900; dy <= 900; dy += 300) for (let dx = -900; dx <= 900; dx += 300) {
  const r = await get(`https://api.openstreetcam.org/2.0/photo/?lat=${C[0] + dy / KY}&lng=${C[1] + dx / KX}&radius=220&itemsPerPage=500`, 1);
  kv.push(...((await r?.json())?.result?.data ?? []));
  await sleep(200);
}
await writeFile(`${out}/kartaview.json`, JSON.stringify(kv));
console.log('kartaview', kv.length, JSON.stringify(kv[0] ?? null).slice(0, 1500));
const px = await get(`https://api.panoramax.xyz/api/search?limit=500&bbox=${C[1] - 1000 / KX},${C[0] - 1000 / KY},${C[1] + 1000 / KX},${C[0] + 1000 / KY}`, 2);
const pj = await px?.json();
await writeFile(`${out}/panoramax.json`, JSON.stringify(pj ?? null));
console.log('panoramax', pj?.features?.length);
}
