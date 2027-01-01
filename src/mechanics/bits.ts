import * as THREE from 'three';
import type { Anatomy } from './anatomy';
import type { FittedCar } from './fitting';
import { type Slot, SLOTS } from './parts';

/** What moves on its own under the skin. A corner of a shape may hang between two of them, as a hose or a spring does. */
export const BONES = ['frame', 'engine', 'crank', 'gearbox', 'clutch', 'prop', 'propF', 'diffF', 'diffR', 'radiator', 'fan', 'battery', 'rack', 'hubFL', 'hubFR', 'hubRL', 'hubRR', 'plate'] as const;
export type Bone = (typeof BONES)[number];
const at = (b: Bone) => BONES.indexOf(b);

/** Colour (as it looks), roughness 0..1, and whether it is bare metal. */
type Look = readonly [number, number, number, number, boolean];
const IRON: Look = [0.34, 0.34, 0.35, 0.6, true], ALLOY: Look = [0.66, 0.67, 0.69, 0.42, true], STEEL: Look = [0.74, 0.74, 0.75, 0.28, true], BLACK: Look = [0.09, 0.09, 0.1, 0.55, false],
  RUBBER: Look = [0.07, 0.07, 0.07, 0.85, false], RED: Look = [0.55, 0.07, 0.06, 0.4, false], YELLOW: Look = [0.85, 0.6, 0.08, 0.4, false], BLUE: Look = [0.1, 0.24, 0.5, 0.4, false],
  RUST: Look = [0.42, 0.3, 0.24, 0.7, true], FINS: Look = [0.24, 0.25, 0.26, 0.5, true], BRASS: Look = [0.72, 0.56, 0.3, 0.4, true];

type P = readonly [number, number, number];
const v3 = (p: P | THREE.Vector3) => (p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(...p));

