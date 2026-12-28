import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

/** A material of a player's file, reduced to what the game can show. Colours are linear, 0..1. */
export interface OwnMaterial {
  name: string;
  color: [number, number, number];
  opacity: number;
  rough: number;
  metal: number;
  /** Shines by itself. */
  glow: boolean;
  /** Has a see-through finish, as glass does. */
  clear: boolean;
  /** Texels with low alpha are holes. */
  cutout: boolean;
  /** Layer of the picture that colours it, or -1. */
  layer: number;
}

/** One mesh of the file in the file's own space. */
export interface RawMesh {
  name: string;
  material: number;
  pos: Float32Array;
  nor: Float32Array | null;
  uv: Float32Array | null;
  /** Vertex colours as bytes, three for each vertex. */
  col: Uint8Array | null;
  index: Uint32Array | null;
}

/** The slimmed-down mesh of a player's car. This is what is kept on the device; `build` turns it into a game car. */
export interface Stock {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  col: Uint8Array;
  mat: Uint16Array;
  obj: Uint16Array;
  index: Uint32Array;
  objects: string[];
  materials: OwnMaterial[];
  /** Triangles in the file. */
  from: number;
}

/** Triangles of the whole car with its wheels: about what a built-in car has. */
export const BUDGET = 72000;

/** Numbers that grow as needed, without the cost of a plain array. */
class Grow<T extends Float32Array | Uint8Array | Uint16Array | Uint32Array> {
  n = 0;
  constructor(public a: T) {}
  room(k: number) {
    if (this.n + k <= this.a.length) return;
    const b = new (this.a.constructor as new (n: number) => T)(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a);
    this.a = b;
  }
  done() {
    return this.a.slice(0, this.n) as T;
  }
}

