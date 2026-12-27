/** Small planar geometry helpers used by the map converter. Points are [x, y] in metres, y pointing north. */

export function projector([lat0, lon0]) {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110574;
  return {
    toLocal: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLonLat: ([x, y]) => [+(lon0 + x / kx).toFixed(6), +(lat0 + y / ky).toFixed(6)],
  };
}

export function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}

export function pointInRing([x, y], r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointSegDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Douglas-Peucker. `keep` marks indices that must survive. */
export function simplify(pts, tol, keep = () => false) {
  if (pts.length < 3) return pts;
  const mark = new Uint8Array(pts.length);
  const run = (a, b) => {
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = pointSegDist(pts[i], pts[a], pts[b]);
      if (d > worst) [worst, at] = [d, i];
    }
    if (worst > tol) {
      mark[at] = 1;
      run(a, at);
      run(at, b);
    }
  };
  const fixed = [0];
  for (let i = 1; i < pts.length - 1; i++) if (keep(i)) fixed.push(i);
  fixed.push(pts.length - 1);
  for (const i of fixed) mark[i] = 1;
  for (let k = 0; k < fixed.length - 1; k++) run(fixed[k], fixed[k + 1]);
  return pts.filter((_, i) => mark[i]);
}

/** Simplify an open ring (no repeated end point), anchored on its two most distant corners. */
export function simplifyRing(r, tol) {
  if (r.length < 5) return r;
  let far = 0;
  let best = -1;
  for (let i = 1; i < r.length; i++) {
    const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]);
    if (d > best) [best, far] = [d, i];
  }
  const a = simplify(r.slice(0, far + 1), tol);
  const b = simplify([...r.slice(far), r[0]], tol);
  const out = [...a.slice(0, -1), ...b.slice(0, -1)];
  return out.length >= 3 ? out : r;
}

/** Clip a polyline to the square |x|,|y| <= h. Returns the pieces that lie inside. */
export function clipLine(pts, h) {
  const out = [];
  let cur = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    let t0 = 0;
    let t1 = 1;
    let ok = true;
    for (const [d, lo, hi] of [
      [b[0] - a[0], -h - a[0], h - a[0]],
      [b[1] - a[1], -h - a[1], h - a[1]],
    ]) {
      if (d === 0) {
        if (lo > 0 || hi < 0) ok = false;
        continue;
      }
      const u = lo / d;
      const v = hi / d;
      t0 = Math.max(t0, Math.min(u, v));
      t1 = Math.min(t1, Math.max(u, v));
    }
    if (!ok || t0 >= t1) {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    const at = (t) => (t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (t0 > 0 && cur) {
      out.push(cur);
      cur = null;
    }
    if (!cur) cur = [at(t0)];
    cur.push(at(t1));
    if (t1 < 1) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out.filter((l) => l.length > 1);
}

/** Sutherland-Hodgman clip of a ring to the square |x|,|y| <= h. */
export function clipRing(ring, h) {
  let r = ring;
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    const out = [];
    const inside = (p) => p[axis] * sign <= h;
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      const cross = () => {
        const t = (sign * h - a[axis]) / (b[axis] - a[axis]);
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        p[axis] = sign * h;
        return p;
      };
      if (inside(a)) {
        out.push(a);
        if (!inside(b)) out.push(cross());
      } else if (inside(b)) out.push(cross());
    }
    r = out;
    if (r.length < 3) return [];
  }
  return r;
}

const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

/** Join open lines that share end points. `directed` keeps every line's direction (coastlines). */
export function joinLines(lines, directed = false) {
  const pool = lines.filter((l) => l.length > 1).map((l) => l.slice());
  const done = [];
  while (pool.length) {
    let cur = pool.pop();
    let grew = true;
    while (grew && !same(cur[0], cur[cur.length - 1])) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const l = pool[i];
        const end = cur[cur.length - 1];
        const start = cur[0];
        if (same(end, l[0])) cur = cur.concat(l.slice(1));
        else if (same(start, l[l.length - 1])) cur = l.concat(cur.slice(1));
        else if (!directed && same(end, l[l.length - 1])) cur = cur.concat(l.slice(0, -1).reverse());
        else if (!directed && same(start, l[0])) cur = l.slice().reverse().concat(cur.slice(1));
        else continue;
        pool.splice(i, 1);
        grew = true;
        break;
      }
    }
    done.push(cur);
  }
  return done;
}

/**
 * Turn coastlines into sea polygons inside the square of half-size h. OpenStreetMap draws coastlines
 * with land on the left and water on the right, so the sea ring runs clockwise: follow the coast,
 * then walk the square's edge clockwise to the next place where a coast enters.
 * Returns [{ outer, holes }].
 */
export function coastToSea(lines, h) {
  const joined = joinLines(lines, true);
  const islands = [];
  const chains = [];
  for (const l of joined) {
    const closed = same(l[0], l[l.length - 1]);
    if (closed && l.every(([x, y]) => Math.abs(x) <= h && Math.abs(y) <= h)) {
      islands.push(l.slice(0, -1));
      continue;
    }
    const pieces = clipLine(l, h);
    // A closed line that crosses the edge is cut at its own start point: rejoin that pair.
    const merged = closed ? joinLines(pieces, true) : pieces;
    for (const c of merged) chains.push(c);
  }
  const onEdge = ([x, y]) => Math.abs(Math.abs(x) - h) < 1e-3 || Math.abs(Math.abs(y) - h) < 1e-3;
  const usable = chains.filter((c) => onEdge(c[0]) && onEdge(c[c.length - 1]));
  // Position along the edge, clockwise from the north-west corner.
  const pos = ([x, y]) => {
    if (Math.abs(y - h) < 1e-3) return x + h;
    if (Math.abs(x - h) < 1e-3) return 2 * h + (h - y);
    if (Math.abs(y + h) < 1e-3) return 4 * h + (h - x);
    return 6 * h + (y + h);
  };
  const corners = [
    [2 * h, [h, h]],
    [4 * h, [h, -h]],
    [6 * h, [-h, -h]],
    [8 * h, [-h, h]],
  ];
  const seas = [];
  const left = new Set(usable);
  while (left.size) {
    const first = left.values().next().value;
    let cur = first;
    const ring = [];
    for (;;) {
      left.delete(cur);
      ring.push(...cur);
      const from = pos(cur[cur.length - 1]);
      let next = null;
      let gap = Infinity;
      for (const c of usable) {
        if (c !== first && !left.has(c)) continue;
        let d = pos(c[0]) - from;
        if (d < 0) d += 8 * h;
        if (d < gap) [gap, next] = [d, c];
      }
      for (const [k, p] of [...corners, ...corners.map(([k2, p2]) => [k2 + 8 * h, p2])])
        if (k > from && k < from + gap) ring.push(p);
      if (next === first || !next) break;
      cur = next;
    }
    seas.push({ outer: ring, holes: [] });
  }
  for (const isl of islands) {
    if (ringArea(isl) < 0) seas.push({ outer: isl, holes: [] }); // clockwise: an enclosed sea
    else {
      const host = seas.find((s) => pointInRing(isl[0], s.outer));
      if (host) host.holes.push(isl);
    }
  }
  if (!usable.length && islands.some((i) => ringArea(i) > 0)) {
    seas.push({ outer: [[-h, h], [h, h], [h, -h], [-h, -h]], holes: islands.filter((i) => ringArea(i) > 0) });
  }
  return seas;
}