/** A box with its edges and corners cut: 44 triangles, where three's rounded box takes 108. */
function bevelled(w: number, h: number, d: number, cut: number) {
  const pos: number[] = [], nor: number[] = [], half = [w / 2, h / 2, d / 2], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  /** Corner `s` of the box, on the face across axis `k`. */
  const on = (s: readonly number[], k: number) => new THREE.Vector3().fromArray(s.map((q, i) => q * (half[i] - (i === k ? 0 : cut))));
  const face = (points: THREE.Vector3[], out: THREE.Vector3) => {
    for (let i = 2; i < points.length; i++) {
      [a, b, c].forEach((v, j) => v.copy(points[j ? i - 2 + j : 0]));
      n.copy(b).sub(a).cross(c.clone().sub(a));
      for (const v of n.dot(out) > 0 ? [a, b, c] : [a, c, b]) {
        pos.push(v.x, v.y, v.z);
        nor.push(out.x, out.y, out.z);
      }
    }
  };
  for (let k = 0; k < 3; k++) for (const s of [1, -1]) {
    const i = (k + 1) % 3, j = (k + 2) % 3;
    const corner = (p: number, q: number) => Object.assign([0, 0, 0], { [k]: s, [i]: p, [j]: q });
    face([[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([p, q]) => on(corner(p, q), k)), new THREE.Vector3().setComponent(k, s));
    // The edge that runs along axis k, at the sides s and t of the other two.
    for (const t of [1, -1]) {
      const at = (e: number) => Object.assign([0, 0, 0], { [k]: e, [i]: s, [j]: t });
      face([on(at(1), i), on(at(1), j), on(at(-1), j), on(at(-1), i)], new THREE.Vector3().setComponent(i, s).setComponent(j, t).normalize());
    }
  }
  for (let m = 0; m < 8; m++) {
    const s = [m & 1 ? 1 : -1, m & 2 ? 1 : -1, m & 4 ? 1 : -1];
    face([0, 1, 2].map((k) => on(s, k)), new THREE.Vector3(...s).normalize());
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
}

/** Gathers shapes into one mesh. Shapes are placed where they sit in the undamaged car. */
class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly bit: number[] = [];
  readonly look: number[] = [];
  readonly index: number[] = [];
  slot: Slot = 'engine';
  /** `round` is the share of the sides and steps that curved shapes keep. */
  constructor(private readonly round: number) {}
  private few(n: number, least: number) {
    return Math.min(n, Math.max(least, Math.round(n * this.round)));
  }
  bone: Bone = 'frame';

  /** `to` and `along` hang the shape between two bones: `along` is 0 at the first and 1 at the second. */
  add(g: THREE.BufferGeometry, look: Look, to?: Bone, along?: (p: THREE.Vector3) => number) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), base = this.pos.length / 3, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.bit.push(at(this.bone), at(to ?? this.bone), to && along ? Math.round(THREE.MathUtils.clamp(along(v), 0, 1) * 255) : 0, SLOTS.indexOf(this.slot) * 2 + (look[4] ? 1 : 0));
      this.look.push(...look.slice(0, 4).map((x) => Math.round((x as number) * 255)));
    }
    const ix = g.index;
    if (ix) for (let i = 0; i < ix.count; i++) this.index.push(base + ix.getX(i));
    else for (let i = 0; i < p.count; i++) this.index.push(base + i);
    g.dispose();
  }

  box(c: P, size: P, look: Look, turn: P = [0, 0, 0], round = 0.014) {
    const g = bevelled(size[0], size[1], size[2], Math.min(round * 0.7, ...size.map((s) => s * 0.3)));
    g.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]).translate(...c);
    this.add(g, look);
  }

  /** A turned piece from `a` to `b`; `rings` are pairs of place along it, 0..1, and radius. Ends are closed. */
  turned(a: P | THREE.Vector3, b: P | THREE.Vector3, rings: readonly (readonly [number, number])[], look: Look, sides = 10, to?: Bone) {
    const from = v3(a), dir = v3(b).sub(from), length = dir.length();
    const pts: THREE.Vector2[] = [new THREE.Vector2(0, rings[0][0] * length)];
    // A double ring keeps an edge crisp, and a small step in front of it catches the light.
    for (const [t, r] of rings) pts.push(new THREE.Vector2(r, t * length));
    pts.push(new THREE.Vector2(0, rings[rings.length - 1][0] * length));
    const g = new THREE.LatheGeometry(pts, this.few(sides, 6));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())).translate(from.x, from.y, from.z);
    const d2 = length * length;
    this.add(g, look, to, to && ((p) => p.clone().sub(from).dot(dir) / d2));
  }
  /** A rod with broken edges. */
  rod(a: P | THREE.Vector3, b: P | THREE.Vector3, r: number, look: Look, sides = 8, to?: Bone) {
    const l = v3(a).distanceTo(v3(b)), e = Math.min(0.25, (r * 0.3) / l);
    this.turned(a, b, [[0, r * 0.72], [e, r], [1 - e, r], [1, r * 0.72]], look, sides, to);
  }
  /** A pipe or hose through points. */
  pipe(points: (P | THREE.Vector3)[], r: number, look: Look, { to, steps = 8, sides = 5 }: { to?: Bone; steps?: number; sides?: number } = {}) {
    steps = this.few(steps, 3);
    sides = this.few(sides, 3);
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(v3)), steps, r, sides);
    const row = sides + 1, along = new Map<string, number>();
    const p = g.getAttribute('position');
    if (to) for (let i = 0; i < p.count; i++) along.set(`${p.getX(i)},${p.getY(i)},${p.getZ(i)}`, Math.floor(i / row) / steps);
    this.add(g, look, to, to && ((q) => along.get(`${q.x},${q.y},${q.z}`) ?? 0));
  }
  /** A coil spring from `a` to `b`. */
  coil(a: THREE.Vector3, b: THREE.Vector3, r: number, wire: number, turns: number, look: Look, to?: Bone) {
    const dir = b.clone().sub(a), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()), l = dir.length();
    const pts = Array.from({ length: turns * 6 + 1 }, (_, i) => new THREE.Vector3(Math.cos((i / 6) * 6.2832) * r, (i / (turns * 6)) * l, Math.sin((i / 6) * 6.2832) * r).applyQuaternion(q).add(a));
    this.pipe(pts, wire, look, { to, steps: turns * 8, sides: 4 });
  }

  done() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor.map((n) => Math.round(n * 127))), 3, true));
    g.setAttribute('aBit', new THREE.BufferAttribute(new Uint8Array(this.bit), 4));
    g.setAttribute('aLook', new THREE.BufferAttribute(new Uint8Array(this.look), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(this.index), 1));
    return g;
  }
}

/** Where the moving parts sit when nothing is bent: the middle that each of them turns about. */
export type Rest = Record<Bone, THREE.Vector3>;
export interface Bits {
  geometry: THREE.BufferGeometry;
  rest: Rest;
  /** What the shafts turn about. */
  axes: Record<'prop' | 'propF', THREE.Vector3>;
}

