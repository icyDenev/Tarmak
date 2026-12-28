import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarBody } from '../config';
import { clamp, lerp, smoothstep } from '../util';

/** Surfaces a car is made of. The numbers are stored per vertex for traffic cars. */
export const SURF = { paint: 0, trim: 1, glass: 2, head: 3, tail: 4, red: 5, blue: 6, metal: 7, tyre: 8, signal: 9, white: 10, paint2: 11, dark: 12, cabin: 13, accent: 14, mirror: 15, rim: 16, disc: 17, caliper: 18, carbon: 19 } as const;
type Surf = keyof typeof SURF;

/** Triangle soup with smooth normals computed over welded grid points. */
class Soup {
  parts: Partial<Record<Surf, THREE.BufferGeometry[]>> = {};
  add(s: Surf, ...g: THREE.BufferGeometry[]) {
    for (const x of g) {
      const n = x.index ? x.toNonIndexed() : x;
      n.deleteAttribute('uv');
      (this.parts[s] ??= []).push(n);
    }
  }
  merged(s: Surf) {
    const p = this.parts[s];
    return p?.length ? mergeGeometries(p) : null;
  }
}

/** A grid of points turned into a smooth surface. `flip` reverses the winding. */
function gridSurface(rows: THREE.Vector3[][], flip: boolean, keep: (i: number, j: number) => boolean = () => true): THREE.BufferGeometry {
  const w = rows[0].length;
  const pos: number[] = [];
  for (const r of rows) for (const p of r) pos.push(p.x, p.y, p.z);
  const all: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < w - 1; j++) {
      const a = i * w + j;
      const q = flip ? [a, a + w, a + 1, a + 1, a + w, a + w + 1] : [a, a + 1, a + w, a + 1, a + w + 1, a + w];
      all.push(...q);
      if (keep(i, j)) idx.push(...q);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(all);
  // Normals come from the whole surface, so glass and paint meet without a crease.
  g.computeVertexNormals();
  g.setIndex(idx);
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

interface Section {
  z: number;
  shoulder: number;
  top: number;
  hw: number;
  bottom: number;
}

function sampleProfile(b: CarBody, z: number) {
  const t = clamp(z / (b.length / 2), -1, 1);
  const p = b.profile;
  let i = 1;
  while (i < p.length - 1 && p[i][0] < t) i++;
  const k = (t - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
  // Smooth between stations, but keep the ends crisp.
  const s = i === 1 || i === p.length - 1 ? k : k * k * (3 - 2 * k) * 0.5 + k * 0.5;
  return { shoulder: lerp(p[i - 1][1], p[i][1], s), top: lerp(p[i - 1][2], p[i][2], s), hw: (b.width / 2) * lerp(p[i - 1][3], p[i][3], s) };
}

export interface CarParts {
  soup: Soup;
  /** One wheel at the origin, axle along x, outer face at +x. */
  wheel: { tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; disc: THREE.BufferGeometry };
  caliper: THREE.BufferGeometry;
  /** Wheel centres: front left, front right, rear left, rear right. */
  hubs: THREE.Vector3[];
  headlights: THREE.Vector3[];
}

/** Build a car from its description. `detail` 1 is the player's car; 0 is for traffic. */
export function buildCar(b: CarBody, detail: 0 | 1): CarParts {
  const s = new Soup();
  const L = b.length / 2;
  const R = b.wheelRadius;
  const arch = R + 0.055;
  const zf = b.wheelbase / 2 + 0.04;
  const zr = -b.wheelbase / 2 + 0.04;

  // ---- body shell ------------------------------------------------------------------------------
  const zs = new Set<number>();
  const steps = detail ? 44 : 14;
  for (let i = 0; i <= steps; i++) zs.add(-L + (2 * L * i) / steps);
  const arc = detail ? 12 : 5;
  for (const c of [zf, zr]) for (let i = 0; i <= arc; i++) zs.add(c - Math.cos((i / arc) * Math.PI) * arch);
  const stations = [...zs].sort((a, c) => a - c).filter((z, i, l) => i === 0 || z - l[i - 1] > 0.004);
  const bottomAt = (z: number) => {
    let y = b.ground + 0.03 + 0.07 * smoothstep(L * 0.86, L, Math.abs(z));
    for (const c of [zf, zr]) {
      const d = Math.abs(z - c);
      if (d < arch) y = Math.max(y, R + Math.sqrt(arch * arch - d * d));
    }
    return y;
  };
  const sec = stations.map((z): Section => {
    const p = sampleProfile(b, z);
    return { z, ...p, bottom: Math.min(bottomAt(z), p.shoulder - 0.09) };
  });
  /** Half-section from the sill to the centre line. */
  const ring = (c: Section) => {
    const h = c.shoulder - c.bottom;
    const flare = 0.025 * (Math.exp(-(((c.z - zf) / 0.42) ** 2)) + Math.exp(-(((c.z - zr) / 0.42) ** 2)));
    const w = c.hw + flare;
    return [
      [w * 0.955, c.bottom], [w * 0.985, c.bottom + h * 0.22], [w * 0.995, c.bottom + h * 0.46], [w, c.bottom + h * 0.68],
      [w * 0.985, c.bottom + h * 0.8], [w * 0.965, c.bottom + h * 0.93], [w * 0.92, c.shoulder], [w * 0.84, lerp(c.shoulder, c.top, 0.42)],
      [w * 0.66, lerp(c.shoulder, c.top, 0.78)], [w * 0.34, lerp(c.shoulder, c.top, 0.96)], [0, c.top],
    ];
  };
  for (const side of [1, -1]) s.add('paint', gridSurface(sec.map((c) => ring(c).map(([x, y]) => new THREE.Vector3(x * side, y, c.z))), side < 0));
  // Nose and tail panels, slightly domed.
  for (const end of [1, -1]) {
    const c = end > 0 ? sec[sec.length - 1] : sec[0];
    const half = ring(c);
    const outline = [...half.map(([x, y]) => new THREE.Vector3(x, y, c.z)), ...half.slice(0, -1).reverse().map(([x, y]) => new THREE.Vector3(-x, y, c.z))];
    const mid = new THREE.Vector3(0, (c.bottom + c.top) / 2, c.z);
    const rows = [0, 0.3, 0.7, 1].map((k) => outline.map((p) => p.clone().lerp(mid, k).add(new THREE.Vector3(0, 0, end * 0.045 * Math.sin((k * Math.PI) / 2)))));
    s.add('paint', gridSurface(rows, end < 0));
  }

  // ---- cabin -----------------------------------------------------------------------------------
  const loop = (z0: number, z1: number, w: number, yAt: (z: number) => number, n: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const e = 2 / 4.6;
      const cx = Math.cos(a), sz = Math.sin(a);
      const x = w * Math.sign(cx) * Math.abs(cx) ** e;
      const z = (z0 + z1) / 2 + ((z1 - z0) / 2) * Math.sign(sz) * Math.abs(sz) ** e;
      pts.push(new THREE.Vector3(x, yAt(z), z));
    }
    return pts;
  };
  const N = detail ? 72 : 28;
  const H = b.height;
  const belt = b.belt, roof = b.roof;
  const beltY = (z: number) => sampleProfile(b, z).top - 0.05;
  const crown = (z: number) => H - 0.055 - 0.05 * ((z - (roof.z0 + roof.z1) / 2) / ((roof.z1 - roof.z0) / 2)) ** 2;
  const lv = (k: number, w: number) => {
    const A = loop(belt.z0, belt.z1, belt.w, beltY, N);
    const B = loop(roof.z0, roof.z1, roof.w, crown, N);
    return A.map((p, i) => {
      const q = p.clone().lerp(B[i], k);
      q.x += Math.sign(q.x) * w; // slight barrel in the side glass
      return q;
    });
  };
  const levels = [lv(0, 0), lv(0.1, 0.012), lv(0.5, 0.03), lv(0.9, 0.012), lv(1, 0)];
  const inner = loop(roof.z0 + 0.09, roof.z1 - 0.09, roof.w - 0.08, (z) => crown(z) + 0.035, N);
  const top = loop(roof.z0 + 0.4, roof.z1 - 0.4, Math.max(0.1, roof.w - 0.32), () => H, N);
  const cap = inner.map(() => new THREE.Vector3(0, H + 0.004, (roof.z0 + roof.z1) / 2));
  const cabin = [...levels, inner, top, cap];
  const frac = (j: number) => ((j + 0.5) / N) % 1;
  /** Which quads of the cabin are pillars. Fractions run from the left side (0) via the front (0.25). */
  const pillar = (j: number) => {
    const f = frac(j);
    const near = (c: number, w: number) => Math.abs(((f - c + 1.5) % 1) - 0.5) < w;
    const corner = detail ? 0.016 : 0.03;
    const long = belt.z1 - belt.z0 > 2.4;
    return near(0.125, corner) || near(0.375, corner) || near(0.625, corner * 1.5) || near(0.875, corner * 1.5) || (long && detail ? near(0.985, 0.008) || near(0.515, 0.008) : false);
  };
  const isGlass = (i: number, j: number) => i >= 1 && i <= 2 && !pillar(j);
  s.add('paint', gridSurface(cabin, true, (i, j) => !isGlass(i, j) && i !== 0));
  s.add('trim', gridSurface(cabin, true, (i, j) => i === 0 || (!!detail && i >= 1 && i <= 2 && pillar(j) && frac(j) > 0.9)));
  s.add('glass', gridSurface(cabin, true, isGlass));

  // ---- underbody and trim ----------------------------------------------------------------------
  s.add('trim', box(b.width * 0.8, 0.26, b.length * 0.9, 0, b.ground + 0.16, 0));
  s.add('trim', box(b.width * 0.62, R * 1.15, b.wheelbase + R * 2.3, 0, R * 1.25, 0.04));
  s.add('trim', box(b.width * 0.94, 0.085, b.wheelbase - arch * 2 - 0.04, 0, b.ground + 0.06, 0.04));
  const nose = sampleProfile(b, L);
  const tail = sampleProfile(b, -L);
  const noseMid = (bottomAt(L) + nose.top) / 2;
  const tailMid = (bottomAt(L) + tail.top) / 2;
  s.add('trim', box(nose.hw * 1.5, Math.min(0.17, nose.top * 0.24), 0.07, 0, noseMid - 0.07, L + 0.022));
  s.add('trim', box(b.width * 0.86, 0.05, 0.3, 0, b.ground + 0.035, L - 0.1));
  s.add('trim', box(tail.hw * 1.55, 0.15, 0.1, 0, b.ground + 0.2, -L - 0.015));
  if (detail) {
    for (let i = 0; i < 4; i++) s.add('metal', box(nose.hw * 1.46, 0.007, 0.015, 0, noseMid - 0.13 + i * 0.038, L + 0.062));
    for (const x of [1, -1]) {
      s.add('trim', box(0.24, 0.1, 0.06, x * nose.hw * 0.78, b.ground + 0.16, L - 0.03));
      s.add('metal', new THREE.CylinderGeometry(0.048, 0.048, 0.16, 16, 1, true).rotateX(Math.PI / 2).translate(x * tail.hw * 0.62, b.ground + 0.17, -L - 0.05));
      s.add('metal', new THREE.CylinderGeometry(0.04, 0.04, 0.16, 16, 1, true).rotateX(Math.PI / 2).translate(x * tail.hw * 0.48, b.ground + 0.17, -L - 0.05));
    }
    for (let i = -2; i <= 2; i++) s.add('trim', box(0.02, 0.12, 0.26, i * 0.2, b.ground + 0.09, -L + 0.08));
    s.add('white', box(0.46, 0.105, 0.012, 0, tailMid - 0.08, -L - 0.055));
  }

  // ---- lights ----------------------------------------------------------------------------------
  const headlights: THREE.Vector3[] = [];
  const headY = nose.top - (detail ? 0.075 : 0.09);
  for (const x of [1, -1]) {
    // A slim lens that wraps round the corner of the nose.
    const z = L - 0.1;
    const w = sampleProfile(b, z).hw;
    s.add('trim', box(0.42, 0.115, 0.2, x * (w - 0.23), headY, z + 0.035));
    if (detail) {
      for (const k of [0, 1]) s.add('head', new THREE.SphereGeometry(0.042, 14, 10).scale(1.35, 0.9, 0.7).translate(x * (w - 0.13 - k * 0.15), headY - 0.008, z + 0.125));
      s.add('head', box(0.38, 0.014, 0.02, x * (w - 0.23), headY + 0.045, z + 0.135));
      s.add('signal', box(0.02, 0.05, 0.16, x * (w - 0.015), headY - 0.01, z - 0.03));
    } else s.add('head', box(0.34, 0.075, 0.03, x * (w - 0.22), headY, z + 0.135));
    headlights.push(new THREE.Vector3(x * (w - 0.2), headY, L + 0.03));
    const tz = -L + 0.05;
    const tw = sampleProfile(b, tz).hw;
    s.add('tail', box(detail ? 0.5 : 0.42, 0.075, 0.06, x * (tw - 0.27), tail.top - 0.12, tz - 0.085));
    if (detail) s.add('tail', box(0.03, 0.06, 0.2, x * (tw - 0.005), tail.top - 0.115, tz + 0.03));
  }
  if (detail) {
    s.add('tail', box(tail.hw * 1.1, 0.014, 0.05, 0, tail.top - 0.12, -L - 0.03));
    s.add('trim', box(tail.hw * 1.86, 0.12, 0.05, 0, tail.top - 0.12, -L - 0.008));
    const mz = belt.z1 - 0.36;
    for (const x of [1, -1]) {
      const w = sampleProfile(b, mz).hw;
      const y = beltY(mz) + 0.12;
      s.add('paint', new THREE.SphereGeometry(0.115, 18, 12).scale(1.05, 0.68, 0.62).translate(x * (w + 0.07), y, mz));
      s.add('trim', box(0.16, 0.025, 0.05, x * (w - 0.04), y - 0.05, mz));
      s.add('metal', box(0.165, 0.09, 0.008, x * (w + 0.07), y, mz - 0.062));
      // Door cuts and handle follow the side of the body.
      const cut = (z: number, y0: number, y1: number, lean = 0) => {
        const p = sampleProfile(b, z);
        const m = new THREE.CylinderGeometry(0.0055, 0.0055, y1 - y0, 4);
        m.rotateX(lean);
        s.add('trim', m.translate(x * (p.hw * 0.997 + 0.002), (y0 + y1) / 2, z));
      };
      const front = Math.min(zf - arch - 0.06, belt.z1 - 0.15);
      const back = Math.max(zr + arch * 0.72, front - 1.35);
      const shoulder = sampleProfile(b, 0).shoulder;
      cut(front, b.ground + 0.13, shoulder - 0.05);
      cut(back, R + 0.28, shoulder - 0.05, 0.12);
      if (belt.z1 - belt.z0 > 2.55) cut((front + back) / 2 + 0.06, b.ground + 0.13, shoulder - 0.05);
      const hz = back + 0.24;
      s.add('metal', box(0.022, 0.022, 0.19, x * (sampleProfile(b, hz).hw + 0.006), shoulder - 0.13, hz));
      // Wheel-arch lips.
      for (const c of [zf, zr]) {
        const lip = new THREE.TorusGeometry(arch + 0.006, 0.013, 6, 30, Math.PI).rotateY(Math.PI / 2);
        s.add(b.height > 1.6 ? 'trim' : 'paint', lip.translate(x * (sampleProfile(b, c).hw * 0.965 + 0.022), R, c));
      }
    }
    // Wipers and roof antenna.
    s.add('trim', new THREE.CylinderGeometry(0.007, 0.007, 0.62, 5).rotateZ(1.42).translate(0.22, beltY(belt.z1) + 0.045, belt.z1 - 0.12));
    s.add('trim', new THREE.CylinderGeometry(0.007, 0.007, 0.56, 5).rotateZ(1.42).translate(-0.36, beltY(belt.z1) + 0.045, belt.z1 - 0.12));
    s.add('paint', new THREE.ConeGeometry(0.035, 0.05, 8).scale(0.6, 1, 2.2).translate(0, H + 0.012, roof.z0 + 0.2));
    if (b.stripes)
      for (const x of [0.2, -0.2]) {
        const strip = (z0: number, z1: number, y: (z: number) => number) => {
          const rows: THREE.Vector3[][] = [];
          for (let i = 0; i <= 24; i++) {
            const z = lerp(z0, z1, i / 24);
            rows.push([-0.11, 0, 0.11].map((o) => new THREE.Vector3(x + o, y(z) + 0.007, z)));
          }
          s.add('trim', gridSurface(rows, true));
        };
        const surf = (z: number) => {
          const p = sampleProfile(b, z);
          return lerp(p.shoulder, p.top, 0.965);
        };
        strip(belt.z1 + 0.02, L - 0.02, surf);
        strip(-L + 0.02, belt.z0 - 0.02, surf);
      }
  }

  // ---- aero ------------------------------------------------------------------------------------
  const deck = sampleProfile(b, -L * 0.95);
  if (b.spoiler === 'lip') s.add('paint', box(deck.hw * 1.42, 0.026, 0.17, 0, deck.top + 0.022, -L + 0.13));
  if (b.spoiler === 'roof') s.add('paint', box(roof.w * 1.85, 0.035, 0.3, 0, H - 0.075, roof.z0 - 0.1));
  if (b.spoiler === 'wing') {
    s.add('trim', new THREE.BoxGeometry(b.width * 0.88, 0.03, 0.3).rotateX(-0.12).translate(0, deck.top + 0.27, -L + 0.2));
    for (const x of [1, -1]) {
      s.add('trim', box(0.025, 0.28, 0.16, x * 0.5, deck.top + 0.12, -L + 0.24));
      s.add('trim', box(0.018, 0.13, 0.34, x * b.width * 0.44, deck.top + 0.27, -L + 0.2));
      // Side intakes ahead of the rear wheels.
      const iz = zr + arch + 0.2;
      s.add('trim', new THREE.BoxGeometry(0.06, 0.26, 0.34).rotateX(0.25).translate(x * (sampleProfile(b, iz).hw - 0.012), 0.56, iz));
    }
    for (let i = 0; i < 4; i++) s.add('trim', new THREE.BoxGeometry(0.86, 0.016, 0.1).rotateX(0.25).translate(0, sampleProfile(b, belt.z0 - 0.02 - i * 0.14).top + 0.03, belt.z0 - 0.02 - i * 0.14));
  }

  // ---- wheels ----------------------------------------------------------------------------------
  const tw = b.width * 0.128;
  const seg = detail ? 40 : 12;
  const prof = detail
    ? [[R * 0.7, -tw / 2], [R * 0.93, -tw / 2], [R * 0.985, -tw * 0.42], [R, -tw * 0.3], [R, tw * 0.3], [R * 0.985, tw * 0.42], [R * 0.93, tw / 2], [R * 0.7, tw / 2]]
    : [[R * 0.6, -tw * 0.42], [R * 0.9, -tw / 2], [R, -tw * 0.36], [R, tw * 0.36], [R * 0.9, tw / 2], [R * 0.6, tw * 0.42]];
  const lathe = (pts: number[][], n: number) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n).rotateZ(-Math.PI / 2);
  const strip = (g: THREE.BufferGeometry) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    return n;
  };
  const tyre = strip(lathe(prof, seg));
  const rims: THREE.BufferGeometry[] = [];
  let disc: THREE.BufferGeometry;
  if (detail) {
    rims.push(strip(lathe([[R * 0.66, -tw * 0.45], [R * 0.7, tw * 0.36], [R * 0.735, tw * 0.49], [R * 0.72, tw * 0.53], [R * 0.685, tw * 0.44], [R * 0.645, tw * 0.2]], seg)));
    for (let i = 0; i < b.spokes; i++) {
      const w = b.spokes > 7 ? 0.03 : 0.055;
      const sp = new THREE.BoxGeometry(0.035, R * 0.6, w, 1, 3, 1);
      const p = sp.getAttribute('position');
      for (let v = 0; v < p.count; v++) p.setZ(v, p.getZ(v) * (1.25 - 0.55 * (p.getY(v) / (R * 0.6) + 0.5)));
      sp.computeVertexNormals();
      rims.push(strip(sp.rotateZ(-0.1).translate(tw * 0.33, R * 0.37, 0).rotateX((i / b.spokes) * Math.PI * 2)));
    }
    rims.push(strip(new THREE.CylinderGeometry(R * 0.15, R * 0.18, 0.06, 20).rotateZ(-Math.PI / 2).translate(tw * 0.37, 0, 0)));
    disc = strip(new THREE.CylinderGeometry(R * 0.56, R * 0.56, 0.022, 32).rotateZ(Math.PI / 2).translate(tw * 0.02, 0, 0));
  } else {
    rims.push(strip(new THREE.CircleGeometry(R * 0.62, 10).rotateY(Math.PI / 2).translate(tw * 0.42, 0, 0)));
    for (let i = 0; i < 5; i++) rims.push(strip(new THREE.PlaneGeometry(0.05, R * 0.5).rotateY(Math.PI / 2).translate(tw * 0.46, R * 0.32, 0).rotateX((i / 5) * Math.PI * 2)));
    disc = strip(new THREE.CircleGeometry(0.01, 3));
  }
  const caliper = strip(new THREE.TorusGeometry(R * 0.5, 0.045, 6, 10, 1.1).rotateY(Math.PI / 2).rotateX(-0.5).translate(tw * 0.06, 0, 0));
  const track = b.width / 2 - tw / 2 - 0.015;
  return {
    soup: s, wheel: { tyre, rim: mergeGeometries(rims), disc }, caliper, headlights,
    hubs: [new THREE.Vector3(track, R, zf), new THREE.Vector3(-track, R, zf), new THREE.Vector3(track, R, zr), new THREE.Vector3(-track, R, zr)],
  };
}

