import { Cells } from './convert.mjs';
import { simplify } from './geo.mjs';

/** Distance between the points that a street is worked out at. */
const SPACING = 6;
/** Bends are drawn out over about this many metres, and a street moves sideways by at most SHIFT to get there. */
const BEND = 13, SHIFT = 1.5;
/** Humps and dips shorter than this are levelled, by class of road. */
const EVEN = { m: 90, p: 60, s: 48, t: 42, r: 32, w: 26 };
/** Pavement beside a carriageway that lies in the same plane. */
const VERGE = 3.2;
/** From here to there the land runs over from the level of the street to its own. */
const SLOPE = 26;
const key = ([x, y]) => `${Math.round(x * 10)},${Math.round(y * 10)}`;

/** Least squares by conjugate gradients: `apply(x, out)` multiplies with the matrix of the problem. */
function solve(x, b, apply, rounds) {
  const n = x.length;
  const [r, p, q] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  apply(x, q);
  let rr = 0;
  for (let i = 0; i < n; i++) {
    p[i] = r[i] = b[i] - q[i];
    rr += r[i] * r[i];
  }
  const stop = rr * 1e-12;
  for (let k = 0; k < rounds && rr > stop; k++) {
    apply(p, q);
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i] * q[i];
    const a = rr / pq;
    let next = 0;
    for (let i = 0; i < n; i++) {
      x[i] += a * p[i];
      r[i] -= a * q[i];
      next += r[i] * r[i];
    }
    const g = next / rr;
    for (let i = 0; i < n; i++) p[i] = r[i] + g * p[i];
    rr = next;
  }
  return x;
}

/**
 * Lay the streets the way they are built: bends are round and not corners, slopes change gently, and
 * carriageways side by side lie at one level. Surveyed lines have a point every so often and nothing in between,
 * and the measured land has bumps from houses and trees.
 *
 * `roads`: [{ pts, props }], changed in place; `ground(x, y)`: measured height of the land.
 * Returns the streets as lines of [x, y, height] for `shapeLand`.
 */
export function layStreets(roads, ground) {
  // ---- points along all streets, shared where they meet
  const at = [], shared = new Map(), links = [];
  const add = (p) => {
    links.push([]);
    return at.push(p) - 1;
  };
  const chains = roads.map((r, road) => {
    const ids = [];
    r.pts.forEach((p, i) => {
      if (i) {
        const q = r.pts[i - 1];
        const n = Math.max(1, Math.round(Math.hypot(p[0] - q[0], p[1] - q[1]) / SPACING));
        for (let k = 1; k < n; k++) ids.push(add([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n]));
      }
      const k = key(p);
      if (!shared.has(k)) shared.set(k, add(p));
      if (ids.at(-1) !== shared.get(k)) ids.push(shared.get(k));
    });
    for (let i = 1; i < ids.length; i++) {
      links[ids[i - 1]].push([ids[i], road]);
      links[ids[i]].push([ids[i - 1], road]);
    }
    return ids;
  });
  const n = at.length;

  // ---- which way goes on straight through each point
  const RANK = { m: 5, p: 4, s: 3, t: 2, r: 1, w: 0 };
  const through = []; // [before, point, after, road]
  for (let i = 0; i < n; i++) {
    const l = links[i];
    if (l.length < 2) continue;
    const pairs = [];
    for (let a = 0; a < l.length; a++)
      for (let b = a + 1; b < l.length; b++) {
        const [p, q] = [at[l[a][0]], at[l[b][0]]];
        const [ux, uy, vx, vy] = [at[i][0] - p[0], at[i][1] - p[1], q[0] - at[i][0], q[1] - at[i][1]];
        const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
        const [ra, rb] = [roads[l[a][1]].props, roads[l[b][1]].props];
        if (cos > (l.length === 2 ? -0.2 : 0.6)) pairs.push([cos + (ra.k === rb.k ? 0.3 : 0) + (ra.n && ra.n === rb.n ? 0.3 : 0) + Math.min(RANK[ra.k], RANK[rb.k]) * 0.02, a, b]);
      }
    pairs.sort((p, q) => q[0] - p[0]);
    const used = new Set();
    for (const [, a, b] of pairs) {
      if (used.has(a) || used.has(b)) continue;
      used.add(a).add(b);
      through.push([l[a][0], i, l[b][0], l[a][1]]);
    }
  }
  const T = through.length;
  const [ta, ti, tb, share] = [new Int32Array(T), new Int32Array(T), new Int32Array(T), new Float64Array(T)];
  through.forEach(([a, i, b], k) => {
    const [la, lb] = [a, b].map((q) => Math.hypot(at[q][0] - at[i][0], at[q][1] - at[i][1]) || 0.1);
    [ta[k], ti[k], tb[k], share[k]] = [a, i, b, lb / (la + lb)];
  });
  /** How far each point is off the line between its neighbours, squared, plus how far it is from where it was. */
  const bending = (stiff, hold, extra) => (x, out) => {
    for (let i = 0; i < n; i++) out[i] = x[i] * hold[i];
    for (let k = 0; k < T; k++) {
      const [a, i, b, w] = [ta[k], ti[k], tb[k], share[k]];
      const r = (x[a] * w + x[b] * (1 - w) - x[i]) * stiff[k];
      out[a] += r * w;
      out[b] += r * (1 - w);
      out[i] -= r;
    }
    extra?.(x, out);
  };

  // ---- round bends
  {
    const stiff = new Float64Array(T).fill((BEND / SPACING) ** 4);
    const hold = new Float64Array(n).fill(1);
    for (const ids of chains) for (const i of [ids[0], ids.at(-1)]) if (links[i].length === 1) hold[i] = 1e3;
    const moved = [0, 1].map((c) => {
      const x = Float64Array.from(at, (p) => p[c]);
      return solve(x.slice(), x.map((v, i) => v * hold[i]), bending(stiff, hold), 160);
    });
    for (let i = 0; i < n; i++) {
      const [dx, dy] = [moved[0][i] - at[i][0], moved[1][i] - at[i][1]];
      const f = Math.min(1, SHIFT / (Math.hypot(dx, dy) || 1));
      at[i] = [Math.round((at[i][0] + dx * f) * 100) / 100, Math.round((at[i][1] + dy * f) * 100) / 100];
    }
  }

  // ---- even slopes
  const g = Float64Array.from(at, (p) => ground(...p));
  const hold = new Float64Array(n).fill(1);
  const off = new Uint8Array(n);
  roads.forEach((r, k) => {
    if (r.props.br || r.props.tu) for (const i of chains[k]) [hold[i], off[i]] = [0.03, 1];
  });
  const stiff = Float64Array.from(through, (t) => (EVEN[roads[t[3]].props.k] / SPACING) ** 4);
  // Streets that run side by side, and the mouths of side streets, keep to the level of their neighbour.
  const cells = new Cells(40);
  roads.forEach((r, road) => {
    if (r.props.br || r.props.tu) return;
    const ids = chains[road];
    for (let i = 1; i < ids.length; i++) {
      const [a, b] = [at[ids[i - 1]], at[ids[i]]];
      cells.add((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { road, i: ids[i - 1], j: ids[i], a, b, hw: r.props.w / 2 });
    }
  });
  const ties = [];
  roads.forEach((r, road) => {
    if (r.props.br || r.props.tu) return;
    const ids = chains[road];
    ids.forEach((id, k) => {
      const p = at[id], q = at[ids[k ? k - 1 : 1]] ?? p;
      const best = new Map();
      for (const s of cells.near(...p)) {
        if (s.road === road || s.i === id || s.j === id) continue;
        const [dx, dy] = [s.b[0] - s.a[0], s.b[1] - s.a[1]], l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2));
        const gap = Math.hypot(p[0] - s.a[0] - dx * t, p[1] - s.a[1] - dy * t) - s.hw;
        const cos = Math.abs(((q[0] - p[0]) * dx + (q[1] - p[1]) * dy) / (Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.sqrt(l2) || 1));
        const reach = r.props.w / 2 + 9;
        const pull = gap < 1.5 ? 25 : cos > 0.9 && gap < reach ? 6 * (1 - gap / reach) : 0;
        if (pull && !(best.get(s.road)?.gap <= gap)) best.set(s.road, { gap, pull, i: id, a: s.i, b: s.j, t });
      }
      ties.push(...best.values());
    });
  });
  const level = (x, out) => {
    for (const { pull, i, a, b, t } of ties) {
      const r = (x[i] - x[a] * (1 - t) - x[b] * t) * pull;
      out[i] += r;
      out[a] -= r * (1 - t);
      out[b] -= r * t;
    }
  };
  const h = solve(g.slice(), g.map((v, i) => v * hold[i]), bending(stiff, hold, level), 900);

  roads.forEach((r, k) => {
    const ids = chains[k];
    const joint = ids.map((id) => links[id].length > 2);
    r.pts = simplify(ids.map((id) => at[id]), 0.04, (i) => joint[i]);
  });
  return roads.map((r, k) => ({ line: chains[k].map((id) => [...at[id], h[id]]), width: r.props.w, flat: r.props.k !== 'w', skip: !!(r.props.br || r.props.tu) }));
}