/** Everything under the skin of a car with the parts that are fitted, as one mesh, and the middle of each moving part. */
export function makeBits(car: FittedCar, a: Anatomy, hubs: readonly THREE.Vector3[], parts: Partial<Record<Slot, string>>, round = 1): Bits {
  const b = new Builder(round), { layout: l } = a, R = car.body.wheelRadius;
  const rest = Object.fromEntries(BONES.map((k) => [k, new THREE.Vector3()])) as Rest, axes = { prop: new THREE.Vector3(0, 0, 1), propF: new THREE.Vector3(0, 0, 1) };
  rest.engine.copy(a.engine);
  rest.gearbox.copy(a.gearbox);
  rest.radiator.copy(a.radiator);
  rest.battery.copy(a.battery);
  if (a.diffF) rest.diffF.copy(a.diffF);
  if (a.diffR) rest.diffR.copy(a.diffR);
  engine(b, car, a, parts, rest);
  driveline(b, a, hubs, parts, rest, axes);
  cooling(b, a, parts, rest);
  hubs.forEach((h, i) => corner(b, a, h, i, R, parts, rest));
  frame(b, a, hubs, l, parts, rest);
  return { geometry: b.done(), rest, axes };
}

function engine(b: Builder, car: FittedCar, a: Anatomy, parts: Partial<Record<Slot, string>>, rest: Rest) {
  const { engine: c, half: L, layout: l } = a;
  b.slot = 'engine';
  b.bone = 'engine';
  const start = b.pos.length / 3;
  // Built along z around the origin, then turned for an engine that lies across the car.
  const pairs = l.cylinders / (l.shape === 'line4' ? 1 : 2), pitch = (L * 1.72) / pairs, z = (k: number) => (k - (pairs - 1) / 2) * pitch;
  const head = parts.engine === 'revs' ? RED : l.shape === 'v8' ? BLUE : BLACK;
  if (l.shape === 'flat6') {
    b.box([0, -0.02, 0], [0.24, 0.2, L * 2], ALLOY);
    for (const s of [1, -1]) {
      for (let k = 0; k < pairs; k++) for (let f = 0; f < 3; f++) b.box([s * (0.14 + f * 0.032), -0.01, z(k)], [0.014, 0.17, pitch * 0.9], ALLOY, [0, 0, 0], 0.005);
      b.box([s * 0.28, -0.01, 0], [0.1, 0.19, L * 1.86], ALLOY);
      b.box([s * 0.345, -0.01, 0], [0.05, 0.15, L * 1.74], head, [0, 0, 0], 0.02);
      for (let k = 0; k < pairs; k++) b.pipe([[s * 0.27, 0.08, z(k)], [s * 0.24, 0.19, z(k)], [s * 0.12, 0.24, z(k) * 0.8]], 0.022, ALLOY, { steps: 5 });
    }
  } else if (l.shape === 'line4') {
    b.box([0, -0.08, 0], [0.22, 0.28, L * 2], IRON);
    b.box([0.01, 0.1, 0], [0.24, 0.1, L * 2], ALLOY);
    b.box([0.01, 0.175, 0], [0.19, 0.06, L * 1.9], head, [0, 0, 0], 0.02);
    for (let k = 0; k < pairs; k++) {
      b.rod([0.01, 0.19, z(k)], [0.01, 0.225, z(k)], 0.02, BLACK, 8);
      b.pipe([[0.1, 0.1, z(k)], [0.2, 0.12, z(k)], [0.25, 0.04, z(k) * 0.8]], 0.022, ALLOY, { steps: 5 });
    }
    b.rod([0.26, 0.03, -L * 0.85], [0.26, 0.03, L * 0.85], 0.05, BLACK, 10);
  } else {
    b.box([0, -0.08, 0], [0.26, 0.24, L * 2], l.shape === 'v8' ? IRON : ALLOY);
    for (const s of [1, -1]) {
      b.box([s * 0.15, 0.07, 0], [0.17, 0.26, L * 1.9], l.shape === 'v8' ? IRON : ALLOY, [0, 0, -s * 0.72]);
      b.box([s * 0.245, 0.155, 0], [0.16, 0.06, L * 1.84], head, [0, 0, -s * 0.72], 0.022);
      for (let k = 0; k < pairs; k++) {
        b.pipe([[s * 0.1, 0.18, z(k)], [s * 0.05, 0.25, z(k)], [-s * 0.03, 0.25, z(k) * 0.9]], 0.022, ALLOY, { steps: 5 });
        b.rod([s * 0.255, 0.18, z(k)], [s * 0.285, 0.213, z(k)], 0.016, BRASS, 7);
      }
    }
  }
  // What the air comes through: a plenum on top, or a fan with a belt.
  if (l.shape !== 'line4') {
    if (parts.engine === 'blower') {
      b.box([0, 0.27, 0], [0.2, 0.15, L * 1.5], ALLOY, [0, 0, 0], 0.03);
      for (let k = 0; k < 6; k++) b.box([0, 0.35, (k - 2.5) * L * 0.24], [0.17, 0.02, 0.016], ALLOY, [0, 0, 0], 0.004);
      b.rod([0, 0.26, L * 0.75], [0, 0.26, L * 1.06], 0.055, STEEL, 12);
    } else b.box([0, 0.265, 0], [0.19, 0.08, L * 1.5], BLACK, [0, 0, 0], 0.03);
    b.rod([0, 0.26, L * 0.7], [0, 0.26, L * 1.05], 0.045, BLACK, 10);
  }
  // Sump, oil filter, alternator.
  b.box([0, -0.235, -L * 0.1], [0.2, 0.09, L * 1.6], ALLOY, [0, 0, 0], 0.025);
  b.rod([0.14, -0.17, L * 0.5], [0.23, -0.19, L * 0.5], 0.042, YELLOW, 10);
  b.turned([-0.2, 0.02, L * 0.7], [-0.2, 0.02, L * 1.02], [[0, 0.05], [0.1, 0.065], [0.9, 0.065], [1, 0.05]], ALLOY, 12);
  // Headers gather below.
  const turbo = l.blown || parts.engine === 'turbo';
  for (const s of l.shape === 'line4' ? [-1] : [1, -1]) {
    const x = l.shape === 'flat6' ? 0.28 : l.shape === 'line4' ? 0.11 : 0.24, y = l.shape === 'flat6' ? -0.11 : l.shape === 'line4' ? 0.08 : 0.04;
    for (let k = 0; k < pairs; k++) b.pipe([[s * x, y, z(k)], [s * (x + 0.08), y - 0.05, z(k)], [s * (x + 0.05), y - 0.16, z(k) * 0.55 - L * 0.3], [s * (x - 0.02), -0.2, -L * 0.75]], 0.019, RUST, { steps: 7 });
    if (!turbo) continue;
    // The snail: exhaust turns the wheel in the near half, and the far half pushes air.
    const big = parts.engine === 'bigturbo' ? 1.3 : 1, ty = y - 0.02, tz = -L * 0.2, tx = s * (x + 0.13);
    b.add(new THREE.TorusGeometry(0.052 * big, 0.028 * big, 7, 12).translate(tx, ty, tz), RUST);
    b.add(new THREE.TorusGeometry(0.052 * big, 0.027 * big, 7, 12).translate(tx, ty, tz + 0.1), ALLOY);
    b.turned([tx, ty, tz - 0.05], [tx, ty, tz + 0.16], [[0, 0.03 * big], [0.2, 0.045 * big], [0.45, 0.026], [0.6, 0.026], [0.8, 0.045 * big], [1, 0.034 * big]], ALLOY, 12);
    b.pipe([[tx, ty + 0.06, tz + 0.1], [tx, ty + 0.17, tz + 0.12], [s * 0.1, 0.24, L * 0.6]], 0.026, parts.engine ? BLUE : BLACK, { steps: 8 });
  }
  // Pulleys and the belt around them.
  const front = L + 0.045;
  const wheel = (x: number, y: number, r: number) => b.turned([x, y, L - 0.005], [x, y, front + 0.012], [[0, r * 0.5], [0.3, r * 0.94], [0.45, r], [0.85, r], [1, r * 0.85]], STEEL, 16);
  b.bone = 'crank';
  wheel(0, -0.1, 0.075);
  // Spokes show that it turns.
  for (let k = 0; k < 3; k++) b.box([Math.cos(k * 2.1) * 0.036, -0.1 + Math.sin(k * 2.1) * 0.036, front + 0.016], [0.022, 0.022, 0.012], BLACK, [0, 0, 0], 0.004);
  b.bone = 'engine';
  wheel(-0.2, 0.02, 0.035);
  wheel(0.13, 0.06, 0.05);
  const belt = new THREE.CatmullRomCurve3([[0.07, -0.12], [0.185, 0.04], [0.14, 0.11], [0, 0.085], [-0.2, 0.06], [-0.238, 0.01], [-0.15, -0.08], [0, -0.178]].map(([x, y]) => new THREE.Vector3(x, y, front)), true);
  b.add(new THREE.TubeGeometry(belt, 32, 0.008, 5, true), RUBBER);

  const q = new THREE.Matrix4();
  if (l.across) q.makeRotationY(Math.PI / 2);
  // Keep it under the bonnet: a smaller car has a smaller engine.
  const size = Math.min(1, car.body.width / 1.86);
  q.scale(new THREE.Vector3(size, size, size)).setPosition(c);
  const v = new THREE.Vector3();
  for (let i = start; i < b.pos.length / 3; i++) {
    v.fromArray(b.pos, i * 3).applyMatrix4(q).toArray(b.pos, i * 3);
    v.fromArray(b.nor, i * 3).transformDirection(q).toArray(b.nor, i * 3);
  }
  rest.crank.set(0, -0.1, L).applyMatrix4(q);
}

