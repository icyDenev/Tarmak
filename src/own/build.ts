import type { CarBody } from '../config';
import { PARTS, SURF, ZONES, type PartId, type ZoneId } from '../vehicles/surfaces';
import { clamp } from '../util';
import type { OwnMaterial, Stock } from './stock';

/** How the file lies in the world. The player can correct every one of these. */
export interface Fit {
  /** Which axis of the file points up: +y, -y, +z, -z, +x, -x. */
  up: number;
  /** Quarter turns that bring the nose to the front. */
  turn: number;
  /** Metres from bumper to bumper. */
  length: number;
}

export interface OwnMesh {
  position: Float32Array;
  normal: Float32Array;
  /** Panel, surface, zone and ambient occlusion, as on the built-in cars. */
  aInfo: Uint8Array;
  /** Colour, stored as its square root, and the picture layer plus one. */
  aTint: Uint8Array;
  /** Roughness, metal, clearcoat, and whether faint texels are holes. */
  aFinish: Uint8Array;
  aUv: Float32Array;
  index: Uint32Array;
}

export interface Built {
  body: OwnMesh;
  glass: OwnMesh;
  wheel: OwnMesh;
  caliper: OwnMesh;
  hubs: [number, number, number][];
  wheelScale: [number, number, number][];
  headlights: [number, number, number][];
  size: CarBody;
  /** Colour of the paintwork, or null when a picture colours it. Linear. */
  paint: [number, number, number] | null;
  found: { wheels: boolean; lamps: boolean };
}

interface Bit {
  tris: number[];
  verts: number[];
  lo: [number, number, number];
  hi: [number, number, number];
}
type V3 = [number, number, number];

