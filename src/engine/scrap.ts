import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeRng } from '../util';
import { type LooseThings, RigidBody } from '../world/loose';
import { cyl, part } from '../world/propModels';
import { cityMaterial } from './cityMaterial';

export type ScrapKind = 'lamp' | 'taillamp' | 'trim' | 'metal' | 'brick' | 'masonry' | 'pane' | 'branch' | 'splinter';

/** Dent a box so that no two sides stay parallel. */
function rough(g: THREE.BufferGeometry, by: number, seed: number) {
  const p = g.getAttribute('position');
  const rng = makeRng(seed);
  const shift = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join();
    let s = shift.get(k);
    if (!s) shift.set(k, (s = [(rng() - 0.5) * by, (rng() - 0.5) * by, (rng() - 0.5) * by]));
    p.setXYZ(i, p.getX(i) + s[0], p.getY(i) + s[1], p.getZ(i) + s[2]);
  }
  const flat = g.index ? g.toNonIndexed() : g;
  flat.computeVertexNormals();
  return flat;
}

function branch() {
  const rng = makeRng(31);
  const parts = [part(new THREE.CylinderGeometry(0.012, 0.035, 1.5, 5).rotateZ(Math.PI / 2), '#5a4a3a')];
  const leaf = (x: number, y: number, z: number) => {
    const s = 0.045 + rng() * 0.035;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -s, s * 0.45, 0.01, 0, 0, 0, s, 0, 0, -s, 0, 0, s, -s * 0.45, 0.01, 0], 3));
    g.computeVertexNormals();
    g.rotateX((rng() - 0.5) * 2).rotateY(rng() * 6.3).translate(x, y, z);
    return part(g, ['#46642a', '#557533', '#3c5724'][Math.floor(rng() * 3)]);
  };
  for (let i = 0; i < 6; i++) {
    const x = -0.1 - i * 0.12, a = rng() * 6.3, len = 0.35 + rng() * 0.3;
    const dir = new THREE.Vector3(-0.7, Math.sin(a) * 0.5, Math.cos(a) * 0.6).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    parts.push(part(new THREE.CylinderGeometry(0.005, 0.012, len, 4).translate(0, len / 2, 0).applyQuaternion(q).translate(x, 0, 0), '#5a4a3a'));
    for (let k = 0; k < 13; k++) {
      const t = len * (0.3 + rng() * 0.8);
      parts.push(leaf(x + dir.x * t + (rng() - 0.5) * 0.12, dir.y * t + (rng() - 0.5) * 0.12, dir.z * t + (rng() - 0.5) * 0.12));
    }
  }
  return mergeGeometries(parts);
}

/** Geometry, how many are kept, mass in kg, air drag and friction. */
const KINDS: Record<ScrapKind, { make: () => THREE.BufferGeometry; keep: number; mass: number; air: number; grip: number; bounce: number }> = {
  // A headlight unit: black housing, bright reflector, clear lens and a stub of its loom.
  lamp: {
    make: () => mergeGeometries([part(rough(new THREE.BoxGeometry(0.34, 0.15, 0.2), 0.03, 3), '#0f1012'), part(new THREE.BoxGeometry(0.31, 0.12, 0.02).translate(0, 0, 0.1), '#c7d2d8', 0, 1), part(new THREE.SphereGeometry(0.045, 8, 6).translate(-0.06, 0, 0.11), '#e8f1f5', 0, 1), part(new THREE.SphereGeometry(0.045, 8, 6).translate(0.07, 0, 0.11), '#e8f1f5', 0, 1), part(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 4).rotateX(1.2).translate(0.05, 0, -0.18), '#141414')]),
    keep: 8, mass: 2.6, air: 0.02, grip: 0.45, bounce: 0.35,
  },
  taillamp: { make: () => mergeGeometries([part(rough(new THREE.BoxGeometry(0.3, 0.12, 0.1), 0.03, 4), '#101010'), part(new THREE.BoxGeometry(0.28, 0.1, 0.02).translate(0, 0, 0.055), '#7d0d0d', 0, 0.6)]), keep: 8, mass: 1.2, air: 0.03, grip: 0.45, bounce: 0.35 },
  trim: { make: () => part(rough(new THREE.BoxGeometry(0.5, 0.05, 0.16, 4, 1, 1), 0.06, 5), '#141518'), keep: 26, mass: 0.5, air: 0.09, grip: 0.4, bounce: 0.3 },
  metal: { make: () => mergeGeometries([part(rough(new THREE.BoxGeometry(0.24, 0.05, 0.1, 2, 1, 1), 0.05, 6), '#6d7175', 0, 1), part(new THREE.CylinderGeometry(0.018, 0.018, 0.2, 6).rotateX(1.4).translate(0.06, 0.02, 0.06), '#4a4d50', 0, 1)]), keep: 16, mass: 1.6, air: 0.01, grip: 0.4, bounce: 0.35 },
  brick: { make: () => part(rough(new THREE.BoxGeometry(0.25, 0.075, 0.12), 0.02, 7), '#8a4632'), keep: 44, mass: 3.4, air: 0.004, grip: 0.75, bounce: 0.12 },
  // A few courses of brick that still hold together, with plaster on one face.
  masonry: {
    make: () => mergeGeometries([...[0, 1, 2].flatMap((r) => [-1, 0, 1].filter((c) => (r + c) % 3 !== 2).map((c) => part(rough(new THREE.BoxGeometry(0.24, 0.07, 0.13), 0.014, 10 + r * 3 + c).translate(c * 0.25 + (r % 2) * 0.12, (r - 1) * 0.08, 0), r % 2 ? '#8d4a35' : '#7b3f2e'))), part(rough(new THREE.BoxGeometry(0.66, 0.22, 0.12), 0.03, 21), '#8b857a'), part(rough(new THREE.BoxGeometry(0.62, 0.2, 0.025), 0.02, 22).translate(0, 0, 0.075), '#cfc6b4')]),
    keep: 14, mass: 28, air: 0.002, grip: 0.8, bounce: 0.05,
  },
  pane: { make: () => part(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-0.2, 0, -0.16, 0.05, 0, 0.24, 0.22, 0, -0.1], 3)).setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)), '#9fb8b6', 0, 0.9), keep: 26, mass: 0.9, air: 0.06, grip: 0.35, bounce: 0.2 },
  branch: { make: branch, keep: 18, mass: 2.2, air: 0.14, grip: 0.7, bounce: 0.1 },
  splinter: { make: () => part(rough(cyl(0.022, 0.004, 0.42, 0, -0.21, 0, 4), 0.012, 9), '#cfae78'), keep: 24, mass: 0.25, air: 0.06, grip: 0.6, bounce: 0.25 },
};

