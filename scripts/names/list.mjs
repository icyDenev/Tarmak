// Temporary: one Overpass request per district; prints tagged buildings and named places in local metres.
const CITIES = { miami: [25.7690, -80.1890], 'miami-beach': [25.7800, -80.1345] };
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [id, [lat, lon]] of Object.entries(CITIES)) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), dLat = 1000 / 110574, dLon = 1000 / kx;
  const box = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map((v) => v.toFixed(6)).join(',');
  const q = `[out:json][timeout:120][bbox:${box}];(nwr[building][~"^(name|addr:housenumber|building:colour|wikidata|start_date|architect)$"~"."];nwr[tourism][name];nwr[amenity][name];nwr[shop][name];nwr[man_made];nwr[historic];nwr[emergency=lifeguard];nwr[leisure][name];nwr[railway~"station|monorail|light_rail"];nwr[bridge][name];nwr[highway=bus_stop];);out tags center;`;
  let data;
  for (let i = 0; i < 8 && !data; i++) {
    const r = await fetch(HOSTS[i % 2], { method: 'POST', body: `data=${encodeURIComponent(q)}`, headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'map-names/1.0 (one-off)' } }).catch((e) => ({ ok: false, status: String(e) }));
    if (r.ok) data = await r.json();
    else { console.log('retry', r.status); await sleep(15000 * (i + 1)); }
  }
  for (const e of data?.elements ?? []) {
    const c = e.center ?? e, t = e.tags ?? {};
    const keep = Object.entries(t).filter(([k]) => /^(name|building|building:(levels|colour|material|part)|height|addr:(housenumber|street)|tourism|amenity|shop|historic|man_made|emergency|start_date|architect|architecture|wikidata|roof:.*|leisure|railway|highway|colour|artwork_type|old_name|operator|description)$/.test(k)).map(([k, v]) => `${k}=${v}`).join('|');
    console.log(`@${id} ${Math.round((c.lon - lon) * kx)},${Math.round((c.lat - lat) * -110574)} ${keep}`);
  }
}
