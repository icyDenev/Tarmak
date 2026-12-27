// Downloads the public high-quality previews of the recordings in sources.mjs into sound-sources/,
// and refuses any whose page does not show a CC0 or CC BY licence. Then run bake.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { SOURCES } from './sources.mjs';

const OK = /^https?:\/\/creativecommons\.org\/(publicdomain\/zero\/1\.0|licenses\/by\/[34]\.0)\/?$/;
/** The first two to three minutes are plenty, and Ogg files can be cut anywhere. */
const RANGE = { Range: 'bytes=0-3999999' };
const out = 'sound-sources';
mkdirSync(out, { recursive: true });
const get = async (url, headers = {}) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'sound-fetch/1.0', ...headers }, signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};
const list = [];
async function fetchOne([id, author]) {
  const url = `https://freesound.org/people/${author}/sounds/${id}/`;
  try {
    const html = await (await get(url)).text();
    const licences = [...new Set([...html.matchAll(/https?:\/\/creativecommons\.org\/(?:licenses|publicdomain)\/[^"'\s<]+/g)].map((m) => m[0]))];
    const title = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? html.match(/<title>([^<]*)/)?.[1]?.trim();
    const preview = html.match(new RegExp(`https://cdn\\.freesound\\.org/previews/\\d+/${id}_\\d+-[lh]q\\.(?:mp3|ogg)`))?.[0];
    const entry = { id, author, title, url, licences, preview };
    list.push(entry);
    if (licences.length !== 1 || !OK.test(licences[0])) entry.skipped = 'licence';
    else if (!preview) entry.skipped = 'no preview';
    else {
      const data = await get(preview.replace(/-[lh]q\.\w+$/, '-hq.ogg'), RANGE);
      writeFileSync(`${out}/${id}.ogg`, Buffer.from(await data.arrayBuffer()));
    }
    console.log(id, author, licences.join(' '), entry.skipped ?? 'ok');
  } catch (e) {
    list.push({ id, author, url, skipped: String(e) });
    console.log(id, author, String(e));
  }
}
const queue = [...SOURCES];
await Promise.all([1, 2, 3, 4].map(async () => {
  while (queue.length) await fetchOne(queue.shift());
}));
list.sort((a, b) => a.id - b.id);
writeFileSync(`${out}/sources.json`, JSON.stringify(list, null, 1));