interface Store {
  mesh: THREE.InstancedMesh;
  half: THREE.Vector3;
  bodies: (RigidBody | null)[];
  scale: Float32Array;
  settled: Uint8Array;
  head: number;
}

/** Pieces of cars, walls and trees that lie about after a crash. They keep their weight and can be hit again. */
export class Scrap {
  readonly group = new THREE.Group();
  private stores = new Map<ScrapKind, Store>();
  private material = cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), {
    key: 'scrap',
    vertexPars: 'attribute vec2 aGlow; varying float vMetal;',
    vertexMain: 'vMetal = aGlow.y;',
    fragmentPars: 'varying float vMetal;',
    roughness: 'roughnessFactor = mix(roughnessFactor, 0.22, vMetal) * (1.0 - 0.35 * uWet);',
    metalness: 'metalnessFactor = vMetal * 0.7;',
  });
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();

  constructor(private loose: LooseThings) {}

  private store(kind: ScrapKind): Store {
    let s = this.stores.get(kind);
    if (s) return s;
    const { make, keep } = KINDS[kind];
    const g = make();
    g.computeBoundingBox();
    const mesh = new THREE.InstancedMesh(g, this.material, keep);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(keep * 3).fill(1), 3);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    this.group.add(mesh);
    s = { mesh, half: g.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5), bodies: Array(keep).fill(null), scale: new Float32Array(keep), settled: new Uint8Array(keep), head: 0 };
    this.stores.set(kind, s);
    return s;
  }

  /** Throw one piece. The velocity gets a random share on top. */
  add(kind: ScrapKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, size = 1, color?: THREE.Color) {
    const s = this.store(kind);
    const k = KINDS[kind];
    const i = s.head;
    s.head = (s.head + 1) % s.bodies.length;
    const old = s.bodies[i];
    if (old) this.loose.remove(old);
    const r = () => Math.random() - 0.5;
    const b = new RigidBody(new THREE.Vector3(x, y, z), s.half.clone().multiplyScalar(size).max(THIN), new THREE.Vector3(vx, vy, vz), k.mass * size ** 3, undefined, k.air, k.grip, k.bounce);
    b.q.set(r(), r(), r(), r() + 0.01).normalize();
    b.w.set(r() * 16, r() * 16, r() * 16);
    s.bodies[i] = this.loose.add(b);
    s.scale[i] = size;
    s.settled[i] = 0;
    s.mesh.count = Math.max(s.mesh.count, i + 1);
    s.mesh.setColorAt(i, color ?? WHITE);
    s.mesh.instanceColor!.needsUpdate = true;
  }

  /** Scatter several pieces from around a point. */
  spray(kind: ScrapKind, count: number, x: number, y: number, z: number, vx: number, vz: number, spread: number, up = 1.5, lo = 0.6, hi = 1.2, color?: THREE.Color) {
    const r = () => Math.random() - 0.5;
    for (let n = 0; n < count; n++) {
      const f = 0.4 + Math.random() * 0.7;
      this.add(kind, x + r() * 0.7, y + r() * 0.4, z + r() * 0.7, vx * f + r() * spread, Math.random() * up, vz * f + r() * spread, lo + Math.random() * (hi - lo), color);
    }
  }

  update() {
    for (const s of this.stores.values()) {
      let moved = false;
      for (let i = 0; i < s.mesh.count; i++) {
        const b = s.bodies[i];
        if (!b || (b.asleep && s.settled[i])) continue;
        s.settled[i] = b.asleep ? 1 : 0;
        s.mesh.setMatrixAt(i, this.m.compose(b.pos, b.q, this.s.setScalar(s.scale[i])));
        moved = true;
      }
      if (moved) s.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const s of this.stores.values()) {
      s.mesh.geometry.dispose();
      s.mesh.dispose();
    }
    this.material.dispose();
    this.group.removeFromParent();
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const THIN = new THREE.Vector3(0.012, 0.012, 0.012);