const UPS: V3[] = [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Rows of the rotation from the file to the game: left, up, forward. */
function axes(up: number, turn: number): [V3, V3, V3] {
  const u = UPS[up];
  let f: V3 = up < 2 ? [0, 0, 1] : [0, 1, 0];
  for (let k = 0; k < ((turn % 4) + 4) % 4; k++) f = cross(u, f);
  return [cross(u, f), u, f];
}

const LAMP = /head.?l|lamp|light|faro|licht|scheinw|phare|\bdrl\b|optic|\bled|lens|beam/i;
const NOT_LAMP = /light.?(gr[ae]y|blue|brown|green|metal|wood|plastic|leather)|interior|dash|inside/i;
const TAIL = /tail|brake.?li|stop.?l|rear.?l|back.?l|piloto|tras\b|r(ü|ue)ck|taill|red.?(glass|light|lens)/i;
const GLASS = /glass|window|windsh|windscr|\bglas|vidrio|cristal|verre|vitre|fenster|scheibe|стъкл/i;
const NOT_GLASS = /border|frame|trim|rubber|seal|line|gasket|fiber|fibre|button|control/i;
const PAINT = /paint|body|chapa|coat|lack|karos|exterior|shell|carros|bodywork|main.?col|primary/i;
const NOT_PAINT = /plastic|rubber|trim|chrome|interior|under|t[iy]re|wheel|rim|black|glass|carbon|seat|leather|light|bottom|chassis/i;

/** Pieces of one material that hang together, seams or not. */
function bitsOf(s: Stock): Bit[] {
  const n = s.pos.length / 3;
  let size = 0;
  for (let i = 0; i < s.pos.length; i++) size = Math.max(size, Math.abs(s.pos[i]));
  const q = 20000 / (size || 1);
  const root = new Int32Array(n);
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${s.mat[i]},${Math.round(s.pos[i * 3] * q)},${Math.round(s.pos[i * 3 + 1] * q)},${Math.round(s.pos[i * 3 + 2] * q)}`;
    const j = seen.get(key);
    if (j === undefined) seen.set(key, i);
    root[i] = j ?? i;
  }
  const top = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  for (let t = 0; t < s.index.length; t += 3) {
    const a = top(s.index[t]);
    root[top(s.index[t + 1])] = a;
    root[top(s.index[t + 2])] = top(a);
  }
  const bits = new Map<number, Bit>();
  for (let t = 0; t < s.index.length; t += 3) {
    const r = top(s.index[t]);
    let b = bits.get(r);
    if (!b) bits.set(r, (b = { tris: [], verts: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
    b.tris.push(t / 3);
  }
  const taken = new Uint8Array(n);
  for (const b of bits.values()) for (const t of b.tris) for (let k = 0; k < 3; k++) {
    const i = s.index[t * 3 + k];
    if (taken[i]) continue;
    taken[i] = 1;
    b.verts.push(i);
    for (let c = 0; c < 3; c++) {
      b.lo[c] = Math.min(b.lo[c], s.pos[i * 3 + c]);
      b.hi[c] = Math.max(b.hi[c], s.pos[i * 3 + c]);
    }
  }
  return [...bits.values()];
}

/** The same pieces after a turn, in the file's own unit. */
function turned(bits: Bit[], [x, y, z]: [V3, V3, V3]): { bit: Bit; lo: V3; hi: V3 }[] {
  const pick = (r: V3) => {
    const c = r.findIndex((v) => v !== 0);
    return [c, r[c]] as const;
  };
  const map = [x, y, z].map(pick);
  return bits.map((bit) => {
    const lo = [0, 0, 0] as V3, hi = [0, 0, 0] as V3;
    map.forEach(([c, sign], k) => {
      lo[k] = sign > 0 ? bit.lo[c] : -bit.hi[c];
      hi[k] = sign > 0 ? bit.hi[c] : -bit.lo[c];
    });
    return { bit, lo, hi };
  });
}
type Placed = ReturnType<typeof turned>;

/** A backdrop, floor or blob shadow that came along with the car. */
function withoutStage(list: Placed): Placed {
  const all = bounds(list);
  const tall = all.hi[1] - all.lo[1];
  const flat = (b: Placed[number]) => b.hi[1] - b.lo[1] < tall * 0.02 && b.lo[1] < all.lo[1] + tall * 0.06 && b.hi[0] - b.lo[0] > (all.hi[0] - all.lo[0]) * 0.6 && b.hi[2] - b.lo[2] > (all.hi[2] - all.lo[2]) * 0.6;
  const kept = list.filter((b) => !flat(b));
  return kept.length && kept.length < list.length ? withoutStage(kept) : list;
}
function bounds(list: Placed) {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const b of list) for (let c = 0; c < 3; c++) {
    lo[c] = Math.min(lo[c], b.lo[c]);
    hi[c] = Math.max(hi[c], b.hi[c]);
  }
  return { lo, hi };
}

/** Tyres: the largest round pieces near the ground, one in each corner. Order: front left, front right, rear left, rear right. */
function findWheels(s: Stock, list: Placed, r: [V3, V3, V3]): Placed | null {
  const { lo, hi } = bounds(list);
  const long = hi[2] - lo[2], mid = (lo[0] + hi[0]) / 2;
  const round = list.filter((b) => {
    const dx = b.hi[0] - b.lo[0], dy = b.hi[1] - b.lo[1], dz = b.hi[2] - b.lo[2];
    if (dy < long * 0.08 || dy > long * 0.3 || Math.abs(dy / dz - 1) > 0.09 || dx > dy * 0.8 || b.lo[1] > lo[1] + dy * 0.2) return false;
    const cy = (b.lo[1] + b.hi[1]) / 2, cz = (b.lo[2] + b.hi[2]) / 2, rad = Math.max(dy, dz) / 2;
    let around = 0;
    for (const i of b.bit.verts) {
      const y = dot(s.pos, i, r[1]) - cy, z = dot(s.pos, i, r[2]) - cz;
      const d = Math.hypot(y, z);
      if (d > rad * 1.07) return false;
      if (d > rad * 0.86) around |= 1 << Math.floor(((Math.atan2(y, z) / (Math.PI * 2) + 1) % 1) * 12);
    }
    let sectors = 0;
    for (; around; around &= around - 1) sectors++;
    return sectors >= 9;
  });
  const corner = (left: boolean, front: boolean) => {
    const side = round.filter((b) => (b.lo[0] + b.hi[0]) / 2 > mid === left);
    if (side.length < 2) return null;
    const zs = side.map((b) => (b.lo[2] + b.hi[2]) / 2);
    const end = front ? Math.max(...zs) : Math.min(...zs);
    const here = side.filter((_, i) => Math.abs(zs[i] - end) < long * 0.05);
    return here.reduce((a, b) => (b.hi[1] - b.lo[1] > a.hi[1] - a.lo[1] ? b : a));
  };
  const four = [corner(true, true), corner(false, true), corner(true, false), corner(false, false)];
  if (four.some((w) => !w)) return null;
  const w = four as Placed;
  const z = w.map((b) => (b.lo[2] + b.hi[2]) / 2);
  const base = (z[0] + z[1] - z[2] - z[3]) / 2;
  if (base < long * 0.38 || base > long * 0.85 || Math.abs(z[0] - z[1]) > long * 0.04 || Math.abs(z[2] - z[3]) > long * 0.04) return null;
  return w;
}
const dot = (p: Float32Array, i: number, r: V3) => p[i * 3] * r[0] + p[i * 3 + 1] * r[1] + p[i * 3 + 2] * r[2];

/** Work out which way is up and forward, and how big the car is. */
export function guess(s: Stock): Fit {
  const bits = bitsOf(s);
  let best = { score: -1, up: 0, turn: 0 };
  for (let up = 0; up < 6; up++) for (let turn = 0; turn < 2; turn++) {
    const r = axes(up, turn);
    const list = withoutStage(turned(bits, r));
    const { lo, hi } = bounds(list);
    const [w, h, l] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    if (l < w || l < h) continue;
    // Most files follow the rule that y is up; wheels on the ground outweigh that.
    const score = (findWheels(s, list, r) ? 10 : 0) + (up === 0 ? 3 : up === 2 ? 1 : 0) + (h < w * 1.25 ? 1.5 : 0);
    if (score > best.score) best = { score, up, turn };
  }
  const { up } = best;
  let { turn } = best;
  const r = axes(up, turn);
  const list = withoutStage(turned(bits, r));
  const { lo, hi } = bounds(list);
  const long = hi[2] - lo[2], tall = hi[1] - lo[1];
  let vote = r[2][2] > 0 ? 0.4 : r[2][2] < 0 ? -0.4 : 0;
  // Names of lamps, bonnets and boots, and red lenses, say where the nose is. Otherwise the cabin sits behind the middle.
  const heard = new Map<string, [number, number]>();
  const hear = (key: string, z: number) => {
    const h = heard.get(key) ?? [0, 0];
    heard.set(key, [h[0] + z, h[1] + 1]);
  };
  let cabin = 0, n = 0;
  for (const b of list) for (const i of b.bit.verts) {
    const z = ((dot(s.pos, i, r[2]) - lo[2]) / long) * 2 - 1;
    const y = (dot(s.pos, i, r[1]) - lo[1]) / tall;
    const m = s.materials[s.mat[i]];
    const name = `${m.name} ${s.objects[s.obj[i]] ?? ''}`;
    let nose = noses.get(name);
    if (nose === undefined) noses.set(name, (nose = noseOf(name)));
    if (nose) hear(`${nose > 0 ? '+' : '-'}${name}`, z);
    if (reddish(m) && Math.abs(z) > 0.6 && y > 0.25 && y < 0.8 && !PAINT.test(m.name)) hear(`-red${m.name}`, z);
    if (y > 0.82) {
      cabin += z;
      n++;
    }
  }
  let named = 0;
  for (const [key, [z, k]] of heard) if (k > 3) named += (key[0] === '+' ? 1 : -1) * clamp((z / k) * 1.5, -1, 1);
  vote += clamp(named, -4, 4) - (n ? clamp((cabin / n) * 4, -1, 1) : 0);
  if (vote < 0) turn += 2;
  // Files come in metres, centimetres, millimetres, inches or no unit at all.
  const unit = [1, 0.01, 0.001, 0.0254, 0.3048].find((k) => long * k > 2.4 && long * k < 8);
  let length = unit ? long * unit : 4.5;
  // Tyres are much the same size on every car, so they give away a model at the wrong scale.
  const tyre = findWheels(s, list, r)?.[2];
  const rad = tyre ? ((tyre.hi[1] - tyre.lo[1]) / 2 / long) * length : 0.31;
  if (rad < 0.24 || rad > 0.55) length = clamp((length * 0.32) / rad, 2.4, 8);
  return { up, turn, length: Math.round(length * 100) / 100 };
}
/** The next side to stand the car on, nose along its longest edge. */
export function tipped(s: Stock, fit: Fit): Fit {
  const span = [0, 1, 2].map((c) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = c; i < s.pos.length; i += 3) {
      lo = Math.min(lo, s.pos[i]);
      hi = Math.max(hi, s.pos[i]);
    }
    return hi - lo;
  });
  const long = span.indexOf(Math.max(...span)), order = [0, 2, 1, 3, 4, 5];
  let { up } = fit;
  do up = order[(order.indexOf(up) + 1) % 6];
  while (UPS[up][long] !== 0);
  return { ...fit, up, turn: axes(up, 0)[2][long] !== 0 ? 0 : 1 };
}
const noses = new Map<string, number>();
function noseOf(name: string) {
  const front = /head.?l(ight|amp)|\bfront|_front|front_|hood|bonnet|grill|radiator|windsh|windscr/i.test(name), rear = /tail|\brear|_rear|rear_|trunk|\bboot|hatch|exhaust|muffler|spoiler|license.?l|reverse/i.test(name);
  return front === rear ? 0 : front ? 1 : -1;
}
const reddish = (m: OwnMaterial) => m.color[0] > 0.12 && m.color[1] < m.color[0] * 0.22 && m.color[2] < m.color[0] * 0.22;

/** Edge of a cell of the coarse grid that shape and shade are read from, in metres. */
const CELL = 0.07;

/** Turn a stored mesh into a car that the game can draw, drive and break. */
export function build(s: Stock, fit: Fit): Built {
  const r = axes(fit.up, fit.turn);
  const list = withoutStage(turned(bitsOf(s), r));
  const raw = bounds(list);
  const k = fit.length / (raw.hi[2] - raw.lo[2]);
  const tyres = findWheels(s, list, r);
  const midX = tyres ? tyres.reduce((a, b) => a + b.lo[0] + b.hi[0], 0) / 8 : (raw.lo[0] + raw.hi[0]) / 2;
  const midZ = (raw.lo[2] + raw.hi[2]) / 2;
  const floor = tyres ? Math.min(...tyres.map((b) => b.lo[1])) : raw.lo[1];

  // Vertices in game space. Cutting panels apart adds more at the end.
  const pos: number[] = [], nor: number[] = [], uv: number[] = Array.from(s.uv), src: number[] = [];
  const count = s.pos.length / 3;
  for (let i = 0; i < count; i++) {
    pos.push((dot(s.pos, i, r[0]) - midX) * k, (dot(s.pos, i, r[1]) - floor) * k, (dot(s.pos, i, r[2]) - midZ) * k);
    nor.push(dot(s.nor, i, r[0]), dot(s.nor, i, r[1]), dot(s.nor, i, r[2]));
    src.push(i);
  }
  const boxed = list.map((b) => ({
    bit: b.bit,
    lo: [(b.lo[0] - midX) * k, (b.lo[1] - floor) * k, (b.lo[2] - midZ) * k] as V3,
    hi: [(b.hi[0] - midX) * k, (b.hi[1] - floor) * k, (b.hi[2] - midZ) * k] as V3,
  }));

  // ---- wheels
  const hl = fit.length / 2;
  let tall = (raw.hi[1] - floor) * k;
  const wheels = tyres?.map((t) => {
    const b = boxed.find((o) => o.bit === t.bit)!;
    return { c: [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2] as V3, r: (b.hi[1] - b.lo[1]) / 2, w: b.hi[0] - b.lo[0] };
  });
  const radius = wheels ? wheels[0].r : clamp(tall * 0.23, 0.26, 0.45);
  // Front wheels may be turned in the file, which makes them look wide. The slimmest one stands straight.
  const model = wheels ? wheels.reduce((a, w, i) => (w.w < wheels[a].w * 0.98 ? i : a), 0) : 0;
  const onWheel = new Map<Bit, { wheel: number; still: boolean }>();
  if (wheels) {
    const inside = boxed.flatMap((b) => {
      const at = wheels.findIndex((w) => b.lo[0] > w.c[0] - w.w * 0.5 - 0.14 && b.hi[0] < w.c[0] + w.w * 0.5 + 0.14
        && Math.max(w.c[1] - b.lo[1], b.hi[1] - w.c[1], w.c[2] - b.lo[2], b.hi[2] - w.c[2]) < w.r * 1.02);
      if (at < 0) return [];
      const w = wheels[at];
      const far = Math.hypot((b.lo[1] + b.hi[1]) / 2 - w.c[1], (b.lo[2] + b.hi[2]) / 2 - w.c[2]);
      return [{ b, at, far, size: Math.hypot(b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]) }];
    });
    for (const o of inside) {
      // Nuts and spokes come in sets around the axle; a big lone piece beside it is a brake caliper.
      const set = inside.filter((p) => p.at === o.at && Math.abs(p.far - o.far) < radius * 0.08 && Math.abs(p.size - o.size) < o.size * 0.15).length;
      onWheel.set(o.b.bit, { wheel: o.at, still: o.far > radius * 0.25 && o.size > radius * 0.3 && set < 3 });
    }
  }
  const shell = boxed.filter((b) => !onWheel.has(b.bit));

  // ---- shape: which cells of a coarse grid are filled
  const wide = Math.max(0.5, ...shell.map((b) => Math.max(-b.lo[0], b.hi[0])));
  const [gx, gy, gz] = [Math.ceil((wide * 2) / CELL) + 3, Math.ceil(tall / CELL) + 4, Math.ceil(fit.length / CELL) + 3];
  const grid = new Uint8Array(gx * gy * gz);
  const cell = (x: number, y: number, z: number) => {
    const i = Math.floor((x + wide) / CELL) + 1, j = Math.floor(y / CELL) + 1, l = Math.floor((z + hl) / CELL) + 1;
    return i < 0 || j < 0 || l < 0 || i >= gx || j >= gy || l >= gz ? -1 : i + gx * (j + gy * l);
  };
  const isGlass = s.materials.map((m) => !reddish(m) && (m.clear || (m.cutout && GLASS.test(m.name) && !NOT_GLASS.test(m.name))));
  const corner = (t: number, c: number) => s.index[t * 3 + c];
  // Some cars wear their lacquer as a see-through shell over the paint. Panes do not reach down the doors.
  const lacquer = s.materials.map(() => 0);
  for (const b of shell) for (const t of b.bit.tris) {
    const [a, c, d] = [corner(t, 0) * 3, corner(t, 1) * 3, corner(t, 2) * 3], m = s.mat[corner(t, 0)];
    if (!isGlass[m] || GLASS.test(s.materials[m].name) || Math.max(pos[a + 1], pos[c + 1], pos[d + 1]) > tall * 0.6 || Math.abs(pos[a + 2]) > hl * 0.6) continue;
    lacquer[m] += Math.abs((pos[c + 1] - pos[a + 1]) * (pos[d + 2] - pos[a + 2]) - (pos[c + 2] - pos[a + 2]) * (pos[d + 1] - pos[a + 1])) / 2;
  }
  const isCoat = lacquer.map((a) => a > 0.4);
  const area = s.materials.map(() => 0);
  for (const b of shell) for (const t of b.bit.tris) {
    const [a, c, d] = [corner(t, 0) * 3, corner(t, 1) * 3, corner(t, 2) * 3];
    const e = Math.hypot(pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]), f = Math.hypot(pos[d] - pos[a], pos[d + 1] - pos[a + 1], pos[d + 2] - pos[a + 2]);
    const steps = Math.min(90, Math.ceil(Math.max(e, f) / (CELL * 0.7)));
    const bit = isGlass[s.mat[corner(t, 0)]] ? 2 : 1;
    for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      const u = steps ? i / steps : 0, v = steps ? j / steps : 0, w = 1 - u - v;
      const n = cell(pos[a] * w + pos[c] * u + pos[d] * v, pos[a + 1] * w + pos[c + 1] * u + pos[d + 1] * v, pos[a + 2] * w + pos[c + 2] * u + pos[d + 2] * v);
      if (n >= 0) grid[n] |= bit;
    }
  }
  /** Outermost filled place seen from above, from the sides and from the ends. */
  const top = new Float32Array(gx * gz), side = new Float32Array(gy * gz * 2), end = new Float32Array(gx * gy * 2);
  for (let l = 0; l < gz; l++) for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    if (!grid[i + gx * (j + gy * l)]) continue;
    const x = (i - 0.5) * CELL - wide, y = j * CELL, z = (l - 0.5) * CELL - hl;
    top[i + gx * l] = Math.max(top[i + gx * l], y);
    const a = (j + gy * l) * 2 + (x > 0 ? 0 : 1), b = (i + gx * j) * 2 + (z > 0 ? 0 : 1);
    side[a] = Math.max(side[a], Math.abs(x) + CELL / 2);
    end[b] = Math.max(end[b], Math.abs(z) + CELL / 2);
  }
  // An aerial or a flag on the roof does not make the car taller.
  for (let j = gy - 1, n = 0; j > 4 && n < 0.015 * gx * gz; j--) {
    for (let l = 0; l < gz; l++) for (let i = 0; i < gx; i++) if (grid[i + gx * (j + gy * l)]) n++;
    tall = Math.min(tall, j * CELL);
  }
  const ij = (x: number, y: number, z: number) => [clamp(Math.floor((x + wide) / CELL) + 1, 0, gx - 1), clamp(Math.floor(y / CELL) + 1, 0, gy - 1), clamp(Math.floor((z + hl) / CELL) + 1, 0, gz - 1)];
  const under = (x: number, y: number, z: number) => { const [i, , l] = ij(x, y, z); return top[i + gx * l] - y; };
  const inward = (x: number, y: number, z: number) => { const [, j, l] = ij(x, y, z); return side[(j + gy * l) * 2 + (x > 0 ? 0 : 1)] - Math.abs(x); };
  const behind = (x: number, y: number, z: number) => { const [i, j] = ij(x, y, z); return end[(i + gx * j) * 2 + (z > 0 ? 0 : 1)] - Math.abs(z); };

  // ---- landmarks
  const low: number[] = [];
  for (const b of shell) for (const i of b.bit.verts) if (pos[i * 3 + 1] > tall * 0.2 && pos[i * 3 + 1] < tall * 0.5) low.push(Math.abs(pos[i * 3]));
  low.sort((a, b) => a - b);
  const track = wheels ? Math.max(...wheels.map((w) => Math.abs(w.c[0]) + w.w / 2)) : 0;
  const hw = clamp(Math.max(low[Math.floor(low.length * 0.997)] ?? 0, track) || wide, fit.length * 0.12, wide);
  const frontZ = wheels ? (wheels[0].c[2] + wheels[1].c[2]) / 2 : hl - fit.length * 0.19, rearZ = wheels ? (wheels[2].c[2] + wheels[3].c[2]) / 2 : -hl + fit.length * 0.2;
  const wing = radius * 1.14;

  const zoneOfPane = (b: (typeof shell)[number]): ZoneId => {
    const x = (b.lo[0] + b.hi[0]) / 2, y = (b.lo[1] + b.hi[1]) / 2, z = (b.lo[2] + b.hi[2]) / 2;
    if (y < tall * 0.62 && Math.abs(z) > hl * 0.62 && b.hi[1] < tall * 0.75) {
      // Clear covers in the middle belong to badges and grilles.
      if (y < tall * 0.24 || (Math.abs(x) < hw * 0.45 && !LAMP.test(s.materials[s.mat[b.bit.verts[0]]].name))) return 'none';
      return z > 0 ? (x > 0 ? 'headL' : 'headR') : x > 0 ? 'tailL' : 'tailR';
    }
    if (b.hi[1] - b.lo[1] < 0.12 && y > tall * 0.88) return 'none';
    if (b.hi[0] - b.lo[0] > hw * 0.9) return z > (frontZ + rearZ) / 2 ? 'windshield' : 'rear';
    if (Math.abs(x) < hw * 0.35) return 'none';
    return z > doorEnd ? (x > 0 ? 'winL' : 'winR') : x > 0 ? 'sideL' : 'sideR';
  };
  const paneAt = (v: number[]): ZoneId => {
    const [x, y, z] = [0, 1, 2].map((c) => (pos[v[0] * 3 + c] + pos[v[1] * 3 + c] + pos[v[2] * 3 + c]) / 3);
    const nx = Math.abs(nor[v[0] * 3]), ny = Math.abs(nor[v[0] * 3 + 1]), nz = Math.abs(nor[v[0] * 3 + 2]);
    if (ny > 0.92 && y > tall * 0.88) return 'none';
    if (nx < Math.max(ny, nz) * 0.9) return z > (cowl.z + rearZ) / 2 ? 'windshield' : 'rear';
    return z > doorEnd ? (x > 0 ? 'winL' : 'winR') : x > 0 ? 'sideL' : 'sideR';
  };
  const doorFront = frontZ - radius * 1.2;
  const doorEnd = doorFront - clamp((frontZ - rearZ) * 0.42, 0.75, 1.25);
  const panes = shell.filter((b) => !isCoat[s.mat[b.bit.verts[0]]] && isGlass[s.mat[b.bit.verts[0]]] && b.hi[1] > tall * 0.7);
  const screens = panes.filter((b) => b.hi[0] - b.lo[0] > hw * 0.9 && b.hi[1] - b.lo[1] > 0.12);
  const wind = screens.filter((b) => b.lo[2] + b.hi[2] > frontZ + rearZ).sort((a, b) => b.hi[2] - a.hi[2])[0];
  const cowl = wind ? { z: clamp(wind.hi[2], doorFront - 0.3, hl - 0.1), y: clamp(wind.lo[1], tall * 0.35, tall * 0.75) } : { z: frontZ - 0.35, y: tall * 0.66 };
  const flanks = panes.filter((b) => Math.min(Math.abs(b.lo[0]), Math.abs(b.hi[0])) > hw * 0.45);
  const belt = flanks.length ? clamp(Math.min(...flanks.map((b) => b.lo[1])), tall * 0.45, tall * 0.75) : tall * 0.64;
  const bar = clamp(tall * 0.45, 0.45, 0.9), sill = tall * 0.17, flat = hw * 0.76, bonnet = hl - cowl.z > 0.45;

  // ---- panels
  const part = (x: number, y: number, z: number): PartId => {
    const l = x > 0 ? 'L' : 'R', ax = Math.abs(x);
    if (z > frontZ + wing && y < bar) return behind(x, y, z) < 0.4 ? 'bumperF' : 'body';
    if (z < rearZ - wing && y < bar) return behind(x, y, z) < 0.4 ? 'bumperR' : 'body';
    if (y > tall * 0.9 && z < cowl.z && z > rearZ - 0.2) return 'roof';
    if (bonnet && y > bar && z > cowl.z && ax < flat) return under(x, y, z) < 0.13 ? 'hood' : 'body';
    if (y > bar && z < rearZ - radius * 0.4 && ax < flat && (under(x, y, z) < 0.13 || behind(x, y, z) < 0.2)) return 'hatch';
    if (ax < flat * 0.9 || inward(x, y, z) > 0.16 || y < sill) return 'body';
    if (z > doorFront) return y < Math.max(belt, cowl.y + 0.08) ? `fenderF${l}` : 'body';
    if (y > belt) return 'body';
    return z > doorEnd ? `door${l}` : `quarter${l}`;
  };
  const cuts: [number, number][] = [[2, frontZ + wing], [2, rearZ - wing], [2, cowl.z], [2, doorFront], [2, doorEnd], [2, rearZ - radius * 0.4], [1, bar], [1, belt], [1, sill], [0, flat], [0, -flat]];

  // ---- paint and lamps
  const seen = s.materials.map(() => 0);
  for (const b of shell) for (const t of b.bit.tris) {
    const v = [0, 1, 2].map((c) => corner(t, c) * 3);
    const [x, y, z] = [0, 1, 2].map((c) => (pos[v[0] + c] + pos[v[1] + c] + pos[v[2] + c]) / 3);
    const ux = pos[v[1]] - pos[v[0]], uy = pos[v[1] + 1] - pos[v[0] + 1], uz = pos[v[1] + 2] - pos[v[0] + 2], wx = pos[v[2]] - pos[v[0]], wy = pos[v[2] + 1] - pos[v[0] + 1], wz = pos[v[2] + 2] - pos[v[0] + 2];
    const a = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2, m = s.mat[corner(t, 0)];
    area[m] += a;
    if (under(x, y, z) < 0.1 || inward(x, y, z) < 0.1 || behind(x, y, z) < 0.1) seen[m] += a;
  }
  let main = -1, most = 0;
  s.materials.forEach((m, i) => {
    if (isGlass[i]) return;
    const score = seen[i] * (NOT_PAINT.test(m.name) ? 0.15 : PAINT.test(m.name) ? 3 : 1);
    if (score > most) [main, most] = [i, score];
  });
  const paintable = main >= 0 && s.materials[main].layer < 0 && !tinted(s, main);
  const like = (m: OwnMaterial) => m.layer < 0 && m.color.every((c, i) => Math.abs(c - s.materials[main].color[i]) < 0.015);
  const isPaint = s.materials.map((m, i) => i === main || (paintable && !isGlass[i] && like(m) && PAINT.test(m.name) && !NOT_PAINT.test(m.name)));
  /** What a piece shines with, by the name of its material and where it sits. */
  const lampOf = (b: (typeof shell)[number], m: OwnMaterial, i: number): 'head' | 'tail' | null => {
    const y = (b.lo[1] + b.hi[1]) / 2, z = (b.lo[2] + b.hi[2]) / 2;
    if (Math.abs(z) < hl * 0.55 || y < tall * 0.24 || y > tall * 0.8 || isPaint[i] || area[i] > 2.5) return null;
    const named = (LAMP.test(m.name) && !NOT_LAMP.test(m.name)) || m.glow;
    if (z > 0) return named && !reddish(m) && !TAIL.test(m.name) ? 'head' : null;
    return named || TAIL.test(m.name) || reddish(m) ? 'tail' : null;
  };

  // ---- sort every triangle
  const outs = { body: new Out(), glass: new Out(), wheel: new Out(), caliper: new Out() };
  const own = SURF.own;
  const partNo = (p: PartId) => PARTS.indexOf(p), zoneNo = (z: ZoneId) => ZONES.indexOf(z);
  const lamps = { headL: 0, headR: 0, tailL: 0, tailR: 0 };
  const style = (i: number): number[] => {
    const m = s.materials[i];
    const painted = isPaint[i];
    return [painted ? 0.3 : clamp(m.rough, 0.06, 1), painted ? 0.45 : clamp(m.metal, 0, 1), painted ? 1 : 0, m.cutout ? 1 : 0].map((v) => Math.round(v * 255));
  };
  const styles = s.materials.map((_, i) => style(i));
  const tint = (v: number): [number, number, number, number] => {
    const i = src[v], m = s.materials[s.mat[i]];
    const c = (n: number) => Math.round(Math.sqrt(clamp(m.color[n], 0, 1)) * s.col[i * 3 + n]);
    return [c(0), c(1), c(2), m.layer + 1];
  };
  const emit = (out: Out, v: number[], tag: [number, number, number], from?: V3, flip = false) => {
    // Some files are wound the wrong way round; the shading normals are right more often.
    const [a, b, c] = v.map((i) => i * 3);
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const agree = nx * (nor[a] + nor[b] + nor[c]) + ny * (nor[a + 1] + nor[b + 1] + nor[c + 1]) + nz * (nor[a + 2] + nor[b + 2] + nor[c + 2]);
    const order = agree < 0 ? [v[0], v[2], v[1]] : v;
    for (const i of order) out.add(i, tag, () => {
      const g = flip ? -1 : 1, o = from ?? [0, 0, 0];
      return { p: [(pos[i * 3] - o[0]) * g, pos[i * 3 + 1] - o[1], (pos[i * 3 + 2] - o[2]) * g], n: [nor[i * 3] * g, nor[i * 3 + 1], nor[i * 3 + 2] * g], uv: [uv[i * 2], uv[i * 2 + 1]], tint: tint(i), finish: styles[s.mat[src[i]]] };
    });
  };
  const add = (v: number[], w: number[]) => {
    const n = src.length;
    for (let c = 0; c < 3; c++) {
      pos.push(pos[v[0] * 3 + c] * w[0] + pos[v[1] * 3 + c] * w[1]);
      nor.push(nor[v[0] * 3 + c] * w[0] + nor[v[1] * 3 + c] * w[1]);
    }
    for (let c = 0; c < 2; c++) uv.push(uv[v[0] * 2 + c] * w[0] + uv[v[1] * 2 + c] * w[1]);
    src.push(src[v[0]]);
    return n;
  };
  const partAt = (v: number[]) => part((pos[v[0] * 3] + pos[v[1] * 3] + pos[v[2] * 3]) / 3, (pos[v[0] * 3 + 1] + pos[v[1] * 3 + 1] + pos[v[2] * 3 + 1]) / 3, (pos[v[0] * 3 + 2] + pos[v[1] * 3 + 2] + pos[v[2] * 3 + 2]) / 3);
  /** Cut a triangle along the gaps between panels, so that a panel leaves a clean edge behind. */
  const cutUp = (tri: number[]) => {
    let list = [tri];
    for (const [axis, at] of cuts) {
      const next: number[][] = [];
      for (const t of list) {
        const d = t.map((i) => pos[i * 3 + axis] - at);
        const up = d.filter((x) => x > 0.004).length, down = d.filter((x) => x < -0.004).length;
        if (!up || !down) {
          next.push(t);
          continue;
        }
        const lone = up === 1 ? d.findIndex((x) => x > 0.004) : down === 1 ? d.findIndex((x) => x < -0.004) : d.findIndex((x) => x > 0.004);
        const [a, b, c] = [t[lone], t[(lone + 1) % 3], t[(lone + 2) % 3]], [da, db, dc] = [d[lone], d[(lone + 1) % 3], d[(lone + 2) % 3]];
        const ab = da * db < 0 ? add([a, b], [db / (db - da), -da / (db - da)]) : b, ac = da * dc < 0 ? add([a, c], [dc / (dc - da), -da / (dc - da)]) : c;
        next.push([a, ab, ac]);
        if (ab !== b) next.push([ab, b, c]);
        if (ac !== c) next.push([ab, c, ac]);
      }
      list = next;
    }
    return list;
  };

  for (const b of boxed) {
    if (isCoat[s.mat[b.bit.verts[0]]]) continue;
    const w = onWheel.get(b.bit);
    if (w) {
      // One wheel is drawn four times, with its outer face to the left.
      if (w.wheel === model) for (const t of b.bit.tris) emit(w.still ? outs.caliper : outs.wheel, [corner(t, 0), corner(t, 1), corner(t, 2)], [0, own, 0], wheels![model].c, model % 2 === 1);
      continue;
    }
    const cx = (b.lo[0] + b.hi[0]) / 2, cy = (b.lo[1] + b.hi[1]) / 2, cz = (b.lo[2] + b.hi[2]) / 2;
    const dx = b.hi[0] - b.lo[0], dy = b.hi[1] - b.lo[1], dz = b.hi[2] - b.lo[2];
    const l = cx > 0 ? 'L' : 'R';
    let whole: PartId | null = null;
    if (Math.min(Math.abs(b.lo[0]), Math.abs(b.hi[0])) > hw * 0.78 && Math.max(dx, dy, dz) < 0.5 && cy > tall * 0.48 && cy < tall * 0.88 && cz < cowl.z + 0.35 && cz > doorEnd) whole = `mirror${l}`;
    else {
      const votes = new Map<PartId, number>();
      let sum = 0;
      for (const t of b.bit.tris) {
        const v = [corner(t, 0), corner(t, 1), corner(t, 2)];
        const e = Math.hypot(pos[v[1] * 3] - pos[v[0] * 3], pos[v[1] * 3 + 1] - pos[v[0] * 3 + 1], pos[v[1] * 3 + 2] - pos[v[0] * 3 + 2]) * Math.hypot(pos[v[2] * 3] - pos[v[0] * 3], pos[v[2] * 3 + 1] - pos[v[0] * 3 + 1], pos[v[2] * 3 + 2] - pos[v[0] * 3 + 2]);
        const p = partAt(v);
        votes.set(p, (votes.get(p) ?? 0) + e);
        sum += e;
      }
      const [p, n] = [...votes].reduce((a, c) => (c[1] > a[1] ? c : a), ['body', 0] as [PartId, number]);
      if ((n > sum * 0.72 && dz < fit.length * 0.6) || Math.max(dx, dy, dz) < 0.3) whole = p;
      // A bumper or bonnet spans the car; one that is a wing on both sides is no single panel.
      if (whole && dx > hw && /[LR]$/.test(whole)) whole = null;
    }
    const pane = isGlass[s.mat[b.bit.verts[0]]] ? zoneOfPane(b) : 'none';
    // On simple models all windows are one piece.
    const wrapped = pane !== 'none' && dz > fit.length * 0.4;
    for (const t of b.bit.tris) {
      const v = [corner(t, 0), corner(t, 1), corner(t, 2)], m = s.mat[v[0]];
      const x = (pos[v[0] * 3] + pos[v[1] * 3] + pos[v[2] * 3]) / 3;
      const lr = x > 0 ? 'L' : 'R';
      if (isGlass[m]) {
        const zone = /^(head|tail)/.test(pane) ? (`${pane.slice(0, 4)}${lr}` as ZoneId) : wrapped ? paneAt(v) : pane;
        if (zone.startsWith('head') || zone.startsWith('tail')) lamps[zone as keyof typeof lamps]++;
        const p: PartId = zone === 'winL' ? 'doorL' : zone === 'winR' ? 'doorR' : zone === 'sideL' ? 'quarterL' : zone === 'sideR' ? 'quarterR' : zone === 'none' || zone === 'windshield' ? 'body' : whole ?? partAt(v);
        emit(outs.glass, v, [partNo(p), SURF.glass, zoneNo(zone)]);
        continue;
      }
      const lamp = lampOf(b, s.materials[m], m);
      const zone: ZoneId = lamp ? `${lamp}${lr}` : 'none';
      if (lamp) lamps[zone as keyof typeof lamps]++;
      const surf = isPaint[m] && paintable ? SURF.paint : own;
      if (whole) emit(outs.body, v, [partNo(whole), surf, zoneNo(zone)]);
      else if (partAt(v) === part(...at(pos, v[0])) && partAt(v) === part(...at(pos, v[1])) && partAt(v) === part(...at(pos, v[2]))) emit(outs.body, v, [partNo(partAt(v)), surf, zoneNo(zone)]);
      else for (const q of cutUp(v)) emit(outs.body, q, [partNo(partAt(q)), surf, zoneNo(zone)]);
    }
  }

  // ---- what shows once a bumper or the bonnet is off
  const reach = wheels ? Math.min(...wheels.map((w) => Math.abs(w.c[0]) - w.w / 2)) - 0.08 : hw * 0.6;
  const block = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) => { if (sx > 0.1 && sy > 0.06 && sz > 0.04) outs.body.box([cx, cy, cz], [sx, sy, sz], [0, SURF.dark, 0]); };
  const beamAt = (front: boolean) => {
    let z = hl;
    for (let x = -hw * 0.6; x <= hw * 0.6; x += CELL) for (let y = tall * 0.26; y <= tall * 0.36; y += CELL) {
      const [i, j] = ij(x, y, 0);
      z = Math.min(z, end[(i + gx * j) * 2 + (front ? 0 : 1)] || hl);
    }
    return z - 0.16;
  };
  block(0, tall * 0.31, beamAt(true), hw * 1.2, tall * 0.09, 0.08);
  block(0, tall * 0.31, -beamAt(false), hw * 1.2, tall * 0.09, 0.08);
  if (bonnet) {
    const z0 = cowl.z + 0.02, z1 = Math.min(hl - 0.5, frontZ + radius);
    let lid = tall;
    for (let z = z0; z <= z1; z += CELL) for (let x = -reach; x <= reach; x += CELL) {
      const [i, , n] = ij(x, 0, z);
      lid = Math.min(lid, top[i + gx * n] || tall);
    }
    lid -= 0.14;
    block(0, (lid + tall * 0.2) / 2, (z0 + z1) / 2, Math.min(reach, hw * 0.55) * 2, lid - tall * 0.2, z1 - z0);
  }

  const shade = (o: Out) => o.done((p, n) => {
    // How much of the sky a point sees, felt out through the coarse grid.
    let hit = 0;
    for (const d of RAYS) {
      const f = d[0] * n[0] + d[1] * n[1] + d[2] * n[2] < 0 ? -1 : 1;
      const [x, y, z] = [d[0] * f + n[0] * 0.6, d[1] * f + n[1] * 0.6, d[2] * f + n[2] * 0.6];
      for (let q = 1.7; q < 10; q += 1.1) {
        const g = cell(p[0] + x * q * CELL, p[1] + y * q * CELL, p[2] + z * q * CELL);
        if (g < 0) break;
        if (grid[g] & 1) {
          hit += 1 - q / 16;
          break;
        }
      }
    }
    return 1 - (hit / RAYS.length) * 0.92;
  });
  const lit = !!(lamps.headL && lamps.headR);
  const lampY = clamp(tall * 0.46, 0.5, 0.95);
  return {
    body: shade(outs.body), glass: outs.glass.done(() => 1), wheel: outs.wheel.done((p) => (Math.hypot(p[1], p[2]) > radius * 0.8 ? 1 : 0.8)), caliper: outs.caliper.done(() => 0.75),
    hubs: wheels ? wheels.map((w) => w.c) : ([[1, frontZ], [-1, frontZ], [1, rearZ], [-1, rearZ]] as const).map(([x, z]) => [x * hw * 0.85, radius, z]),
    wheelScale: wheels ? wheels.map((w) => { const f = w.r / wheels[model].r; return [Math.abs(f - 1) > 0.03 ? clamp(w.w / wheels[model].w, 0.7, 1.5) : 1, f, f]; }) : [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]],
    headlights: [[hw * 0.68, lampY, hl - 0.1], [-hw * 0.68, lampY, hl - 0.1]],
    size: { length: fit.length, width: hw * 2, height: tall, wheelbase: frontZ - rearZ, wheelRadius: radius, cowl: { z: cowl.z, y: cowl.y }, roof: (cowl.z + rearZ) / 2 - 0.3 },
    paint: paintable ? s.materials[main].color : null,
    found: { wheels: !!wheels, lamps: lit },
  };
}
const at = (p: number[], i: number): V3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];

/** Paint with colours of its own at every corner cannot be resprayed. */
function tinted(s: Stock, m: number) {
  for (let i = 0; i < s.mat.length; i++) if (s.mat[i] === m && (s.col[i * 3] < 250 || s.col[i * 3 + 1] < 250 || s.col[i * 3 + 2] < 250)) return true;
  return false;
}

/** Even spread of directions. */
const RAYS: V3[] = Array.from({ length: 22 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 22, a = i * 2.39996, q = Math.sqrt(1 - y * y);
  return [Math.cos(a) * q, y, Math.sin(a) * q];
});

interface Corner { p: number[]; n: number[]; uv: number[]; tint: number[]; finish: number[] }

/** Collects triangles, sharing corners that are alike in every way. */
class Out {
  private ids = new Map<number, number>();
  private corners: (Corner & { tag: number[] })[] = [];
  private index: number[] = [];

  add(vertex: number, tag: [number, number, number], make: () => Corner) {
    const key = vertex * 65536 + tag[0] * 1024 + tag[1] * 16 + tag[2];
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.corners.push({ ...make(), tag }) - 1;
      this.ids.set(key, id);
    }
    this.index.push(id);
  }

  box(c: V3, size: V3, tag: [number, number, number]) {
    for (let axis = 0; axis < 3; axis++) for (const f of [1, -1]) {
      const n: V3 = [0, 0, 0];
      n[axis] = f;
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const from = this.corners.length;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p: V3 = [...c];
        p[axis] += (f * size[axis]) / 2;
        p[u] += (a * f * size[u]) / 2;
        p[v] += (b * size[v]) / 2;
        this.corners.push({ p, n, uv: [0, 0], tint: [40, 40, 42, 0], finish: [190, 0, 0, 0], tag });
      }
      this.index.push(from, from + 1, from + 2, from, from + 2, from + 3);
    }
  }

  done(ao: (p: number[], n: number[]) => number): OwnMesh {
    const n = this.corners.length;
    const m: OwnMesh = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), aInfo: new Uint8Array(n * 4), aTint: new Uint8Array(n * 4), aFinish: new Uint8Array(n * 4), aUv: new Float32Array(n * 2), index: new Uint32Array(this.index) };
    this.corners.forEach((c, i) => {
      const l = Math.hypot(c.n[0], c.n[1], c.n[2]) || 1;
      const nn = c.n.map((v) => v / l);
      m.position.set(c.p, i * 3);
      m.normal.set(nn, i * 3);
      m.aInfo.set([...c.tag, Math.round(clamp(ao(c.p, nn), 0, 1) * 255)], i * 4);
      m.aTint.set(c.tint, i * 4);
      m.aFinish.set(c.finish, i * 4);
      m.aUv.set(c.uv, i * 2);
    });
    return m;
  }
}
