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
const DARK = 12;
/** Finishes that look alike from across the street: mirror and rim as metal, carbon and dark paint as trim. */
const AS = { 15: 7, 16: 7, 19: 1, 11: 1 };
const METAL = 7, TRIM = 1;
const BODY = 2600, WHEEL = 220;

const [, , output, ...cars] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const out = new Document();
const buffer = out.createBuffer();
const scene = out.createScene();
const credits = [];
const hubs = {};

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
      surf.push(s === METAL && Math.abs(P[i * 3 + 2]) < ends ? TRIM : s);
    }
    for (const v of P) pos.push(v);
    for (const v of N) nor.push(v);
    for (let t = 0; t < T.length; t += 3) if (!SKIP.has(surf[T[t] + base])) idx.push(T[t] + base, T[t + 1] + base, T[t + 2] + base);
  }
  // The surface code rides along as a heavy attribute, which keeps lamps and windows in their places.
  const attr = new Float32Array(surf.length * 4);
  surf.forEach((s, i) => attr.set([nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2], s], i * 4));
  const [index, error] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(idx), new Float32Array(pos), 3, attr, 4, [0.25, 0.25, 0.25, 0.4], null, target * 3, 0.06, ['Prune', 'Permissive']);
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
  console.log(idx.length / 3, '->', T.length / 3, 'triangles, error', error.toFixed(4));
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
