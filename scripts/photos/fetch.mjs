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
const PROPS = 'prop=imageinfo|coordinates&colimit=max&iiprop=url|size|extmetadata&iiurlwidth=960&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|DateTimeOriginal';
async function save() {
  await writeFile(`${out}/credits.json`, JSON.stringify(credits, null, 1));
  execSync('bash scripts/photos/commit.sh', { stdio: 'inherit' });
}
const credits = JSON.parse(await readFile(`${out}/credits.json`, 'utf8')), taken = new Set(credits.map((c) => c.title)), PER_PLACE = 14;
const MISSED = ['theatre', 'rotunda', 'mosque', 'baths', 'synod', 'statue', 'gallery'];
let done = 0;
for (const [name, [x, z, ...words]] of Object.entries(PLACES).filter(([k]) => MISSED.includes(k))) {
  const [lat, lon] = place(x, z), usable = new Map();
  const asks = words.map((q) => `generator=search&gsrnamespace=6&gsrlimit=40&gsrsearch=${encodeURIComponent(q)}`);
  asks.push(`generator=geosearch&ggscoord=${lat.toFixed(6)}|${lon.toFixed(6)}&ggsradius=160&ggslimit=50&ggsnamespace=6`);
  for (const [n, ask] of asks.entries()) {
    const pages = new Map();
    let more = '';
    for (let round = 0; round < 4; round++) {
      const e = await query(`${ask}&${PROPS}${more}`);
      if (e.error || e.warnings) console.log(name, n, JSON.stringify(e.error ?? e.warnings).slice(0, 300));
      for (const p of e.query?.pages ?? []) pages.set(p.title, { ...pages.get(p.title), ...p });
      if (!e.continue) break;
      more = Object.entries(e.continue).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
      if (e.continue.gsroffset && !e.continue.iistart && !e.continue.cocontinue) break;
      await sleep(3000);
    }
    console.log(name, n, 'found', pages.size, 'with details', [...pages.values()].filter((p) => p.imageinfo).length);
    for (const p of pages.values()) {
      const v = p.imageinfo?.[0], txt = (k) => (v?.extmetadata?.[k]?.value ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const licence = txt('LicenseShortName'), c = p.coordinates?.[0];
      if (!v || taken.has(p.title) || !/\.jpe?g$/i.test(p.title) || v.width < 700 || !/^(cc0|cc by|public domain|pd)/i.test(licence) || /\b(nc|nd)\b/i.test(licence)) continue;
      const far = c ? Math.hypot((c.lat - lat) * 111080, (c.lon - lon) * 81960) : 100;
      if (far > 700) continue;
      const about = `${p.title} ${txt('ImageDescription')}`, year = +(txt('DateTimeOriginal').match(/(19|20)\d\d/)?.[0] ?? 2012);
      const rank = (n < words.length ? 0.6 + (p.index ?? 20) / 30 : 1 + far / 160) + (BAD.test(about) ? 4 : 0) + (year < 2005 ? 3 : 0);
      if (rank < 4 && !(usable.get(p.title)?.rank <= rank)) usable.set(p.title, { rank, place: name, url: v.thumburl ?? v.url, title: p.title, page: v.descriptionurl, author: txt('Artist'), licence, licenceUrl: txt('LicenseUrl'), date: txt('DateTimeOriginal'), about: txt('ImageDescription').slice(0, 160), lat: c?.lat, lon: c?.lon });
    }
    // Commons allows about ten lookups a minute.
    await sleep(3000);
  }
  let n = 0;
  for (const { url, rank, ...u } of [...usable.values()].sort((a, b) => a.rank - b.rank)) {
    if (n >= PER_PLACE || credits.length >= LIMIT) break;
    const r = await get(url);
    if (!r) continue;
    n++;
    taken.add(u.title);
    const file = `${String(credits.length).padStart(3, '0')}.jpg`;
    await writeFile(`${out}/img/${file}`, Buffer.from(await r.arrayBuffer()));
    credits.push({ file, rank: +rank.toFixed(2), ...u });
    await sleep(1200);
  }
  console.log(name, usable.size, n);
  if (++done % 3 === 0) await save();
}
await save();
console.log('saved', credits.length);
