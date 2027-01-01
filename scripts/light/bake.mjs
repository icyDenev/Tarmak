/**
 * Works out the bounced light of the districts and writes it to src/world/cities/<id>.light.bin.
 *
 *   npm run light:bake            all districts
 *   npm run light:bake -- varna   only one
 *
 * A district is stored whole, a city with a .region map in tiles (see lightProbes.ts).
 *
 * Builds the same houses, ground and trees as the game, stands light probes along the streets and follows
 * rays from each of them. Run it again after a map, the buildings or the position of the sun has changed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { gzipSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { createServer } from 'vite';
import { buildTree } from './bvh.mjs';

const PROBES = 45835;
const RAYS = 512;
/** Distance between columns of probes, in metres. */
const CELL = 10;
const LEVELS = 5;
/** Light changes less the higher it is: how many columns apart probes stand at each level, and how soon they give way to lower ones. */
const SPREAD = [1, 1, 2, 3, 4];
const RANK = [0, 5, 5, 8, 8];
/** A whole city has as many as this many districts. It is stored in tiles, each with this many columns along its side. */
const DISTRICTS = 4;
const COLUMNS = 48;
/** Tiles along the side of the square that is worked out in one go. */
const BLOCK = 4;
/** Size of the squares in which the ground's colour is looked up. */
const SPOT = 2;

// The game draws its textures on canvases. Only shapes matter here, so a canvas that draws nothing will do.
const pen = new Proxy(function () {}, {
  get: (_, k) => (k === 'getImageData' ? (_x, _y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) : k === 'measureText' ? () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 1 }) : k === Symbol.toPrimitive ? () => 0 : pen),
  set: () => true,
  apply: () => pen,
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => pen }), fonts: { load: async () => [] } };

/** Colours of the ground as light sees them, in the order of GROUND, then of a road across it. */
const LAYER_COLOR = [[0.093, 0.093, 0.098], [0.3, 0.29, 0.27], [0.21, 0.18, 0.13], [0.035, 0.072, 0.014], [0.55, 0.44, 0.26], [0.12, 0.115, 0.105], [0.02, 0.04, 0.05], [0.25, 0.2, 0.17]].flat();
/** The same for a whole city, whose streets are paler and grass drier (`worn` in ground.ts). */
const WORN_COLOR = [[0.16, 0.155, 0.15], [0.32, 0.3, 0.27], [0.21, 0.18, 0.13], [0.055, 0.066, 0.025], [0.55, 0.44, 0.26], [0.135, 0.125, 0.11], [0.02, 0.04, 0.05], [0.25, 0.2, 0.17]].flat();
const WATER = 6;
/** Marks what is inside a tunnel (FLAG_ROOF in ground.ts), where no probe reaches. */
const ROOFED = 256;

const shared = (Type, n) => new Type(new SharedArrayBuffer(n * Type.BYTES_PER_ELEMENT));
const share = (list, Type = Float32Array) => {
  const a = shared(Type, list.length);
  a.set(list);
  return a;
};

async function inParallel(data) {
  const next = shared(Int32Array, 1);
  await Promise.all(Array.from({ length: availableParallelism() }, () => new Promise((done, fail) => {
    const w = new Worker(new URL('./trace.mjs', import.meta.url), { workerData: { ...data, next } });
    w.on('message', () => done());
    w.on('error', fail);
  })));
}

