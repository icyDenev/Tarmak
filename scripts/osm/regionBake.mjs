import { gzipSync } from 'node:zlib';
import { liftRoads } from './bridges.mjs';
import { convert } from './convert.mjs';
import { convertDetail } from './detail.mjs';
import { clipLine, clipRing, projector, ringArea } from './geo.mjs';
import { STEP, TILE } from './region.mjs';
import { layStreets, shapeLand } from './streets.mjs';
import { freshHouses } from './footprints.mjs';
import { fillWater, Grid, sampler, smooth } from './terrain.mjs';

/** Paint polygons (rings with holes) into a grid: fn(index of the grid point). Points are the grid's own corners. */
function paint(grid, rings, fn) {
  let [lo, hi] = [Infinity, -Infinity];
  for (const [, y] of rings[0]) [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
  const j0 = Math.max(0, Math.ceil((grid.north - hi) / grid.step)), j1 = Math.min(grid.rows - 1, Math.floor((grid.north - lo) / grid.step));
  for (let j = j0; j <= j1; j++) {
    const y = grid.north - j * grid.step;
    const xs = [];
    for (const r of rings)
      for (let i = 0, k = r.length - 1; i < r.length; k = i++)
        if (r[i][1] > y !== r[k][1] > y) xs.push(r[i][0] + ((y - r[i][1]) * (r[k][0] - r[i][0])) / (r[k][1] - r[i][1]));
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const i0 = Math.max(0, Math.ceil((xs[q] - grid.west) / grid.step)), i1 = Math.min(grid.n - 1, Math.floor((xs[q + 1] - grid.west) / grid.step));
      for (let i = i0; i <= i1; i++) fn(j * grid.n + i);
    }
  }
}

