/**
 * Make the light versions that other drivers and the police use, from the output of convert_street.py.
 *   npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer
 *   node scripts/cars/traffic.mjs out.glb norda=norda.glb bulwark=bulwark.glb
 * Each car becomes two meshes, <id> and <id>-wheel, with the surface code in the first byte of _INFO.
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

// Codes from SURF in carlib.py. Nobody looks into a passing car, so its cabin and mechanics go.
const SKIP = new Set([12, 13, 14, 17, 18]);
const DARK = 12, GLASS = 2;
/** Codes from ZONES for the headlamps. Their clear covers go, because glass is opaque here and would hide the lamps. */
const LAMP = new Set([7, 8]);
/** Finishes that look alike from across the street: mirror and rim as metal, carbon and dark paint as trim. */
const AS = { 15: 7, 16: 7, 19: 1, 11: 1 };
const METAL = 7, TRIM = 1, PAINT = 0;
const BODY = 2600, WHEEL = 220;

const [, , output, ...cars] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const out = new Document();
const buffer = out.createBuffer();
const scene = out.createScene();
const credits = [];
const hubs = {};

/**
 * Triangles that can be seen from outside, taking windows as opaque. Linings just under the skin would otherwise
 * poke through it once both have been simplified. Compares each triangle with depth maps from all around the car.
 */
function outside(pos, idx) {
  const PIXEL = 0.006, SLACK = 0.004;
  const seen = new Uint8Array(idx.length / 3);
  const flat = new Float32Array(pos.length);
  const size = Float32Array.from(seen, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => pos.slice(idx[t * 3 + k] * 3, idx[t * 3 + k] * 3 + 3));
    const [u, v] = [b, c].map((q) => q.map((n, k) => n - a[k]));
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) || 1;
  });
  for (const pitch of [-0.1, 0.25, 0.7, 1.5]) for (let turn = 0; turn < (pitch > 1 ? 1 : 16); turn++) {
    const a = (turn / 16) * Math.PI * 2, [sa, ca, sp, cp] = [Math.sin(a), Math.cos(a), Math.sin(pitch), Math.cos(pitch)];
    const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) {
      const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
      const along = x * sa + z * ca;
      flat[i] = (x * ca - z * sa) / PIXEL;
      flat[i + 1] = (y * cp - along * sp) / PIXEL;
      flat[i + 2] = y * sp + along * cp; // towards the viewer
      for (const k of [0, 1]) { min[k] = Math.min(min[k], flat[i + k]); max[k] = Math.max(max[k], flat[i + k]); }
    }
    const w = Math.ceil(max[0] - min[0]) + 2, depth = new Float32Array(w * (Math.ceil(max[1] - min[1]) + 2)).fill(-Infinity);
    const visit = (t, f) => {
      const [A, B, C] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
      const [ax, ay, bx, by, cx, cy] = [flat[A] - min[0], flat[A + 1] - min[1], flat[B] - min[0], flat[B + 1] - min[1], flat[C] - min[0], flat[C + 1] - min[1]];
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (area < 1e-6) return; // facing away
      const at = (x, y) => {
        const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
        return [u, v, 1 - u - v];
      };
      const z = ([u, v, q]) => u * flat[A + 2] + v * flat[B + 2] + q * flat[C + 2];
      f(at, z, [ax, ay, bx, by, cx, cy], (area * PIXEL * PIXEL) / size[t / 3]);
    };
    for (let t = 0; t < idx.length; t += 3) visit(t, (at, z, [ax, ay, bx, by, cx, cy]) => {
      for (let y = Math.floor(Math.min(ay, by, cy)); y <= Math.max(ay, by, cy); y++) for (let x = Math.floor(Math.min(ax, bx, cx)); x <= Math.max(ax, bx, cx); x++) {
        const c = at(x + 0.5, y + 0.5);
        if (Math.min(...c) >= 0) depth[y * w + x] = Math.max(depth[y * w + x], z(c));
      }
    });
    for (let t = 0; t < idx.length; t += 3) if (!seen[t / 3]) visit(t, (at, z, [ax, ay, bx, by, cx, cy], facing) => {
      if (facing < 0.3) return; // seen edge-on: its depth says nothing, and another direction shows it better
      for (const [u, v] of [[1 / 3, 1 / 3], [0.8, 0.1], [0.1, 0.8], [0.1, 0.1]]) {
        const q = 1 - u - v, x = Math.floor(u * ax + v * bx + q * cx), y = Math.floor(u * ay + v * by + q * cy);
        if (z(at(x + 0.5, y + 0.5)) > depth[y * w + x] - SLACK) { seen[t / 3] = 1; return; }
      }
    });
  }
  return idx.filter((_, i) => seen[Math.floor(i / 3)]);
}

