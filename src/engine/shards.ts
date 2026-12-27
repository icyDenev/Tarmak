import * as THREE from 'three';
import { floorAt } from '../world/floor';
import { cityMaterial } from './cityMaterial';

const COUNT = 220;
export type ShardKind = 'glass' | 'red' | 'plastic' | 'rubble' | 'leaf' | 'paint';
const LOOK: Record<Exclude<ShardKind, 'paint'>, [string, number, number]> = { glass: ['#6f8a88', 0.006, 0.022], red: ['#7a0c0c', 0.01, 0.035], plastic: ['#0d0e10', 0.02, 0.09], rubble: ['#8b857c', 0.02, 0.13], leaf: ['#4d6b2c', 0.03, 0.08] };

/** Crumbs of glass, lamp lenses and trim that scatter over the road and stay there for a while. */
export class Shards {
  readonly mesh: THREE.InstancedMesh;
  private pos = new Float32Array(COUNT * 3);
  private vel = new Float32Array(COUNT * 3);
  private rot = new Float32Array(COUNT * 4); // angles x, y and their rates
  private size = new Float32Array(COUNT * 2);
  private life = new Float32Array(COUNT);
  private head = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor() {
    // A bent splinter: two triangles that never lie quite flat.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -0.6, 1, 0.15, -0.4, 0.1, 0, 1, -1, 0, -0.6, 0.1, 0, 1, -0.8, 0.3, 0.7], 3));
    g.computeVertexNormals();
    this.mesh = new THREE.InstancedMesh(g, cityMaterial(new THREE.MeshStandardMaterial({ roughness: 0.18, metalness: 0.1, side: THREE.DoubleSide, envMapIntensity: 2 }), { key: 'shard' }), COUNT);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < COUNT; i++) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
  }

  burst(x: number, y: number, z: number, vx: number, vz: number, count: number, kind: ShardKind, paint?: THREE.Color) {
    const [hex, lo, hi] = kind === 'paint' ? ['#ffffff', 0.01, 0.04] as const : LOOK[kind];
    for (let n = 0; n < count; n++) {
      const i = this.head;
      this.head = (this.head + 1) % COUNT;
      const r = () => Math.random() - 0.5;
      this.pos.set([x + r() * 0.8, y + r() * 0.3, z + r() * 0.8], i * 3);
      this.vel.set([vx * (0.5 + Math.random() * 0.5) + r() * 5, 0.8 + Math.random() * 3, vz * (0.5 + Math.random() * 0.5) + r() * 5], i * 3);
      this.rot.set([Math.random() * 6, Math.random() * 6, r() * 30, r() * 20], i * 4);
      const size = lo + Math.random() ** 2 * (hi - lo);
      this.size.set([size, size * (0.5 + Math.random())], i * 2);
      this.life[i] = 25 + Math.random() * 10;
      this.mesh.setColorAt(i, kind === 'paint' && paint ? this.c.copy(paint) : this.c.set(hex));
    }
    this.mesh.instanceColor!.needsUpdate = true;
    this.mesh.visible = true;
  }

  update(dt: number) {
    if (!this.mesh.visible) return;
    let alive = false;
    let moved = false;
    for (let i = 0; i < COUNT; i++) {
      if (this.life[i] <= 0) continue;
      alive = true;
      const k = i * 3, a = i * 4;
      this.life[i] -= dt;
      const resting = this.vel[k] === 0 && this.vel[k + 1] === 0 && this.vel[k + 2] === 0;
      if (resting && this.life[i] > 0) continue;
      moved = true;
      this.vel[k + 1] -= 9.81 * dt;
      for (let j = 0; j < 3; j++) this.pos[k + j] += this.vel[k + j] * dt;
      this.rot[a] += this.rot[a + 2] * dt;
      this.rot[a + 1] += this.rot[a + 3] * dt;
      const floor = floorAt(this.pos[k], this.pos[k + 2]) + 0.012;
      if (this.pos[k + 1] < floor) {
        this.pos[k + 1] = floor;
        if (Math.abs(this.vel[k + 1]) < 0.8) this.vel.fill(0, k, k + 3);
        else {
          this.vel[k + 1] *= -0.3;
          this.vel[k] *= 0.55;
          this.vel[k + 2] *= 0.55;
        }
        this.rot[a] = Math.round(this.rot[a] / Math.PI) * Math.PI + (Math.random() - 0.5) * 0.4;
        this.rot[a + 2] *= 0.4;
      }
      const s = this.life[i] > 0 ? 1 : 0;
      this.m.compose(this.p.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]), this.q.setFromEuler(this.e.set(this.rot[a], this.rot[a + 1], 0)), this.s.set(this.size[i * 2] * s, this.size[i * 2] * s, this.size[i * 2 + 1] * s));
      this.mesh.setMatrixAt(i, this.m);
    }
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = alive;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