/** Bake a whole city into one file; see src/world/region.ts for the reader. */
export function bakeRegion(region, raw) {
  const { toLocal } = projector(region.center);
  const local = (c) => c.map(([lon, lat]) => toLocal(lon, lat));
  const elements = [...raw.roads.elements, ...raw.buildings.elements, ...raw.cover.elements];
  const district = { elements };
  const geo = convert(region, district, raw.water);
  geo.features.push(...convertDetail(region, raw.detail, district, raw.water));
  const of = (t) => geo.features.filter((f) => f.properties.t === t);
  const box = region.box;
  const log = [];

  // ---- the lie of the land ---------------------------------------------------------------------
  const height = smooth(sampler(region, raw.elevation.ground), 34);
  const grid = new Grid(box, STEP);
  const owner = new Int32Array(grid.v.length);
  const waters = of('water').map((f) => {
    const rings = f.geometry.coordinates.map((r) => local(r).slice(0, -1));
    const edge = rings[0].map((p) => height(...p)).sort((a, b) => a - b);
    const low = edge[Math.floor(edge.length * 0.2)] ?? 0;
    const level = low < 3 ? 0 : low - 0.3;
    if (level > 0.01) f.properties.lv = +level.toFixed(2);
    return { f, rings, level };
  });
  // Large waters first, so that a pond on an island keeps its own level.
  const bySize = waters.map((w, i) => [Math.abs(ringArea(w.rings[0])), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of bySize) paint(grid, waters[i].rings, (k) => (owner[k] = i + 1));
  const sand = new Uint8Array(grid.v.length);
  for (const f of of('beach')) paint(grid, f.geometry.coordinates.map((r) => local(r).slice(0, -1)), (k) => (sand[k] = 1));
  grid.each((x, y, k) => (grid.v[k] = Math.max(sand[k] ? 0.35 : 0.9, height(x, y))));
  for (const f of of('pool')) {
    if (!f.properties.s) continue;
    const r = local(f.geometry.coordinates[0]).slice(0, -1);
    const mid = r.reduce((s, p) => s + height(...p), 0) / r.length;
    const [xs, ys] = [r.map((p) => p[0]), r.map((p) => p[1])];
    const c = (v) => Math.floor(v / STEP);
    for (let i = c(Math.min(...xs) - grid.west); i <= c(Math.max(...xs) - grid.west) + 1; i++)
      for (let j = c(grid.north - Math.max(...ys)); j <= c(grid.north - Math.min(...ys)) + 1; j++)
        if (i >= 0 && j >= 0 && i < grid.n && j < grid.rows) grid.v[j * grid.n + i] = mid;
  }
  for (const { x, y, r, blend } of region.pads ?? []) {
    let sum = 0, n = 0;
    grid.each((px, py, k) => Math.hypot(px - x, py - y) < r && ((sum += grid.v[k]), n++));
    grid.each((px, py, k) => {
      const t = Math.max(0, Math.min(1, (r + blend - Math.hypot(px - x, py - y)) / blend));
      grid.v[k] += (sum / n - grid.v[k]) * t * t * (3 - 2 * t);
    });
  }
  const wet = Uint8Array.from(owner, (o) => (o ? 1 : 0));
  fillWater(grid, wet, 40);
  const roads = of('road').map((f) => ({ pts: local(f.geometry.coordinates), props: f.properties }));
  shapeLand(grid, layStreets(roads, (x, y) => grid.at(x, y)));

  // ---- bridges ---------------------------------------------------------------------------------
  /** Height on the triangles that the game draws. */
  const ground = (x, y) => {
    const u = Math.max(0, Math.min(grid.n - 1, (x - grid.west) / STEP)), w = Math.max(0, Math.min(grid.rows - 1, (grid.north - y) / STEP));
    const i = Math.min(grid.n - 2, Math.floor(u)), j = Math.min(grid.rows - 2, Math.floor(w));
    const [fx, fz, k, v] = [u - i, w - j, j * grid.n + i, grid.v];
    const [a, d] = [v[k], v[k + grid.n + 1]];
    return fx >= fz ? a + (v[k + 1] - a) * fx + (d - v[k + 1]) * fz : a + (v[k + grid.n] - a) * fz + (d - v[k + grid.n]) * fx;
  };
  const wetAt = (x, y) => {
    const i = Math.round((x - grid.west) / STEP), j = Math.round((grid.north - y) / STEP);
    const o = i >= 0 && j >= 0 && i < grid.n && j < grid.rows ? owner[j * grid.n + i] : 0;
    return o ? waters[o - 1].level : null;
  };
  const rails = raw.roads.elements.filter((e) => e.type === 'way' && e.tags?.railway && !e.tags.tunnel).flatMap((e) => clipLine(e.geometry.map((p) => toLocal(p.lon, p.lat)), box));
  const lifted = liftRoads(roads, rails, ground, wetAt);
  log.push(`bridges: ${JSON.stringify(lifted.stats)}`);

  // ---- houses that OpenStreetMap lacks ------------------------------------------------------------
  if (raw.footprints?.length) {
    const outlines = (t) => of(t).map((f) => local(f.geometry.coordinates[0]).slice(0, -1));
    const fresh = freshHouses(raw.footprints, toLocal, outlines('building'), roads.map((r) => ({ pts: r.pts, width: r.props.w })), [...outlines('water'), ...outlines('plaza'), ...outlines('beach')]);
    for (const { ring, h, at, area } of fresh) {
      // Whole storeys: as measured, or else what is usual for the size.
      const pick = Math.abs(Math.sin(at[0] * 12.9898 + at[1] * 78.233) * 43758.5453) % 1;
      const levels = h > 2.5 ? Math.max(1, Math.min(16, Math.round((h - 1) / 3.3))) : area < 60 ? 1 : area < 260 ? 1 + Math.floor(pick * 2.6) : area < 900 ? 2 + Math.floor(pick * 3) : 1 + Math.floor(pick * 2);
      geo.features.push({ type: 'Feature', properties: { t: 'building', h: +(levels * 3.3 + 1).toFixed(1) }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
    }
    log.push(`footprints: ${raw.footprints.length} seen from above, ${fresh.length} of them new, ${fresh.filter((f) => f.h > 2.5).length} with a height`);
  }

  // ---- ground floors ---------------------------------------------------------------------------
  const groups = new Map();
  of('building').forEach((f, i) => {
    const id = f.properties.g ?? `own${i}`;
    delete f.properties.g;
    const r = local(f.geometry.coordinates[0]).slice(0, -1);
    const g = groups.get(id) ?? { fs: [], hi: -Infinity, area: 0, at: [0, 0] };
    groups.set(id, g);
    g.fs.push(f);
    for (const p of r) g.hi = Math.max(g.hi, ground(...p));
    const a = Math.abs(ringArea(r));
    if (a > g.area) Object.assign(g, { area: a, at: [0, 1].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length) });
  });

  // ---- tiles -----------------------------------------------------------------------------------
  const [west, south, east, north] = box;
  const [cols, rows] = [(east - west) / TILE, (north - south) / TILE];
  const tiles = Array.from({ length: cols * rows }, () => []);
  const indexAt = ([x, y]) => Math.max(0, Math.min(cols - 1, Math.floor((x - west) / TILE))) + cols * Math.max(0, Math.min(rows - 1, Math.floor((north - y) / TILE)));
  /** Whole decimetres, each as the difference from the one before; x east, z south. */
  const pack = (pts, unit = 10) => {
    const out = [];
    let [px, pz] = [0, 0];
    for (const [x, y] of pts) {
      const [qx, qz] = [Math.round(x * unit), Math.round(-y * unit)];
      out.push(qx - px, qz - pz);
      [px, pz] = [qx, qz];
    }
    return out;
  };
  const put = (i, props, rings) => tiles[i].push([props, rings.map((r) => pack(r))]);
  for (const g of groups.values()) {
    const y = +(g.hi + 0.05).toFixed(1);
    for (const f of g.fs) put(indexAt(g.at), { ...f.properties, y }, f.geometry.coordinates.map((r) => local(r).slice(0, -1)));
  }
  const tileBox = (i) => {
    const [c, r] = [i % cols, Math.floor(i / cols)];
    return [west + c * TILE, north - (r + 1) * TILE, west + (c + 1) * TILE, north - r * TILE];
  };
  const touched = (pts) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const lim = (v, n) => Math.max(0, Math.min(n - 1, v));
    const [c0, c1] = [Math.min(...xs), Math.max(...xs)].map((v) => lim(Math.floor((v - west) / TILE), cols));
    const [r0, r1] = [Math.max(...ys), Math.min(...ys)].map((v) => lim(Math.floor((north - v) / TILE), rows));
    const out = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(r * cols + c);
    return out;
  };
  for (const f of geo.features) {
    const { t } = f.properties;
    const { type, coordinates } = f.geometry;
    if (['road', 'building', 'water', 'signal'].includes(t)) continue;
    if (type === 'Point') put(indexAt(toLocal(...coordinates)), f.properties, [[toLocal(...coordinates)]]);
    else if (type === 'MultiPoint') {
      const by = new Map();
      for (const p of local(coordinates)) by.set(indexAt(p), [...(by.get(indexAt(p)) ?? []), p]);
      for (const [i, pts] of by) put(i, f.properties, [pts]);
    } else if (type === 'LineString') {
      const pts = local(coordinates);
      for (const i of touched(pts)) for (const piece of clipLine(pts, tileBox(i))) put(i, f.properties, [piece]);
    } else {
      const rings = coordinates.map((r) => local(r).slice(0, -1));
      for (const i of touched(rings[0])) {
        const outer = clipRing(rings[0], tileBox(i));
        if (outer.length < 3 || Math.abs(ringArea(outer)) < 20) continue;
        put(i, f.properties, [outer, ...rings.slice(1).map((r) => clipRing(r, tileBox(i))).filter((r) => r.length > 2 && Math.abs(ringArea(r)) > 6)]);
      }
    }
  }
  // Surveyed things that stand up in the landscape.
  for (const e of raw.detail.elements) {
    const tags = e.tags ?? {};
    const kind = tags.power === 'tower' ? 'pylon' : { water_tower: 'water', chimney: 'chimney', lighthouse: 'light', crane: 'crane' }[tags.man_made];
    if (!kind) continue;
    const p = e.type === 'node' ? toLocal(e.lon, e.lat) : e.bounds && toLocal((e.bounds.minlon + e.bounds.maxlon) / 2, (e.bounds.minlat + e.bounds.maxlat) / 2);
    if (p && p[0] > west && p[0] < east && p[1] > south && p[1] < north) put(indexAt(p), { t: 'mast', k: kind, ...(parseFloat(tags.height) ? { h: parseFloat(tags.height) } : {}) }, [[p]]);
  }

  // How much of the land around each point is built on, on a grid of 64 m: 255 is dense town.
  const FINE = 32, [bw, bh] = [(east - west) / FINE, (north - south) / FINE];
  const cover = new Float32Array(bw * bh);
  for (const g of groups.values()) {
    const [i, j] = [Math.floor((g.at[0] - west) / FINE), Math.floor((north - g.at[1]) / FINE)];
    // Large halls reach over several cells.
    const k = Math.max(0, Math.round(Math.sqrt(g.area) / FINE / 2 - 0.3)), share = g.area / (2 * k + 1) ** 2;
    for (let a = -k; a <= k; a++) for (let b = -k; b <= k; b++) if (i + a >= 0 && j + b >= 0 && i + a < bw && j + b < bh) cover[(j + b) * bw + i + a] += share;
  }
  const built = new Uint8Array((bw / 2 + 1) * (bh / 2 + 1));
  for (let j = 0; j <= bh / 2; j++)
    for (let i = 0; i <= bw / 2; i++) {
      let [sum, n] = [0, 0];
      for (let a = -2; a < 2; a++) for (let b = -2; b < 2; b++) {
        const [x, y] = [i * 2 + a, j * 2 + b];
        if (x < 0 || y < 0 || x >= bw || y >= bh) continue;
        sum += cover[y * bw + x];
        n++;
      }
      built[j * (bw / 2 + 1) + i] = Math.round(255 * Math.max(0, Math.min(1, (sum / (n * FINE * FINE) - 0.03) / 0.15)));
    }

  // ---- the file --------------------------------------------------------------------------------
  const cm = Uint16Array.from(grid.v, (h) => Math.round(Math.max(0, Math.min(655, h)) * 100));
  // The low and the high bytes of each step pack better apart.
  const heights = new Uint8Array(cm.length * 2);
  for (let k = 0; k < cm.length; k++) {
    // What is left of each height after carrying on the slope between its neighbours.
    const [left, up, both] = [k % grid.n ? cm[k - 1] : 0, k >= grid.n ? cm[k - grid.n] : 0, k % grid.n && k >= grid.n ? cm[k - grid.n - 1] : 0];
    const d = (cm[k] - left - up + both) & 0xffff;
    const z = ((d << 1) ^ (d & 0x8000 ? 0xffff : 0)) & 0xffff;
    heights[k] = z & 255;
    heights[cm.length + k] = z >> 8;
  }
  const places = raw.roads.elements.filter((e) => e.type === 'node' && e.tags?.place && e.tags.name).map((e) => {
    const [x, y] = toLocal(e.lon, e.lat);
    return { n: e.tags.name, k: e.tags.place, x: Math.round(x), z: Math.round(-y) };
  });
  const exits = raw.roads.elements.filter((e) => e.type === 'node' && e.tags?.highway === 'motorway_junction').map((e) => {
    const [x, y] = toLocal(e.lon, e.lat);
    return { n: e.tags.name ?? '', ref: e.tags.ref ?? '', x: Math.round(x), z: Math.round(-y) };
  });
  // Long straight roads get points in between, so that the game can cut them where tiles meet.
  for (const r of lifted.roads) {
    if (r.props.ys) continue;
    r.pts = r.pts.flatMap((p, i) => {
      if (!i) return [p];
      const q = r.pts[i - 1];
      const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 120));
      return Array.from({ length: n }, (_, k) => (k === n - 1 ? p : [q[0] + ((p[0] - q[0]) * (k + 1)) / n, q[1] + ((p[1] - q[1]) * (k + 1)) / n]));
    });
  }
  // Shops that several places share, to fill gaps in the survey with.
  const byName = new Map();
  for (const f of of('shop')) byName.set(f.properties.n, [...(byName.get(f.properties.n) ?? []), f.properties]);
  const spare = [...byName.values()].filter((l) => l.length > 3 && !['hotel', 'show', 'museum', 'bank'].includes(l[0].k)).flatMap((l) => l.slice(0, 6)).map(({ n, b, f, k }) => [n, b, f, k]);
  const shared = {
    spare,
    roads: lifted.roads.map(({ pts, props }) => {
      const { ys, t, ...rest } = props;
      return [ys ? { ...rest, ys: ys.map((h, i) => Math.round((h ?? ground(...pts[i])) * 100)) } : rest, [pack(pts, 100)]];
    }),
    signals: of('signal').map((f) => pack([toLocal(...f.geometry.coordinates)])),
    water: waters.map(({ f, rings }) => [{ lv: f.properties.lv ?? 0 }, rings.map((r) => pack(r))]),
    names: [...new Set(of('shop').map((f) => f.properties.n))],
    places, exits,
  };
  const chunks = [];
  const index = {};
  let at = 0;
  const add = (name, bytes) => {
    const z = gzipSync(bytes, { level: 9 });
    index[name] = [at, z.length];
    chunks.push(z);
    at += z.length;
  };
  add('heights', heights);
  add('built', built);
  add('shared', JSON.stringify(shared));
  tiles.forEach((t, i) => t.length && add(`${i % cols},${Math.floor(i / cols)}`, JSON.stringify(t)));
  const head = Buffer.from(JSON.stringify({
    version: 2, center: region.center, box: [west, -north, east, -south], tile: TILE, step: STEP, size: [grid.n, grid.rows],
    attribution: '© OpenStreetMap contributors, ODbL 1.0', elevation: 'Elevation: GEDTM30 © OpenGeoHub, CC BY 4.0, smoothed', index,
  }));
  const start = Buffer.alloc(8);
  start.write('TRMK', 0);
  start.writeUInt32LE(head.length, 4);

  const count = (t) => geo.features.filter((f) => f.properties.t === t).length;
  log.push(['road', 'building', 'water', 'park', 'wood', 'scrub', 'orchard', 'field', 'yard', 'beach', 'plaza', 'path', 'wall', 'pool', 'shop', 'signal'].map((t) => `${count(t)} ${t}`).join(', '));
  log.push(`${Object.keys(index).length - 3} tiles with something in them, heights ${(index.heights[1] / 1e6).toFixed(2)} MB, shared ${(index.shared[1] / 1e6).toFixed(2)} MB, all ${(at / 1e6).toFixed(2)} MB`);
  log.push(`places: ${places.map((p) => `${p.n} (${p.k} ${p.x},${p.z})`).join('; ')}`);
  if (count('road') < 2000 || count('building') < 10000) throw new Error(`${region.id}: the download looks incomplete`);
  return { file: Buffer.concat([start, head, ...chunks]), log };
}
