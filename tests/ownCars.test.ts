import * as THREE from 'three';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { describe, expect, it } from 'vitest';
import { build, guess, tipped, type Built } from '../src/own/build';
import { ImportError, openFiles } from '../src/own/open';
import { toModel } from '../src/own/ownCars';
import { reduce, type OwnMaterial, type RawMesh } from '../src/own/stock';
import { CarDamage } from '../src/vehicles/damage';
import { PARTS, SURF, ZONES } from '../src/vehicles/surfaces';

const material = (name: string, color: OwnMaterial['color'], more: Partial<OwnMaterial> = {}): OwnMaterial => ({ name, color, opacity: 1, rough: 0.5, metal: 0, glow: false, clear: false, cutout: false, layer: -1, ...more });
const MATERIALS = [material('Red', [0.7, 0.05, 0.03]), material('Black', [0.02, 0.02, 0.02]), material('Glass', [0.1, 0.2, 0.3], { clear: true, opacity: 0.3 }), material('Headlights', [1, 1, 0.7])];

/** A simple car, 4.2 m long with its nose along +z, moved and sized by `at`. */
function toyCar(at = new THREE.Matrix4(), detail = 14): RawMesh[] {
  const mesh = (g: THREE.BufferGeometry, m: number, x: number, y: number, z: number): RawMesh => {
    g.translate(x, y, z).applyMatrix4(at);
    return { name: '', material: m, pos: new Float32Array(g.getAttribute('position').array), nor: new Float32Array(g.getAttribute('normal').array), uv: null, col: null, index: new Uint32Array(g.index!.array) };
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d, 6, 4, 12);
  const out = [mesh(box(1.7, 0.6, 4.2), 0, 0, 0.65, 0), mesh(box(1.5, 0.45, 2.1), 2, 0, 1.15, -0.3), mesh(box(1.5, 0.06, 2), 0, 0, 1.4, -0.3)];
  for (const x of [-0.6, 0.6]) out.push(mesh(box(0.3, 0.16, 0.06), 3, x, 0.7, 2.1));
  for (const x of [-0.8, 0.8]) for (const z of [-1.3, 1.3]) out.push(mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.22, detail, 3).rotateZ(Math.PI / 2), 1, x, 0.33, z));
  return out;
}
const used = (b: Built, k: number) => new Set(Array.from({ length: b.body.aInfo.length / 4 }, (_, i) => b.body.aInfo[i * 4 + k]));
const copy = () => MATERIALS.map((m) => ({ ...m }));

