import * as THREE from 'three';
import type { Mirrored } from '../engine/rayField';
import type { CollisionWorld } from './collision';
import { box, cyl, GLOW, part } from './propModels';

/**
 * The Cathedral of the Assumption in Varna, drawn after openly licensed photos: only facts are taken from
 * them, such as sizes, counts and colours. x runs east along the nave, z south, and y up from the ground.
 */
export const CATHEDRAL = { x: -691, z: -139, yaw: 0.0976, r: 27 };

const STONE = '#c3b497', DARK = '#a08d70', TRIM = '#cfc2a8', SHADE = '#8d7d64', GOLD = '#ad8740', ZINC = '#a4a9a9', GLASS = '#26313a', BLACK = '#191714', WOOD = '#4a2c1c';
/** Heights of the storeys: the ledge between them, the frieze and the edge of the roof. */
const LEDGE = 8.2, FRIEZE = 14.1, EAVES = 16.4, RIDGE = 20.6;
const HALF_X = 14.6, HALF_Z = 14.2, NAVE = 4.8;

type Parts = THREE.BufferGeometry[];
/** Puts a face, drawn with x along the wall, y up and z outwards, where it belongs. */
type Put = (g: THREE.BufferGeometry, color: string, code?: number, metal?: number) => void;

const facing = (out: Parts, x: number, z: number, turn: number): Put => (g, color, code = GLOW.stone, metal = 0) => void out.push(part(g.rotateY(turn).translate(x, 0, z), color, code, metal));

/** Outline of an opening with a round top. `h` is measured to the crown of the arch. */
function arch(path: THREE.Path, x: number, y: number, w: number, h: number) {
  const r = w / 2, spring = y + h - r;
  path.moveTo(x - r, y);
  path.lineTo(x + r, y);
  path.lineTo(x + r, spring);
  path.absarc(x, spring, r, 0, Math.PI, false);
  path.lineTo(x - r, y);
}
interface Opening { x: number; y: number; w: number; h: number }