const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', assetsInclude: ['**/*.geojson', '**/*.region', '**/*.glb', '**/*.bin'], server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const load = (p) => vite.ssrLoadModule(p);
const { CITIES } = await load('/src/config.ts');
const { buildPatch, itemCount, unpackItems } = await load('/src/world/patch.ts');
const { makeTile } = await load('/src/world/tileMaker.ts');
const { byRank } = await load('/src/world/ground.ts');
const { openRegion } = await load('/src/world/region.ts');
const { parseCity } = await load('/src/world/osmLoader.ts');
const { paint } = await load('/src/world/surfaces.ts');
const { groundAt, landAt, parseTerrain, useTerrain } = await load('/src/world/terrain.ts');
const { TIMES } = await load('/src/engine/sky.ts');
const { BrokenTrees } = await load('/src/world/timber.ts');
const { LAMP_HEAD, treeGeometry } = await load('/src/world/propModels.ts');
const { levelHeight, packField, packProbes, PROBE_VALUES } = await load('/src/engine/lightProbes.ts');
const { MeshBasicMaterial } = await import('three');

/** A growing heap of triangles with a colour. A colour below 0 stands for the ground, `solid` for the share of light that is stopped. */
class Soup {
  n = 0;
  tri = new Float32Array(9 << 16);
  color = new Float32Array(3 << 16);
  solid = new Float32Array(1 << 16);
  room(n) {
    for (const [k, w] of [['tri', 9], ['color', 3], ['solid', 1]]) while (this[k].length < n * w) {
      const a = new Float32Array(this[k].length * 2);
      a.set(this[k]);
      this[k] = a;
    }
  }
  add(p, c, solid = 1) {
    this.room(this.n + 1);
    this.tri.set(p, this.n * 9);
    this.color.set(c, this.n * 3);
    this.solid[this.n++] = solid;
  }
  addAll(o) {
    this.room(this.n + o.n);
    this.tri.set(o.tri.subarray(0, o.n * 9), this.n * 9);
    this.color.set(o.color.subarray(0, o.n * 3), this.n * 3);
    this.solid.set(o.solid.subarray(0, o.n), this.n);
    this.n += o.n;
  }
  /** As the ray tracer wants it: in the order of a tree, so that neighbours are read together. */
  scene() {
    const { box, link, order } = buildTree(this.tri.slice(0, this.n * 9));
    const [tri, color, solid] = [shared(Float32Array, this.n * 9), shared(Float32Array, this.n * 3), shared(Float32Array, this.n)];
    order.forEach((from, to) => {
      for (let k = 0; k < 9; k++) tri[to * 9 + k] = this.tri[from * 9 + k];
      for (let k = 0; k < 3; k++) color[to * 3 + k] = this.color[from * 3 + k];
      solid[to] = this.solid[from];
    });
    return { box, link, tri, color, solid };
  }
}

const crowns = new Map();
/** Middle, radius and height of the leaves of a kind of tree. */
function crownOf(kind) {
  if (!crowns.has(kind)) crowns.set(kind, new BrokenTrees(treeGeometry(kind), new MeshBasicMaterial()).crown);
  return crowns.get(kind);
}

