import { boxOf, clipLine, clipRing, coastToSea, grow, inBox, joinLines, pointInRing, pointSegDist, projector, ringArea, simplify, simplifyRing } from './geo.mjs';
import { landmarkKey } from './detail.mjs';

/** How far past the playable square water is kept, so the sea reaches the horizon. */
export const WATER_MARGIN = 2600;

const ROAD = {
  motorway: { k: 'm', lanes: 2, park: 0 },
  trunk: { k: 'm', lanes: 2, park: 0 },
  primary: { k: 'p', lanes: 2, park: 0 },
  secondary: { k: 's', lanes: 2, park: 0 },
  tertiary: { k: 't', lanes: 1, park: 1 },
  unclassified: { k: 'r', lanes: 1, park: 1 },
  residential: { k: 'r', lanes: 1, park: 1 },
  living_street: { k: 'r', lanes: 1, park: 0 },
  pedestrian: { k: 'w', lanes: 1, park: 0 },
};

export function overpassQueries(city) {
  const box = (margin) => {
    const half = city.size / 2 + margin;
    const dLat = half / 110574;
    const dLon = half / (111320 * Math.cos((city.center[0] * Math.PI) / 180));
    const [lat, lon] = city.center;
    return [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map((v) => v.toFixed(6)).join(',');
  };
  const classes = Object.keys(ROAD).join('|');
  return {
    district: `[out:json][timeout:180][bbox:${box(30)}];(
way[highway~"^(${classes}|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];
node[highway=traffic_signals];
way[building];relation[type=multipolygon][building];
way["building:part"];relation[type=multipolygon]["building:part"];
way[leisure~"^(park|garden)$"];relation[type=multipolygon][leisure~"^(park|garden)$"];
way[landuse=grass];way[natural=beach];relation[type=multipolygon][natural=beach];
way[place=square];relation[type=multipolygon][place=square];
);out geom;`,
    water: `[out:json][timeout:180][bbox:${box(WATER_MARGIN)}];(
way[natural=coastline];way[natural=water];relation[type=multipolygon][natural=water];
way[waterway=riverbank];
);out geom;`,
    detail: `[out:json][timeout:180][bbox:${box(500)}];(
node[natural=tree];way[natural=tree_row];
way[barrier~"^(retaining_wall|city_wall|wall|hedge)$"];way[natural=cliff];way[highway=steps];
way[leisure=swimming_pool];nwr[leisure=sports_centre];
nwr[shop][name];nwr[amenity~"^(restaurant|cafe|bar|pub|fast_food|pharmacy|bank|theatre|cinema|ice_cream)$"][name];nwr[tourism~"^(hotel|hostel|museum|artwork)$"];
nwr[amenity=fountain];nwr[historic~"^(monument|memorial)$"];
way[highway~"^(footway|path|cycleway)$"];
);out geom;`,
  };
}

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
};
const metres = (v) => {
  const n = num(v);
  if (n === undefined) return undefined;
  return /ft|'/.test(v) ? n * 0.3048 : n;
};
const lengthOf = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const hash = (n) => {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

/** Land outside the streets of a whole city: woods, fields and paved yards. */
function coverOf(tags) {
  if (tags.natural === 'wood' || tags.landuse === 'forest') return { t: 'wood', ...(tags.leaf_type === 'needleleaved' ? { n: 1 } : {}) };
  if (/^(scrub|heath)$/.test(tags.natural)) return { t: 'scrub' };
  if (/^(orchard|vineyard)$/.test(tags.landuse)) return { t: 'orchard', ...(tags.landuse === 'vineyard' ? { v: 1 } : {}) };
  if (/^(farmland|farmyard)$/.test(tags.landuse)) return { t: 'field' };
  if (/^(industrial|commercial|retail|port|railway|construction|quarry)$/.test(tags.landuse) || tags.amenity === 'parking' || /^(apron|runway)$/.test(tags.aeroway)) return { t: 'yard', ...(tags.amenity === 'parking' ? { p: 1 } : {}) };
  return null;
}

/** What a building is or is made of, where that changes how it looks: church, kiosk, glass, brick, concrete, hotel, shop. */
function buildingKind(tags) {
  const type = tags.building ?? '';
  if (/^(church|cathedral|chapel|mosque|synagogue|temple)$/.test(type) || tags.amenity === 'place_of_worship') return 'c';
  if (/^(kiosk|hut|shed|garage|garages|roof|service|container)$/.test(type)) return 'k';
  const wall = tags['building:material'] ?? tags['building:facade:material'] ?? '';
  if (/glass|mirror/.test(wall)) return 'g';
  if (/brick/.test(wall)) return 'b';
  if (/stone|marble|limestone|sandstone/.test(wall)) return 's';
  if (/concrete|metal/.test(wall)) return 'p';
  return undefined;
}

/** Things by square of the map, so that neighbours are found without looking at everything. */
export class Cells {
  constructor(size) {
    this.size = size;
    this.map = new Map();
  }
  add(x, y, it) {
    const k = `${Math.floor(x / this.size)},${Math.floor(y / this.size)}`;
    if (!this.map.has(k)) this.map.set(k, []);
    this.map.get(k).push(it);
  }
  /** Everything within one cell's size of a point, and some beyond. */
  near(x, y) {
    return this.box(x - this.size, y - this.size, x + this.size, y + this.size);
  }
  box(x0, y0, x1, y1) {
    const out = [];
    const c = (v) => Math.floor(v / this.size);
    for (let i = c(x0); i <= c(x1); i++) for (let j = c(y0); j <= c(y1); j++) out.push(...(this.map.get(`${i},${j}`) ?? []));
    return out;
  }
  within(ring) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    return this.box(x0, y0, x1, y1);
  }
}