function driveline(b: Builder, a: Anatomy, hubs: readonly THREE.Vector3[], parts: Partial<Record<Slot, string>>, rest: Rest, axes: Bits['axes']) {
  const { engine: e, half: L, gearbox: g, layout: l } = a;
  const axis = l.across ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);
  const strongBox = parts.gearbox ? STEEL : ALLOY;
  // The bell between engine and gearbox hides the flywheel; its ring of teeth looks out.
  b.slot = 'clutch';
  b.bone = 'clutch';
  const bell = e.clone().addScaledVector(axis, L).setY(g.y + 0.02), end = bell.clone().addScaledVector(axis, 0.15);
  rest.clutch.copy(bell);
  b.turned(bell.clone().addScaledVector(axis, -0.012), bell.clone().addScaledVector(axis, 0.03), [[0, 0.1], [0.25, 0.145], [0.75, 0.145], [1, 0.1]], parts.clutch ? BRASS : IRON, 20);
  b.turned(bell.clone().addScaledVector(axis, 0.03), end, [[0, 0.11], [0.05, 0.15], [0.4, 0.145], [1, 0.1]], ALLOY, 14);
  b.slot = 'gearbox';
  b.bone = 'gearbox';
  const long = l.across ? 0.17 : l.engine === 'mid' ? 0.34 : 0.4, tail = end.clone().addScaledVector(axis, long);
  b.turned(end, tail, [[0, 0.1], [0.04, 0.115], [0.3, 0.1], [0.34, 0.11], [0.4, 0.11], [0.44, 0.09], [0.8, 0.075], [0.84, 0.085], [0.95, 0.085], [1, 0.05]], strongBox, 12);
  const mid = end.clone().addScaledVector(axis, long * 0.4);
  b.box([mid.x, mid.y - 0.09, mid.z], l.across ? [long * 0.7, 0.05, 0.16] : [0.16, 0.05, long * 0.7], IRON);
  for (let k = 0; k < 4; k++) {
    const p = end.clone().addScaledVector(axis, long * (0.12 + k * 0.1));
    b.box([p.x, p.y + 0.112, p.z], l.across ? [0.014, 0.022, 0.09] : [0.09, 0.022, 0.014], strongBox, [0, 0, 0], 0.005);
  }
  const diff = (d: THREE.Vector3, bone: 'diffF' | 'diffR') => {
    b.slot = 'diff';
    b.bone = bone;
    const shell = parts.diff ? (parts.diff === 'welded' ? RUST : RED) : IRON;
    b.add(new THREE.SphereGeometry(0.115, 12, 8).scale(0.95, 1, 1).translate(d.x, d.y, d.z), shell);
    b.turned([d.x - 0.17, d.y, d.z], [d.x + 0.17, d.y, d.z], [[0, 0.045], [0.06, 0.06], [0.3, 0.07], [0.7, 0.07], [0.94, 0.06], [1, 0.045]], shell, 12);
    // Cooling ribs on its cover.
    for (let k = -2; k <= 2; k++) b.box([d.x + k * 0.03, d.y, d.z - 0.112], [0.008, 0.12, 0.022], ALLOY, [0, 0, 0], 0.003);
  };
  if (a.diffF) diff(a.diffF, 'diffF');
  if (a.diffR) diff(a.diffR, 'diffR');
  b.slot = 'shafts';
  const steel = parts.shafts ? STEEL : IRON;
  // The long shaft to the other axle, with a joint at each end.
  const prop = (bone: 'prop' | 'propF', from: THREE.Vector3, to: THREE.Vector3) => {
    rest[bone].copy(from).add(to).multiplyScalar(0.5);
    axes[bone].copy(to).sub(from).normalize();
    const d = to.clone().sub(from), n = d.length(), e1 = 0.05 / n;
    b.bone = bone;
    b.turned(from, to, [[0, 0.028], [e1, 0.042], [e1 * 1.6, 0.03], [e1 * 2.4, 0.036], [1 - e1 * 2.4, 0.036], [1 - e1 * 1.6, 0.03], [1 - e1, 0.042], [1, 0.028]], steel, 10);
  };
  if (l.engine === 'front' && a.diffR) {
    const to = a.diffR.clone().add(new THREE.Vector3(0, 0, 0.13));
    prop('prop', tail, to);
  }
  if (a.diffF && a.diffR) prop('propF', new THREE.Vector3(a.diffF.x, tail.y, tail.z + 0.12), a.diffF.clone().add(new THREE.Vector3(0, 0, -0.13)));
  hubs.forEach((h, i) => {
    const d = i < 2 ? a.diffF : a.diffR;
    if (!d) return;
    const s = Math.sign(h.x);
    b.bone = i < 2 ? 'diffF' : 'diffR';
    const from = new THREE.Vector3(d.x + s * 0.17, d.y, d.z), to = new THREE.Vector3(h.x - s * 0.1, h.y, h.z);
    // Rubber boots cover the joints. The outer end goes where the wheel goes.
    const end = (['hubFL', 'hubFR', 'hubRL', 'hubRR'] as const)[i];
    b.turned(from, to, [[0, 0.04], [0.05, 0.05], [0.1, 0.046], [0.13, 0.05], [0.17, 0.034], [0.2, 0.02]], RUBBER, 10, end);
    b.turned(from, to, [[0.19, 0.016], [0.2, 0.018], [0.8, 0.018], [0.81, 0.016]], steel, 8, end);
    b.turned(from, to, [[0.8, 0.02], [0.84, 0.034], [0.88, 0.05], [0.91, 0.046], [0.95, 0.052], [1, 0.04]], RUBBER, 10, end);
  });
}

