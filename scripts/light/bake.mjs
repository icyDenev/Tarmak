/**
 * Works out the bounced light of the districts and writes it to src/world/cities/<id>.light.bin.
 *
 *   npm run light:bake            all districts
 *   npm run light:bake -- varna   only one
 *
 * Builds the same houses, ground and trees as the game, stands light probes along the streets and follows
 * rays from each of them. Run it again after a map, the buildings or the position of the sun has changed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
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
const WATER = 6;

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

const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', assetsInclude: ['**/*.geojson', '**/*.glb', '**/*.bin'], server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const load = (p) => vite.ssrLoadModule(p);
const { CITIES, QUALITY } = await load('/src/config.ts');
const { City } = await load('/src/world/city.ts');
const { parseCity, pointInArea } = await load('/src/world/osmLoader.ts');
const { groundAt, parseTerrain } = await load('/src/world/terrain.ts');
const { TIMES } = await load('/src/engine/sky.ts');
const { BrokenTrees } = await load('/src/world/timber.ts');
const { LAMP_HEAD } = await load('/src/world/propModels.ts');
const { levelHeight, packProbes, PROBE_VALUES } = await load('/src/engine/lightProbes.ts');

/** Every surface that light can bounce off, as triangles with a colour. */
function gather(city, config) {
  const tri = [], color = [], solid = [];
  const face = (p, c, share_ = 1) => {
    tri.push(...p);
    color.push(...c);
    solid.push(share_);
  };
  const { map } = city;
  city.group.updateMatrixWorld(true);
  const built = [];
  city.group.traverse((o) => {
    if (o.isMesh && !o.isInstancedMesh && !insideOf(o, city.ground) && o.geometry.getAttribute('color')) built.push(o);
  });
  for (const m of built) {
    const { position: p, color: c, aFac: f } = m.geometry.attributes;
    const idx = m.geometry.index?.array ?? Array.from({ length: p.count }, (_, i) => i);
    for (let i = 0; i < idx.length; i += 3) {
      const q = [];
      for (let k = 0; k < 3; k++) q.push(p.getX(idx[i + k]), p.getY(idx[i + k]), p.getZ(idx[i + k]));
      // Walls are part glass, frames and grime, so they give back about half of what their paint would.
      const k = f && f.getX(idx[i]) < 99 ? 0.55 : 0.8;
      face(q, [c.getX(idx[i]) * k, c.getY(idx[i]) * k, c.getZ(idx[i]) * k]);
    }
  }
  const { grid, far } = map.terrain;
  const GROUND = [-1, -1, -1];
  for (const [g, step, skip] of [[grid, Math.max(grid.step, 8), 0], [far, far.step, map.half]])
    for (let x = -g.half; x < g.half - 0.01; x += step) for (let z = -g.half; z < g.half - 0.01; z += step) {
      if (skip && Math.max(Math.abs(x + step / 2), Math.abs(z + step / 2)) < skip) continue;
      const v = (a, b) => [x + a * step, g.at(x + a * step, z + b * step), z + b * step];
      face([...v(0, 0), ...v(1, 1), ...v(1, 0)], GROUND);
      face([...v(0, 0), ...v(0, 1), ...v(1, 1)], GROUND);
    }
  // Crowns as eight-sided lanterns that let part of the light through.
  let trees = 0;
  for (const f of city.fields) {
    if (!f.mesh.material.alphaTest) continue;
    const { crown } = new BrokenTrees(f.mesh.geometry, f.mesh.material);
    for (const it of f.items) {
      trees++;
      const c = [it.x, it.y + crown.y * it.sy, it.z], r = crown.r * it.sx * 0.8, h = crown.h * it.sy;
      for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1])
        face([c[0] + sx * r, c[1], c[2], c[0], c[1] + sy * h, c[2], c[0], c[1], c[2] + sz * r], [0.06, 0.1, 0.03], config.tree === 'palm' ? 0.25 : 0.45);
    }
  }
  console.log(`  ${built.length} meshes, ${trees} trees, ${solid.length} triangles`);
  const flat = new Float32Array(tri);
  const { box, link, order } = buildTree(flat);
  // Lie in the order of the tree, so that neighbours are read together.
  const [t, c, s] = [shared(Float32Array, flat.length), shared(Float32Array, color.length), shared(Float32Array, solid.length)];
  order.forEach((from, to) => {
    for (let k = 0; k < 9; k++) t[to * 9 + k] = flat[from * 9 + k];
    for (let k = 0; k < 3; k++) c[to * 3 + k] = color[from * 3 + k];
    s[to] = solid[from];
  });
  return { box, link, tri: t, color: c, solid: s };
}
const insideOf = (o, group) => {
  for (let p = o; p; p = p.parent) if (p === group) return true;
  return false;
};

