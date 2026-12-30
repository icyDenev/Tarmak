import { boxOf, clipLine, grow, inBox, pointInRing, projector, simplify } from './geo.mjs';
import { signFor } from './parody.mjs';

/** Shops nearer to each other than this share one sign. */
const SIGN_GAP = 5;
const LANDMARKS = {
  nyc: [[/Schwarzman|New York Public Library.*Main/i, 'nypl'], [/^Bryant Park$/i, 'bryant']],
  varna: [[/Фестивален и Конгресен/i, 'festival'], [/Плувен комплекс/i, 'pools']],
};
/** Short key of a hand-finished place, so that real names are not needed in the game. */
export const landmarkKey = (city, tags) => LANDMARKS[city.id]?.find(([p]) => p.test(tags.name ?? '') || p.test(tags['name:en'] ?? ''))?.[1];

/**
 * Smaller things that make a place recognisable, from the raw Overpass answers. Types (`t`):
 * trees and conifers (MultiPoint), path, wall, pool, jet, statue, shop.
 */
export function convertDetail(city, detail, district, water) {
  const { toLocal, toLonLat } = projector(city.center);
  const half = boxOf(city.box ?? city.size / 2);
  const out = [];
  const push = (type, coordinates, properties) => out.push({ type: 'Feature', properties, geometry: { type, coordinates } });
  const line = (el) => (el.geometry ?? []).filter(Boolean).map((p) => toLocal(p.lon, p.lat));
  const inside = (p) => inBox(p, half, 4);
  const centre = (el) => {
    if (el.type === 'node') return toLocal(el.lon, el.lat);
    if (!el.bounds) return null;
    return toLocal((el.bounds.minlon + el.bounds.maxlon) / 2, (el.bounds.minlat + el.bounds.maxlat) / 2);
  };
  const ringOf = (el) => {
    const r = line(el);
    return el.type === 'way' && r.length > 3 && Math.hypot(r[0][0] - r.at(-1)[0], r[0][1] - r.at(-1)[1]) < 0.01 ? r.slice(0, -1) : null;
  };

  // ---- open spaces: footpaths are kept only here, because elsewhere they are pavements
  const open = [];
  for (const el of district.elements) {
    const t = el.tags ?? {};
    if (!['park', 'garden'].includes(t.leisure) && t.place !== 'square' && t.landuse !== 'grass') continue;
    if (el.type === 'way') open.push(ringOf(el));
    else for (const m of el.members ?? []) if (m.role !== 'inner') open.push(ringOf({ type: 'way', geometry: m.geometry }));
  }
  const cells = new Map();
  const C = 100;
  for (const r of open) {
    if (!r) continue;
    const at = (k) => [Math.min(...r.map((p) => p[k])), Math.max(...r.map((p) => p[k]))].map((v) => Math.floor(v / C));
    const [x0, x1] = at(0), [y0, y1] = at(1);
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) cells.set(`${i},${j}`, [...(cells.get(`${i},${j}`) ?? []), r]);
  }
  const inOpen = (p) => (cells.get(`${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`) ?? []).some((r) => pointInRing(p, r));

  const broad = [];
  const conifer = [];
  const addTree = (p, tags) => {
    if (inside(p)) (tags.leaf_type === 'needleleaved' ? conifer : broad).push(p);
  };
  const jets = [];
  const statues = [];
  const shops = [];
  const seen = new Set();
  for (const el of [...detail.elements, ...district.elements, ...water.elements]) {
    const key = `${el.type}${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const t = el.tags ?? {};
    if (t.natural === 'tree' && el.type === 'node') addTree(toLocal(el.lon, el.lat), t);
    if (t.natural === 'tree_row') {
      const pts = line(el);
      let next = 2;
      for (let i = 0; i < pts.length - 1; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (; next < len; next += 7.5) addTree([a[0] + ((b[0] - a[0]) * next) / len, a[1] + ((b[1] - a[1]) * next) / len], t);
        next -= len;
      }
    }
    const pool = t.leisure === 'swimming_pool' || (t.amenity === 'fountain' && el.type === 'way') || (t.natural === 'water' && ['pool', 'fountain', 'reflecting_pool'].includes(t.water));
    if (pool && !(num(t.layer) > 0) && t.location !== 'roof' && t.location !== 'indoor' && t.indoor !== 'yes') {
      const r = ringOf(el);
      if (r && r.every(inside)) push('Polygon', [[...r, r[0]].map(toLonLat)], { t: 'pool', ...(t.leisure === 'swimming_pool' ? { s: 1 } : {}) });
    }
    if (t.amenity === 'fountain') jets.push(centre(el));
    if (t.historic === 'monument' || t.memorial === 'statue' || (t.tourism === 'artwork' && ['statue', 'sculpture'].includes(t.artwork_type))) statues.push([centre(el), t.historic === 'monument' ? 2 : 1]);
    if (['retaining_wall', 'city_wall', 'wall', 'hedge'].includes(t.barrier)) {
      const h = num(t.height) ?? { retaining_wall: 1.4, city_wall: 3, wall: 1.8, hedge: 1 }[t.barrier];
      for (const piece of clipLine(simplify(line(el), 0.3), grow(half, -4))) push('LineString', piece.map(toLonLat), { t: 'wall', h: Math.min(6, h), ...(t.barrier === 'hedge' ? { g: 1 } : {}) });
    }
    if (['footway', 'path', 'cycleway', 'steps'].includes(t.highway) && !['sidewalk', 'crossing', 'traffic_island'].includes(t.footway) && !(num(t.layer) < 0) && !t.tunnel && t.area !== 'yes') {
      const steps = t.highway === 'steps';
      const w = num(t.width) ?? (steps ? 3 : 2.6);
      for (const piece of clipLine(simplify(line(el), 0.3), grow(half, -4))) {
        const mid = piece[piece.length >> 1];
        if (steps || (inOpen(piece[0]) && inOpen(mid)) || (inOpen(mid) && inOpen(piece.at(-1)))) push('LineString', piece.map(toLonLat), { t: 'path', w: Math.max(1.2, Math.min(9, w)), ...(steps ? { s: 1 } : {}) });
      }
    }
    if (t.shop || t.amenity || ['hotel', 'hostel', 'museum'].includes(t.tourism)) {
      if (!t.name || t.amenity === 'fountain' || t.shop === 'vacant' || num(t.level) < 0) continue;
      const p = centre(el);
      const sign = signFor(t, /^(sofia|varna)$/.test(city.id) ? 'bg' : 'en');
      // Small businesses upstairs have no sign on the street; the big names do.
      if (p && inside(p) && (sign.known || !(num(t.level) > 0))) shops.push({ p, ...sign });
    }
  }
  for (const [key, list] of [['trees', broad], ['conifers', conifer]]) if (list.length) push('MultiPoint', list.map(toLonLat), { t: key });
  for (const p of dedupe(jets, 6)) push('Point', toLonLat(p), { t: 'jet' });
  for (const [p, s] of statues) if (p && inside(p)) push('Point', toLonLat(p), { t: 'statue', s });

  // Known names win where shops are crowded.
  shops.sort((a, b) => Number(b.known) - Number(a.known));
  const kept = [];
  for (const s of shops) {
    if (kept.some((k) => Math.abs(k.p[0] - s.p[0]) < SIGN_GAP && Math.hypot(k.p[0] - s.p[0], k.p[1] - s.p[1]) < SIGN_GAP)) continue;
    kept.push(s);
    push('Point', toLonLat(s.p), { t: 'shop', n: s.n, b: s.b, f: s.f, k: s.k });
  }
  return out;
}

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
};
function dedupe(points, gap) {
  const out = [];
  for (const p of points) if (p && !out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < gap)) out.push(p);
  return out;
}
