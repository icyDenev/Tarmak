import type * as THREE from 'three';

/** Codes for what stands out from a wall. They share the layer attribute with the roofs: smooth stone or render, a row of dentils, painted sheet metal, and corner stones in courses. */
export const TRIM = 1003;
export const TRIM_DENTIL = 1004;
export const TRIM_METAL = 1005;
export const TRIM_QUOIN = 1006;

/** Collects corners and triangles; see `ChunkBuilder`. */
export interface Shell {
  vert(x: number, y: number, z: number, n: number[], u: number, v: number, f: number[], c: THREE.Color): number;
  idx: number[];
}
type Edge = { ax: number; az: number; bx: number; bz: number; nx: number; nz: number; len: number };
/** Distance from the wall, height, and what the stretch up to the next point is made of. */
export type Profile = [out: number, y: number, code?: number][];

/** The ring moved outwards by `out`, mitred at the corners; inwards if that is negative. */
export function offset(ring: number[], out: number): number[] {
  const n = ring.length / 2, rim: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const [ax, az] = [ring[i * 2] - ring[p * 2], ring[i * 2 + 1] - ring[p * 2 + 1]], [bx, bz] = [ring[q * 2] - ring[i * 2], ring[q * 2 + 1] - ring[i * 2 + 1]];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    // Outward normals of the two walls that meet here.
    const [n0x, n0z, n1x, n1z] = [-az / la, ax / la, -bz / lb, bx / lb];
    const k = out / Math.max(0.5, 1 + n0x * n1x + n0z * n1z);
    rim.push(ring[i * 2] + (n0x + n1x) * k, ring[i * 2 + 1] + (n0z + n1z) * k);
  }
  return rim;
}

/** A moulding all round a building. Short edges, as of round corners, get the `plain` outline if there is one. */
export function mould(c: Shell, ring: number[], top: number, profile: Profile, f: number[], color: THREE.Color, hidden: (edge: number) => boolean, plain?: Profile) {
  const n = ring.length / 2;
  const fine = profile.map(([out]) => offset(ring, out)), rough = plain?.map(([out]) => offset(ring, out));
  for (let i = 0; i < n; i++) {
    if (hidden(i)) continue;
    const j = (i + 1) % n;
    const dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1], len = Math.hypot(dx, dz);
    if (len < 0.3) continue;
    const [nx, nz] = [-dz / len, dx / len];
    const [line, rims] = plain && len < 1.6 ? [plain, rough!] : [profile, fine];
    for (let k = 0; k < line.length - 1; k++) {
      const [o0, y0, code] = line[k], [o1, y1] = line[k + 1];
      const l = Math.hypot(o1 - o0, y1 - y0) || 1;
      // Going up the profile, the outside lies to the right.
      const m = [(nx * (y1 - y0)) / l, (o0 - o1) / l, (nz * (y1 - y0)) / l];
      const g = [code ?? f[0], f[1], f[2], f[3]];
      const [r, s] = [rims[k], rims[k + 1]];
      const a = c.vert(r[i * 2], top + y0, r[i * 2 + 1], m, 0, 0, g, color);
      c.vert(r[j * 2], top + y0, r[j * 2 + 1], m, len, 0, g, color);
      c.vert(s[j * 2], top + y1, s[j * 2 + 1], m, len, 1, g, color);
      c.vert(s[i * 2], top + y1, s[i * 2 + 1], m, 0, 1, g, color);
      c.idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
    }
  }
}