/** What of a patch throws light back: houses, well-known places, bridges and trees, as triangles; the ground as a drawing; and the lamps. */
function shapesOf(patch, config) {
  const soup = new Soup();
  const corner = (p, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  const { fixed, canopy, ground } = patch;
  // The fine parts of houses are left out: the rest is complete without them.
  const built = [...patch.walls.filter((w) => !w.close), ...(patch.backdrop ? [patch.backdrop] : [])];
  for (const f of fixed) if (f.color) built.push({ position: f.position.array, color: f.color.array });
  for (const { position: p, color: c, aFac: f, index } of built) {
    const wide = f ? 4 : 3, one = f ? 255 : 1;
    const n = index ? index.length : p.length / 3;
    for (let i = 0; i < n; i += 3) {
      const [u, v, w] = index ? [index[i], index[i + 1], index[i + 2]] : [i, i + 1, i + 2];
      // Walls are part glass, frames and grime, so they give back about half of what their paint would.
      const k = f && (f[u * 4] < 999 || f[u * 4] > 1999) ? 0.55 : 0.8;
      soup.add([...corner(p, u), ...corner(p, v), ...corner(p, w)], [c[u * wide] * k / one, c[u * wide + 1] * k / one, c[u * wide + 2] * k / one]);
    }
  }
  const LEAVES = [0.06, 0.1, 0.03];
  if (canopy) for (let i = 0; i < canopy.index.length; i += 3) soup.add([0, 1, 2].flatMap((k) => corner(canopy.position, canopy.index[i + k])), LEAVES, 0.7);
  // Crowns as eight-sided lanterns that let part of the light through.
  for (const [kind, shape] of [['tree', config.tree], ['parkTree', 'boulevard'], ['conifer', 'conifer']]) {
    const packed = patch.props[kind];
    if (!packed) continue;
    const crown = crownOf(shape);
    for (const it of unpackItems(packed, 0, itemCount(packed), () => 0)) {
      const c = [it.x, it.y + crown.y * it.sy, it.z], r = crown.r * it.sx * 0.8, h = crown.h * it.sy;
      for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1])
        soup.add([c[0] + sx * r, c[1], c[2], c[0], c[1] + sy * h, c[2], c[0], c[1], c[2] + sz * r], LEAVES, shape === 'palm' ? 0.25 : 0.45);
    }
  }
  // Whatever of the ground stands above the land is a bridge or a barrier; the rest is drawn flat, in the order it is stacked.
  const flat = [];
  for (const [rank, index] of ground.parts.flatMap((p) => byRank(p.index, ground.aG).map((list, rank) => [rank, list]))) {
    const list = [];
    for (let i = 0; i < index.length; i += 3) {
      if (ground.aG[index[i] * 4 + 3] >= ROOFED) continue;
      const q = [index[i], index[i + 1], index[i + 2]].map((v) => corner(ground.position, v));
      const id = ground.aG[index[i] * 4] % 8;
      if (Math.max(...q.map(([x, y, z]) => y - landAt(x, z))) > 0.6) soup.add(q.flat(), (patch.surface || !patch.solids ? WORN_COLOR : LAYER_COLOR).slice(id * 3, id * 3 + 3));
      else list.push(q[0][0], q[0][2], q[1][0], q[1][2], q[2][0], q[2][2], id);
    }
    if (list.length) flat.push({ rank, list: new Float32Array(list) });
  }
  const lamps = [['lamp', config.american ? 'american' : 'european'], ['mast', 'mast']].flatMap(([kind, head]) => {
    const packed = patch.props[kind], { reach } = LAMP_HEAD[head];
    return packed ? unpackItems(packed, 0, itemCount(packed), () => 0).flatMap((l) => [l.x + Math.cos(l.yaw) * reach, l.y, l.z - Math.sin(l.yaw) * reach]) : [];
  });
  return { soup, flat, lamps };
}

/** The land of a square [x0, z0, side], then a coarser one all around it. */
function addLand(soup, { grid, far }, [x0, z0, side], margin) {
  const GROUND = [-1, -1, -1];
  const out = [x0 - margin, z0 - margin, x0 + side + margin, z0 + side + margin];
  const lay = (g, step, from, to, skip) => {
    for (let x = from[0]; x < to[0] - 0.01; x += step) for (let z = from[1]; z < to[1] - 0.01; z += step) {
      if (skip && x + step / 2 > x0 && x + step / 2 < x0 + side && z + step / 2 > z0 && z + step / 2 < z0 + side) continue;
      const v = (a, b) => [x + a * step, g.at(x + a * step, z + b * step), z + b * step];
      soup.add([...v(0, 0), ...v(1, 1), ...v(1, 0)], GROUND);
      soup.add([...v(0, 0), ...v(0, 1), ...v(1, 1)], GROUND);
    }
  };
  lay(grid, Math.max(grid.step, 8), [x0, z0], [x0 + side, z0 + side], false);
  const cut = (v, o, n) => Math.max(o, Math.min(o + (n - 1) * far.step, o + Math.round((v - o) / far.step) * far.step));
  lay(far, far.step, [cut(out[0], far.x0, far.n), cut(out[1], far.z0, far.rows)], [cut(out[2], far.x0, far.n), cut(out[3], far.z0, far.rows)], true);
}

