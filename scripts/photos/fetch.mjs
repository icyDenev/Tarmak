// Temporary: finds openly licensed photos of well-known places in Sofia on Wikimedia Commons and saves small copies, with their credits, for study.
import { execSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const UA = { 'user-agent': 'street-photo-survey/1.0 (one-off, low volume)' };
const API = 'https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&';
const out = process.argv[2], LIMIT = 600;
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

/** Name -> metres east and south of the map centre, search words. */
const PLACES = {
  nevsky: [510, -145, 'Alexander Nevsky Cathedral Sofia exterior', 'Храм Александър Невски София'], largo: [-250, -330, 'Largo Sofia', 'Ларго София'], party: [-150, -320, 'Party House Sofia', 'Партиен дом София'],
  serdica: [-340, -360, 'Serdica Sofia ruins underpass', 'Света Петка Самарджийска'], theatre: [0, 20, 'Ivan Vazov National Theatre Sofia', 'Народен театър Иван Вазов'], garden: [-70, -40, 'City Garden Sofia', 'Градска градина София'],
  palace: [60, -190, 'Royal Palace Sofia National Art Gallery', 'Царски дворец София'], nedelya: [-430, -245, 'St Nedelya Church Sofia', 'Света Неделя София'], russian: [199, -132, 'Russian Church Sofia', 'Руска църква София'],
  stsofia: [400, -224, 'Saint Sofia Church Sofia', 'църква Света София'], rotunda: [-296, -265, 'St George Rotunda Sofia', 'Ротонда Свети Георги София'], mosque: [-325, -554, 'Banya Bashi Mosque Sofia', 'Баня баши джамия'],
  synagogue: [-455, -636, 'Sofia Synagogue', 'Синагога София'], halls: [-385, -607, 'Central Market Hall Sofia', 'Централни хали София'], baths: [-212, -531, 'Central Mineral Baths Sofia', 'Централна минерална баня София'],
  synod: [390, -105, 'Holy Synod palace Sofia', 'Синодална палата София'], courts: [-500, -90, 'Palace of Justice Sofia', 'Съдебна палата София'], university: [672, 110, 'Sofia University building', 'Софийски университет Свети Климент Охридски'],
  library: [765, -20, 'National Library Sofia', 'Народна библиотека София'], parliament: [510, 20, 'National Assembly building Sofia', 'Народно събрание София'], liberator: [476, 84, 'Monument to the Tsar Liberator Sofia', 'Паметник на Цар Освободител'],
  academy: [450, -10, 'Bulgarian Academy of Sciences building Sofia', 'Българска академия на науките сграда'], opera: [326, -340, 'Sofia Opera and Ballet building', 'Софийска опера и балет'], military: [275, -90, 'Central Military Club Sofia', 'Централен военен клуб София'],
  levski: [718, -239, 'Vasil Levski Monument Sofia', 'Паметник на Левски София'], eagles: [899, 442, 'Eagles Bridge Sofia', 'Орлов мост София'], ndk: [-590, 1000, 'National Palace of Culture Sofia', 'НДК София'],
  vitosha: [-500, 130, 'Vitosha Boulevard Sofia', 'булевард Витоша София'], vitosha2: [-560, 420, 'Vitosha street Sofia pedestrian', 'Витошка София'], graf: [-40, 420, 'Graf Ignatiev Street Sofia', 'улица Граф Игнатиев София'], sedmo: [91, 505, 'Sveti Sedmochislenitsi Church', 'Свети Седмочисленици София'],
  statue: [-417, -383, 'Statue of Sveta Sofia', 'статуя Света София'], bank: [-110, -190, 'Bulgarian National Bank Sofia', 'Българска народна банка сграда'], gallery: [640, -190, 'National Gallery Kvadrat 500 Sofia', 'Квадрат 500 София'],
  street: [200, 300, 'Sofia street apartment building 1930s', 'улица София сграда кооперация'], street2: [-250, 300, 'Sofia tram street', 'трамвай София център'], tsar: [300, -60, 'Tsar Osvoboditel Boulevard Sofia', 'жълтите павета София'],
};
const place = (x, z) => [42.6945 - z / 111080, 23.3265 + x / 81960];
const BAD = /interior|inside|museum|icon|fresco|coat of arms|\bmap\b|football|portrait|bird|\bcat\b|dog|insect|flower|airport|coin|stamp|manuscript|banknote|meeting|president|minister|protest|1[89]\d\d|интериор|икона|стенопис|музей|протест/i;
const groups = {};
for (const [name, [x, z, ...words]] of Object.entries(PLACES)) {
  const found = new Map(), add = (t, rank) => { if (/\.jpe?g$/i.test(t) && !(found.get(t) <= rank)) found.set(t, rank); };
  const [lat, lon] = place(x, z);
  const d = await query(`list=geosearch&gscoord=${lat.toFixed(6)}|${lon.toFixed(6)}&gsradius=160&gslimit=70&gsnamespace=6`);
  for (const p of d.query?.geosearch ?? []) add(p.title, 1 + p.dist / 160);
  await sleep(1000);
  for (const q of words) {
    const e = await query(`list=search&srnamespace=6&srlimit=40&srsearch=${encodeURIComponent(q)}`);
    (e.query?.search ?? []).forEach((p, i) => add(p.title, 0.6 + i / 30));
    await sleep(1000);
  }
  const list = [...found], usable = [];
  for (let i = 0; i < list.length; i += 40) {
    const e = await query(`prop=imageinfo|coordinates&colimit=max&iiprop=url|size|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal&titles=${encodeURIComponent(list.slice(i, i + 40).map(([t]) => t).join('|'))}`);
    for (const p of e.query?.pages ?? []) {
      const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const licence = txt('LicenseShortName'), c = p.coordinates?.[0];
      if (!v || v.width < 700 || !/^(cc0|cc by|public domain|pd)/i.test(licence) || /\b(nc|nd)\b/i.test(licence)) continue;
      if (c && Math.hypot((c.lat - lat) * 111080, (c.lon - lon) * 81960) > 700) continue;
      const about = `${p.title} ${txt('ImageDescription')}`, year = +(txt('DateTimeOriginal').match(/(19|20)\d\d/)?.[0] ?? 2012);
      const rank = found.get(p.title) + (BAD.test(about) ? 4 : 0) + (year < 2005 ? 3 : 0);
      if (rank < 4) usable.push({ rank, place: name, url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), date: txt('DateTimeOriginal'), about: txt('ImageDescription').slice(0, 160), lat: c?.lat, lon: c?.lon });
    }
    await sleep(1000);
  }
  groups[name] = usable.sort((a, b) => a.rank - b.rank);
  console.log(name, list.length, usable.length);
}
/** One of each place in turn, so that a stop leaves some of all. */
const usable = [], taken = new Set();
for (let k = 0; usable.length < LIMIT && k < 80; k++) for (const g of Object.values(groups)) {
  while (g.length && taken.has(g[0].title)) g.shift();
  if (g.length) { taken.add(g[0].title); usable.push(g.shift()); }
}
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
  if (credits.length % 75 === 0) await save();
  await sleep(1200);
}
await save();
console.log('saved', credits.length);
