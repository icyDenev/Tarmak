import { runsOf } from '../engine/runs';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityConfig } from '../config';
import type { Placement } from '../engine/instancing';
import { makeRng } from '../util';
import { POST_RULES } from './breakables';
import { buildBuildings, type WallArrays } from './buildings';
import { type CanopyArrays, buildCanopy } from './canopy';
import { CollisionWorld, type PostKind, type PostRule, type Solids } from './collision';
import { ON_PAVEMENT } from './facade/furniture';
import { applyPortraits, PORTRAITS } from './facade/portraits';
import { type Bank, type Bottom, buildGround, DECK, type DeckShape, type DeckSide, type GroundArrays, PARAPET, PAVED, type Portal, sidewalkWidth } from './ground';
import { buildLandmarks, completeMap } from './landmarks';
import type { Mirrored } from '../engine/rayField';
import { CEILING, DECK_EDGE } from './decks';
import { joinsLane, offsetSides, outlineOf } from './outline';
import { type Area, type CityMap, inBounds, pointInArea, type Shop } from './osmLoader';
import { separateOverlaps } from './overlaps';
import { buildPlaces, clearPlaces, cycleTrack, farPlaces, GROVES, isOpen, lowerBeachBars } from './places';
import type { GraphEdge } from './roadGraph';
import { buildNyc, clearNyc } from './nyc/places';
import { coversPoint, type Screen } from './nyc/screens';
import { NYC_PROPS, placeStreet, type StreetProp } from './nyc/street';
import { boardFrame, mastParts } from './roadside';
import { part } from './propModels';
import type { Board } from './shops';
import { Bars, crashBarrier, deckBeams, deckFurniture, hasMedian, wireArm, wired } from './streetKit';
import { drawTileSurfaces } from './surfaces';
import { landAt } from './terrain';
import { girth, TRUNK, treeRule } from './timber';

/** Approaches that point roughly the same way share a green light. */
export const signalGroup = (dx: number, dz: number, axisX: number, axisZ: number) => (Math.abs(dx * axisX + dz * axisZ) > 0.707 ? 0 : 1);

/** Any geometry as plain data. */
export type PackedGeometry = Record<string, { array: Float32Array; itemSize: number }>;

/** Everything that stands in one part of a map, as plain data: made by a worker, put in the scene by `City`. */
export interface Patch {
  ground: GroundArrays;
  walls: WallArrays[];
  backdrop: WallArrays | null;
  canopy: CanopyArrays | null;
  /** Well-known places, masts and sign gantries. */
  fixed: Fixed[];
  /** Things that are drawn as many copies, by kind; see `packItems`. Posts are numbered within `solids`. */
  props: Record<string, Float32Array>;
  solids: Solids | null;
  parked: { x: number; z: number; yaw: number }[];
  /** One for each traffic signal in `props.signal`. */
  signalInfo: { node: number; group: number }[];
  axes: [number, [number, number]][];
  signs: Board[];
  /** Lit screens, the light they throw on the ground, and signs that are lettered apart from the shops'. */
  show: { screens: Screen[]; glows: Placement[]; boards: Board[]; steam: Placement[] } | null;
  /** Shoreline samples as x, z, water level. */
  shore: number[];
  /** Outlines for the light map, which darkens the ground beside walls. */
  footprints: number[][][];
  /** Houses, and all that is not paved, as the car mirrors them. */
  mirrored: Mirrored[];
  soft: number[][][];
  /** Outlines of parks and woods, for the small map. */
  greens: number[][][];
  /** What the wheels stand on, one byte per square metre; only for tiles. */
  surface: Uint8Array | null;
}
/** Landmarks and other things that stay put, as one mesh. */
export interface Fixed {
  shape: PackedGeometry;
  /** Which parts are where, so that only those in view are drawn; see engine/runs.ts. */
  runs?: Float32Array;
  /** Small parts, drawn only from close by. */
  tiny?: boolean;
  /** One of two versions of something at a point: the full one for close by, or the plain one for further off. */
  swap?: { at: [number, number]; close: boolean };
}
export interface PatchOptions {
  aspect(name: string): number;
  spare: Shop[] | null;
  /** Only what is seen from afar. */
  far?: boolean;
  /** Fewer triangles for weak phones, where it shows least. */
  lite?: boolean;
  /** 0 in the country, 1 in town; only for tiles. */
  built?(x: number, z: number): number;
  /** Beyond the edge of the map: true over the sea. */
  sea?: ((x: number, z: number) => boolean) | null;
}

const FIELDS = 12;
/** Placements in one block of numbers, which passes between threads without being copied. */
export function packItems(items: Placement[]): Float32Array {
  const out = new Float32Array(items.length * FIELDS);
  items.forEach((p, i) => out.set([p.x, p.y, p.z, p.yaw, p.sx, p.sy, p.sz ?? NaN, p.state ?? NaN, p.post ?? NaN, p.color?.r ?? NaN, p.color?.g ?? 0, p.color?.b ?? 0], i * FIELDS));
  return out;
}
export const itemCount = (a: Float32Array) => a.length / FIELDS;
/** Some of the placements in a block. `post` gives the number of each collision post in the world they stand in. */
export function unpackItems(a: Float32Array, from: number, to: number, post: (index: number) => number): Placement[] {
  const out: Placement[] = [];
  for (let i = from; i < Math.min(to, itemCount(a)); i++) {
    const [x, y, z, yaw, sx, sy, sz, state, p, r, g, b] = a.subarray(i * FIELDS, (i + 1) * FIELDS);
    const it: Placement = { x, y, z, yaw, sx, sy };
    if (sz === sz) it.sz = sz;
    if (state === state) it.state = state;
    if (p === p) it.post = post(p);
    if (r === r) it.color = new THREE.Color(r, g, b);
    out.push(it);
  }
  return out;
}