/** Bring the land beside the streets to their level, so that every street is flat from kerb to kerb. */
export function shapeLand(grid, streets) {
  const { step, n, rows, v } = grid;
  // Triangles that a street touches reach this much further.
  const full = VERGE + step * 1.42;
  const near = new Float32Array(v.length).fill(Infinity);
  const visit = (fn) => {
    for (const { line, width, skip } of streets) {
      if (skip) continue;
      const hw = width / 2, R = hw + full + SLOPE;
      // Of each street only the nearest place counts.
      const own = new Map();
      for (let s = 1; s < line.length; s++) {
        const [a, b] = [line[s - 1], line[s]];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]], l2 = dx * dx + dy * dy || 1;
        const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - R - grid.west) / step)), i1 = Math.min(n - 1, Math.floor((Math.max(a[0], b[0]) + R - grid.west) / step));
        const j0 = Math.max(0, Math.ceil((grid.north - Math.max(a[1], b[1]) - R) / step)), j1 = Math.min(rows - 1, Math.floor((grid.north - Math.min(a[1], b[1]) + R) / step));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const [x, y] = [grid.west + i * step, grid.north - j * step];
            const u = ((x - a[0]) * dx + (y - a[1]) * dy) / l2, t = u < 0 ? 0 : u > 1 ? 1 : u;
            const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) - hw;
            if (d > R - hw) continue;
            const k = j * n + i, was = own.get(k);
            if (!was || d < was[0]) own.set(k, [d, a[2] + (b[2] - a[2]) * t]);
          }
      }
      for (const [k, [d, h]] of own) fn(k, Math.max(0, d), h);
    }
  };
  visit((k, d) => d < near[k] && (near[k] = d));
  const sum = new Float64Array(v.length), weight = new Float64Array(v.length);
  visit((k, d, h) => {
    const w = 1 - (d - near[k]) / (3 + near[k] * 0.8);
    if (w <= 0) return;
    sum[k] += h * w * w;
    weight[k] += w * w;
  });
  for (let k = 0; k < v.length; k++) {
    if (!weight[k]) continue;
    const t = Math.max(0, Math.min(1, (near[k] - full) / SLOPE));
    v[k] += (sum[k] / weight[k] - v[k]) * (1 - t * t * (3 - 2 * t));
  }
}