/** Which kind of ground lies where in a square, drawn from the game's own surfaces in the order they are stacked. */
function draw(shapes, water, [x0, z0, side]) {
  const n = Math.round(side / SPOT);
  const layer = shared(Uint8Array, n * n).fill(5);
  const fill = (ax, az, bx, bz, cx, cz, id) => {
    const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(d) < 1e-9) return;
    for (let j = Math.max(0, Math.ceil(Math.min(az, bz, cz))); j <= Math.min(n - 1, Math.max(az, bz, cz)); j++)
      for (let i = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); i <= Math.min(n - 1, Math.max(ax, bx, cx)); i++) {
        const u = ((i - ax) * (cz - az) - (cx - ax) * (j - az)) / d, v = ((bx - ax) * (j - az) - (i - ax) * (bz - az)) / d;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) layer[j * n + i] = id;
      }
  };
  const flood = () => {
    for (const w of water) paint(w.rings, x0 + SPOT / 2, z0 + SPOT / 2, SPOT, n, n, (k) => (layer[k] = WATER));
  };
  const flat = shapes.flatMap((s) => s.flat).sort((a, b) => a.rank - b.rank);
  let wet = false;
  for (const { rank, list } of flat) {
    if (rank > 3 && !wet) {
      flood();
      wet = true;
    }
    const at = (i, o) => (list[i] - o) / SPOT - 0.5;
    for (let i = 0; i < list.length; i += 7) fill(at(i, x0), at(i + 1, z0), at(i + 2, x0), at(i + 3, z0), at(i + 4, x0), at(i + 5, z0), list[i + 6]);
  }
  if (!wet) flood();
  return { layer, layerSize: n };
}

/** Everything a ray can meet around a square, ready for the tracer. */
function worldOf(shapes, map, area, margin) {
  const soup = new Soup();
  for (const s of shapes) soup.addAll(s.soup);
  addLand(soup, map.terrain, area, margin);
  return {
    scene: soup.scene(), area, lamps: share(shapes.flatMap((s) => s.lamps)), rays: RAYS, suns: [TIMES.day, TIMES.golden].map((t) => t.sunDir.toArray()),
    layerColor: share(map.scenery || map.region ? WORN_COLOR : LAYER_COLOR), ...draw(shapes, map.water, area),
  };
}

/** Where a probe may stand if its place is inside a wall, in shares of the distance between two columns. */
const STEPS = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3], [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]];
/** Height of a probe. The last level under a bridge stands on it instead: that is the one whose light its road is given. */
function standing(x, z, l) {
  const land = landAt(x, z), deck = groundAt(x, z, Infinity) - land, h = Math.max(0.8, levelHeight(l));
  return land + (deck > 0.3 && h < deck + 0.8 && levelHeight(l + 1) > deck ? deck + 0.8 : h);
}
/** Find open air for every place {x, z, l}, and give those that have some their position. */
async function settle(world, places, cell) {
  const spots = shared(Float32Array, places.length * STEPS.length * 3);
  places.forEach((p, i) => STEPS.forEach(([a, b], s) => {
    const x = p.x + a * cell, z = p.z + b * cell;
    spots.set([x, standing(x, z, p.l), z], (i * STEPS.length + s) * 3);
  }));
  const inside = shared(Uint8Array, spots.length / 3);
  await inParallel({ ...world, probes: spots, out: inside, check: true });
  return places.filter((p, i) => {
    const step = STEPS.findIndex((_, s) => !inside[i * STEPS.length + s]);
    if (step >= 0) p.at = spots.subarray((i * STEPS.length + step) * 3, (i * STEPS.length + step + 1) * 3);
    return step >= 0;
  });
}
async function follow(world, places) {
  const probes = share(places.flatMap((p) => [...p.at]));
  const out = shared(Float32Array, places.length * PROBE_VALUES);
  await inParallel({ ...world, probes, out });
  if (out.some((v) => !Number.isFinite(v))) throw new Error('A probe has no valid light');
  return new Float32Array(out);
}
const markOf = (places, count) => {
  const there = new Uint8Array(Math.ceil(count / 8));
  for (const { k } of places) there[k >> 3] |= 1 << (k & 7);
  return there;
};
const report = (light) => {
  const mean = (k) => (light.reduce((s, v, i) => (i % PROBE_VALUES === k ? s + v : s), 0) / (light.length / PROBE_VALUES)).toFixed(3);
  console.log(`  mean sky ${mean(0)}, day ${mean(4)} ${mean(5)} ${mean(6)}, evening ${mean(10)} ${mean(11)} ${mean(12)}, lamps ${mean(16)}`);
};