/** Build a district, or one tile of a city. The terrain has to be in use already. */
export function buildPatch(map: CityMap, config: CityConfig, o: PatchOptions): Patch {
  const { id } = config;
  const far = !!o.far;
  completeMap(map);
  clearPlaces(map, id);
  applyPortraits(map, PORTRAITS[id] ?? []);
  lowerBeachBars(map, id);
  if (id === 'nyc') clearNyc(map);
  separateOverlaps(map);
  const world = new CollisionWorld(null);
  const built = o.built ?? (() => 1);
  if (far) {
    const decks = map.edges.filter((e) => e.ys).map((e) => deckShape(map, e));
    const ground = buildGround(map, config.american, [], config.paving, { built, sea: o.sea ?? null, decks, far });
    const b = buildBuildings(map, config, world, o.aspect, o.spare, true, o.lite);
    return {
      ground, walls: b.walls, backdrop: null, canopy: buildCanopy(map, 16), fixed: fixed([...map.scenery!.masts.flatMap(mastParts), ...farPlaces(id, map)]), props: {}, solids: null, parked: [], signalInfo: [], axes: [],
      signs: [], show: null, shore: [], footprints: [], greens: [], mirrored: [], soft: [], surface: null,
    };
  }
  const p = new Placer(map, config, world);
  const banks: Bank[] = [];
  const railing = p.shore(banks);
  const decks = p.decks();
  const rails = map.scenery ? p.guardRails() : [];
  const ground = buildGround(map, config.american, banks, config.paving, map.scenery && { built, sea: null, decks, far }, { ...config.dress, cycle: cycleTrack(id) });
  const b = buildBuildings(map, config, world, o.aspect, o.spare, false, o.lite);
  world.hi = Infinity;
  world.tag = 0;
  // The houses next door are only in the way.
  for (const g of map.buildings) if (g.guest && g.base < 2.3) for (const r of g.rings) for (let i = 0; i < r.length; i += 2) p.scaffold.addSegment(r[i], r[i + 1], r[(i + 2) % r.length], r[(i + 3) % r.length]);
  const places = buildPlaces(id, map, world);
  b.signs.push(...places.signs);
  const nyc = id === 'nyc' ? buildNyc(map) : null;
  if (nyc) {
    places.parts.push(...nyc.parts);
    for (const solid of nyc.solids) solid(world);
    // Balconies and fire escapes make way for the screens.
    for (const list of Object.values(b.fixtures)) list.splice(0, list.length, ...list.filter((f) => !nyc.screens.some((s) => coversPoint(s, f.x, f.y, f.z))));
  }
  const street = p.street(built);
  for (const l of places.lamps) street.lamp.push({ ...l, post: p.post(l.x, l.z, POST_RULES.lamp) });

  const rng = makeRng(88);
  const roofs = b.roofs.map((r): Placement => ({ x: r.x, y: r.y, z: r.z, yaw: r.yaw, sx: 0.8 + rng() * 0.9, sy: 0.8 + rng() * 0.8 }));
  const tanks = id === 'nyc' ? roofs.filter((_, i) => i % 3 === 0) : [];
  const marks = buildLandmarks(map);
  const props: Record<string, Placement[]> = { ...street, railing, chair: marks.chairs, ...places.props };
  for (const [kind, items] of Object.entries(b.fixtures)) if (ON_PAVEMENT.has(kind)) props[kind] = items;
  const SOLID: Record<string, Exclude<PostKind, 'tree'>> = { bollard: 'bollard', bin: 'bin', extra: config.american ? 'hydrant' : 'bench', fence: 'bollard', chair: 'bin', parasol: 'bin', straw: 'bin', lounger: 'bin', table: 'bin', terrace: 'bin', crates: 'bin', buckets: 'bin', aboard: 'bin' };
  for (const [kind, items] of Object.entries(props)) {
    // Heights were given above the ground so far.
    for (const it of items) it.y += landAt(it.x, it.z);
    // Lamps, signals and trees got their post when they were placed; the small things get one now.
    if (SOLID[kind]) for (const it of items) it.post = p.post(it.x, it.z, POST_RULES[SOLID[kind]]);
  }
  let show: Patch['show'] = null;
  if (nyc) {
    const kerb = placeStreet(map, world, street.signal, p.signalInfo.map((i) => i.node));
    kerb.props.flag.push(...nyc.flags);
    for (const [kind, items] of Object.entries(kerb.props)) {
      const { breaks } = NYC_PROPS[kind as StreetProp];
      for (const it of items) {
        it.y += landAt(it.x, it.z);
        if (breaks) it.post ??= p.post(it.x, it.z, POST_RULES[breaks]);
      }
      props[kind] = items;
    }
    show = { screens: nyc.screens, glows: nyc.glows, boards: [...nyc.boards, ...kerb.names], steam: kerb.props.steam };
  }
  // Shops do not put their things out over a cutting.
  const { decks: floors } = map.terrain;
  if (floors) for (const [kind, items] of Object.entries(props)) if (kind !== 'bush' && items.some((it) => floors.open(it.x, it.z))) props[kind] = items.filter((it) => !floors.open(it.x, it.z));
  props.aircon = tanks.length ? roofs.filter((_, i) => i % 3 !== 0) : roofs;
  props.tank = tanks;
  for (const [kind, items] of Object.entries(b.fixtures)) if (!ON_PAVEMENT.has(kind)) props[kind] = items;
  const parts = [...places.parts, ...(marks.geometry ? [marks.geometry] : [])];
  if (map.scenery) {
    const { bars } = p;
    for (const d of decks) {
      if (d.edge.road.covered) parts.push(roofShade(map, d.edge));
      deckFurniture(d, map.graph, bars);
      deckBeams(d, bars);
    }
    for (const r of rails) crashBarrier(r, landAt, bars);
    const steel = bars.geometry();
    if (steel) parts.push(steel);
    for (const m of map.scenery.masts) {
      parts.push(...mastParts(m));
      p.post(m.x, m.z, null, m.kind === 'pylon' ? 2.2 : m.kind === 'crane' ? 3 : 1.6, 90);
    }
    for (const g of map.scenery.boards) {
      const f = boardFrame(g, map.graph.edges[g.edge], o.aspect);
      parts.push(...f.parts);
      b.signs.push(f.board);
      for (const [x, z] of f.feet) p.post(x, z, null, 0.25, 8);
    }
  }
  return {
    ground, walls: b.walls, backdrop: b.backdrop, canopy: map.scenery ? buildCanopy(map, 8) : null, fixed: map.scenery ? [...bySpot(parts.filter((g) => !tiny(g))), ...bySpot(parts.filter(tiny), true), ...places.swaps.flatMap(({ at, full, plain }) => [...fixed(full, { swap: { at, close: true } }), ...fixed(plain, { swap: { at, close: false } })])] : bySquare(parts).flatMap((g) => fixed(g)), props: Object.fromEntries(Object.entries(props).filter(([, v]) => v.length).map(([k, v]) => [k, packItems(v)])), solids: world.pack(), parked: p.parked, signalInfo: p.signalInfo, axes: [...p.axes],
    signs: b.signs, show, shore: p.shorePoints, footprints: [...map.buildings.filter((q) => q.base <= 3).map((q) => q.rings), ...places.houses.map((q) => q.rings)], mirrored: [...map.buildings.filter((q) => !q.guest), ...places.houses].map(mirrored), soft: [...map.parks, ...map.beaches, ...map.water, ...(map.scenery?.woods ?? [])].map((q) => q.rings), greens: [...map.parks, ...(map.scenery?.woods ?? [])].map((q) => q.rings), surface: map.scenery ? drawTileSurfaces(map, built) : null,
  };
}