/** Generated body shapes for traffic, parked and police cars. */
export const TRAFFIC_BODIES: Record<'sedan' | 'suv' | 'van', CarBody> = {
  sedan: {
    length: 4.6, width: 1.84, height: 1.45, wheelbase: 2.75, wheelRadius: 0.33, ground: 0.2, spoiler: 'none', spokes: 5,
    profile: [[-1, 0.8, 0.86, 0.84], [-0.94, 0.92, 0.99, 0.94], [-0.6, 0.94, 1.02, 1], [0, 0.92, 0.98, 0.99], [0.45, 0.88, 0.98, 0.99], [0.85, 0.76, 0.86, 0.94], [1, 0.6, 0.66, 0.8]],
    belt: { z0: -1.7, z1: 1.0, w: 0.79, y: 0.94 }, roof: { z0: -1.02, z1: 0.22, w: 0.6 },
  },
  suv: {
    length: 4.75, width: 1.96, height: 1.76, wheelbase: 2.85, wheelRadius: 0.385, ground: 0.26, spoiler: 'none', spokes: 5,
    profile: [[-1, 1.0, 1.06, 0.88], [-0.95, 1.13, 1.18, 0.96], [-0.5, 1.15, 1.2, 1], [0.1, 1.12, 1.18, 0.99], [0.5, 1.08, 1.18, 0.99], [0.88, 0.98, 1.08, 0.95], [1, 0.8, 0.86, 0.84]],
    belt: { z0: -2.2, z1: 0.95, w: 0.85, y: 1.12 }, roof: { z0: -1.95, z1: 0.2, w: 0.68 },
  },
  van: {
    length: 5.1, width: 1.98, height: 2.25, wheelbase: 3.1, wheelRadius: 0.35, ground: 0.23, spoiler: 'none', spokes: 5,
    profile: [[-1, 1.25, 1.3, 0.95], [-0.97, 1.32, 1.36, 0.99], [-0.4, 1.32, 1.36, 1], [0.3, 1.28, 1.34, 1], [0.62, 1.18, 1.26, 0.99], [0.9, 0.98, 1.06, 0.93], [1, 0.76, 0.82, 0.84]],
    belt: { z0: -2.46, z1: 1.65, w: 0.93, y: 1.3 }, roof: { z0: -2.4, z1: 0.75, w: 0.84 },
  },
};