async function bakeDistrict(config, map) {
  const { half } = map;
  const area = [-half, -half, 2 * half];
  const world = worldOf([shapesOf(buildPatch(map, config, { aspect: () => 4, spare: null }), config)], map, area, 1e5);
  const n = Math.round((2 * half) / CELL), cell = (2 * half) / n;
  // Close along the roads, and one column in four everywhere else.
  const places = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
    const away = Math.min(150, map.graph.clearance(x, z, 150));
    const every = (m) => i % m === 0 && j % m === 0;
    for (let l = 0; l < LEVELS; l++) places.push({ k: (l * n + j) * n + i, x, z, l, rank: every(4) ? away * 0.05 : Math.max(0, away - 6) + (every(SPREAD[l]) ? RANK[l] : 200) });
  }
  const open = await settle(world, places, cell);
  if (open.length < PROBES) throw new Error(`Only ${open.length} places for ${PROBES} probes`);
  const chosen = open.sort((a, b) => a.rank - b.rank || a.k - b.k).slice(0, PROBES).sort((a, b) => a.k - b.k);
  const light = await follow(world, chosen);
  report(light);
  return { file: gzipSync(packProbes({ half, n, levels: LEVELS, there: markOf(chosen, n * n * LEVELS) }, light), { level: 9 }), count: chosen.length };
}