/** Join open edges of the painted flanks that nearly touch. Panels simplified on their own drift apart and leave dark gashes. */
function closeSeams(pos, nor, surf, idx) {
  const NEAR = 0.004;
  const flank = (i) => surf[i] === PAINT && Math.abs(nor[i * 3]) > 0.6;
  const ids = new Map(), point = [];
  for (let i = 0; i < pos.length; i += 3) {
    const k = [0, 1, 2].map((n) => Math.round(pos[i + n] * 1e4)).join();
    if (!ids.has(k)) ids.set(k, ids.size);
    point.push(ids.get(k));
  }
  const edges = new Map(), key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let t = 0; t < idx.length; t++) {
    if (!flank(idx[t])) continue;
    const k = key(point[idx[t]], point[idx[t % 3 === 2 ? t - 2 : t + 1]]);
    edges.set(k, (edges.get(k) ?? 0) + 1);
  }
  const open = new Set();
  for (const [k, n] of edges) if (n === 1) for (const v of k.split(',')) open.add(+v);
  const cells = new Map(), target = new Map();
  for (let i = 0; i < point.length; i++) {
    if (!flank(i) || !open.has(point[i])) continue;
    if (!target.has(point[i])) {
      const at = pos.slice(i * 3, i * 3 + 3), c = at.map((v) => Math.floor(v / NEAR));
      let best = null, d = NEAR;
      for (let n = 0; n < 27; n++) for (const q of cells.get([c[0] + (n % 3) - 1, c[1] + (Math.floor(n / 3) % 3) - 1, c[2] + Math.floor(n / 9) - 1].join()) ?? []) {
        const e = Math.hypot(q[0] - at[0], q[1] - at[1], q[2] - at[2]);
        if (e < d) [best, d] = [q, e];
      }
      if (!best) cells.set(c.join(), [...(cells.get(c.join()) ?? []), best = at]);
      target.set(point[i], best);
    }
    pos.splice(i * 3, 3, ...target.get(point[i]));
  }
}

/** `ends`: distance from the middle beyond which bright metal stays; slivers of it along the sides would smear over the doors. */
function simplify(prims, target, ends = 0) {
  const pos = [], nor = [], surf = [], idx = [];
  for (const p of prims) {
    const P = p.getAttribute('POSITION').getArray(), N = p.getAttribute('NORMAL').getArray(), I = p.getAttribute('_INFO').getArray(), T = p.getIndices().getArray();
    const base = surf.length;
    for (let i = 0; i < P.length / 3; i++) {
      let s = AS[I[i * 4 + 1]] ?? I[i * 4 + 1];
      // Dark parts on the flanks are door pillars and arch linings: without them you would see through the car.
      if (s === DARK && Math.abs(P[i * 3]) > 0.55 && Math.abs(N[i * 3]) > 0.4) s = TRIM;
      const lamp = LAMP.has(I[i * 4 + 2]);
      if (lamp && s === DARK) s = TRIM;
      if (lamp && s === GLASS) s = DARK;
      surf.push(s === METAL && Math.abs(P[i * 3 + 2]) < ends ? TRIM : s);
    }
    for (const v of P) pos.push(v);
    for (const v of N) nor.push(v);
    for (let t = 0; t < T.length; t += 3) if (!SKIP.has(surf[T[t] + base])) idx.push(T[t] + base, T[t + 1] + base, T[t + 2] + base);
  }
  const kept = outside(pos, idx);
  closeSeams(pos, nor, surf, kept);
  // The surface code rides along as a heavy attribute, which keeps lamps and windows in their places.
  const attr = new Float32Array(surf.length * 4);
  surf.forEach((s, i) => attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], s], i * 4));
  const [index, error] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(kept), new Float32Array(pos), 3, attr, 4, [0.25, 0.25, 0.25, 1], null, target * 3, 0.06, ['Prune', 'Permissive']);
  const used = new Map(), P = [], N = [], S = [], T = [];
  for (const v of index) {
    if (!used.has(v)) {
      used.set(v, S.length / 4);
      P.push(...pos.slice(v * 3, v * 3 + 3));
      N.push(...nor.slice(v * 3, v * 3 + 3));
      S.push(surf[v], 0, 0, 0);
    }
    T.push(used.get(v));
  }
  console.log(idx.length / 3, 'seen', kept.length / 3, '->', T.length / 3, 'triangles, error', error.toFixed(4));
  const acc = (type, array) => out.createAccessor().setBuffer(buffer).setType(type).setArray(array);
  return out.createPrimitive().setAttribute('POSITION', acc('VEC3', new Float32Array(P))).setAttribute('NORMAL', acc('VEC3', new Float32Array(N)))
    .setAttribute('_INFO', acc('VEC4', new Uint8Array(S))).setIndices(acc('SCALAR', new Uint16Array(T)));
}

for (const arg of cars) {
  const [id, file] = arg.split('=');
  const doc = await io.read(file);
  const prim = (name) => doc.getRoot().listMeshes().find((m) => m.getName() === name).listPrimitives()[0];
  credits.push(doc.getRoot().getAsset().copyright);
  hubs[id] = doc.getRoot().listScenes()[0].getExtras().hubs;
  for (const [name, p] of [[id, simplify([prim('car'), prim('glass')], BODY, 1.95)], [`${id}-wheel`, simplify([prim('wheel')], WHEEL)]]) scene.addChild(out.createNode(name).setMesh(out.createMesh(name).addPrimitive(p)));
}
scene.setExtras({ hubs });
out.getRoot().getAsset().copyright = credits.join(' | ');
await out.transform(meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 13, quantizeNormal: 8 }));
await io.write(output, out);