describe("a player's own car", () => {
  it.each([
    ['metres, nose forward', new THREE.Matrix4()],
    ['centimetres, nose backward', new THREE.Matrix4().makeRotationY(Math.PI).scale(new THREE.Vector3(100, 100, 100))],
    ['sideways', new THREE.Matrix4().makeRotationY(Math.PI / 2)],
    ['z up', new THREE.Matrix4().makeRotationX(Math.PI / 2)],
    ['upside down', new THREE.Matrix4().makeRotationZ(Math.PI)],
    ['tiny', new THREE.Matrix4().makeScale(0.05, 0.05, 0.05)],
  ])('stands the right way round: %s', async (_, at) => {
    const s = await reduce(toyCar(at), copy());
    const b = build(s, guess(s));
    expect(b.found).toEqual({ wheels: true, lamps: true });
    expect(b.size.length).toBeCloseTo(4.23, 0);
    expect(b.size.wheelRadius).toBeCloseTo(0.33, 1);
    expect(b.size.wheelbase / b.size.length).toBeCloseTo(2.6 / 4.23, 1);
    expect(b.hubs.map(([x, , z]) => [Math.sign(x), Math.sign(z)])).toEqual([[1, 1], [-1, 1], [1, -1], [-1, -1]]);
    // The lamps are what tells front from back here.
    const lamp = b.body.aInfo.findIndex((v, i) => i % 4 === 2 && v === ZONES.indexOf('headL'));
    expect(b.body.position[((lamp - 2) / 4) * 3 + 2]).toBeGreaterThan(1.9);
    expect(b.body.position[((lamp - 2) / 4) * 3]).toBeGreaterThan(0);
    expect(b.paint).toEqual(MATERIALS[0].color);
  });

  it('gets panels and glass that the damage model can break', async () => {
    const s = await reduce(toyCar(), copy());
    const b = build(s, guess(s));
    const parts = used(b, 0);
    for (const p of ['hood', 'bumperF', 'bumperR', 'doorL', 'doorR', 'fenderFL', 'quarterR', 'hatch'] as const) expect(parts.has(PARTS.indexOf(p)), p).toBe(true);
    expect(used(b, 1)).toContain(SURF.paint);
    const model = toModel(b, new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1));
    const damage = new CarDamage(model, b.size.length / 2, b.size.width / 2, () => 0.5);
    for (let i = 0; i < 12; i++) {
      damage.crumple.press(0, 0.52, b.size.length / 2, 0, 0, -1, 0.05, 0.7);
      damage.crumple.settle(0, 0, -1);
      damage.assess(18, 1.5);
    }
    expect(damage.panels[PARTS.indexOf('bumperF')].state).toBe('gone');
    expect(damage.zones[ZONES.indexOf('windshield')]).toBeGreaterThan(0);
    for (const v of damage.crumple.d) expect(Number.isFinite(v)).toBe(true);
  });

  it('slims a detailed car down to the budget and still finds the wheels', async () => {
    const meshes = toyCar(undefined, 4000);
    expect(meshes.reduce((n, m) => n + m.index!.length / 3, 0)).toBeGreaterThan(100000);
    const s = await reduce(meshes, copy(), 5000);
    expect(s.index.length / 3).toBeLessThanOrEqual(5000);
    expect(build(s, guess(s)).found.wheels).toBe(true);
  });

  it('works without separate wheels', async () => {
    const s = await reduce(toyCar().slice(0, 3), copy());
    const b = build(s, guess(s));
    expect(b.found).toEqual({ wheels: false, lamps: false });
    expect(b.wheel.position).toHaveLength(0);
    const model = toModel(b, new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1));
    expect(model.hubs[0].z).toBeGreaterThan(1);
    expect(model.headlights[0].z).toBeGreaterThan(1.5);
  });

  it('comes back to where it was after being tipped all the way round', async () => {
    const s = await reduce(toyCar(), copy());
    let fit = guess(s);
    const first = fit.up;
    const ups = new Set<number>();
    for (let i = 0; i < 4; i++) {
      fit = tipped(s, fit);
      ups.add(fit.up);
    }
    expect(ups.size).toBe(4);
    expect(fit.up).toBe(first);
  });

  it('reads a ZIP with an OBJ in a folder, and says when textures are missing', async () => {
    const obj = 'mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl paint\nf 1 2 3\n';
    const pack = (mtl: string) => new File([zipSync({ 'car/a.obj': strToU8(obj), 'car/a.mtl': strToU8(mtl) }) as Uint8Array<ArrayBuffer>], 'My_car.zip');
    const plain = await openFiles([pack('newmtl paint\nKd 1 0 0\n')]);
    expect(plain.name).toBe('My car');
    expect(plain.missing).toBe(false);
    expect(plain.meshes).toHaveLength(1);
    expect(plain.materials[plain.meshes[0].material].color[1]).toBe(0);
    expect((await openFiles([pack('newmtl paint\nKd 1 1 1\nmap_Kd C:\\art\\skin.png\n')])).missing).toBe(true);
  });

  it.each([['note.txt', 'hello'], ['broken.zip', 'PK'], ['broken.glb', 'glTF']])('explains what is wrong with %s', async (name, text) => {
    await expect(openFiles([new File([text], name)])).rejects.toBeInstanceOf(ImportError);
  });
});
