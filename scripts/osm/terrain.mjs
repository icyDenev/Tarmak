import { boxOf, pointInRing, projector } from './geo.mjs';
import { REACH } from './elevation.mjs';

/** Half-size and spacing of the coarse grid under the scenery beyond the district. */
const FAR = { half: 2700, step: 100 };

/** Bilinear lookup in a raster, in local metres (x east, y north). Null outside or where data is missing. */
export function sampler(city, raster) {
  const { toLonLat } = rawProjector(city.center);
  const [west, south, east, north] = raster.bbox;
  return (x, y) => {
    const [lon, lat] = toLonLat(x, y);
    const u = ((lon - west) / (east - west)) * raster.w - 0.5;
    const v = ((north - lat) / (north - south)) * raster.h - 0.5;
    const x0 = Math.max(0, Math.min(raster.w - 2, Math.floor(u)));
    const y0 = Math.max(0, Math.min(raster.h - 2, Math.floor(v)));
    const fx = Math.max(0, Math.min(1, u - x0));
    const fy = Math.max(0, Math.min(1, v - y0));
    const at = (i, j) => raster.data[(y0 + j) * raster.w + x0 + i];
    const c = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
    if (c.some((q) => q === null)) return null;
    return (c[0] * (1 - fx) + c[1] * fx) * (1 - fy) + (c[2] * (1 - fx) + c[3] * fx) * fy;
  };
}
function rawProjector([lat0, lon0]) {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  return { toLonLat: (x, y) => [lon0 + x / kx, lat0 + y / 110574] };
}

/** Average of a lookup over a round neighbourhood, weighted towards its middle. */
export function smooth(at, radius) {
  const ring = [[0, 0, 1]];
  for (const [r, w] of [[0.45, 0.8], [1, 0.4]])
    for (let a = 0; a < 8; a++) ring.push([Math.cos((a * Math.PI) / 4) * r * radius, Math.sin((a * Math.PI) / 4) * r * radius, w]);
  return (x, y) => {
    let sum = 0;
    let total = 0;
    for (const [dx, dy, w] of ring) {
      const v = at(x + dx, y + dy);
      if (v === null) continue;
      sum += v * w;
      total += w;
    }
    return total ? sum / total : 0;
  };
}

/** Grid of heights over a box (see `boxOf`). Row 0 is the northern edge, matching the game's z axis. */
export class Grid {
  constructor(box, step) {
    [this.west, this.south, this.east, this.north] = boxOf(box);
    this.step = step;
    this.n = Math.round((this.east - this.west) / step) + 1;
    this.rows = Math.round((this.north - this.south) / step) + 1;
    this.v = new Float64Array(this.n * this.rows);
  }
  each(fn) {
    for (let j = 0; j < this.rows; j++) for (let i = 0; i < this.n; i++) fn(this.west + i * this.step, this.north - j * this.step, j * this.n + i, i, j);
  }
  at(x, y) {
    const u = Math.max(0, Math.min(this.n - 1.0001, (x - this.west) / this.step));
    const v = Math.max(0, Math.min(this.rows - 1.0001, (this.north - y) / this.step));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const [fx, fy] = [u - i, v - j];
    const k = j * this.n + i;
    return (this.v[k] * (1 - fx) + this.v[k + 1] * fx) * (1 - fy) + (this.v[k + this.n] * (1 - fx) + this.v[k + this.n + 1] * fx) * fy;
  }
}