/** Share of the corners that round arches get. From afar fewer do. */
let round = 1;
/** A wall with openings that go right through it. */
function pierced(outline: [number, number][], openings: Opening[], depth: number, curve = 7) {
  const s = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const o of openings) {
    const hole = new THREE.Path();
    arch(hole, o.x, o.y, o.w, o.h);
    s.holes.push(hole);
  }
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: Math.round(curve * round) });
}
const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Raised band round the top of an arch, down to its springing. */
function archivolt(x: number, spring: number, r: number, wide: number, depth: number, z: number) {
  const s = new THREE.Shape();
  s.absarc(x, spring, r + wide, 0, Math.PI, false);
  s.absarc(x, spring, r, Math.PI, 0, true);
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, z);
}
function pane(o: Opening, z: number, put: Put, color = GLASS, bars = true) {
  const s = new THREE.Shape();
  arch(s, o.x, o.y, o.w, o.h);
  put(new THREE.ShapeGeometry(s, 8 * round).translate(0, 0, z), color, GLOW.none, 2);
  if (!bars) return;
  const cols = Math.max(2, Math.round(o.w / 0.6));
  for (let i = 1; i < cols; i++) put(box(0.05, o.h - o.w * 0.2, 0.06, o.x - o.w / 2 + (o.w * i) / cols, o.y + (o.h - o.w * 0.2) / 2, z + 0.03), '#6d706b', GLOW.none);
  for (let y = 0.75; y < o.h - o.w / 2; y += 0.75) put(box(o.w, 0.05, 0.06, o.x, o.y + y, z + 0.03), '#6d706b', GLOW.none);
}
/** Column with a base and a flared capital. */
function column(x: number, y: number, h: number, r: number, z: number, put: Put) {
  put(cyl(r * 1.5, r * 1.3, r * 1.2, x, y, z, 10), TRIM);
  put(cyl(r, r * 0.9, h - r * 3.4, x, y + r * 1.2, z, 10), STONE);
  put(cyl(r * 0.95, r * 1.6, r * 1.5, x, y + h - r * 2.2, z, 10), TRIM);
  put(box(r * 3.3, r * 0.7, r * 3.3, x, y + h - r * 0.35, z), TRIM);
}
/** Cross with splayed ends, standing or in relief. */
function cross(h: number, depth: number) {
  const s = new THREE.Shape(), w = h * 0.33, t = h * 0.055, e = h * 0.1, m = h * 0.64;
  const pts = [[-t, 0], [-e, -0.02 * h], [e, -0.02 * h], [t, 0], [t, m - t], [w - e * 0.6, m - t], [w, m - e], [w, m + e], [w - e * 0.6, m + t], [t, m + t], [t, h - e * 0.7], [e, h], [-e, h], [-t, h - e * 0.7], [-t, m + t], [-w + e * 0.6, m + t], [-w, m + e], [-w, m - e], [-w + e * 0.6, m - t], [-t, m - t]];
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

/** Round about an axis: `line` runs from the foot to the top as radius and height. */
function turned(line: [number, number][], seg: number, from = 0, sweep = Math.PI * 2) {
  return new THREE.LatheGeometry(line.map(([r, y]) => new THREE.Vector2(r, y)), seg, from, sweep);
}
/** Gilded dome of sheets with raised seams. `swell` is how far it bulges over its foot. */
function dome(out: Parts, x: number, y: number, z: number, r: number, h: number, swell: number, rough: boolean, from = 0, sweep = Math.PI * 2) {
  const line: [number, number][] = [];
  const rows = rough ? 7 : 13;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, a = -swell + (Math.PI / 2 + swell) * t;
    const up = (Math.sin(a) + Math.sin(swell)) / (1 + Math.sin(swell));
    line.push([Math.max(0.02, r * Math.cos(a)), h * (up + 0.035 * Math.max(0, t - 0.8) * 5)]);
  }
  const seg = Math.round(((rough ? 20 : 56) * sweep) / (Math.PI * 2));
  const g = part(turned(line, seg, from, sweep).translate(x, y, z), GOLD, GLOW.gilt, 1);
  // Every sheet catches the light a little differently.
  const c = g.getAttribute('color'), p = g.getAttribute('position');
  for (let i = 0; i < c.count; i += 3) {
    const mx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 - x, mz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3 - z;
    const col = Math.floor(((Math.atan2(mx, mz) + Math.PI * 2 - from) / (Math.PI * 2)) * (rough ? 20 : 56) + 1e-3);
    const row = Math.floor((((p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3 - y) / h) * 9);
    const k = (col % 2 ? 0.8 : 1) * (0.94 + 0.09 * (((col * 7 + row * 13) % 5) / 5));
    for (let j = i; j < i + 3; j++) c.setXYZ(j, c.getX(j) * k, c.getY(j) * k, c.getZ(j) * k);
  }
  out.push(g);
}
function finial(out: Parts, x: number, y: number, z: number, h: number) {
  const gilt = (g: THREE.BufferGeometry) => out.push(part(g.translate(x, y, z), GOLD, GLOW.gilt, 1));
  gilt(cyl(h * 0.13, h * 0.05, h * 0.2, 0, -h * 0.04, 0, 10));
  gilt(new THREE.SphereGeometry(h * 0.1, 10, 7).translate(0, h * 0.24, 0));
  gilt(cross(h * 0.78, h * 0.07).rotateY(Math.PI / 2).translate(0, h * 0.32, 0));
}

/** Small pointed stones along the edge of a roof. */
function acroterion(x: number, y: number, z: number, s: number, put: Put) {
  put(box(s * 1.15, s * 0.35, s * 1.15, x, y + s * 0.17, z), TRIM);
  put(new THREE.CylinderGeometry(s * 0.1, s * 0.62, s * 1.3, 4).rotateY(Math.PI / 4).translate(x, y + s, z), STONE);
}

/** One of the bays beside a gable: a plain lower wall with a cross, three windows, and a frieze of rings. */
function bay(put: Put, x: number, w: number, rough: boolean) {
  const windows = [-1, 0, 1].map((i): Opening => ({ x: x + i * w * 0.215, y: 9.5, w: w * 0.15, h: 3.9 }));
  put(pierced(rect(x - w / 2, x + w / 2, LEDGE, FRIEZE), windows, 0.5, 5), STONE);
  put(box(w, LEDGE, 0.5, x, LEDGE / 2, 0.25), DARK);
  for (const o of windows) pane(o, 0.06, put, GLASS, !rough);
  if (rough) return;
  put(cross(3, 0.34).translate(x, 3, 0.55), STONE);
  // Blind arches under the ledge.
  const n = Math.round(w / 0.62);
  for (let i = 0; i < n; i++) put(box(0.3, 0.55, 0.24, x + (i + 0.5 - n / 2) * (w / n), LEDGE - 1.35, 0.6), DARK);
  put(box(w, 0.3, 0.3, x, LEDGE - 0.95, 0.62), DARK);
  for (const o of windows) put(archivolt(o.x, o.y + o.h - o.w / 2, o.w / 2, 0.17, 0.18, 0.48), TRIM);
  for (const i of [-1.5, -0.5, 0.5, 1.5]) column(x + i * w * 0.215, 9.4, 3.35, 0.14, 0.62, put);
  put(box(w * 0.86, 0.22, 0.4, x, 9.35, 0.62), TRIM);
  put(box(w, FRIEZE - 13.75, 0.28, x, 13.92, 0.6), TRIM);
  // Rings in the frieze, each with a small flower.
  const rings = Math.max(3, Math.round(w / 1.45));
  for (let i = 0; i < rings; i++) {
    const cx = x + (i + 0.5 - rings / 2) * (w / rings), cy = (FRIEZE + 15.85) / 2;
    put(new THREE.TorusGeometry(0.56, 0.1, 4, 14).translate(cx, cy, 0.52), TRIM);
    put(new THREE.TorusGeometry(0.26, 0.07, 4, 8).translate(cx, cy, 0.52), TRIM);
  }
}

/** Ledges, plinth and frieze that run along a whole wall. */
function courses(put: Put, x: number, w: number) {
  put(box(w + 0.3, 5.2, 0.95, x, -1.4, 0.2), SHADE);
  put(box(w + 0.2, 0.25, 0.8, x, 1.3, 0.25), DARK);
  put(box(w + 0.35, 0.28, 0.95, x, LEDGE, 0.3), TRIM);
  put(box(w + 0.15, 0.22, 0.75, x, LEDGE + 0.32, 0.25), STONE);
  put(box(w, EAVES - FRIEZE, 0.45, x, (EAVES + FRIEZE) / 2, 0.22), STONE);
  put(box(w + 0.5, 0.3, 1.15, x, EAVES - 0.3, 0.32), TRIM);
  put(box(w + 0.8, 0.22, 1.45, x, EAVES - 0.04, 0.32), TRIM);
}

/** Pilaster strip from the ground to the roof, with a pointed stone on top. */
function pilaster(put: Put, x: number, w: number, z = 0.35) {
  put(box(w, LEDGE, 0.9, x, LEDGE / 2, z), DARK);
  put(box(w * 0.86, EAVES - LEDGE, 0.8, x, (LEDGE + EAVES) / 2, z), STONE);
  acroterion(x, EAVES + 0.05, z, w * 0.62, put);
}

/** The bay in the middle of a side: door, tall window between columns, and the gable. */
function gable(put: Put, door: boolean, rough: boolean) {
  const w = NAVE * 2, big: Opening = { x: 0, y: 9.3, w: 3.3, h: 7 };
  const z = 0.9;
  const wall: [number, number][] = [[-w / 2, LEDGE], [w / 2, LEDGE], [w / 2, EAVES], [0, RIDGE], [-w / 2, EAVES]];
  put(pierced(wall, [big], 0.6, 10).translate(0, 0, z - 0.1), STONE);
  put(box(w, EAVES - LEDGE - 0.1, z - 0.1, 0, (LEDGE + EAVES) / 2 - 0.05, (z - 0.1) / 2 - 0.35), STONE);
  pane(big, z - 0.05, put, GLASS, !rough);
  const portal: Opening = { x: 0, y: 0.4, w: 3, h: 5.2 };
  put(pierced(rect(-w / 2, w / 2, -2, LEDGE), door ? [portal] : [], 0.9, 9).translate(0, 0, z - 0.4), DARK);
  if (door) pane(portal, z - 0.35, put, WOOD, false);
  put(box(w + 0.4, 0.34, 0.75, 0, LEDGE, z + 0.45), TRIM);
  // Sloping edges of the gable.
  const l = Math.hypot(w / 2, RIDGE - EAVES), a = Math.atan2(RIDGE - EAVES, w / 2);
  for (const s of [1, -1]) {
    put(box(l + 0.5, 0.42, 1.2, 0, 0, 0).rotateZ(-a * s).translate((s * w) / 4, (EAVES + RIDGE) / 2 + 0.2, z + 0.2), TRIM);
    if (rough) continue;
    for (let i = 0; i < 7; i++) put(box(0.3, 0.55, 0.22, s * (0.55 + i * 0.6), RIDGE - 0.95 - (0.55 + i * 0.6) * Math.tan(a), z + 0.56), TRIM);
  }
  for (const s of [1, -1]) {
    acroterion(s * (w / 2 - 0.1), EAVES + 0.1, z + 0.1, 0.8, put);
    if (rough) continue;
    for (const x of [2.35, 3.25]) column(s * x, 9.2, 4.6, 0.27, z + 0.82, put);
    put(box(2.1, 0.5, 1, s * 2.8, 9, z + 0.8), TRIM);
    put(box(2.1, 0.45, 1, s * 2.8, 14, z + 0.8), TRIM);
    put(box(0.8, LEDGE, 0.5, s * 4.35, LEDGE / 2, z + 0.6), DARK);
  }
  if (rough) return;
  put(archivolt(0, 14.65, 1.65, 0.35, 0.3, z + 0.45), TRIM);
  put(archivolt(0, 14.65, 2.35, 0.55, 0.75, z + 0.45), STONE);
  put(archivolt(0, 14.65, 2.9, 0.18, 0.85, z + 0.45), TRIM);
  put(cross(1.3, 0.18).translate(0, 18.1, z + 0.55), TRIM);
  if (door) {
    for (let i = 0; i < 3; i++) put(archivolt(0, 4.1, 1.5 + i * 0.32, 0.32, 0.28 + i * 0.16, z + 0.45), i % 2 ? TRIM : DARK);
    for (const s of [1, -1]) column(s * 1.95, 0.4, 3.7, 0.2, z + 0.75, put);
  }
}

/** Square turret at a corner with its onion dome. */
function turret(out: Parts, x: number, z: number, rough: boolean) {
  const put = facing(out, x, z, 0);
  put(box(7, 1.7, 7, 0, EAVES + 0.75, 0), STONE);
  put(box(7.5, 0.28, 7.5, 0, EAVES + 1.65, 0), TRIM);
  if (!rough) for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) acroterion(a * 3.4, EAVES + 1.75, b * 3.4, 0.62, put);
  put(cyl(4.6, 3, 0.95, 0, EAVES + 1.8, 0, 8), ZINC, GLOW.none, 0.3);
  put(cyl(2.9, 2.85, 1.3, 0, EAVES + 2.7, 0, 24), ZINC, GLOW.none, 0.3);
  put(cyl(3.1, 3.1, 0.18, 0, EAVES + 3.95, 0, 24), TRIM);
  dome(out, x, EAVES + 4.1, z, 3.3, 4.1, 0.42, rough);
  finial(out, x, EAVES + 8.2, z, 2.6);
}