function cooling(b: Builder, a: Anatomy, parts: Partial<Record<Slot, string>>, rest: Rest) {
  const { radiator: r, engine: e, half: L, layout: l } = a;
  const big = parts.cooling ? 1.12 : 1, w = 0.66 * big, h = 0.34 * big, deep = parts.cooling ? 0.06 : 0.04;
  b.slot = 'cooling';
  b.bone = 'radiator';
  // The core with its rows of fins between two tanks.
  b.box([r.x, r.y, r.z], [w, h, deep * 0.7], FINS, [0, 0, 0], 0.006);
  for (let k = 0; k < 9; k++) b.box([r.x, r.y + (k - 4) * h * 0.108, r.z], [w * 0.98, 0.009, deep], ALLOY, [0, 0, 0], 0.003);
  for (const s of [1, -1]) b.box([s * w * 0.52, r.y, r.z], [0.05, h * 1.04, deep * 1.5], parts.cooling ? ALLOY : BLACK, [0, 0, 0], 0.016);
  b.box([r.x, r.y + h * 0.54, r.z], [w * 1.08, 0.03, deep * 1.3], ALLOY, [0, 0, 0], 0.008);
  if (parts.cooling === 'race') {
    b.box([0, r.y - h * 0.5 - 0.09, r.z + 0.02], [0.34, 0.11, 0.04], BRASS, [0, 0, 0], 0.01);
  }
  b.add(new THREE.TorusGeometry(0.135, 0.01, 6, 20).translate(0, r.y, r.z - 0.07), BLACK);
  b.bone = 'fan';
  rest.fan.set(0, r.y, r.z - 0.065);
  for (let k = 0; k < 7; k++) {
    const t = (k / 7) * 6.2832;
    const g = bevelled(0.04, 0.1, 0.008, 0.002).rotateY(0.5).translate(0, 0.075, 0).rotateZ(t).translate(0, r.y, r.z - 0.065);
    b.add(g, BLACK);
  }
  b.rod([0, r.y, r.z - 0.09], [0, r.y, r.z - 0.05], 0.034, BLACK, 10);
  // Hoses stretch between the radiator and the engine.
  b.bone = 'radiator';
  const near = l.across ? e.z + 0.15 : e.z + L;
  for (const [s, y0, y1] of [[1, h * 0.38, 0.14], [-1, -h * 0.38, -0.08]] as const) {
    const points: P[] = l.engine === 'mid'
      ? [[s * w * 0.5, r.y + y0, r.z - 0.05], [s * 0.4, 0.2, r.z - 0.5], [s * 0.4, 0.17, 0], [s * 0.3, 0.2, near - 0.1], [s * 0.12, e.y + y1 * 0.5, near]]
      : [[s * w * 0.5, r.y + y0, r.z - 0.04], [s * w * 0.42, r.y + y0, r.z - 0.14], [s * 0.15, e.y + y1, (near + r.z) / 2 - 0.02], [s * 0.1, e.y + y1, near]];
    b.pipe(points, 0.024, RUBBER, { to: 'engine', steps: l.engine === 'mid' ? 18 : 12, sides: 7 });
  }
  const { battery: c } = a;
  b.bone = 'battery';
  b.slot = 'engine';
  b.box([c.x, c.y, c.z], [0.17, 0.17, 0.25], BLACK, [0, 0, 0], 0.012);
  b.box([c.x, c.y + 0.085, c.z], [0.16, 0.02, 0.24], [0.5, 0.5, 0.52, 0.5, false], [0, 0, 0], 0.006);
  for (const s of [1, -1]) b.rod([c.x, c.y + 0.09, c.z + s * 0.08], [c.x, c.y + 0.12, c.z + s * 0.08], 0.013, s > 0 ? RED : BRASS, 8);
}

