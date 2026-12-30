// Temporary: prints the lines of the elevated trains in the Brickell district, in local metres.
const [lat, lon] = [25.7690, -80.1890], kx = 111320 * Math.cos((lat * Math.PI) / 180), dLat = 1040 / 110574, dLon = 1040 / kx;
const box = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map((v) => v.toFixed(6)).join(',');
const q = `[out:json][timeout:60][bbox:${box}];(way[railway~"^(monorail|light_rail|subway|rail)$"];way[bridge][highway~"primary|secondary|motorway"];node[historic];);out geom;`;
const HOSTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
for (let i = 0; i < 6; i++) {
  const r = await fetch(HOSTS[i % 2], { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'user-agent': 'osm-geojson-baker/1.0' } }).catch((e) => ({ status: String(e) }));
  if (!r.ok) { console.log('retry', r.status); await new Promise((f) => setTimeout(f, 10000 * (i + 1))); continue; }
  for (const e of (await r.json()).elements) {
    const t = e.tags;
    console.log(`@R ${e.id} ${t.railway ?? t.highway ?? t.historic}|${t.name ?? ''}|layer=${t.layer ?? ''}|bridge=${t.bridge ?? ''}|${JSON.stringify((e.geometry ?? [e]).map((p) => [Math.round((p.lon - lon) * kx * 10) / 10, Math.round((p.lat - lat) * -1105740) / 10]))}`);
  }
  break;
}