/** Ring of arched windows between half-columns, as under the great dome and in the belfry. */
function arcade(out: Parts, x: number, z: number, y: number, r: number, h: number, n: number, open: boolean, rough: boolean) {
  const wide = 2 * r * Math.tan(Math.PI / n), hole: Opening = { x: 0, y: y + h * 0.1, w: wide * (open ? 0.6 : 0.5), h: h * 0.72 };
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2, put = facing(out, x + Math.sin(a) * r, z + Math.cos(a) * r, a);
    put(pierced(rect(-wide / 2, wide / 2, y, y + h), [hole], 0.55, 6).translate(0, 0, -0.55), STONE);
    if (!open) pane(hole, -0.35, put, GLASS, !rough);
    if (rough) continue;
    put(archivolt(0, hole.y + hole.h - hole.w / 2, hole.w / 2, 0.2, 0.2, -0.02), TRIM);
    put(archivolt(0, hole.y + hole.h - hole.w / 2, hole.w / 2 + 0.22, 0.2, 0.36, -0.02), STONE);
    column(wide / 2, y, h * 0.62, open ? 0.24 : 0.2, 0.02, put);
  }
}

function tower(out: Parts, rough: boolean) {
  const cx = -17.3, half = 4.75;
  // Shaft: the faces to the west, north and south stand free.
  out.push(part(box(half * 2 - 0.6, 27, half * 2 - 0.6, cx, 13.5, 0), STONE, GLOW.stone));
  const faces: [number, number, number][] = [[cx - half, 0, -Math.PI / 2], [cx, half, 0], [cx, -half, Math.PI], [cx + half, 0, Math.PI / 2]];
  faces.forEach(([x, z, turn], i) => {
    const put = facing(out, x, z, turn), free = i < 3;
    if (free) {
      const door: Opening = { x: 0, y: 0.4, w: 2.8, h: 5.4 }, tall: Opening = { x: 0, y: 9.2, w: 4.3, h: 8.6 };
      put(pierced(rect(-half, half, -2, LEDGE), i ? [] : [door], 0.7, 9).translate(0, 0, -0.35), DARK);
      put(pierced(rect(-half, half, LEDGE, 19.2), [tall], 0.7, 10).translate(0, 0, -0.35), STONE);
      if (!i) pane(door, -0.28, put, WOOD, false);
      pane(tall, -0.28, put, '#3a2f22', false);
      courses3(put, half * 2);
      if (!rough) {
        // Two lights under a round one, with panels of rings between the floors.
        put(archivolt(0, 15.65, 2.15, 0.45, 0.35, 0.3), TRIM);
        put(archivolt(0, 15.65, 2.6, 0.4, 0.55, 0.3), STONE);
        put(box(0.3, 7, 0.3, 0, 12.6, 0), TRIM);
        put(new THREE.TorusGeometry(0.75, 0.16, 5, 16).translate(0, 16.4, 0), TRIM);
        for (const s of [1, -1]) {
          put(archivolt(s * 1.08, 15, 0.8, 0.2, 0.3, -0.2), TRIM);
          for (let k = 0; k < 6; k++) for (const e of [0.55, 1.6]) put(new THREE.TorusGeometry(0.42, 0.06, 4, 10).translate(s * e, 9.9 + k * 0.98, -0.12), '#b08a4a');
          column(s * 2.6, 9, 6.2, 0.28, 0.55, put);
        }
        if (!i) for (let k = 0; k < 3; k++) put(archivolt(0, 4.4, 1.4 + k * 0.32, 0.32, 0.3 + k * 0.16, 0.3), k % 2 ? TRIM : DARK);
        for (const s of [1, -1]) put(box(1.2, 19, 0.7, s * (half - 0.55), 9.5, 0.25), s ? STONE : STONE);
      }
    }
    // Above the roof: plain faces with crosses.
    put(box(half * 2 - 0.5, 7.4, 0.5, 0, 22.9, -0.5), STONE);
    put(box(half * 2 + 0.3, 0.35, 0.9, 0, 19.3, 0), TRIM);
    put(box(half * 2 - 0.1, 0.35, 0.9, 0, 26.6, -0.35), TRIM);
    if (rough) return;
    for (const s of [1, -1]) {
      put(box(1.15, 7.8, 0.5, s * (half - 0.8), 23.1, -0.2), STONE);
      put(box(1.5, 0.3, 0.8, s * (half - 0.8), 27, -0.25), TRIM);
    }
    put(cross(3.9, 0.2).translate(0, 21, -0.22), BLACK, GLOW.none);
    put(cross(4.2, 0.12).translate(0, 20.87, -0.24), TRIM);
    for (let k = -4; k <= 4; k++) put(box(0.42, 0.6, 0.3, k * 0.78, 26, -0.18), TRIM);
  });
  // Steps up to the round belfry.
  const put = facing(out, cx, 0, 0);
  put(box(8, 0.7, 8, 0, 27.1, 0), STONE);
  put(cyl(4.9, 4.4, 0.8, 0, 27.4, 0, 8).rotateY(Math.PI / 8), STONE);
  put(cyl(4.2, 3.6, 0.9, 0, 28.1, 0, 8).rotateY(Math.PI / 8), STONE);
  put(cyl(3.6, 3.6, 0.3, 0, 28.9, 0, 24), TRIM);
  arcade(out, cx, 0, 29.1, 3.05, 4.7, 8, true, rough);
  put(cyl(1.1, 0.6, 1.3, 0, 31.4, 0, 12), '#6a5636', GLOW.none, 0.8);
  put(cyl(3.35, 3.35, 0.35, 0, 33.75, 0, 24), TRIM);
  put(cyl(3.1, 3.05, 0.5, 0, 34.05, 0, 24), STONE);
  dome(out, cx, 34.5, 0, 3.2, 3.9, 0.36, rough);
  finial(out, cx, 38.4, 0, 3);
}
/** Ledges round the tower. */
function courses3(put: Put, w: number) {
  put(box(w + 0.7, 5.2, 0.9, 0, -1.4, 0.2), SHADE);
  put(box(w + 0.7, 0.3, 0.9, 0, LEDGE, 0.2), TRIM);
  put(box(w + 0.5, 0.25, 0.7, 0, 13.4 - 4.6, 0.2), STONE);
}