function corner(b: Builder, a: Anatomy, h: THREE.Vector3, i: number, R: number, parts: Partial<Record<Slot, string>>, rest: Rest) {
  const s = Math.sign(h.x), front = i < 2, hub = (['hubFL', 'hubFR', 'hubRL', 'hubRR'] as const)[i];
  rest[hub].copy(h);
  const inX = s * (Math.abs(h.x) - 0.36), low = h.y - R * 0.36;
  const strut = front && (a.layout.shape === 'flat6' || a.layout.across);
  b.slot = 'springs';
  // The carrier of the wheel, with the seat of its bearing.
  b.bone = hub;
  b.box([h.x - s * 0.1, h.y, h.z], [0.05, R * 0.8, 0.09], ALLOY, [0, 0, 0], 0.016);
  b.rod([h.x - s * 0.15, h.y, h.z], [h.x - s * 0.06, h.y, h.z], 0.05, IRON, 12);
  b.bone = 'frame';
  const arm = (y: number, x: number, r: number) => {
    const ball = new THREE.Vector3(h.x - s * 0.11, y, h.z);
    for (const z of [0.17, -0.17]) b.rod([x, y + 0.015, h.z + z], ball, r, IRON, 8, hub);
    // Rubber bushes where it is bolted on.
    for (const z of [0.17, -0.17]) b.rod([x, y + 0.015, h.z + z - 0.025], [x, y + 0.015, h.z + z + 0.025], r * 1.7, RUBBER, 9);
  };
  arm(low, inX, 0.017);
  if (!strut) arm(h.y + R * 0.34, s * (Math.abs(h.x) - 0.3), 0.013);
  // Spring around its damper: on a strut it stands on the carrier, otherwise on the lower arm.
  const foot = strut ? new THREE.Vector3(h.x - s * 0.13, h.y + 0.04, h.z) : new THREE.Vector3(h.x - s * 0.19, low + 0.03, h.z - 0.03);
  const top = new THREE.Vector3(h.x - s * 0.24, h.y + (front ? 0.42 : 0.36), h.z - 0.02);
  const at = (t: number) => top.clone().lerp(foot, t);
  const coil = parts.springs ? (parts.springs === 'rally' ? BLUE : YELLOW) : BLACK;
  b.rod(at(0), at(0.55), 0.011, STEEL, 8, hub);
  b.rod(at(0.5), foot, 0.026, parts.springs ? RED : BLACK, 10, hub);
  // Both halves hang between the body and the wheel, each by its own share, so the spring closes as the wheel rises.
  b.coil(at(0.06), at(0.72), 0.05, parts.springs === 'track' ? 0.0085 : 0.0065, parts.springs === 'rally' ? 6 : 5, coil, hub);
  b.rod(at(-0.02), at(0.05), 0.062, IRON, 12);
}

