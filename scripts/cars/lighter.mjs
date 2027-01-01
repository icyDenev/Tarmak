/**
 * Add lighter versions of a player's car to its file, for the Medium and Low settings.
 *   npm i --no-save @gltf-transform/core @gltf-transform/extensions meshoptimizer
 *   node scripts/cars/lighter.mjs car.glb [...]
 * A lighter version is only another list of triangles over the same corners, as the meshes car-medium, car-low, wheel-low and
 * so on. So a file grows little, and a car can change its version while it is dented.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

/** Triangles of each mesh. Four wheels and brakes included, the car comes to about 54 000 and 30 000. */
const LEVELS = { medium: { car: 42000, glass: 2200, wheel: 2200, caliper: 220 }, low: { car: 23500, glass: 1300, wheel: 1150, caliper: 120 } };
/** How far a surface may move, as a share of the size of its mesh. */
const MOST = { medium: 0.01, low: 0.03 };

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

for (const file of process.argv.slice(2)) {
  const doc = await io.read(file), root = doc.getRoot(), scene = root.listScenes()[0];
  for (const n of root.listNodes()) if (/-(medium|low)$/.test(n.getName())) {
    const mesh = n.getMesh();
    for (const p of mesh.listPrimitives()) (p.getIndices().dispose(), p.dispose());
    mesh.dispose();
    n.dispose();
  }
  const line = [file.split('/').pop()];
  for (const [level, sizes] of Object.entries(LEVELS)) for (const [name, target] of Object.entries(sizes)) {
    const node = root.listNodes().find((n) => n.getName() === name), from = node.getMesh().listPrimitives()[0];
    const [P, N, I] = ['POSITION', 'NORMAL', '_INFO'].map((k) => from.getAttribute(k)), index = new Uint32Array(from.getIndices().getArray());
    const all = P.getCount(), pos = new Float32Array(all * 3), extra = new Float32Array(all * 6);
    for (let i = 0; i < all; i++) {
      pos.set(P.getElement(i, []), i * 3);
      // Panels, surfaces and zones weigh so much that their borders stay where they are.
      extra.set([...N.getElement(i, []), ...I.getElement(i, []).slice(0, 3)], i * 6);
    }
    const [least] = target * 3 < index.length ? MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, extra, 6, [0.3, 0.3, 0.3, 1, 1, 1], null, target * 3, MOST[level], ['Prune']) : [index];
    // Borders of panels can't be thinned out further without opening gaps, unless corners may leave their seams.
    const [list] = least.length > target * 3.1 ? MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, extra, 6, [0.3, 0.3, 0.3, 1, 1, 1], null, target * 3, MOST[level], ['Prune', 'Permissive']) : [least];
    const prim = from.clone().setIndices(from.getIndices().clone().setArray(all > 65535 ? list : new Uint16Array(list)));
    scene.addChild(doc.createNode(`${name}-${level}`).setMesh(doc.createMesh(`${name}-${level}`).addPrimitive(prim)).setScale(node.getScale()).setTranslation(node.getTranslation()).setRotation(node.getRotation()));
    line.push(`${name}-${level} ${list.length / 3}${least === list || list === index ? '' : '*'}`);
  }
  await io.write(file, doc);
  console.log(line.join(', '));
}
