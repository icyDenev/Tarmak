// Temporary: where Mapillary has open street photos (CC BY-SA 4.0) of Varna. Writes positions and dates, no pictures.
import { mkdir, writeFile } from 'node:fs/promises';
const token = process.env.MAPILLARY_TOKEN;
if (!token) throw new Error('The secret MAPILLARY_TOKEN is missing or empty');
const [W, S, E, N, D] = [27.735, 43.143, 28.04, 43.285, 0.01];
const cells = [];
for (let x = W; x < E; x += D) for (let y = S; y < N; y += D) cells.push([x, y, Math.min(E, x + D), Math.min(N, y + D)]);
const seen = new Map(), full = [];
let failed = 0;
async function ask(box, deep = 0) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`https://graph.mapillary.com/images?fields=id,computed_geometry,geometry,captured_at,computed_compass_angle,compass_angle,is_pano,sequence&limit=2000&bbox=${box.map((v) => v.toFixed(5))}`, { headers: { Authorization: `OAuth ${token}` }, signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (res?.ok) {
      const { data } = await res.json();
      for (const p of data) seen.set(p.id, p);
      if (data.length >= 2000 && deep < 4) {
        const [w, s, e, n] = box, [mx, my] = [(w + e) / 2, (s + n) / 2];
        for (const b of [[w, s, mx, my], [mx, s, e, my], [w, my, mx, n], [mx, my, e, n]]) await ask(b, deep + 1);
      } else if (data.length >= 2000) full.push(box);
      return;
    }
    if (res && [400, 401, 403].includes(res.status) && i === 3) console.log('status', res.status, (await res.text()).replaceAll(token, '***').slice(0, 300));
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  failed++;
}
await Promise.all(Array.from({ length: 6 }, async () => { for (let c; (c = cells.shift()); ) await ask(c); }));
const rows = [...seen.values()].map((p) => {
  const [lon, lat] = (p.computed_geometry ?? p.geometry).coordinates;
  return [p.id, +lon.toFixed(6), +lat.toFixed(6), Math.round(p.computed_compass_angle ?? p.compass_angle ?? -1), new Date(p.captured_at).toISOString().slice(0, 10), p.is_pano ? 1 : 0, p.sequence];
});
await mkdir('scripts/photos/out', { recursive: true });
await writeFile('scripts/photos/out/coverage.json', JSON.stringify({ failed, full: full.length, rows }));
console.log(rows.length, 'photos,', failed, 'squares failed');
if (!rows.length) process.exitCode = failed ? 1 : 0;