/** What the car's paint has to know of a house. */
const mirrored = ({ rings, base, y, height, tint, glazed }: Mirrored): Mirrored => ({ rings, base, y, height, glazed, tint: tint && { r: tint.r, g: tint.g, b: tint.b } });

/** Keeps the sun off the cars in a tunnel. It lies hidden between the ceiling and the ground. */
function roofShade(map: CityMap, e: GraphEdge): THREE.BufferGeometry {
  const o = outlineOf(map.graph, e), q = offsetSides(o.pts, o.hw.map((w) => w + DECK_EDGE), o.d0, o.d1);
  const pos: number[] = [];
  for (let i = 0; i + 1 < o.ys!.length; i++) {
    const [a, b, c, d] = [0, 2, 4, 6].map((k) => [q[i * 4 + k], o.ys![i + (k > 2 ? 1 : 0)] + CEILING + 0.12, q[i * 4 + k + 1]]);
    pos.push(...a, ...b, ...d, ...a, ...d, ...c, ...a, ...d, ...b, ...a, ...c, ...d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return part(g, '#555555');
}

const fixed = (parts: THREE.BufferGeometry[], more: Partial<Fixed> = {}): Fixed[] => {
  const shape = packParts(parts);
  return shape ? [{ shape, ...more }] : [];
};
/** Too small to make out from a few hundred metres. */
function tiny(g: THREE.BufferGeometry) {
  g.computeBoundingSphere();
  return g.boundingSphere!.radius < 1.3;
}
/** Parts as one mesh, those within a few steps of each other as one run. */
function bySpot(parts: THREE.BufferGeometry[], tiny = false): Fixed[] {
  if (!parts.length) return [];
  const spots = new Map<string, THREE.BufferGeometry[]>();
  for (const g of parts) {
    const { x, z } = g.boundingSphere!.center, k = `${Math.floor(x / 24)},${Math.floor(z / 24)}`;
    spots.set(k, [...(spots.get(k) ?? []), g]);
  }
  const sizes = [...spots.values()].map((l) => l.reduce((n, g) => n + g.getAttribute('position').count, 0));
  let n = 0;
  const starts = sizes.map((s) => (n += s) - s);
  const shape = packParts([...spots.values()].flat())!;
  return [{ shape, runs: runsOf(shape.position.array, starts), tiny }];
}

/** Fixed things by square of the city, so that what is out of view is skipped. */
function bySquare(parts: THREE.BufferGeometry[]): THREE.BufferGeometry[][] {
  const squares = new Map<string, THREE.BufferGeometry[]>();
  for (const p of parts) {
    p.computeBoundingBox();
    const { min, max } = p.boundingBox!, k = `${Math.floor((min.x + max.x) / 500)},${Math.floor((min.z + max.z) / 500)}`;
    squares.set(k, [...(squares.get(k) ?? []), p]);
  }
  return [...squares.values()];
}

function packParts(parts: THREE.BufferGeometry[]): PackedGeometry | null {
  if (!parts.length) return null;
  const g = mergeGeometries(parts);
  return Object.fromEntries(Object.entries(g.attributes).map(([name, a]) => [name, { array: a.array as Float32Array, itemSize: a.itemSize }]));
}

/** What a bridge stands on, and which of its edges have a wall. */
export function deckShape(map: CityMap, e: GraphEdge): DeckShape {
  const { graph, terrain } = map;
  const o = outlineOf(graph, e), ys = o.ys!;
  const { sunk, covered } = e.road;
  const side = offsetSides(o.pts, o.hw.map((w) => w + DECK_EDGE), o.d0, o.d1);
  const sides: DeckSide[] = [], piers: Bottom[] = [], portals: Portal[] = [];
  const land = (x: number, z: number) => terrain.grid.at(x, z);
  let since = 18;
  for (let i = 0; i + 1 < ys.length; i++) {
    const len = o.cum[i + 1] - o.cum[i] || 1;
    const [tx, tz] = [(o.pts[i * 2 + 2] - o.pts[i * 2]) / len, (o.pts[i * 2 + 3] - o.pts[i * 2 + 1]) / len];
    const n = Math.max(1, Math.round(len / 2));
    for (const s of [0, 2]) {
      const [ax, az, bx, bz] = [side[i * 4 + s], side[i * 4 + s + 1], side[i * 4 + 4 + s], side[i * 4 + 5 + s]];
      const k = s ? 1 : -1;
      // Short pieces, so that a wall ends just where another carriageway joins; like ones are put together again.
      let last: DeckSide | null = null;
      for (let c = 0; c < n; c++) {
        const [t0, t1] = [c / n, (c + 1) / n], mid = (t0 + t1) / 2;
        const at = (t: number) => [ax + (bx - ax) * t, az + (bz - az) * t, ys[i] + (ys[i + 1] - ys[i]) * t];
        const [mx, mz, my] = at(mid);
        const high = my - land(mx, mz);
        if (sunk ? high > -0.05 : high < 0.35) {
          last = null;
          continue;
        }
        const rail = !joinsLane(graph, e, mx, mz, my, land(mx, mz)), solid = !sunk && high < DECK + 2.4;
        const [x0, z0, y0] = at(t0), [x1, z1, y1] = at(t1);
        const top = (x: number, z: number, y: number) => (covered ? y + CEILING : Math.max(y, land(x, z)));
        if (last && last.rail === rail && last.solid === solid && !sunk) Object.assign(last, { x1, z1, y1 });
        else sides.push((last = { x0, z0, x1, z1, y0, y1, nx: -tz * k, nz: tx * k, rail, solid, right: k > 0, ...(sunk ? { t0: top(x0, z0, y0), t1: top(x1, z1, y1), s0: o.cum[i] + len * t0, s1: o.cum[i] + len * t1 } : {}) }));
      }
    }
    if (sunk) continue;
    since += len;
    const [x, z] = [o.pts[i * 2 + 2], o.pts[i * 2 + 3]];
    const top = ys[i + 1] - DECK, high = top - land(x, z);
    // Piers keep clear of the roads below; tall bridges have fewer.
    if (since < (high > 20 ? 46 : 26) || high < 2.4 || i + 2 >= ys.length || graph.clearance(x, z, 8, e.id, land(x, z), land) < 1.6) continue;
    since = 0;
    const yaw = Math.atan2(tx, tz), hw = Math.min(e.road.width * 0.3, 4.5);
    const foot = land(x, z) - 4;
    if (e.road.width > 9) for (const s of [-1, 1]) piers.push({ x: x - tz * s * hw, z: z + tx * s * hw, yaw, hl: high > 20 ? 1.1 : 0.6, hw: high > 20 ? 1.1 : 0.6, top, foot });
    else piers.push({ x, z, yaw, hl: high > 20 ? 1.1 : 0.55, hw: Math.max(0.8, e.road.width * 0.18), top, foot });
  }
  if (covered) for (const [node, i] of [[e.a, 0], [e.b, ys.length - 1]]) {
    if (!graph.nodes[node].edges.some((id) => graph.edges[id].road.sunk && !graph.edges[id].road.covered)) continue;
    const [x0, z0, x1, z1] = side.slice(i * 4, i * 4 + 4);
    portals.push({ x0, z0, x1, z1, top: Math.max(land(x0, z0), land(x1, z1), ys[i] + CEILING + 0.3), foot: ys[i] + CEILING });
  }
  return { edge: e, sides, piers, portals };
}

const STEP = 3;

/** A shrub, now and then a big or a flowering one. */
function shrub(x: number, z: number, rng: () => number): Placement {
  const s = 0.6 + rng() * rng() * 1.3, dry = rng();
  return { x, y: -0.05, z, state: 1, yaw: rng() * 6.28, sx: s, sy: s * (0.75 + rng() * 0.5), color: new THREE.Color().setHSL(0.17 + dry * 0.12, 0.28, 0.72 + rng() * 0.22) };
}

/** Puts trees, lamps and everything else beside the streets, where there is room. */
class Placer {
  /** Railings, crash barriers and wires. */
  readonly bars = new Bars();
  readonly parked: Patch['parked'] = [];
  readonly signalInfo: Patch['signalInfo'] = [];
  /** Reference direction of each signalled node, used to split approaches in two groups. */
  readonly axes = new Map<number, [number, number]>();
  readonly shorePoints: number[] = [];
  /** Solid things that belong to other tiles. */
  readonly scaffold = new CollisionWorld(null);
  private at = { x: 0, z: 0, dx: 0, dz: 0 };

  constructor(private map: CityMap, private config: CityConfig, private world: CollisionWorld) {}

  /** A post on the ground, or at height `y`. `tall` is its height. */
  post(x: number, z: number, rule: PostRule | null, r = rule?.radius ?? 0.2, tall = 10, y = landAt(x, z)) {
    const { world } = this;
    if (this.map.scenery) {
      world.lo = y - 1;
      world.hi = y + tall;
    }
    const id = world.addPost(x, z, r, rule);
    world.lo = -Infinity;
    world.hi = Infinity;
    return id;
  }

  private within(x: number, z: number, margin: number) {
    // A tile's streets reach a little into the next; only the edge of the whole map counts.
    return inBounds(this.map.scenery ? this.map.bounds : this.map.box, x, z, margin);
  }

  /** Sea walls where land meets water, and railings on bridges. Both are solid. */
  shore(banks: Bank[]): Placement[] {
    const { map, world } = this;
    const { box } = map;
    const out: Placement[] = [];
    const add = (x0: number, z0: number, x1: number, z1: number, visible: boolean) => {
      world.addSegment(x0, z0, x1, z1);
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (visible && len > 0.8) out.push({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2, yaw: Math.atan2(-(z1 - z0), x1 - x0), sx: len / 3, sy: 1 });
    };
    // Bridges pass over the sea wall.
    if (map.scenery) world.hi = 6;
    const m = map.scenery ? 0 : 1;
    for (const w of map.water)
      for (const r of w.rings)
        for (let i = 0; i < r.length; i += 2) {
          const j = (i + 2) % r.length;
          const [x0, z0, x1, z1] = [r[i], r[i + 1], r[j], r[j + 1]];
          if (Math.min(x0, x1) > box[2] - m || Math.max(x0, x1) < box[0] + m || Math.min(z0, z1) > box[3] - m || Math.max(z0, z1) < box[1] + m) continue;
          const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / STEP));
          for (let k = 0; k < n; k++) {
            const a = [x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n];
            const b = [x0 + ((x1 - x0) * (k + 1)) / n, z0 + ((z1 - z0) * (k + 1)) / n];
            const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
            if (!inBounds(box, mx, mz, m) || (map.scenery && !inBounds(map.bounds, mx, mz, 1))) continue;
            if (k % 5 === 0) this.shorePoints.push(mx, mz, w.level);
            banks.push({ x0: a[0], z0: a[1], x1: b[0], z1: b[1], foot: w.level - 0.6 });
            if (map.scenery) world.hi = w.level + 5;
            if (this.clearance(mx, mz, 6) < 2.2) continue;
            const beach = map.beaches.some((q) => pointInArea(mx + 6, mz, q) || pointInArea(mx - 6, mz, q) || pointInArea(mx, mz + 6, q) || pointInArea(mx, mz - 6, q));
            // Out in the country the bank is only grass.
            const wild = map.region ? false : !!map.scenery && w.level > 0.5;
            add(a[0], a[1], b[0], b[1], !beach && !wild);
          }
        }
    world.hi = Infinity;
    const wet = (x: number, z: number) => map.water.some((w) => pointInArea(x, z, w));
    for (const e of map.edges) {
      if (e.ys) continue;
      const off = e.road.width / 2 + (e.road.kind === 'w' ? 0 : 1.9);
      const side = offsetSides(e.pts, off);
      for (let i = 0; i < e.cum.length - 1; i++)
        for (const s of [0, 2]) {
          const [x0, z0, x1, z1] = [side[i * 4 + s], side[i * 4 + s + 1], side[i * 4 + 4 + s], side[i * 4 + 5 + s]];
          const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / STEP));
          for (let k = 0; k < n; k++) {
            const mx = x0 + ((x1 - x0) * (k + 0.5)) / n, mz = z0 + ((z1 - z0) * (k + 0.5)) / n;
            if (!wet(mx, mz) || map.graph.clearance(mx, mz, 4, e.id) < 0.8) continue;
            banks.push({ x0: x0 + ((x1 - x0) * k) / n, z0: z0 + ((z1 - z0) * k) / n, x1: x0 + ((x1 - x0) * (k + 1)) / n, z1: z0 + ((z1 - z0) * (k + 1)) / n, thick: 0.9 });
            add(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n, x0 + ((x1 - x0) * (k + 1)) / n, z0 + ((z1 - z0) * (k + 1)) / n, true);
          }
        }
    }
    return out;
  }

  /** Distance to the nearest carriageway on the ground. */
  private clearance(x: number, z: number, r: number, skip = -1) {
    return this.map.scenery ? this.map.graph.clearance(x, z, r, skip, landAt(x, z), landAt) : this.map.graph.clearance(x, z, r, skip);
  }

  /** Bridges, with walls that keep cars on them and piers that stop cars below. */
  decks() {
    const { map, world } = this;
    const shapes = map.edges.filter((e) => e.ys).map((e) => deckShape(map, e));
    for (const { edge: { road }, sides, piers, portals } of shapes) {
      if (road.sunk) {
        for (const s of sides) {
          if (!s.rail) continue;
          world.lo = Math.min(s.y0, s.y1) - 1;
          world.hi = road.covered ? Math.min(s.t0!, s.t1!) : Math.max(s.t0!, s.t1!) + PARAPET;
          world.addSegment(s.x0, s.z0, s.x1, s.z1);
        }
        // Nobody falls from the square into the cutting.
        for (const p of portals) {
          world.lo = p.foot;
          world.hi = p.top + PARAPET;
          world.addSegment(p.x0, p.z0, p.x1, p.z1);
        }
        continue;
      }
      for (const s of sides) {
        world.lo = s.solid ? -Infinity : Math.min(s.y0, s.y1) - DECK;
        world.hi = s.rail ? Math.max(s.y0, s.y1) + PARAPET : Math.min(s.y0, s.y1) - 1;
        if (s.rail) world.addSegment(s.x0 - s.nx * 0.24, s.z0 - s.nz * 0.24, s.x1 - s.nx * 0.24, s.z1 - s.nz * 0.24);
        if (s.solid) world.addSegment(s.x0, s.z0, s.x1, s.z1);
      }
      world.lo = -Infinity;
      for (const p of piers) {
        world.hi = p.top;
        world.addBox(p);
      }
    }
    world.hi = Infinity;
    return shapes;
  }

  /** Steel barriers along fast roads in the country. */
  guardRails(): number[][] {
    const { map, world } = this;
    const out: number[][] = [];
    for (const e of map.edges) {
      if (!e.rural || e.ys || (e.road.kind !== 'm' && !(e.road.kind === 'p' && e.road.width > 9))) continue;
      const off = e.road.width / 2 + 1;
      for (const side of [-1, 1]) {
        let run: number[] = [];
        const end = () => {
          if (run.length > 4) out.push(run);
          run = [];
        };
        const n = Math.max(1, Math.round(e.len / 4));
        for (let i = 0; i <= n; i++) {
          map.graph.at(e, (e.len * i) / n, this.at);
          const x = this.at.x - this.at.dz * off * side, z = this.at.z + this.at.dx * off * side;
          if (this.clearance(x, z, 6, e.id) < 1.2 || map.terrain.decks?.covers(x, z)) {
            end();
            continue;
          }
          const k = run.length;
          run.push(x, z);
          if (!k) continue;
          world.lo = landAt(x, z) - 1;
          world.hi = world.lo + 2;
          world.addSegment(run[k - 2], run[k - 1], x, z);
        }
        end();
      }
    }
    world.lo = -Infinity;
    world.hi = Infinity;
    return out;
  }

  /** `built` says how built-up a point is. */
  street(built: (x: number, z: number) => number) {
    const { map, world, config, at } = this;
    const { graph, box } = map;
    // The same trees every time, but different ones in every tile.
    const seed = map.scenery ? Math.round(box[0] / 512) * 131 + Math.round(box[1] / 512) * 7 : 0;
    const rng = makeRng(2024 + seed);
    const lamps: Placement[] = [], trees: Placement[] = [], parkTrees: Placement[] = [], signals: Placement[] = [];
    const bollards: Placement[] = [], bins: Placement[] = [], extras: Placement[] = [], barriers: Placement[] = [];
    // The tall steel ones along the avenues, and what grows and stands between the carriageways.
    const masts: Placement[] = [], fences: Placement[] = [], bushes: Placement[] = [];
    const town = !!map.scenery, green = makeRng(77 + seed);
    const conifers: Placement[] = [], statues: Placement[] = [], fountains: Placement[] = [];
    const leafTint = () => new THREE.Color().setHSL(0.24 + rng() * 0.05, 0.3, 0.82 + rng() * 0.16);
    const { decks } = map.terrain;
    /** Free spot: not on a road, in a wall, under a bridge or in water. */
    const free = (x: number, z: number, room: number, roadGap: number) =>
      this.within(x, z, 4) && !isOpen(config.id, x, z) && this.clearance(x, z, 8) > roadGap && world.distance(x, z, room + 0.1) > room && this.scaffold.distance(x, z, room + 0.1) > room && !decks?.covers(x, z) && !map.water.some((w) => pointInArea(x, z, w));
    /** A tree with a trunk of its own, which decides whether a car can break it. */
    const trunks = makeRng(515 + seed);
    const tree = (x: number, z: number, sc: number, stretch: number, old: boolean): Placement => {
      const thick = config.tree === 'palm' ? 0.75 + trunks() * 0.4 : girth(trunks, old);
      const sy = sc * (0.9 + rng() * stretch);
      const rule = treeRule(TRUNK * sc * thick, 7 * sy);
      return { x, y: 0, z, yaw: rng() * 6.28, sx: sc, sy, color: leafTint(), state: thick, post: this.post(x, z, rule) };
    };

    // Surveyed trees and monuments first; invented ones only fill the gaps between them.
    const { details } = map;
    const surveyed = new Set<string>();
    const cell = (x: number, z: number) => `${Math.floor(x / 24)},${Math.floor(z / 24)}`;
    const known = (x: number, z: number) => surveyed.has(cell(x, z));
    const grand = map.parks.find((p) => p.landmark === 'bryant');
    for (const [list, out] of [[details.trees, trees], [details.conifers, conifers]] as const)
      for (let i = 0; i < list.length; i += 2) {
        const [x, z] = [list[i], list[i + 1]];
        if (!free(x, z, 0.4, 0.3)) continue;
        const sc = (0.85 + rng() * 0.4) * (grand && pointInArea(x, z, grand) ? 1.75 : 1);
        out.push(tree(x, z, sc, 0.25, true));
        surveyed.add(cell(x, z));
      }
    for (let i = 0; i < details.statues.length; i += 3) {
      const [x, z, size] = details.statues.slice(i, i + 3);
      if (!free(x, z, 1, 0.8)) continue;
      const sc = size > 1 ? 1.7 : 1;
      statues.push({ x, y: 0, z, yaw: rng() * 6.28, sx: sc, sy: sc });
      world.addBox({ x, z, yaw: 0, hl: 0.65 * sc, hw: 0.65 * sc });
    }
    for (let i = 0; i < details.jets.length; i += 2) {
      const [x, z] = [details.jets[i], details.jets[i + 1]];
      if (!free(x, z, 1, 1)) continue;
      fountains.push({ x, y: 0, z, yaw: 0, sx: 1, sy: 1 });
      world.addPost(x, z, 0.9);
    }
    const line = (pts: number[]) => {
      for (let i = 0; i + 3 < pts.length; i += 2) {
        if (map.scenery) world.hi = landAt(pts[i], pts[i + 1]) + 4;
        world.addSegment(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
      }
      world.hi = Infinity;
    };
    for (const w of details.walls) line(w.pts);
    for (const p of details.pools) line([...p.rings[0], p.rings[0][0], p.rings[0][1]]);

    for (const e of map.edges) {
      const r = e.road;
      const hw = r.width / 2;
      const walk = r.kind === 'w';
      if (e.ys) {
        this.deckLamps(e, lamps, masts);
        continue;
      }
      const off = walk ? hw - 0.8 : hw + 0.75;
      const cutA = graph.degree(graph.nodes[e.a]) >= 3 ? graph.nodes[e.a].radius + 2 : 2;
      const cutB = graph.degree(graph.nodes[e.b]) >= 3 ? graph.nodes[e.b].radius + 2 : 2;
      const spacing = 28;
      const n = Math.floor((e.len - cutA - cutB) / spacing + 0.6);
      const wide = hw > 6, median = town && hasMedian(graph, e);
      const avenue = town && !walk && (r.kind === 'm' || r.kind === 'p' || r.kind === 's' || (r.kind === 't' && hw > 3.6));
      // No lamps along country lanes and the motorway.
      if (!e.rural || (r.kind !== 'm' && r.kind !== 'r')) for (let i = 0; i < n; i++)
        for (const s of wide ? [1, -1] : [i % 2 ? 1 : -1]) {
          graph.at(e, cutA + (i + 0.5) * ((e.len - cutA - cutB) / n), at);
          const [rx, rz] = [-at.dz * s, at.dx * s];
          const x = at.x + rx * off, z = at.z + rz * off;
          if (!free(x, z, 0.35, walk ? -99 : 0.3)) continue;
          (avenue ? masts : lamps).push({ x, y: 0, z, yaw: Math.atan2(rz, -rx), sx: 1, sy: 1, post: this.post(x, z, POST_RULES.lamp) });
        }
      if (town && !walk) this.verge(e, median, cutA, cutB, built, free, green, fences, bushes);
      // Trees and small props share the kerb line, between the lamps.
      for (let s0 = cutA + 5; s0 < e.len - cutB - 3; s0 += 9.5 + rng() * 5)
        for (const s of [1, -1]) {
          graph.at(e, s0, at);
          const [rx, rz] = [-at.dz * s, at.dx * s];
          // Country roads have loose rows of trees further out.
          const w = walk ? hw - 1 : e.rural ? hw + (r.kind === 'm' ? 7 : 3.4) + rng() * 5 : hw + 1.15;
          const x = at.x + rx * w, z = at.z + rz * w;
          const roll = rng();
          const yaw = Math.atan2(rz, -rx) + Math.PI / 2;
          if (roll < (r.kind === 'r' ? 0.3 : e.rural ? 0.35 : 0.52)) {
            if (known(x, z) || !free(x, z, 1.5, walk ? -99 : 0.55) || (avenue ? masts : lamps).slice(-12).some((l) => Math.hypot(l.x - x, l.z - z) < 3)) continue;
            const sc = (0.8 + rng() * 0.45) * (avenue ? 1.25 : 1);
            trees.push(tree(x, z, sc, 0.25, false));
          } else if (e.rural) continue;
          else if (roll < 0.62 && free(x, z, 0.5, 0.3)) bins.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          else if (roll < 0.72 && free(x, z, 0.9, 0.5)) extras.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          else if (roll < 0.8 && r.kind !== 'r') for (let b = 0; b < 4; b++) {
            const bx = x + at.dx * b * 1.7, bz = z + at.dz * b * 1.7;
            if (free(bx, bz, 0.3, 0.25)) bollards.push({ x: bx, y: 0, z: bz, yaw: 0, sx: 1, sy: 1 });
          }
        }
      if (r.parking && !e.rural)
        for (let s0 = cutA + 9; s0 < e.len - cutB - 8; s0 += 6)
          for (const s of [1, -1]) {
            if (rng() > 0.52) continue;
            graph.at(e, s0 + 1.8, at);
            const [rx, rz] = [-at.dz * s, at.dx * s];
            const x = at.x + rx * (hw - 1.12), z = at.z + rz * (hw - 1.12);
            if (!this.within(x, z, 4) || world.distance(x, z, 2.6) < 1.2 || this.clearance(x, z, 4, e.id) < 2.4) continue;
            const yaw = Math.atan2(at.dx, at.dz) + (!r.oneway && s < 0 ? Math.PI : 0) + (rng() - 0.5) * 0.04;
            this.parked.push({ x, z, yaw });
            world.tag = this.parked.length;
            if (map.scenery) world.hi = landAt(x, z) + 2.2;
            world.addBox({ x, z, yaw, hl: 2.15, hw: 0.88 });
            world.tag = 0;
            world.hi = Infinity;
          }
    }

    const [bx0, bz0, bx1, bz1] = map.bounds;
    for (const node of map.nodes) {
      if ((node.x < bx0 + 0.6 || node.x > bx1 - 0.6 || node.z < bz0 + 0.6 || node.z > bz1 - 0.6) && node.edges.length === 1) {
        // The road leaves the district here: close it off.
        const e = graph.edges[node.edges[0]];
        const end = e.a === node.id;
        graph.at(e, end ? 3 : e.len - 3, at);
        const count = Math.ceil((e.road.width + 1) / 3.3);
        for (let i = 0; i < count; i++) {
          const o = (i - (count - 1) / 2) * 3.3;
          const x = at.x - at.dz * o, z = at.z + at.dx * o;
          const yaw = Math.atan2(at.dx, at.dz);
          barriers.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          world.addBox({ x, z, yaw, hl: 0.35, hw: 1.6 });
        }
      }
      if (!node.signal || graph.degree(node) < 3) continue;
      let axis: [number, number] | null = null;
      for (const id of node.edges) {
        const e = graph.edges[id];
        if (e.road.kind === 'w') continue;
        const start = e.a === node.id;
        const back = Math.min(node.radius + 1.6, e.len * 0.45);
        graph.at(e, start ? back : e.len - back, at);
        // Direction of travel for cars arriving at the node.
        const dx = start ? -at.dx : at.dx, dz = start ? -at.dz : at.dz;
        axis ??= [dx, dz];
        this.axes.set(node.id, axis);
        if (e.ys || (e.road.oneway && start)) continue;
        const o = e.road.width / 2 + 0.8;
        const x = at.x - dz * o, z = at.z + dx * o;
        if (this.clearance(x, z, 6) < 0.15 || !this.within(x, z, 4)) continue;
        this.signalInfo.push({ node: node.id, group: signalGroup(dx, dz, axis[0], axis[1]) });
        // Local -z faces the traffic, and local +x reaches back over the road.
        signals.push({ x, y: 0, z, yaw: Math.atan2(dx, dz), sx: 1, sy: 1, post: this.post(x, z, POST_RULES.signal) });
      }
    }

    // Old, tall trees stand close together in some parks.
    for (const g of GROVES[config.id] ?? [])
      if (g.x + g.r > box[0] && g.x - g.r < box[2] && g.z + g.r > box[1] && g.z - g.r < box[3]) for (let i = 0; i < g.tries; i++) {
        const a = rng() * 6.2832, d = Math.sqrt(rng()) * g.r;
        const x = g.x + Math.cos(a) * d, z = g.z + Math.sin(a) * d;
        if (g.view(x, z) || !map.parks.some((p) => pointInArea(x, z, p)) || !free(x, z, 2.2, 1.8)) continue;
        trees.push(tree(x, z, 1.35 + rng() * 0.65, 0.3, true));
      }
    const target = config.tree === 'palm' ? parkTrees : trees;
    const scatter = (a: Area, density: number, cap: number, put: (x: number, z: number) => void, room = 1.8) => {
      const r = a.rings[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
      }
      const n = Math.min(cap, (x1 - x0) * (z1 - z0) * density);
      for (let i = 0; i < n; i++) {
        const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0);
        if (known(x, z) || !pointInArea(x, z, a) || !free(x, z, room, 1.6)) continue;
        put(x, z);
      }
    };
    for (const p of map.parks) if (p !== grand && !(grand && pointInArea(p.rings[0][0], p.rings[0][1], grand))) scatter(p, 0.0075, 1500, (x, z) => {
      const sc = 0.9 + rng() * 0.75;
      const it = tree(x, z, sc, 0.3, true);
      if (config.tree === 'palm' && rng() < 0.45) trees.push(it);
      else target.push(it);
    });
    if (map.scenery) {
      // Gardens round the houses of the suburbs and villages.
      for (const b of map.buildings) {
        const r = b.rings[0];
        if (b.guest || b.base > 0 || b.height > 13 || built(r[0], r[1]) > 0.75) continue;
        for (let n = 1 + Math.floor(rng() * 3); n > 0; n--) {
          const k = Math.floor(rng() * (r.length / 2)) * 2, a = rng() * 6.283, d = 4 + rng() * 9;
          const x = r[k] + Math.cos(a) * d, z = r[k + 1] + Math.sin(a) * d;
          if (!inBounds(box, x, z) || known(x, z) || !free(x, z, 1.7, 1.4)) continue;
          (rng() < 0.18 ? conifers : trees).push(tree(x, z, 0.42 + rng() * 0.5, 0.25, false));
        }
        for (let n = 1 + Math.floor(green() * 3); n > 0; n--) {
          const k = Math.floor(green() * (r.length / 2)) * 2, a = green() * 6.283, d = 1.5 + green() * 6;
          const x = r[k] + Math.cos(a) * d, z = r[k + 1] + Math.sin(a) * d;
          if (inBounds(box, x, z) && free(x, z, 0.7, 2.6)) bushes.push(shrub(x, z, green));
        }
      }
      const { woods, orchards, scrub } = map.scenery;
      for (const w of woods) scatter(w, 1 / 70, 4000, (x, z) => (w.kind || rng() < 0.12 ? conifers : trees).push(tree(x, z, 0.85 + rng() * 0.7, 0.35, rng() < 0.6)), 1.6);
      for (const w of scrub) scatter(w, 1 / 130, 1500, (x, z) => bushes.push(shrub(x, z, green)), 0.6);
      for (const w of map.parks) scatter(w, 1 / 260, 500, (x, z) => bushes.push(shrub(x, z, green)), 0.6);
      // Greenery hangs over the mouths of a tunnel.
      for (const e of map.edges) if (e.road.covered) for (const q of deckShape(map, e).portals) {
        const l = Math.hypot(q.x1 - q.x0, q.z1 - q.z0), [ux, uz] = [(q.x1 - q.x0) / l, (q.z1 - q.z0) / l];
        // The roof is on the side that is not open.
        const [mx, mz] = [(q.x0 + q.x1) / 2, (q.z0 + q.z1) / 2], back = decks?.open(mx - uz * 10, mz + ux * 10) ? -1 : 1;
        for (let d = 0.4; d < l; d += 0.55) {
          const off = back * (0.1 + green() * 0.7), x = q.x0 + ux * d - uz * off, z = q.z0 + uz * d + ux * off;
          if (inBounds(box, x, z)) bushes.push({ ...shrub(x, z, green), y: 0.75 });
        }
      }
      for (const w of scrub) scatter(w, 1 / 420, 700, (x, z) => trees.push(tree(x, z, 0.38 + rng() * 0.4, 0.2, false)));
      for (const w of orchards) this.rows(w, (x, z) => {
        if (free(x, z, 0.8, 1)) trees.push(tree(x, z, w.kind ? 0.22 : 0.42 + rng() * 0.12, 0.1, false));
      });
    }
    return { conifer: conifers, statue: statues, fountain: fountains, lamp: lamps, mast: masts, fence: fences, bush: bushes, tree: trees, parkTree: parkTrees, signal: signals, bollard: bollards, bin: bins, extra: extras, barrier: barriers };
  }

  /** Shrubs beyond the pavement, and the pipe fence with its strip of green between two carriageways. */
  private verge(e: GraphEdge, median: boolean, cutA: number, cutB: number, built: (x: number, z: number) => number, free: (x: number, z: number, room: number, gap: number) => boolean, rng: () => number, fences: Placement[], bushes: Placement[]) {
    const { graph } = this.map, { at } = this, hw = e.road.width / 2, out = hw + sidewalkWidth(e.road.kind, e.rural);
    for (let s = cutA + 3; s < e.len - cutB - 3; s += 2.5) {
      graph.at(e, s, at);
      const [rx, rz] = [-at.dz, at.dx];
      if (median) {
        // One of the two carriageways brings the fence.
        const x = at.x - rx * (hw + 0.55), z = at.z - rz * (hw + 0.55);
        if ((at.dx > 0 || (at.dx === 0 && at.dz > 0)) && free(x, z, 0.1, 0.3)) fences.push({ x, y: 0, z, yaw: Math.atan2(-at.dz, at.dx), sx: 1, sy: 1 });
        if (rng() < 0.45) {
          const d = hw + 1.5 + rng() * 1.4, [bx, bz] = [at.x - rx * d, at.z - rz * d];
          if (free(bx, bz, 0.4, 1)) bushes.push(shrub(bx, bz, rng));
        }
      }
      for (const k of median ? [1] : [1, -1]) {
        // They come in clumps, more of them where there are few houses.
        const clump = Math.sin(s * 0.11 + e.id * 1.7 + k) * 0.5 + Math.sin(s * 0.041 + e.id) * 0.5;
        if (clump < 0.15 || rng() > 0.6) continue;
        const d = out + 0.7 + rng() * (e.rural ? 3 : 1.6), x = at.x + rx * d * k, z = at.z + rz * d * k;
        if (built(x, z) < PAVED - 0.05 && free(x, z, 0.8, 1)) bushes.push(shrub(x, z, rng));
      }
    }
  }

  /** Orchards are planted in rows. */
  private rows(a: Area & { kind: number }, put: (x: number, z: number) => void) {
    const [x0, z0, x1, z1] = this.map.box;
    const step = a.kind ? 6 : 8.5;
    for (let x = Math.ceil(x0 / step) * step; x < x1; x += step) for (let z = Math.ceil(z0 / step) * step; z < z1; z += step) if (pointInArea(x, z, a)) put(x, z);
  }

  private deckLamps(e: GraphEdge, lamps: Placement[], masts: Placement[]) {
    const { graph } = this.map;
    if (e.rural || e.len < 12 || e.road.covered) return;
    if (e.road.sunk) {
      // Beside a cutting they stand on the ground above it, behind the wall.
      const off = e.road.width / 2 + DECK_EDGE + 0.5, n = Math.max(1, Math.round(e.len / 26));
      for (let i = 0; i < n; i++)
        for (const s of e.road.width > 9 ? [1, -1] : [i % 2 ? 1 : -1]) {
          graph.at(e, ((i + 0.5) * e.len) / n, this.at);
          const [rx, rz] = [-this.at.dz * s, this.at.dx * s];
          const x = this.at.x + rx * off, z = this.at.z + rz * off;
          if (this.clearance(x, z, 6, e.id) < 0.4 || this.map.terrain.decks?.open(x, z) || this.world.distance(x, z, 0.3) < 0.25) continue;
          lamps.push({ x, y: 0, z, yaw: Math.atan2(rz, -rx), sx: 1, sy: 1, post: this.post(x, z, POST_RULES.lamp) });
        }
      return;
    }
    const off = e.road.width / 2 + 0.55, wires = wired(e), tall = this.map.scenery && e.road.kind !== 'r' && e.road.kind !== 'w';
    const n = Math.max(1, Math.round(e.len / 30));
    for (let i = 0; i < n; i++) {
      const s = ((i + 0.5) * e.len) / n;
      graph.at(e, s, this.at);
      const [rx, rz] = [-this.at.dz, this.at.dx];
      const x = this.at.x + rx * off, z = this.at.z + rz * off, y = graph.deckAt(e, s)!;
      if (graph.clearance(x, z, 4, e.id, y, landAt) < 0.5) continue;
      if (wires) wireArm(x, y, z, -rx, -rz, this.bars);
      (tall ? masts : lamps).push({ x, y: y - landAt(x, z), z, yaw: Math.atan2(rz, -rx), sx: 1, sy: 1, post: this.post(x, z, POST_RULES.lamp, undefined, 10, y) });
    }
  }
}