async function bakeRegion(config, region) {
  const { map, tile, cols, rows } = region;
  const n = COLUMNS, cell = tile / n, total = DISTRICTS * PROBES;
  // Every column of the city that lies near a road: the closer and the more built-up, the sooner it gets a probe.
  // A few in each tile with a road always do.
  const places = [];
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    const [x0, z0] = region.boxOf(c, r);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
      const every = (m) => i % m === 0 && j % m === 0;
      const reach = every(16) ? 250 : 150, away = map.graph.clearance(x, z, reach);
      if (away > reach - 1) continue;
      const built = region.built(x, z), grid = built > 0.35 ? 4 : 8;
      const thin = built > 0.35 ? 0 : every(2) ? 5 : 14;
      for (let l = 0; l < LEVELS; l++) places.push({ tile: `${c},${r}`, c, r, k: (l * n + j) * n + i, x, z, l, rank: every(16) ? 0 : every(grid) ? away * 0.05 : Math.max(0, away - 6) + thin + (every(SPREAD[l]) ? RANK[l] : 200) });
    }
  }
  places.sort((a, b) => a.rank - b.rank || a.x - b.x || a.z - b.z || a.l - b.l);
  // Some places turn out to be inside a house, so a few more are tried than are wanted.
  places.length = Math.min(places.length, Math.round(total * 1.12));
  console.log(`  ${places.length} places in ${new Set(places.map((p) => p.tile)).size} tiles, last rank ${places.at(-1).rank.toFixed(1)}`);

  const shapes = new Map();
  const shapesAt = async (c, r, far) => {
    const key = `${c},${r},${far}`;
    if (!shapes.has(key)) shapes.set(key, shapesOf(await makeTile(region, config, {}, { col: c, row: r, far }), config));
    return shapes.get(key);
  };
  const done = [], light = [];
  for (let c0 = 0; c0 < cols; c0 += BLOCK) for (let r0 = 0; r0 < rows; r0 += BLOCK) {
    const mine = places.filter((p) => p.c >= c0 && p.c < c0 + BLOCK && p.r >= r0 && p.r < r0 + BLOCK);
    if (!mine.length) continue;
    const began = performance.now();
    // The houses of the next tiles stand in the way of light too, but only roughly.
    const around = [];
    for (let c = c0 - 1; c <= c0 + BLOCK; c++) for (let r = r0 - 1; r <= r0 + BLOCK; r++) if (c >= 0 && r >= 0 && c < cols && r < rows)
      around.push(await shapesAt(c, r, c < c0 || r < r0 || c === c0 + BLOCK || r === r0 + BLOCK));
    const [x0, z0] = region.boxOf(c0 - 1, r0 - 1);
    const world = worldOf(around, map, [x0, z0, (BLOCK + 2) * tile], 6000);
    const built = performance.now();
    const open = await settle(world, mine, cell);
    const found = await follow(world, open);
    open.forEach((p, i) => {
      done.push(p);
      light.push(found.subarray(i * PROBE_VALUES, (i + 1) * PROBE_VALUES));
    });
    shapes.clear();
    console.log(`  tiles ${c0},${r0}: ${open.length} of ${mine.length} places, ${world.scene.solid.length} triangles, ${((built - began) / 1000).toFixed(1)} + ${((performance.now() - built) / 1000).toFixed(1)} s`);
  }
  if (done.length < total) throw new Error(`Only ${done.length} places for ${total} probes`);
  const last = done.map((p) => p.rank).sort((a, b) => a - b)[total - 1];
  let spare = done.length - total;
  const tiles = new Map();
  done.map((p, i) => ({ ...p, light: light[i] })).sort((a, b) => b.rank - a.rank).forEach((p) => {
    if (p.rank >= last && spare > 0) return void spare--;
    if (!tiles.has(p.tile)) tiles.set(p.tile, []);
    tiles.get(p.tile).push(p);
  });
  const parts = [...tiles].map(([key, list]) => {
    list.sort((a, b) => a.k - b.k);
    return { key, there: markOf(list, n * n * LEVELS), light: Float32Array.from(list.flatMap((p) => [...p.light])), built: region.built(list[0].x, list[0].z) };
  });
  report(Float32Array.from(light.flatMap((l) => [...l])));
  return { file: packField({ box: map.bounds, tile, n, levels: LEVELS }, parts, (b) => gzipSync(b, { level: 9 })), count: [...tiles.values()].reduce((s, l) => s + l.length, 0) };
}

const wanted = process.argv.slice(2);
for (const config of CITIES) {
  if (wanted.length && !wanted.includes(config.id)) continue;
  const began = performance.now();
  console.log(config.id);
  const at = (ext) => new URL(`../../src/world/cities/${config.id}.${ext}`, import.meta.url);
  const read = (ext) => JSON.parse(readFileSync(at(ext), 'utf8'));
  let baked;
  if (existsSync(at('region'))) {
    const region = await openRegion(new Uint8Array(readFileSync(at('region'))), config.id);
    useTerrain(region.map.terrain);
    baked = await bakeRegion(config, region);
  } else {
    const map = parseCity(read('geojson'), parseTerrain(read('terrain.json')));
    useTerrain(map.terrain);
    baked = await bakeDistrict(config, map);
  }
  writeFileSync(at('light.bin'), baked.file);
  console.log(`  ${baked.count} probes, ${RAYS} rays each, ${(baked.file.length / 1024).toFixed(0)} KB, ${((performance.now() - began) / 1000).toFixed(0)} s`);
}
await vite.close();