/** Which kind of ground lies where, drawn from the game's own surfaces in the order they are stacked. */
function paint(city) {
  const { map, ground } = city;
  const n = Math.round((2 * map.half) / SPOT);
  const layer = shared(Uint8Array, n * n).fill(5);
  const cell = (v) => ((v + map.half) / SPOT) - 0.5;
  const fill = (ax, az, bx, bz, cx, cz, id) => {
    const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(d) < 1e-9) return;
    for (let j = Math.max(0, Math.ceil(Math.min(az, bz, cz))); j <= Math.min(n - 1, Math.max(az, bz, cz)); j++)
      for (let i = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); i <= Math.min(n - 1, Math.max(ax, bx, cx)); i++) {
        const u = ((i - ax) * (cz - az) - (cx - ax) * (j - az)) / d, v = ((bx - ax) * (j - az) - (i - ax) * (bz - az)) / d;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) layer[j * n + i] = id;
      }
  };
  const ranks = new Map();
  for (const m of ground.children) {
    const rank = Math.floor(m.geometry.getAttribute('aG').getX(m.geometry.index.array[0]) / 8);
    ranks.set(rank, [...(ranks.get(rank) ?? []), m]);
  }
  const water = () => {
    for (const w of map.water) {
      const r = w.rings[0];
      let [x0, x1, z0, z1] = [n, 0, n, 0];
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, cell(r[i])); x1 = Math.max(x1, cell(r[i])); z0 = Math.min(z0, cell(r[i + 1])); z1 = Math.max(z1, cell(r[i + 1]));
      }
      for (let j = Math.max(0, Math.ceil(z0)); j <= Math.min(n - 1, z1); j++) for (let i = Math.max(0, Math.ceil(x0)); i <= Math.min(n - 1, x1); i++)
        if (pointInArea((i + 0.5) * SPOT - map.half, (j + 0.5) * SPOT - map.half, w)) layer[j * n + i] = WATER;
    }
  };
  let wet = false;
  for (const rank of [...ranks.keys()].sort((a, b) => a - b)) {
    if (rank > 3 && !wet) {
      water();
      wet = true;
    }
    for (const m of ranks.get(rank)) {
      const p = m.geometry.getAttribute('position').array, g = m.geometry.getAttribute('aG').array, idx = m.geometry.index.array;
      for (let i = 0; i < idx.length; i += 3) {
        const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
        fill(cell(p[a * 3]), cell(p[a * 3 + 2]), cell(p[b * 3]), cell(p[b * 3 + 2]), cell(p[c * 3]), cell(p[c * 3 + 2]), g[a * 4] % 8);
      }
    }
  }
  if (!wet) water();
  return { layer, layerSize: n };
}