/** Give water nodes heights that carry on from the land around them, so bridge decks run level across. */
export function fillWater(grid, wet, passes = 200) {
  const { n, rows, v } = grid;
  const known = Array.from(wet, (w) => !w);
  if (!known.some(Boolean)) return;
  let open = [...wet.keys()].filter((k) => wet[k]);
  while (open.length) {
    const next = [];
    const set = [];
    for (const k of open) {
      const i = k % n;
      const j = (k - i) / n;
      let sum = 0;
      let count = 0;
      for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const q = (j + b) * n + i + a;
        if (i + a < 0 || i + a >= n || j + b < 0 || j + b >= rows || !known[q]) continue;
        sum += v[q];
        count++;
      }
      if (count) set.push([k, sum / count]);
      else next.push(k);
    }
    for (const [k, h] of set) {
      v[k] = h;
      known[k] = true;
    }
    open = next;
  }
  const all = [...wet.keys()].filter((k) => wet[k]);
  for (let pass = 0; pass < passes; pass++)
    for (const k of all) {
      const i = k % n;
      const j = (k - i) / n;
      if (!i || !j || i === n - 1 || j === rows - 1) continue;
      v[k] = (v[k - 1] + v[k + 1] + v[k - n] + v[k + n]) / 4;
    }
}

/** Streets are graded: even out bumps along each one and level the ground from kerb to kerb. */
export function gradeRoads(grid, roads) {
  const SPACING = 5;
  const sum = new Float64Array(grid.v.length);
  const weight = new Float64Array(grid.v.length);
  for (const { pts, width } of roads) {
    const line = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(len / SPACING));
      for (let k = i ? 1 : 0; k <= n; k++) line.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    const h = line.map((p) => grid.at(...p));
    const reach = width / 2 + grid.step * 0.8;
    line.forEach((p, i) => {
      let s = 0;
      let w = 0;
      for (let d = -6; d <= 6; d++) {
        if (h[i + d] === undefined || h[i - d] === undefined) continue; // symmetric, so the ends stay put
        const g = 7 - Math.abs(d);
        s += h[i + d] * g;
        w += g;
      }
      const target = s / w;
      const ci = Math.round((p[0] - grid.west) / grid.step);
      const cj = Math.round((grid.north - p[1]) / grid.step);
      const m = Math.ceil(reach / grid.step);
      for (let b = cj - m; b <= cj + m; b++)
        for (let a = ci - m; a <= ci + m; a++) {
          if (a < 0 || b < 0 || a >= grid.n || b >= grid.rows) continue;
          const d = Math.hypot(grid.west + a * grid.step - p[0], grid.north - b * grid.step - p[1]);
          if (d > reach) continue;
          const g = 1 - d / (reach + 1);
          sum[b * grid.n + a] += target * g;
          weight[b * grid.n + a] += g;
        }
    });
  }
  for (let k = 0; k < sum.length; k++) if (weight[k]) grid.v[k] += (sum[k] / weight[k] - grid.v[k]) * Math.min(1, weight[k]);
}

/** Heights in centimetres, each stored as the difference from the one before. */
const pack = (grid, datum) => {
  let last = 0;
  return Array.from(grid.v, (h) => {
    const c = Math.round((h - datum) * 100);
    const d = c - last;
    last = c;
    return d;
  });
};

const SOURCES = {
  usgs: 'Elevation: U.S. Geological Survey 3D Elevation Program (public domain)',
  global: 'Elevation: GEDTM30 © OpenGeoHub, CC BY 4.0, smoothed',
};

/**
 * Build a district's height grid and hang its map on it: every building gets the height of its
 * ground floor (`y`) and every body of water its level (`lv`). Changes `geo` in place.
 */