const FLEET_COLORS: Record<Surf, string> = {
  paint: '#ffffff', trim: '#0d0e10', glass: '#07090c', head: '#e9edf2', tail: '#5a0709', red: '#c01010', blue: '#1030c0', metal: '#6f7478', tyre: '#101011', signal: '#a55a10', white: '#e8e8e6',
  paint2: '#2a2c2f', dark: '#08090a', cabin: '#141517', accent: '#501010', mirror: '#c8ccd0', rim: '#6f7478', disc: '#77797b', caliper: '#a01016', carbon: '#141518',
};

/**
 * One merged geometry for an instanced car. `aSurf` holds the surface code, and for wheels the
 * position of the axle so the shader can spin them.
 */
export function fleetGeometry(body: CarBody, police: boolean, taxi: boolean, model?: { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry; hubs: THREE.Vector3[] }): THREE.BufferGeometry {
  const parts = model ? null : buildCar(body, 0);
  const s = parts?.soup ?? new Soup();
  if (police) {
    const y = body.height + 0.02;
    const z = (body.roof.z0 + body.roof.z1) / 2 + 0.05;
    s.add('trim', box(1.12, 0.05, 0.3, 0, y, z));
    s.add('red', box(0.5, 0.1, 0.24, 0.29, y + 0.07, z));
    s.add('blue', box(0.5, 0.1, 0.24, -0.29, y + 0.07, z));
    s.add('white', box(0.07, 0.09, 0.22, 0, y + 0.07, z));
    // Push bar.
    s.add('trim', box(1.0, 0.07, 0.08, 0, 0.42, body.length / 2 + 0.12), box(1.0, 0.07, 0.08, 0, 0.62, body.length / 2 + 0.1), box(0.07, 0.36, 0.12, 0.42, 0.5, body.length / 2 + 0.08), box(0.07, 0.36, 0.12, -0.42, 0.5, body.length / 2 + 0.08));
  }
  if (taxi) s.add('white', box(0.62, 0.17, 0.2, 0, body.height + 0.09, (body.roof.z0 + body.roof.z1) / 2));
  const out: THREE.BufferGeometry[] = [];
  const tag = (g: THREE.BufferGeometry, surf: Surf, hub?: THREE.Vector3) => {
    const n = g.getAttribute('position').count;
    const c = new THREE.Color(FLEET_COLORS[surf]);
    const col = new Float32Array(n * 3);
    const code = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col.set([c.r, c.g, c.b], i * 3);
      code.set([SURF[surf] + (hub ? 100 : 0), hub?.y ?? 0, hub?.z ?? 0], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(code, 3));
    out.push(g);
  };
  for (const k of Object.keys(s.parts) as Surf[]) tag(s.merged(k)!, k);
  const wheel: [THREE.BufferGeometry, Surf][] = model ? bySurface(model.wheel) : [[parts!.wheel.tyre, 'tyre'], [parts!.wheel.rim, 'metal']];
  if (model) for (const [g, surf] of bySurface(model.body)) tag(g, surf);
  (model ?? parts!).hubs.forEach((h, i) => {
    for (const [g, surf] of wheel) {
      const c = g.clone();
      if (i % 2) c.rotateY(Math.PI);
      tag(c.translate(h.x, h.y, h.z), surf, h);
    }
  });
  // Shared corners are worth finding: the modelled cars have ten times the triangles of the generated ones.
  return mergeVertices(mergeGeometries(out), 1e-4);
}

/** Split a modelled car into one plain triangle soup per surface. */
function bySurface(src: THREE.BufferGeometry): [THREE.BufferGeometry, Surf][] {
  const flat = src.toNonIndexed();
  const pos = flat.getAttribute('position').array, nor = flat.getAttribute('normal').array, info = flat.getAttribute('aInfo').array;
  const names = Object.keys(SURF) as Surf[];
  const at = new Map<number, { p: number[]; n: number[] }>();
  for (let t = 0; t < pos.length / 9; t++) {
    const code = info[t * 12];
    let g = at.get(code);
    if (!g) at.set(code, (g = { p: [], n: [] }));
    for (let k = 0; k < 9; k++) {
      g.p.push(pos[t * 9 + k]);
      g.n.push(nor[t * 9 + k]);
    }
  }
  return [...at].map(([code, { p, n }]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return [g, names.find((k) => SURF[k] === code)!];
  });
}