/** Storeys of an untagged building in a whole city: houses are low, the middle of the town is not. */
function likelyLevels(b, city) {
  if (/^(house|detached|semidetached_house|bungalow|villa|cabin|farm)$/.test(b.type)) return [1, 3];
  if (/^(industrial|warehouse|retail|supermarket|hangar|barn|greenhouse|stable|transportation)$/.test(b.type)) return [1, 2];
  if (Math.hypot(b.cx, b.cy) < 1400) return city.levels;
  if (/^(apartments|residential|dormitory|hotel)$/.test(b.type)) return b.area > 230 ? [4, 8] : [2, 4];
  return b.area < 260 ? [1, 3] : b.area < 900 ? [2, 5] : [1, 3];
}

/**
 * Convert raw Overpass responses to the compact GeoJSON the game bundles.
 * Feature types (`t`): road, building, water, park, beach, plaza, signal. See detail.mjs for the smaller things.
 */
export function convert(city, district, water) {
  const { toLocal, toLonLat } = projector(city.center);
  const half = boxOf(city.box ?? city.size / 2);
  const line = (g) => (g ?? []).filter(Boolean).map((p) => toLocal(p.lon, p.lat));
  const features = [];
  const push = (type, coordinates, properties) =>
    features.push({ type: 'Feature', properties, geometry: { type, coordinates } });

  /** [{ outer, holes }] for a closed way or a multipolygon relation. */
  const polygons = (el) => {
    const strip = (r) => r.slice(0, -1);
    const closed = (r) => r.length > 3 && Math.hypot(r[0][0] - r.at(-1)[0], r[0][1] - r.at(-1)[1]) < 0.01;
    if (el.type === 'way') {
      const r = line(el.geometry);
      return closed(r) ? [{ outer: strip(r), holes: [] }] : [];
    }
    const role = (name) =>
      joinLines((el.members ?? []).filter((m) => m.type === 'way' && (m.role || 'outer') === name).map((m) => line(m.geometry)))
        .filter(closed)
        .map(strip);
    const out = role('outer').map((outer) => ({ outer, holes: [] }));
    for (const hole of role('inner')) out.find((p) => pointInRing(hole[0], p.outer))?.holes.push(hole);
    return out;
  };
  const closeRing = (r) => {
    const c = r.map(toLonLat);
    c.push(c[0]);
    return c;
  };
  const pushPolygon = (p, props, h, tol, minArea) => {
    const outer = clipRing(simplifyRing(p.outer, tol), h);
    if (outer.length < 3 || Math.abs(ringArea(outer)) < minArea) return;
    const holes = p.holes
      .map((r) => clipRing(simplifyRing(r, tol), h))
      .filter((r) => r.length > 2 && Math.abs(ringArea(r)) > 6);
    push('Polygon', [outer, ...holes].map(closeRing), props);
  };

  // ---- buildings -------------------------------------------------------------------------------
  const outlines = [];
  const parts = [];
  for (const el of district.elements) {
    const tags = el.tags ?? {};
    const isPart = tags['building:part'] && tags['building:part'] !== 'no';
    if (!isPart && (!tags.building || tags.building === 'no' || tags.location === 'underground')) continue;
    for (const p of polygons(el)) {
      const cx = p.outer.reduce((s, q) => s + q[0], 0) / p.outer.length;
      const cy = p.outer.reduce((s, q) => s + q[1], 0) / p.outer.length;
      if (!inBox([cx, cy], half)) continue;
      const area = Math.abs(ringArea(p.outer));
      if (area < (isPart ? 4 : 18)) continue;
      const levels = num(tags['building:levels']);
      let h = metres(tags.height) ?? (levels ? levels * 3.3 + 1 : undefined);
      const minLevel = num(tags['building:min_level']);
      const mh = metres(tags.min_height) ?? (minLevel ? minLevel * 3.3 : 0);
      const shape = tags['roof:shape'];
      (isPart ? parts : outlines).push({
        ...p, area, cx, cy, h: h === undefined ? undefined : Math.max(3, h), mh, seed: el.id % 100003,
        roof: ['dome', 'onion'].includes(shape) ? 'd' : ['pyramidal', 'cone'].includes(shape) ? 'y' : ['hipped', 'gabled', 'half-hipped', 'mansard'].includes(shape) ? 'h' : undefined,
        rh: metres(tags['roof:height']),
        color: tags['building:colour'],
        landmark: landmarkKey(city, tags),
        kind: buildingKind(tags), type: tags.building,
      });
    }
  }
  // Untagged buildings take after their tagged neighbours; streets are usually built to one height.
  const tagged = new Cells(90);
  for (const o of outlines) if (o.h !== undefined && o.area > 80 && o.h < 60) tagged.add(o.cx, o.cy, o);
  for (const b of [...outlines, ...parts]) {
    if (b.h !== undefined) continue;
    const [lo, hi] = city.box ? likelyLevels(b, city) : city.levels;
    let levels = lo + (hi - lo) * hash(b.seed);
    const alike = (o) => !city.box || (o.area < 260) === (b.area < 260);
    const around = tagged.near(b.cx, b.cy).filter(alike).map((o) => [Math.hypot(o.cx - b.cx, o.cy - b.cy), o.h]).filter(([d]) => d < 90).sort((p, q) => p[0] - q[0]).slice(0, 5);
    if (around.length > 1) levels = (around.map((q) => q[1]).sort((p, q) => p - q)[around.length >> 1] - 1) / 3.3 + hash(b.seed) * 1.6 - 0.8;
    b.h = (b.area < 60 ? 1 : Math.max(1, Math.round(levels))) * 3.3 + 1;
    if (b.mh >= b.h) b.h = b.mh + 3.3;
  }
  // Where detailed parts cover most of an outline, the parts replace it.
  const buildings = parts.slice();
  const partCells = new Cells(60);
  for (const p of parts) partCells.add(p.cx, p.cy, p);
  for (const [i, o] of outlines.entries()) {
    const within = partCells.within(o.outer).filter((p) => pointInRing([p.cx, p.cy], o.outer));
    if (within.length) for (const p of [o, ...within]) {
      p.group ??= i;
      p.landmark ??= o.landmark;
    }
    const covered = within.filter((p) => p.mh < 4).reduce((s, p) => s + p.area, 0);
    if (covered < o.area * 0.6) buildings.push(o);
  }
  const CELL = 40;
  const grid = new Map();
  buildings.forEach((b, i) => {
    const xs = b.outer.map((p) => p[0]);
    const ys = b.outer.map((p) => p[1]);
    for (let x = Math.floor(Math.min(...xs) / CELL) - 1; x <= Math.floor(Math.max(...xs) / CELL) + 1; x++)
      for (let y = Math.floor(Math.min(...ys) / CELL) - 1; y <= Math.floor(Math.max(...ys) / CELL) + 1; y++) {
        const key = `${x},${y}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
  });
  const near = ([x, y]) => grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? [];

  // ---- roads -----------------------------------------------------------------------------------
  const ways = district.elements.filter((el) => el.type === 'way' && el.tags?.highway);
  const uses = new Map();
  for (const w of ways) for (const id of w.nodes ?? []) uses.set(id, (uses.get(id) ?? 0) + 1);
  for (const w of ways) {
    const tags = w.tags;
    const cls = tags.highway.replace('_link', '');
    const def = ROAD[cls];
    if (!def) continue;
    if (tags.area === 'yes') {
      for (const p of polygons(w)) pushPolygon(p, { t: 'plaza' }, half, 0.4, 60);
      continue;
    }
    const under = tags.tunnel && tags.tunnel !== 'no' && tags.tunnel !== 'building_passage';
    // In a whole city a short underpass stays, level with the ground, so that no street is cut in two.
    if (city.box ? under && lengthOf(line(w.geometry)) > 160 : under || num(tags.layer) < 0) continue;
    const bridge = !!city.box && !under && tags.bridge && tags.bridge !== 'no';
    // 1 runs under something, 2 is the open cutting that leads there.
    const sunk = !city.box || bridge || def.k === 'w' ? 0 : under ? 1 : num(tags.layer) < 0 ? 2 : 0;
    if (cls === 'motorway' && num(tags.layer) > 0 && !city.box) continue; // elevated expressways do not fit a flat district
    if (['private', 'no'].includes(tags.access) && cls !== 'pedestrian') continue;
    const link = tags.highway.endsWith('_link');
    const reverse = tags.oneway === '-1';
    const oneway = reverse || tags.oneway === 'yes' || tags.junction === 'roundabout' || cls === 'motorway' || link;
    const lanes = Math.max(1, Math.min(8, Math.round(num(tags.lanes) ?? (link ? 1 : def.lanes * (oneway ? 1 : 2)))));
    const tagged = metres(tags.width);
    const width = tagged && tagged > 3 ? tagged : def.k === 'w' ? 9 : lanes * 3.25 + 0.8 + (def.park ? 4.4 : 0);
    const raw = line(w.geometry);
    const pts = simplify(raw, 0.25, (i) => (uses.get(w.nodes?.[i]) ?? 0) > 1);
    if (reverse) pts.reverse();
    for (const piece of clipLine(pts, half)) {
      // Measure how much room the neighbouring buildings leave, and whether the road runs through one.
      let room = Infinity;
      let through = 0;
      const crossed = new Set();
      for (let i = 0; i < piece.length - 1; i++) {
        const [a, b] = [piece[i], piece[i + 1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(1, Math.ceil(len / 3));
        for (let s = 0; s < n; s++) {
          const p = [a[0] + ((b[0] - a[0]) * (s + 0.5)) / n, a[1] + ((b[1] - a[1]) * (s + 0.5)) / n];
          for (const bi of near(p)) {
            const bd = buildings[bi];
            if (bd.mh >= 4) continue;
            if (pointInRing(p, bd.outer) && !bd.holes.some((q) => pointInRing(p, q))) {
              through += len / n;
              crossed.add(bi);
              continue;
            }
            for (const ring of [bd.outer, ...bd.holes])
              for (let q = 0; q < ring.length; q++) room = Math.min(room, pointSegDist(p, ring[q], ring[(q + 1) % ring.length]));
          }
        }
      }
      if (bridge) room = Infinity;
      else if (through > 2) {
        if (def.k === 'r' || def.k === 'w') continue;
        for (const bi of crossed) buildings[bi].mh = Math.min(6, buildings[bi].h - 1);
        room = Infinity;
      }
      const fit = Math.max(5, Math.min(width, 2 * (room - 0.8)));
      const props = { t: 'road', k: def.k, w: +fit.toFixed(1), l: fit < lanes * 2.5 ? Math.max(1, Math.floor(fit / 2.7)) : lanes };
      if (oneway) props.o = 1;
      if (bridge) props.br = Math.max(1, num(tags.layer) || 1);
      if (sunk) props.tu = sunk;
      if (def.park && fit > lanes * 3.25 + 3.5) props.p = 1;
      const name = tags['name:en'] || tags.name;
      if (name) props.n = name;
      if (tags.name && tags.name !== name) props.nl = tags.name;
      if (/cobble|sett|paving/.test(tags.surface ?? '')) props.c = 1;
      push('LineString', piece.map(toLonLat), props);
    }
  }
  for (const el of district.elements) {
    if (el.type !== 'node' || el.tags?.highway !== 'traffic_signals') continue;
    const p = toLocal(el.lon, el.lat);
    if (inBox(p, half)) push('Point', toLonLat(p), { t: 'signal' });
  }

  for (const b of buildings) {
    const props = { t: 'building', h: +b.h.toFixed(1) };
    if (b.group !== undefined) props.g = b.group;
    if (b.mh > 0) props.mh = +b.mh.toFixed(1);
    if (b.roof) props.r = b.roof;
    if (b.rh) props.rh = +b.rh.toFixed(1);
    if (b.color && /^#[0-9a-f]{6}$/i.test(b.color)) props.c = b.color;
    if (b.landmark) props.lm = b.landmark;
    if (b.kind) props.b = b.kind;
    pushPolygon(b, props, grow(half, 60), 0.25, 3);
  }

  // ---- ground cover ----------------------------------------------------------------------------
  for (const el of district.elements) {
    const tags = el.tags ?? {};
    if (tags.building || tags['building:part'] || tags.highway) continue;
    const cover = city.box && coverOf(tags);
    if (cover) {
      for (const p of polygons(el)) pushPolygon(p, { ...cover, ...(cover.t === 'field' ? { s: el.id % 97 } : {}) }, half, 1.2, 150);
      continue;
    }
    if (city.box && !tags.natural && !tags.leisure && tags.place !== 'square' && tags.landuse !== 'grass' && tags.landuse !== 'village_green') continue;
    if (city.box && tags.natural && !/^(beach|sand)$/.test(tags.natural)) continue;
    const t = /^(beach|sand)$/.test(tags.natural) ? 'beach' : tags.place === 'square' ? 'plaza' : tags.leisure || tags.landuse === 'grass' ? 'park' : null;
    const lm = landmarkKey(city, tags);
    if (t) for (const p of polygons(el)) pushPolygon(p, lm ? { t, lm } : { t }, half, 0.6, 80);
  }

  // ---- water -----------------------------------------------------------------------------------
  const wide = grow(half, WATER_MARGIN);
  const coast = [];
  for (const el of water.elements) {
    const tags = el.tags ?? {};
    if (tags.natural === 'coastline') coast.push(line(el.geometry));
    else if (tags.natural === 'water' || tags.waterway) {
      if (['pool', 'fountain', 'wastewater'].includes(tags.water)) continue;
      for (const p of polygons(el)) pushPolygon(p, { t: 'water' }, wide, 0.8, 200);
    }
  }
  for (const sea of coastToSea(coast, wide)) pushPolygon(sea, { t: 'water' }, wide, 1.2, 200);

  return {
    type: 'FeatureCollection',
    name: city.id,
    properties: { center: city.center, size: city.size, attribution: '© OpenStreetMap contributors, ODbL 1.0' },
    features,
  };
}