export function bakeTerrain(city, geo, elevation) {
  const { toLocal } = projector(city.center);
  const ring = (r) => r.slice(0, -1).map(([lon, lat]) => toLocal(lon, lat));
  const of = (t) => geo.features.filter((f) => f.properties.t === t);
  const raw = sampler(city, elevation.ground);
  const height = smooth(raw, city.elevation === 'usgs' ? 14 : 42);
  const coastal = !city.inland;

  const inner = new Grid(city.size / 2, city.grid);
  const far = new Grid(FAR.half, FAR.step);
  const waters = of('water').map((f) => {
    const rings = f.geometry.coordinates.map(ring);
    const edge = rings[0].filter(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) < REACH).map((p) => height(...p)).sort((a, b) => a - b);
    const low = edge[Math.floor(edge.length * 0.2)] ?? 0;
    return { f, rings, level: coastal && low < 3 ? 0 : low - 0.3 };
  });
  const inWater = (x, y) => waters.find((w) => pointInRing([x, y], w.rings[0]) && !w.rings.slice(1).some((r) => pointInRing([x, y], r)));
  const beaches = of('beach').map((f) => ring(f.geometry.coordinates[0]));

  const wet = new Uint8Array(inner.v.length);
  inner.each((x, y, k) => {
    wet[k] = inWater(x, y) ? 1 : 0;
    const floor = !coastal ? -Infinity : beaches.some((b) => pointInRing([x, y], b)) ? 0.35 : 0.9;
    inner.v[k] = Math.max(floor, height(x, y));
  });
  // Swimming pools lie on a levelled terrace.
  const basins = of('pool').filter((f) => f.properties.s).map((f) => ring(f.geometry.coordinates[0]));
  const terrace = basins.length ? basins.flat().map((p) => ({ p, level: 0 })) : [];
  let k0 = 0;
  for (const b of basins) {
    // Neighbouring pools share one level.
    const kin = basins.filter((q) => q.some((p) => b.some((r) => Math.hypot(p[0] - r[0], p[1] - r[1]) < 45))).flat();
    const level = kin.reduce((sum, p) => sum + height(...p), 0) / kin.length;
    for (let i = 0; i < b.length; i++) terrace[k0++].level = level;
  }
  inner.each((x, y, k) => {
    let best = city.grid * 1.5, level = null;
    for (const t of terrace) {
      const d = Math.hypot(t.p[0] - x, t.p[1] - y);
      if (d < best) [best, level] = [d, t.level];
    }
    if (level !== null) inner.v[k] = level;
  });
  fillWater(inner, wet);
  const roads = of('road').map((f) => ({ pts: f.geometry.coordinates.map(([lon, lat]) => toLocal(lon, lat)), width: f.properties.w }));
  for (let pass = 0; pass < 3; pass++) gradeRoads(inner, roads);

  far.each((x, y, k) => {
    const w = inWater(x, y);
    far.v[k] = w ? w.level - 4 : Math.max(coastal ? 0.9 : -Infinity, height(x, y));
  });

  const datum = coastal ? 0 : Math.floor(Math.min(...inner.v));
  for (const { f, level } of waters) if (Math.abs(level - datum) > 0.01) f.properties.lv = +(level - datum).toFixed(2);

  // Parts of one building share a ground floor, or they would come apart on a slope.
  const groups = new Map();
  of('building').forEach((f, i) => {
    const key = f.properties.g ?? `own${i}`;
    delete f.properties.g;
    if (!groups.has(key)) groups.set(key, { fs: [], lo: Infinity, hi: -Infinity });
    const g = groups.get(key);
    g.fs.push(f);
    for (const p of ring(f.geometry.coordinates[0])) {
      const h = inner.at(...p) - datum;
      g.lo = Math.min(g.lo, h);
      g.hi = Math.max(g.hi, h);
    }
  });
  for (const g of groups.values()) {
    // The ground floor stands clear of the highest ground around it; the game fills in what a slope leaves below.
    const y = +(g.hi + 0.05).toFixed(1);
    if (y) for (const f of g.fs) f.properties.y = y;
  }

  const steep = roads.flatMap(({ pts }) => pts.slice(1).map((b, i) => {
    const len = Math.hypot(b[0] - pts[i][0], b[1] - pts[i][1]);
    return len > 8 ? Math.abs(inner.at(...b) - inner.at(...pts[i])) / len : 0;
  })).sort((a, b) => a - b);
  return {
    terrain: {
      attribution: SOURCES[city.elevation], datum,
      half: city.size / 2, step: inner.step, heights: pack(inner, datum),
      farHalf: FAR.half, farStep: far.step, farHeights: pack(far, datum),
    },
    stats: { low: Math.min(...inner.v), high: Math.max(...inner.v), grade95: steep[Math.floor(steep.length * 0.95)], gradeMax: steep.at(-1) },
  };
}
