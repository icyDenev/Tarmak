import { Cells } from './convert.mjs';

/** Room from a road to the deck above it, with the thickness of the deck, in metres. */
const CLEAR = 6;
/** The ship canal under the Asparuhov bridge is spanned about this high. */
const SHIPS = 46;
/** Steepest ramps, by class of road. */
const GRADE = { m: 0.045, p: 0.06, s: 0.065, t: 0.075, r: 0.09, w: 0.09 };
/** From the ground down to a road in a tunnel, with the roof, and the steepest ramp down. */
const DEPTH = 6.2, ROOM = 5.3, DIVE = 0.08;
const SPACING = 8;
const key = ([x, y]) => `${Math.round(x * 10)},${Math.round(y * 10)}`;

/** Where two segments cross, as shares of both, or null. */
function crossing(a, b, c, d) {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}

/**
 * Lift roads that cross others on bridges. Every road is cut into short pieces that know their
 * neighbours; what a bridge needs in height is passed on along the network, falling by the steepest
 * ramp allowed, so the approaches climb as well. Whatever ends up above the ground becomes a deck of its own.
 *
 * `roads`: [{ pts, props }]; `rails`: lines that need room as well; `ground(x, y)`; `wet(x, y)`: level of the water there, or null.
 * Roads with `tu` run through a cutting or a tunnel (1) and are lowered in the same way.
 * Returns the roads, some cut in pieces; decks and cuttings carry `props.ys`, a height for every point.
 */