function apses(out: Parts, rough: boolean) {
  const seg = rough ? 8 : 16;
  const drum = (x: number, z: number, r: number, y0: number, y1: number, color: string, code: number = GLOW.stone) => out.push(part(turned([[r, y0], [r, y1]], seg, -0.35, Math.PI + 0.7).translate(x, 0, z), color, code));
  const ring = (x: number, z: number, r: number, y: number, h: number, color = TRIM) => out.push(part(turned([[r - 0.4, y], [r, y], [r, y + h], [r - 0.6, y + h]], seg, -0.35, Math.PI + 0.7).translate(x, 0, z), color, GLOW.stone));
  // The great one in the middle is an octagon with a zinc roof.
  const great = (y0: number, y1: number, r: number, r1: number, color: string, code: number = GLOW.stone, metal = 0) => out.push(part(new THREE.CylinderGeometry(r1, r, y1 - y0, 8, 1, r1 > 0.2).rotateY(Math.PI / 8).translate(HALF_X, (y0 + y1) / 2, 0), color, code, metal));
  great(-4, 1.3, 6.4, 6.4, SHADE);
  great(1.3, LEDGE, 6, 6, DARK);
  great(LEDGE, LEDGE + 0.4, 6.35, 6.35, TRIM);
  great(LEDGE, 13.6, 5.9, 5.9, STONE);
  great(13.6, 14.1, 6.4, 6.4, TRIM);
  great(14.05, 16.6, 6.5, 0.1, ZINC, GLOW.none, 0.3);
  if (!rough) for (let i = -1; i <= 1; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 4, r = 5.9 * Math.cos(Math.PI / 8), put = facing(out, HALF_X + Math.sin(a) * r, Math.cos(a) * r, a);
    const o: Opening = { x: 0, y: 9.3, w: 1.3, h: 3.6 };
    pane(o, 0.03, put);
    put(archivolt(0, 12.25, 0.65, 0.22, 0.22, 0), TRIM);
    for (const s of [1, -1]) column(s * 0.92, 9.2, 3.1, 0.15, 0.14, put);
  }
  for (const s of [1, -1]) {
    const [x, z, r] = [HALF_X + 0.2, s * 9.3, 4.1];
    drum(x, z, r + 0.35, -4, 1.3, SHADE);
    drum(x, z, r, 1.3, LEDGE, DARK);
    ring(x, z, r + 0.35, LEDGE - 0.05, 0.35);
    drum(x, z, r - 0.05, LEDGE, 9.9, STONE);
    ring(x, z, r + 0.25, 9.8, 0.35);
    if (!rough) for (let i = 0; i < 11; i++) {
      // Small niches run round under the half dome.
      const a = ((i + 0.5) / 11) * Math.PI, put = facing(out, x + Math.sin(a) * r, z + Math.cos(a) * r, a);
      pane({ x: 0, y: 8.75, w: 0.5, h: 0.85 }, 0.02, put, '#4c4234', false);
      put(archivolt(0, 9.35, 0.25, 0.12, 0.12, 0), TRIM);
    }
    if (!rough) for (const a of [0.8, 2.34]) {
      const put = facing(out, x + Math.sin(a) * r, z + Math.cos(a) * r, a);
      pane({ x: 0, y: 3, w: 1, h: 3.2 }, 0.05, put);
      put(archivolt(0, 5.7, 0.5, 0.25, 0.2, 0), TRIM);
    }
    dome(out, x, 10.1, z, r - 0.1, 3.5, 0, rough, -0.2, Math.PI + 0.4);
  }
}