const wanted = process.argv.slice(2);
for (const config of CITIES) {
  if (wanted.length && !wanted.includes(config.id)) continue;
  const began = performance.now();
  console.log(config.id);
  const read = (ext) => JSON.parse(readFileSync(new URL(`../../src/world/cities/${config.id}.${ext}`, import.meta.url), 'utf8'));
  const map = parseCity(read('geojson'), parseTerrain(read('terrain.json')));
  const city = new City(map, config, { ...QUALITY.low, propScale: 1, facade: 8, lampMap: 8 }, { uniforms: {} });
  const scene = gather(city, config);
  const { half } = map;
  const reach = LAMP_HEAD[config.american ? 'american' : 'european'].reach;
  const lamps = share(city.lamps.items.flatMap((l) => [l.x + Math.cos(l.yaw) * reach, l.y, l.z - Math.sin(l.yaw) * reach]));
  const world = { scene, half, lamps, rays: RAYS, suns: [TIMES.day, TIMES.golden].map((t) => t.sunDir.toArray()), layerColor: share(LAYER_COLOR), ...paint(city) };

  // Every place a probe could stand, moved out of the wall where that takes only a step.
  const n = Math.round((2 * half) / CELL), cell = (2 * half) / n;
  const steps = [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3], [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]];
  const spots = shared(Float32Array, n * n * LEVELS * steps.length * 3);
  let o = 0;
  for (let l = 0; l < LEVELS; l++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (const [a, b] of steps) {
    const x = -half + (i + 0.5 + a) * cell, z = -half + (j + 0.5 + b) * cell;
    spots.set([x, groundAt(x, z) + Math.max(0.8, levelHeight(l)), z], o);
    o += 3;
  }
  const inside = shared(Uint8Array, spots.length / 3);
  await inParallel({ ...world, probes: spots, out: inside, check: true });

  // Close along the roads, and one column in four everywhere else.
  const away = new Float32Array(n * n).map((_, k) => Math.min(150, map.graph.clearance(-half + ((k % n) + 0.5) * cell, -half + (Math.floor(k / n) + 0.5) * cell, 150)));
  const places = [];
  for (let k = 0; k < n * n * LEVELS; k++) {
    const step = steps.findIndex((_, s) => !inside[k * steps.length + s]);
    if (step < 0) continue;
    const l = Math.floor(k / (n * n)), c = k % (n * n);
    const every = (m) => (c % n) % m === 0 && Math.floor(c / n) % m === 0;
    places.push({ k, at: (k * steps.length + step) * 3, rank: every(4) ? away[c] * 0.05 : Math.max(0, away[c] - 6) + (every(SPREAD[l]) ? RANK[l] : 200) });
  }
  if (places.length < PROBES) throw new Error(`Only ${places.length} places for ${PROBES} probes`);
  const chosen = places.sort((a, b) => a.rank - b.rank || a.k - b.k).slice(0, PROBES);
  const last = chosen[PROBES - 1].rank;
  chosen.sort((a, b) => a.k - b.k);
  const probes = share(chosen.flatMap((p) => [...spots.subarray(p.at, p.at + 3)]));
  const there = new Uint8Array(Math.ceil((n * n * LEVELS) / 8));
  for (const { k } of chosen) there[k >> 3] |= 1 << (k & 7);
  const out = shared(Float32Array, PROBES * PROBE_VALUES);
  await inParallel({ ...world, probes, out });
  if (out.some((v) => !Number.isFinite(v))) throw new Error('A probe has no valid light');

  const file = gzipSync(packProbes({ half, n, levels: LEVELS, there }, new Float32Array(out)), { level: 9 });
  writeFileSync(new URL(`../../src/world/cities/${config.id}.light.bin`, import.meta.url), file);
  const byLevel = Array.from({ length: LEVELS }, (_, l) => chosen.filter((p) => Math.floor(p.k / (n * n)) === l).length);
  const mean = (k) => (out.reduce((s, v, i) => (i % PROBE_VALUES === k ? s + v : s), 0) / PROBES).toFixed(3);
  console.log(`  ${PROBES} probes (${byLevel.join(', ')} by level, of ${places.length} places, last rank ${last.toFixed(0)}), ${RAYS} rays each, ${(file.length / 1024).toFixed(0)} KB, ${((performance.now() - began) / 1000).toFixed(0)} s`);
  console.log(`  mean sky ${mean(0)}, day ${mean(4)} ${mean(5)} ${mean(6)}, evening ${mean(10)} ${mean(11)} ${mean(12)}, lamps ${mean(16)}`);
}
await vite.close();