/** Weld every mesh into one and thin it out until a phone can draw it. Empties `meshes` as it goes, to save memory. */
export async function reduce(meshes: RawMesh[], materials: OwnMaterial[], budget = BUDGET): Promise<Stock> {
  await MeshoptSimplifier.ready;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (let i = 0; i < m.pos.length; i++) {
    const v = m.pos[i];
    if (v < lo[i % 3]) lo[i % 3] = v;
    if (v > hi[i % 3]) hi[i % 3] = v;
  }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!(size > 0) || !Number.isFinite(size)) throw new Error('empty');

  const colored = trueColours(meshes, materials);
  const objects: string[] = [];
  const pos = new Grow(new Float32Array(3e5)), nor = new Grow(new Float32Array(3e5)), uv = new Grow(new Float32Array(2e5)), col = new Grow(new Uint8Array(3e5));
  const mat = new Grow(new Uint16Array(1e5)), obj = new Grow(new Uint16Array(1e5)), index = new Grow(new Uint32Array(6e5));
  const fine = 40000 / size;
  let table = new Int32Array(1 << 18).fill(-1);
  const hashOf = (x: number, y: number, z: number) => {
    const h = Math.imul(Math.round(x * fine), 73856093) ^ Math.imul(Math.round(y * fine), 19349663) ^ Math.imul(Math.round(z * fine), 83492791);
    return (h ^ (h >>> 15)) >>> 0;
  };
  const near = (a: number, b: number, scale: number) => Math.round(a * scale) === Math.round(b * scale);
  let c = [255, 255, 255];
  while (meshes.length) {
    const m = meshes.pop()!;
    // Blob shadows and helpers that cannot be seen.
    if (materials[m.material].opacity < 0.02) continue;
    if (!colored[m.material]) m.col = null;
    c = [255, 255, 255];
    const count = m.pos.length / 3;
    const o = Math.min(65535, objects.push(m.name) - 1);
    const textured = materials[m.material].layer >= 0 && m.uv;
    const normals = m.nor ?? flatNormals(m);
    const map = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2];
      let nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const u = textured ? m.uv![i * 2] : 0, v = textured ? m.uv![i * 2 + 1] : 0;
      if (m.col) for (let k = 0; k < 3; k++) c[k] = m.col[i * 3 + k];
      let h = hashOf(x, y, z) & (table.length - 1);
      let found = -1;
      for (; table[h] >= 0; h = (h + 1) & (table.length - 1)) {
        const j = table[h];
        if (mat.a[j] === m.material && obj.a[j] === o && near(pos.a[j * 3], x, fine) && near(pos.a[j * 3 + 1], y, fine) && near(pos.a[j * 3 + 2], z, fine)
          && nor.a[j * 3] * nx + nor.a[j * 3 + 1] * ny + nor.a[j * 3 + 2] * nz > 0.985 && near(uv.a[j * 2], u, 1024) && near(uv.a[j * 2 + 1], v, 1024)
          && col.a[j * 3] === c[0] && col.a[j * 3 + 1] === c[1] && col.a[j * 3 + 2] === c[2]) {
          found = j;
          break;
        }
      }
      if (found < 0) {
        found = mat.n;
        table[h] = found;
        pos.room(3); nor.room(3); uv.room(2); col.room(3); mat.room(1); obj.room(1);
        pos.a.set([x, y, z], pos.n); nor.a.set([nx, ny, nz], nor.n); uv.a.set([u, v], uv.n); col.a.set(c, col.n);
        mat.a[mat.n] = m.material; obj.a[obj.n] = o;
        pos.n += 3; nor.n += 3; uv.n += 2; col.n += 3; mat.n++; obj.n++;
        if (mat.n * 2 > table.length) {
          table = new Int32Array(table.length * 4).fill(-1);
          for (let j = 0; j < mat.n; j++) {
            let g = hashOf(pos.a[j * 3], pos.a[j * 3 + 1], pos.a[j * 3 + 2]) & (table.length - 1);
            while (table[g] >= 0) g = (g + 1) & (table.length - 1);
            table[g] = j;
          }
        }
      }
      map[i] = found;
    }
    const n = m.index?.length ?? count;
    index.room(n);
    for (let t = 0; t + 2 < n; t += 3) {
      const a = map[m.index ? m.index[t] : t], b = map[m.index ? m.index[t + 1] : t + 1], d = map[m.index ? m.index[t + 2] : t + 2];
      if (a === b || b === d || a === d) continue;
      index.a[index.n++] = a; index.a[index.n++] = b; index.a[index.n++] = d;
    }
  }
  table = new Int32Array(0);
  const p = pos.done(), nn = nor.done(), tt = uv.done();
  let idx: Uint32Array = index.done();
  const from = idx.length / 3;
  if (!from) throw new Error('empty');
  if (from > budget) {
    const attr = new Float32Array(mat.n * 5);
    for (let i = 0; i < mat.n; i++) attr.set([nn[i * 3], nn[i * 3 + 1], nn[i * 3 + 2], tt[i * 2], tt[i * 2 + 1]], i * 5);
    const weights = [0.35, 0.35, 0.35, 0.25, 0.25];
    const slim = (error: number, flags: ('Prune' | 'Permissive')[]) => {
      if (idx.length > budget * 3) [idx] = MeshoptSimplifier.simplifyWithAttributes(idx, p, 3, attr, 5, weights, null, budget * 3, error, flags);
    };
    slim(0.02, ['Prune']);
    // Files where every triangle stands alone, or with hundreds of small bits, need a firmer hand.
    slim(0.05, ['Prune', 'Permissive']);
    slim(1, ['Prune', 'Permissive']);
  }
  const [remap, unique] = MeshoptSimplifier.compactMesh(idx);
  const out: Stock = {
    pos: new Float32Array(unique * 3), nor: new Float32Array(unique * 3), uv: new Float32Array(unique * 2), col: new Uint8Array(unique * 3),
    mat: new Uint16Array(unique), obj: new Uint16Array(unique), index: idx, objects, materials, from,
  };
  for (let i = 0; i < mat.n; i++) {
    const j = remap[i];
    if (j >= unique) continue;
    for (let k = 0; k < 3; k++) {
      out.pos[j * 3 + k] = p[i * 3 + k];
      out.nor[j * 3 + k] = nn[i * 3 + k];
      out.col[j * 3 + k] = col.a[i * 3 + k];
    }
    out.uv[j * 2] = tt[i * 2];
    out.uv[j * 2 + 1] = tt[i * 2 + 1];
    out.mat[j] = mat.a[i];
    out.obj[j] = obj.a[i];
  }
  return out;
}

/** Many files carry vertex colours that are left-over masks. They count when they have a hue, or when nothing else colours the material. */
function trueColours(meshes: RawMesh[], materials: OwnMaterial[]): boolean[] {
  const out = materials.map((m) => m.layer < 0 && Math.min(...m.color) > 0.7);
  for (const m of meshes) {
    if (!m.col || out[m.material]) continue;
    for (let i = 0; i < m.col.length && !out[m.material]; i += 3) out[m.material] = Math.max(m.col[i], m.col[i + 1], m.col[i + 2]) - Math.min(m.col[i], m.col[i + 1], m.col[i + 2]) > 40;
  }
  return out;
}

/** For files without normals: smooth within each vertex, as the file shares them. */
function flatNormals(m: RawMesh) {
  const out = new Float32Array(m.pos.length);
  const p = m.pos;
  const n = m.index?.length ?? p.length / 3;
  for (let t = 0; t + 2 < n; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (m.index ? m.index[t + k] : t + k) * 3);
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      out[k] += nx;
      out[k + 1] += ny;
      out[k + 2] += nz;
    }
  }
  return out;
}