/** The whole building round its own middle, on ground at height 0. `rough` leaves out what is not seen from afar. */
export function cathedralParts(rough = false): THREE.BufferGeometry[] {
  round = rough ? 0.5 : 1;
  const out: Parts = [];
  const stone = (g: THREE.BufferGeometry, c = STONE) => out.push(part(g, c, GLOW.stone));
  stone(box(HALF_X * 2, EAVES + 4, HALF_Z * 2, 0, EAVES / 2 - 2, 0));
  // Sides: a gable between two bays, to the south and the north.
  const [bw, bx] = [HALF_X - NAVE, (HALF_X + NAVE) / 2];
  for (const [z, turn] of [[HALF_Z, 0], [-HALF_Z, Math.PI]]) {
    const put = facing(out, 0, z, turn);
    courses(put, 0, HALF_X * 2);
    for (const s of [1, -1]) {
      bay(put, s * bx, bw - 1.6, rough);
      pilaster(put, s * (HALF_X - 0.45), 1.5);
      if (!rough) pilaster(put, s * (NAVE + 0.55), 0.9);
    }
    gable(put, true, rough);
    for (let i = 0; i < 4; i++) put(box(6.4 - i * 0.7, 2.4, 3.4 - i * 0.65, 0, -1.7 + i * 0.4, 2), SHADE);
  }
  for (const [x, turn] of [[HALF_X, Math.PI / 2], [-HALF_X, -Math.PI / 2]]) {
    const put = facing(out, x, 0, turn);
    courses(put, 0, HALF_Z * 2);
    for (const s of [1, -1]) {
      pilaster(put, s * (HALF_Z - 0.45), 1.5);
      if (x < 0) bay(put, s * 9.2, 7, rough);
    }
    if (x > 0) {
      const w = NAVE * 2;
      put(pierced([[-w / 2, EAVES - 1], [w / 2, EAVES - 1], [w / 2, EAVES], [0, RIDGE], [-w / 2, EAVES]], [], 0.8), STONE);
      const l = Math.hypot(w / 2, RIDGE - EAVES), a = Math.atan2(RIDGE - EAVES, w / 2);
      for (const s of [1, -1]) put(box(l + 0.4, 0.4, 1.2, 0, 0, 0).rotateZ(-a * s).translate((s * w) / 4, (EAVES + RIDGE) / 2 + 0.2, 0.4), TRIM);
    }
  }
  // Roofs of nave and transept, which cross under the great dome.
  for (const [len, turn] of [[HALF_Z * 2 + 1.9, 0], [HALF_X * 2 + 0.8, Math.PI / 2]] as const) {
    const s = new THREE.Shape([[-NAVE - 0.2, EAVES - 0.1], [NAVE + 0.2, EAVES - 0.1], [0, RIDGE + 0.12]].map(([x, y]) => new THREE.Vector2(x, y)));
    out.push(part(new THREE.ExtrudeGeometry(s, { depth: len - 0.6, bevelEnabled: false }).translate(0, 0, -(len - 0.6) / 2).rotateY(turn), ZINC, GLOW.none, 0.3));
  }
  out.push(part(box(HALF_X * 2 - 0.4, 0.3, HALF_Z * 2 - 0.4, 0, EAVES + 0.05, 0), ZINC, GLOW.none, 0.3));
  for (const x of [-9.7, 9.7]) for (const z of [-9.6, 9.6]) turret(out, x, z, rough);
  // The great dome.
  stone(box(11.6, 3.4, 11.6, 0, 19.2, 0));
  stone(cyl(6.6, 6.1, 0.8, 0, 20.8, 0, 32), TRIM);
  arcade(out, 0, 0, 21.4, 5.45, 5.4, 12, false, rough);
  stone(cyl(5.2, 5.2, 5.4, 0, 21.4, 0, 24).scale(0.94, 1, 0.94), SHADE);
  stone(cyl(5.95, 5.95, 0.35, 0, 26.7, 0, 36), TRIM);
  stone(cyl(5.6, 5.6, 0.45, 0, 27, 0, 36));
  dome(out, 0, 27.4, 0, 5.75, 5.2, 0.12, rough);
  finial(out, 0, 32.6, 0, 3.6);
  apses(out, rough);
  tower(out, rough);
  return out;
}