export function liftRoads(roads, rails, ground, wet) {
  // ---- samples along every road, shared where roads meet
  const nodes = [];
  const shared = new Map();
  const uses = new Map();
  for (const r of roads) for (const p of r.pts) uses.set(key(p), (uses.get(key(p)) ?? 0) + 1);
  const nodeAt = (p, joint) => {
    const k = key(p);
    if (joint && shared.has(k)) return shared.get(k);
    const id = nodes.length;
    nodes.push({ p, g: ground(...p), need: -Infinity, low: Infinity, links: [], bridge: false, road: null });
    if (joint) shared.set(k, id);
    return id;
  };
  const chains = roads.map((r) => {
    const ids = [];
    const grade = GRADE[r.props.k];
    for (let i = 0; i < r.pts.length; i++) {
      if (i) {
        const [a, b] = [r.pts[i - 1], r.pts[i]];
        const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / SPACING));
        for (let k = 1; k < n; k++) ids.push(nodeAt([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], false));
      }
      ids.push(nodeAt(r.pts[i], i === 0 || i === r.pts.length - 1 || uses.get(key(r.pts[i])) > 1));
    }
    for (let i = 1; i < ids.length; i++) {
      const [a, b] = [nodes[ids[i - 1]], nodes[ids[i]]];
      const len = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
      a.links.push([ids[i], len, grade]);
      b.links.push([ids[i - 1], len, grade]);
      if (r.props.br) a.bridge = b.bridge = true;
      if (r.props.tu === 1) [a, b].forEach((q) => (q.low = q.roof = q.g - DEPTH));
    }
    return ids;
  });

  // ---- what every bridge has to clear
  const cells = new Cells(60);
  const addLine = (pts, info) => {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const seg = { a, b, ...info };
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 50));
      const seen = new Set();
      for (let k = 0; k <= n; k++) {
        const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        const c = p.map((v) => Math.floor(v / 60)).join();
        if (!seen.has(c)) cells.add(...p, seg);
        seen.add(c);
      }
    }
  };
  roads.forEach((r, road) => addLine(r.pts, { road, layer: r.props.br ?? 0 }));
  for (const pts of rails) addLine(pts, { road: -1, layer: 0 });
  // Lower bridges first, so that a third level stands on the second.
  const order = roads.map((_, i) => i).filter((i) => roads[i].props.br).sort((a, b) => roads[a].props.br - roads[b].props.br);
  const raise = (id, h) => (nodes[id].need = Math.max(nodes[id].need, h));
  const crossings = [];
  for (const i of order) {
    const ids = chains[i];
    for (let k = 1; k < ids.length; k++) {
      const [A, B] = [nodes[ids[k - 1]], nodes[ids[k]]];
      for (const s of new Set(cells.near((A.p[0] + B.p[0]) / 2, (A.p[1] + B.p[1]) / 2))) {
        if (s.road === i || (s.road >= 0 && s.layer >= roads[i].props.br)) continue;
        const x = crossing(A.p, B.p, s.a, s.b);
        if (!x) continue;
        const at = [A.p[0] + (B.p[0] - A.p[0]) * x[0], A.p[1] + (B.p[1] - A.p[1]) * x[0]];
        // Roads that meet here do not cross.
        if (shared.has(key(at)) && s.road >= 0 && chains[s.road].includes(shared.get(key(at)))) continue;
        crossings.push({ over: [ids[k - 1], ids[k]], at, under: s });
      }
      const mid = [(A.p[0] + B.p[0]) / 2, (A.p[1] + B.p[1]) / 2];
      const level = wet(...mid);
      if (level !== null) {
        const ships = /Аспарухов|Asparuh/i.test(`${roads[i].props.n} ${roads[i].props.nl}`) || roads[i].props.k === 'm';
        for (const id of [ids[k - 1], ids[k]]) raise(id, level + (ships && level < 1 ? SHIPS : 2.5));
      }
    }
  }

  const spread = () => {
    // Highest first: every node passes its height on, less the fall of the ramp.
    const heap = new Heap();
    const done = new Uint8Array(nodes.length);
    nodes.forEach((n, i) => n.need > -Infinity && heap.push(n.need - n.g, i, n.need));
    for (let top; (top = heap.pop()); ) {
      const [, i, h] = top;
      const n = nodes[i];
      if (h < n.need - 1e-6) continue;
      done[i] = 1;
      for (const [j, len, grade] of n.links) {
        const h2 = h - len * grade;
        if (h2 > nodes[j].g + 0.02 && h2 > nodes[j].need + 1e-6) {
          nodes[j].need = h2;
          heap.push(h2 - nodes[j].g, j, h2);
        }
      }
    }
  };
  const heightNear = (s, at) => {
    if (s.road < 0) return ground(...at);
    let best = Infinity, h = ground(...at);
    for (const id of chains[s.road]) {
      const d = Math.hypot(nodes[id].p[0] - at[0], nodes[id].p[1] - at[1]);
      if (d < best) [best, h] = [d, Math.max(nodes[id].g, nodes[id].need)];
    }
    return h;
  };
  // A ramp may itself run under another bridge, so settle this in a few rounds.
  for (let round = 0; round < 4; round++) {
    for (const c of crossings) for (const id of c.over) raise(id, heightNear(c.under, c.at) + CLEAR);
    spread();
  }

  // A street that overlaps a low ramp beside it rises with it, or there would be a step in the middle of the lane.
  for (let round = 0; round < 3; round++) {
    const ramps = new Cells(40);
    roads.forEach((r, ri) => {
      const ids = chains[ri];
      for (let k = 1; k < ids.length; k++) {
        const [A, B] = [nodes[ids[k - 1]], nodes[ids[k]]];
        if (Math.max(A.need - A.g, B.need - B.g) < 0.3) continue;
        ramps.add((A.p[0] + B.p[0]) / 2, (A.p[1] + B.p[1]) / 2, { ri, A, B, hw: r.props.w / 2 });
      }
    });
    roads.forEach((r, ri) => {
      for (const id of chains[ri]) {
        const n = nodes[id];
        for (const { ri: other, A, B, hw } of ramps.near(...n.p)) {
          if (other === ri || A === n || B === n) continue;
          const [dx, dy] = [B.p[0] - A.p[0], B.p[1] - A.p[1]];
          const t = Math.max(0, Math.min(1, ((n.p[0] - A.p[0]) * dx + (n.p[1] - A.p[1]) * dy) / (dx * dx + dy * dy || 1)));
          if (Math.hypot(n.p[0] - A.p[0] - dx * t, n.p[1] - A.p[1] - dy * t) > hw + 1.5) continue;
          const a = Math.max(A.need, A.g), level = a + (Math.max(B.need, B.g) - a) * t;
          if (level - n.g < 2.2 && level > n.need) n.need = level;
        }
      }
    });
    spread();
  }

  // ---- decks: bridges that really leave the ground, and the raised approaches
  const h = nodes.map((n) => Math.max(n.g, n.need));
  // A bridge over a dip runs straight from bank to bank.
  const free = nodes.map((n, i) => n.bridge && n.links.every(([j]) => nodes[j].bridge));
  for (let pass = 0; pass < 400; pass++)
    for (let i = 0; i < nodes.length; i++) {
      if (!free[i]) continue;
      let s = 0, w = 0;
      for (const [j, len] of nodes[i].links) {
        s += h[j] / Math.max(1, len);
        w += 1 / Math.max(1, len);
      }
      if (w) h[i] = Math.max(nodes[i].need, nodes[i].g, s / w);
    }
  const up = nodes.map((n, i) => h[i] - n.g > 0.35);
  // Tunnels, and the ramps down to them.
  const queue = nodes.map((_, i) => i).filter((i) => nodes[i].low < Infinity);
  while (queue.length) {
    const i = queue.pop();
    for (const [j, len] of nodes[i].links) {
      const l = nodes[i].low + len * DIVE;
      if (up[j] || l > nodes[j].g - 0.02 || l >= nodes[j].low - 1e-6) continue;
      nodes[j].low = l;
      queue.push(j);
    }
  }
  const down = nodes.map((n, i) => !up[i] && n.low < n.g - 0.12);
  nodes.forEach((n, i) => down[i] && (h[i] = n.low));
  // Where a ramp still overlaps the bridge that it leaves, both lie in one plane.
  const lanes = new Cells(40);
  roads.forEach((r, ri) => {
    const ids = chains[ri];
    for (let k = 1; k < ids.length; k++) {
      if (!up[ids[k]] && !up[ids[k - 1]]) continue;
      const [a, b] = [nodes[ids[k - 1]].p, nodes[ids[k]].p];
      lanes.add((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { ri, i: ids[k - 1], j: ids[k], a, b, hw: r.props.w / 2 });
    }
  });
  const beside = nodes.map(() => null);
  roads.forEach((r, ri) => {
    for (const id of chains[ri]) {
      if (!up[id]) continue;
      const { p } = nodes[id];
      let best = r.props.w / 2 + 2.5;
      for (const s of lanes.near(...p)) {
        if (s.ri === ri || s.i === id || s.j === id) continue;
        const [dx, dy] = [s.b[0] - s.a[0], s.b[1] - s.a[1]], l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2));
        const d = Math.hypot(p[0] - s.a[0] - dx * t, p[1] - s.a[1] - dy * t) - s.hw;
        if (d < best) [best, beside[id]] = [d, [s.i, s.j, t, 1 - Math.max(0, d) / (r.props.w / 2 + 2.5)]];
      }
    }
  });
  // Round off the kinks between ramp and level.
  for (let pass = 0; pass < 40; pass++) {
    const was = h.slice();
    for (let i = 0; i < nodes.length; i++) {
      if (!(up[i] || down[i]) || nodes[i].links.length < 2) continue;
      let s = was[i] * 2, w = 2;
      const o = beside[i], there = o && was[o[0]] + (was[o[1]] - was[o[0]]) * o[2];
      if (o) {
        const pull = 6 * o[3] * Math.max(0, 1 - Math.abs(there - was[i]) / 3);
        s += there * pull;
        w += pull;
      }
      for (const [j, len] of nodes[i].links) {
        const near = SPACING / Math.max(0.5, len);
        s += was[j] * near;
        w += near;
      }
      h[i] = down[i] ? Math.min(nodes[i].low === nodes[i].roof ? nodes[i].g - ROOM : nodes[i].g, s / w) : Math.max(nodes[i].g, s / w);
    }
  }
  // No step is steeper than a ramp may be.
  for (let pass = 0; pass < 80; pass++)
    for (let i = 0; i < nodes.length; i++) {
      if (!up[i] && !down[i]) continue;
      for (const [j, len] of nodes[i].links) {
        const over = Math.abs(h[i] - h[j]) - Math.max(0.02, len * 0.1);
        if (over <= 0) continue;
        const free = up[j] || down[j], by = Math.sign(h[i] - h[j]) * over * (free ? 0.5 : 1);
        h[i] -= by;
        if (free) h[j] += by;
      }
    }
  const out = [];
  let decks = 0, highest = 0;
  roads.forEach((r, ri) => {
    const ids = chains[ri];
    const { br, tu, ...props } = r.props;
    if (tu === 1) props.tu = 1;
    // Runs of samples on the ground and above it. A deck reaches one sample further, down to the ground.
    const high = ids.map((id) => up[id] || down[id]);
    const deck = high.map((v, i) => v || high[i - 1] || high[i + 1] || false);
    if (!deck.some(Boolean)) {
      out.push({ pts: r.pts, props });
      return;
    }
    let from = 0;
    const segs = ids.length - 1;
    const isDeck = (i) => high[i] || high[i + 1];
    for (let i = 1; i <= segs; i++) {
      if (i < segs && isDeck(i) === isDeck(from)) continue;
      const part = ids.slice(from, i + 1);
      if (isDeck(from)) {
        decks++;
        for (const id of part) highest = Math.max(highest, h[id] - nodes[id].g);
        out.push({ pts: part.map((id) => nodes[id].p), props: { ...props, ys: part.map((id) => (up[id] || down[id] ? h[id] : null)) } });
      } else {
        const originals = new Set(r.pts.map(key));
        out.push({ pts: part.filter((id, k) => !k || k === part.length - 1 || originals.has(key(nodes[id].p))).map((id) => nodes[id].p), props });
      }
      from = i;
    }
  });
  return { roads: out, stats: { crossings: crossings.length, decks, highest } };
}

/** Largest first. */
class Heap {
  a = [];
  push(...v) {
    const { a } = this;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] >= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const { a } = this;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        let m = i;
        if (l < a.length && a[l][0] > a[m][0]) m = l;
        if (l + 1 < a.length && a[l + 1][0] > a[m][0]) m = l + 1;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}