/** A straight piece on one wall, from `a` to `b` metres along it, with closed ends. */
export function bar(c: Shell, s: Edge, a: number, b: number, profile: Profile, f: number[], color: THREE.Color) {
  const [ux, uz] = [(s.bx - s.ax) / s.len, (s.bz - s.az) / s.len];
  const put = (t: number, out: number, y: number, m: number[], u: number, v: number, g = f) => c.vert(s.ax + ux * t + s.nx * out, y, s.az + uz * t + s.nz * out, m, u, v, g, color);
  for (let k = 0; k < profile.length - 1; k++) {
    const [o0, y0, code] = profile[k], [o1, y1] = profile[k + 1];
    const l = Math.hypot(o1 - o0, y1 - y0) || 1;
    const m = [(s.nx * (y1 - y0)) / l, (o0 - o1) / l, (s.nz * (y1 - y0)) / l];
    const g = [code ?? f[0], f[1], f[2], f[3]];
    const i = put(a, o0, y0, m, a, 0, g);
    put(b, o0, y0, m, b, 0, g);
    put(b, o1, y1, m, b, 1, g);
    put(a, o1, y1, m, a, 1, g);
    c.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  for (const [t, d] of [[a, -1], [b, 1]]) {
    const m = [ux * d, 0, uz * d];
    const outline: Profile = profile[0][0] > 0.03 ? [[0, profile[0][1]], ...profile] : profile;
    const ids = outline.map(([o, y]) => put(t, o, y, m, o, y));
    for (let i = 1; i < ids.length - 1; i++) c.idx.push(ids[0], ids[d > 0 ? i + 1 : i], ids[d > 0 ? i : i + 1]);
  }
}
/** The outline of a plain slat from `y0` to `y1`: underside, front and top. `open` leaves the underside out where nobody can see it. */
export const slat = (out: number, y0: number, y1: number, open = false, slope = 0): Profile => [...(open ? [] : [[0, y0] as [number, number]]), [out, y0], [out, y1 - slope], [0, y1]];

/** An upright strip on a wall, whose ends are hidden: a pier, a corner stone or a pipe. */
export function pier(c: Shell, s: Edge, a: number, b: number, out: number, y0: number, y1: number, f: number[], color: THREE.Color) {
  const [ux, uz] = [(s.bx - s.ax) / s.len, (s.bz - s.az) / s.len];
  const quad = (t0: number, o0: number, t1: number, o1: number, m: number[]) => {
    const put = (t: number, o: number, y: number, u: number) => c.vert(s.ax + ux * t + s.nx * o, y, s.az + uz * t + s.nz * o, m, u, y, f, color);
    const i = put(t0, o0, y0, 0);
    put(t1, o1, y0, b - a);
    put(t1, o1, y1, b - a);
    put(t0, o0, y1, 0);
    c.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  quad(a, out, b, out, [s.nx, 0, s.nz]);
  quad(a, 0, a, out, [-ux, 0, -uz]);
  quad(b, out, b, 0, [ux, 0, uz]);
}

/** An upright box without a bottom, its width along (ux, uz). */
export function block(c: Shell, x: number, z: number, ux: number, uz: number, hw: number, hd: number, y0: number, y1: number, f: number[], color: THREE.Color, top = f) {
  const at = (a: number, b: number): [number, number] => [x + ux * a - uz * b, z + uz * a + ux * b];
  const q = [at(-hw, -hd), at(-hw, hd), at(hw, hd), at(hw, -hd)];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [q[i], q[(i + 1) % 4]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / len, 0, (b[0] - a[0]) / len];
    const v = c.vert(a[0], y0, a[1], n, 0, 0, f, color);
    c.vert(b[0], y0, b[1], n, len / 3.2, 0, f, color);
    c.vert(b[0], y1, b[1], n, len / 3.2, (y1 - y0) / 3.3, f, color);
    c.vert(a[0], y1, a[1], n, 0, (y1 - y0) / 3.3, f, color);
    c.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const v = q.map(([a, b]) => c.vert(a, y1, b, [0, 1, 0], a, b, top, color));
  c.idx.push(v[0], v[1], v[2], v[0], v[2], v[3]);
}
/** What a cornice of this width looks like from close by, from the wall up to its top edge. */
export function corniceProfile(o: number): Profile {
  const h = 0.2 + o * 0.75;
  if (o < 0.22) return [[0.03, -h], [o * 0.7, -h + 0.06], [o * 0.7, -0.12], [o, -0.1], [o, 0], [-0.05, 0.02]];
  return [[0.08, -h - 0.16], [0.08, -h], [0.13, -h + 0.05, o > 0.35 ? TRIM_DENTIL : undefined], [0.13, -h + 0.21], [o * 0.85, -0.2], [o, -0.12], [o, 0], [-0.05, 0.03]];
}
export const plainCornice = (o: number): Profile => [[0.08, -0.3 - o * 0.75], [o, -0.14], [o, 0], [-0.05, 0.03]];
