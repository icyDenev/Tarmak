import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { type View } from '../src/engine/cull';
import { InstanceField, type Placement } from '../src/engine/instancing';
import { simpleTree, treeGeometry } from '../src/world/propModels';

const tree = (x: number, z = 0): Placement => ({ x, y: 0, z, yaw: x, sx: 1.2, sy: 0.9, state: 1, color: new THREE.Color('#fff') });
/** A camera that sees everything, with nothing throwing shadows. */
const everything = (x: number, version: number) => ({ version, lastCascade: () => -1, sees: () => 1, away: (px: number, pz: number) => Math.hypot(px - x, pz) }) as unknown as View;
const field = (items: Placement[], full: number, cap = 5000) => {
  const f = new InstanceField([{ geometry: new THREE.BoxGeometry(), from: 0, cap: full }, { geometry: new THREE.BoxGeometry(), from: 100, cap }], new THREE.MeshBasicMaterial(), items, 400);
  for (const m of f.meshes) m.geometry.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count), 1));
  return f;
};
const spots = (m: THREE.InstancedMesh) => new Set(Array.from({ length: m.count }, (_, i) => m.instanceMatrix.array[i * 16 + 12]));

describe('trees far away', () => {
  it('are drawn in one shape or the other at every distance, and in both while they change', () => {
    const items = Array.from({ length: 380 }, (_, i) => tree(i + 1));
    const f = field(items, 400);
    f.update(0, 0);
    f.cull(everything(0, 1));
    const near = spots(f.mesh), far = spots(f.far!);
    for (const { x } of items) {
      expect(near.has(x) || far.has(x)).toBe(true);
      if (x > 85 && x < 100) expect(near.has(x) && far.has(x)).toBe(true);
      if (x > 110) expect(near.has(x)).toBe(false);
      if (x < 75) expect(far.has(x)).toBe(false);
    }
  });
  it('take over earlier where there are more trees than the full shape has room for', () => {
    const items = Array.from({ length: 3000 }, (_, i) => tree(((i % 60) + 1) * 2, Math.floor(i / 60) * 2 - 50));
    const f = field(items, 300);
    f.update(0, 0);
    f.cull(everything(0, 1));
    const swap = f.mesh.geometry.getAttribute('iReach').getX(0);
    expect(swap).toBeLessThan(100);
    expect(f.mesh.count).toBeLessThanOrEqual(300);
    const placed = new Set(Array.from({ length: f.mesh.count }, (_, i) => `${f.mesh.instanceMatrix.array[i * 16 + 12]},${f.mesh.instanceMatrix.array[i * 16 + 14]}`));
    for (const t of items) if (Math.hypot(t.x, t.z) < swap) expect(placed.has(`${t.x},${t.z}`)).toBe(true);
  });
  it('do not jump when more of them come into reach', () => {
    const f = field([...Array.from({ length: 200 }, (_, i) => tree(i + 1)), ...Array.from({ length: 4000 }, (_, i) => tree(600 + (i % 80), Math.floor(i / 80) * 2 - 50))], 400, 1500);
    f.update(0, 0);
    let before = f.reach;
    for (let x = 0; x < 600; x += 0.5) {
      f.update(x, 0);
      expect(before - f.reach).toBeLessThan(25);
      before = f.reach;
    }
    expect(before).toBeLessThan(380);
  });
  it('stand exactly where a composed matrix would put them', () => {
    const it0 = { ...tree(3, 4), sz: 2, yaw: 0.7 };
    const f = field([it0], 4);
    f.update(0, 0);
    f.cull(everything(0, 1));
    const want = new THREE.Matrix4().compose(new THREE.Vector3(3, 0, 4), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7), new THREE.Vector3(1.2, 0.9, 2));
    want.elements.forEach((v, i) => expect(f.mesh.instanceMatrix.array[i]).toBeCloseTo(v, 5));
  });
  it.each(['street', 'boulevard', 'conifer', 'palm'] as const)('%s: keeps its outline with far fewer triangles', (kind) => {
    const full = treeGeometry(kind), simple = simpleTree(kind);
    expect(simple.getAttribute('position').count).toBeLessThan(full.getAttribute('position').count * 0.55);
    for (const g of [full, simple]) g.computeBoundingBox();
    const [a, b] = [full.boundingBox!, simple.boundingBox!];
    expect(Math.abs(a.max.y - b.max.y)).toBeLessThan(0.9);
    for (const k of ['x', 'z'] as const) expect(Math.abs((b.max[k] - b.min[k]) / (a.max[k] - a.min[k]) - 1)).toBeLessThan(0.25);
  });
});