/** Outline on the ground, in the same measure. */
const FOOT = [[-15, -15.2], [15, -15.2], [15.2, -13.6], [18.4, -11.8], [19, -9], [17.6, -6.2], [20.4, -2.6], [20.4, 2.6], [17.6, 6.2], [19, 9], [18.4, 11.8], [15.2, 13.6], [15, 15.2], [-15, 15.2], [-15, 5.3], [-22.6, 5.3], [-22.6, -5.3], [-15, -5.3]];

export function placeCathedral(ground: (x: number, z: number) => number, parts: THREE.BufferGeometry[], world: CollisionWorld | null, rough = false): Mirrored {
  const { x, z, yaw } = CATHEDRAL, [s, c] = [Math.sin(yaw), Math.cos(yaw)];
  const foot = FOOT.map(([u, v]) => [x + u * c + v * s, z - u * s + v * c]);
  const y = Math.max(...foot.map(([a, b]) => ground(a, b))) + 0.1;
  for (const g of cathedralParts(rough)) parts.push(g.rotateY(yaw).translate(x, y, z));
  if (world) foot.forEach(([a, b], i) => world.addSegment(a, b, ...(foot[(i + 1) % foot.length] as [number, number])));
  return { rings: [foot.flat()], base: 0, y, height: 18, tint: new THREE.Color(STONE), glazed: false };
}