function frame(b: Builder, a: Anatomy, hubs: readonly THREE.Vector3[], l: Anatomy['layout'], parts: Partial<Record<Slot, string>>, rest: Rest) {
  const [fl, , rl] = hubs, r = a.radiator;
  b.bone = 'frame';
  // Rails that carry it all, from the nose to the tail, and a beam under each axle.
  b.slot = 'guard';
  for (const s of [1, -1]) b.box([s * 0.42, fl.y - 0.02, (r.z + fl.z - 0.5) / 2], [0.06, 0.09, r.z - fl.z + 0.5], IRON, [0, 0, 0], 0.01);
  for (const z of [fl.z, rl.z]) b.box([0, fl.y - 0.16, z - 0.14], [0.8, 0.045, 0.08], IRON, [0, 0, 0], 0.012);
  // Anti-roll bars: one springy rod across, with an arm back to each wheel.
  b.slot = 'bars';
  const stiff = (end: 0 | 1) => (parts.bars === 'both' || parts.bars === (end ? 'rear' : 'front') ? 0.018 : 0.011);
  for (const end of [0, 1] as const) {
    const h = hubs[end * 2], z = h.z + (end ? -0.3 : 0.26), y = h.y - 0.1, x = Math.abs(h.x) - 0.3;
    const look = parts.bars && stiff(end) > 0.012 ? RED : STEEL;
    b.pipe([[x, y, z], [x * 0.5, y, z], [-x * 0.5, y, z], [-x, y, z]], stiff(end), look, { steps: 6 });
    if (parts.bars !== 'off') for (const s of [1, -1]) b.rod([s * x, y, z], [s * (Math.abs(h.x) - 0.14), h.y - 0.1, h.z + (end ? -0.06 : 0.06)], stiff(end), look, 7, (['hubFL', 'hubFR', 'hubRL', 'hubRR'] as const)[end * 2 + (s > 0 ? 0 : 1)]);
  }
  // Steering: a rack across the car and a rod to each front wheel.
  b.slot = 'springs';
  b.bone = 'rack';
  const ry = fl.y - 0.06, rz = fl.z - 0.2, rx = Math.abs(fl.x) - 0.38;
  rest.rack.set(0, ry, rz);
  b.rod([-rx, ry, rz], [rx, ry, rz], 0.025, ALLOY, 10);
  for (const s of [1, -1]) {
    b.turned([s * rx * 0.72, ry, rz], [s * rx, ry, rz], [[0, 0.03], [0.2, 0.04], [0.4, 0.032], [0.6, 0.04], [0.8, 0.03], [1, 0.02]], RUBBER, 9);
    b.rod([s * rx, ry, rz], [s * (Math.abs(fl.x) - 0.12), fl.y - 0.05, fl.z - 0.12], 0.009, STEEL, 7, s > 0 ? 'hubFL' : 'hubFR');
  }
  // Brake booster and the lines to the wheels.
  b.slot = 'brakes';
  b.bone = 'frame';
  const by = fl.y + 0.34, bz = fl.z - 0.42;
  b.turned([0.42, by, bz], [0.42, by, bz + 0.1], [[0, 0.06], [0.15, 0.1], [0.6, 0.1], [1, 0.05]], BLACK, 14);
  b.rod([0.42, by, bz + 0.1], [0.42, by, bz + 0.2], 0.022, ALLOY, 8);
  b.box([0.42, by + 0.045, bz + 0.15], [0.05, 0.05, 0.09], [0.7, 0.68, 0.6, 0.5, false], [0, 0, 0], 0.01);
  hubs.forEach((h, i) => b.pipe([[0.42, by - 0.02, bz + 0.17], [0.36, h.y - 0.1, bz], [Math.sign(h.x) * 0.3, h.y - 0.12, h.z + 0.1], [h.x - Math.sign(h.x) * 0.1, h.y + 0.05, h.z + 0.06]], 0.006, parts.brakes ? RED : BRASS, { steps: 9, sides: 5, to: (['hubFL', 'hubFR', 'hubRL', 'hubRR'] as const)[i] }));
  // Exhaust.
  b.slot = 'engine';
  const ez = a.engine.z - a.half, tail = rl.z - (l.engine === 'mid' ? 0.5 : 0.66), y = rl.y - 0.13;
  const sides = l.shape === 'line4' ? [-1] : [1, -1];
  for (const s of sides) {
    const x = s * 0.2;
    if (l.engine === 'mid') b.pipe([[s * 0.24, a.engine.y - 0.2, a.engine.z - a.half * 0.75], [s * 0.34, y + 0.02, rl.z - 0.1], [s * 0.38, y + 0.02, tail + 0.14]], 0.03, STEEL, { steps: 10, sides: 8 });
    else b.pipe([[x, a.engine.y - 0.2, ez + 0.08], [x, 0.19, ez - 0.35], [x, 0.18, (ez + rl.z) / 2], [x * 1.5, 0.2, rl.z + 0.3], [x * 1.9, y + 0.02, rl.z - 0.25], [x * 1.9, y + 0.02, tail + 0.14]], 0.028, RUST, { steps: 14, sides: 7 });
    if (l.engine === 'front') b.turned([x, 0.18, (ez + rl.z) / 2 + 0.16], [x, 0.18, (ez + rl.z) / 2 - 0.16], [[0, 0.03], [0.2, 0.06], [0.8, 0.06], [1, 0.03]], STEEL, 10);
    b.turned([x * 1.9, y + 0.02, tail + 0.28], [x * 1.9, y + 0.02, tail], [[0, 0.04], [0.12, 0.075], [0.88, 0.075], [1, 0.04]], STEEL, 12);
  }
  b.bone = 'plate';
  rest.plate.set(0, fl.y - 0.2, fl.z + 0.3);
  if (parts.guard === 'skid') {
    b.slot = 'guard';
    b.box([0, 0.15, fl.z + 0.2], [0.86, 0.012, 1], ALLOY, [0.02, 0, 0], 0.005);
    for (let k = -2; k <= 2; k++) b.box([k * 0.17, 0.143, fl.z + 0.2], [0.02, 0.012, 0.9], ALLOY, [0.02, 0, 0], 0.004);
  }
}
