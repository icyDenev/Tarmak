import * as THREE from 'three';

/** Numbers per run: middle and radius of a ball round it, then its first index and how many it has. */
const STRIDE = 6;

/** The ball round some corners: middle and radius. */
function ballOf(position: ArrayLike<number>, from: number, to: number, corner: (k: number) => number) {
  const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let k = from; k < to; k++) for (let c = 0; c < 3; c++) {
    const v = position[corner(k) * 3 + c];
    if (v < a[c]) a[c] = v;
    if (v > b[c]) b[c] = v;
  }
  const [x, y, z] = a.map((v, c) => (v + b[c]) / 2);
  return [x, y, z, Math.hypot(b[0] - x, b[1] - y, b[2] - z)];
}
/** Runs for a mesh without an index whose things begin at `starts` and stay in that order. */
export function runsOf(position: ArrayLike<number>, starts: number[]): Float32Array {
  const end = position.length / 3;
  return new Float32Array(starts.flatMap((from, i) => {
    const to = starts[i + 1] ?? end;
    return [...ballOf(position, from, to, (k) => k), from, to - from];
  }));
}

/** Place of a cell of an 8 by 8 board along a curve that only ever steps to a neighbour. */
function along(x: number, y: number) {
  let d = 0;
  for (let s = 4; s > 0; s >>= 1) {
    const rx = x & s ? 1 : 0, ry = y & s ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) [x, y] = [7 - x, 7 - y];
      [x, y] = [y, x];
    }
  }
  return d;
}

/**
 * Put the triangles of a mesh in an order where things that stand together follow each other, so that one stretch
 * of them holds all that is in view. `starts` is where each thing begins in `index`. Returns the runs and the new order.
 */
export function orderRuns(position: number[], index: number[], starts: number[]): { runs: Float32Array; index: number[] } {
  const things: { ball: number[]; from: number; to: number; key: number }[] = [];
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  starts.forEach((from, i) => {
    const to = starts[i + 1] ?? index.length;
    if (to === from) return;
    const ball = ballOf(position, from, to, (k) => index[k]), [x, , z] = ball;
    things.push({ ball, from, to, key: 0 });
    for (const [c, v] of [[0, x], [1, z]]) {
      lo[c] = Math.min(lo[c], v);
      hi[c] = Math.max(hi[c], v);
    }
  });
  const cell = (v: number, c: number) => Math.min(7, Math.floor(((v - lo[c]) / (hi[c] - lo[c] || 1)) * 8));
  for (const t of things) t.key = along(cell(t.ball[0], 0), cell(t.ball[2], 1));
  things.sort((a, b) => a.key - b.key);
  const runs = new Float32Array(things.length * STRIDE), out: number[] = [];
  things.forEach((t, i) => {
    runs.set([...t.ball, out.length, t.to - t.from], i * STRIDE);
    for (let k = t.from; k < t.to; k++) out.push(index[k]);
  });
  return { runs, index: out };
}

const view = new THREE.Matrix4(), frustum = new THREE.Frustum();
let of: THREE.Camera | null = null;
const was = new Float64Array(20);
/** Set `frustum` for a camera, unless it still looks the same way as for the mesh before. */
function look(camera: THREE.Camera) {
  const a = camera.matrixWorldInverse.elements, b = camera.projectionMatrix.elements;
  let same = of === camera;
  for (let i = 0; same && i < 16; i++) same = was[i] === a[i];
  same &&= was[16] === b[0] && was[17] === b[5] && was[18] === b[8] && was[19] === b[9];
  if (same) return;
  of = camera;
  was.set(a);
  was[16] = b[0]; was[17] = b[5]; was[18] = b[8]; was[19] = b[9];
  frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}
/** Have a mesh draw the stretch from its first to its last run that is in the camera's view, and no further away than `reach`. */
export function pickRuns(g: THREE.BufferGeometry, runs: Float32Array, camera: THREE.Camera, reach = Infinity) {
  look(camera);
  const { planes } = frustum, e = camera.matrixWorld.elements;
  let from = -1, to = -1;
  for (let i = 0; i < runs.length; i += STRIDE) {
    const x = runs[i], y = runs[i + 1], z = runs[i + 2], r = runs[i + 3];
    if (reach < Infinity) {
      const dx = x - e[12], dz = z - e[14], far = reach + r;
      if (dx * dx + dz * dz > far * far) continue;
    }
    // The four sides only: a mirror's camera has a near plane of its own.
    let seen = true;
    for (let k = 0; seen && k < 4; k++) {
      const { normal: n, constant } = planes[k];
      seen = n.x * x + n.y * y + n.z * z + constant >= -r;
    }
    if (!seen) continue;
    if (from < 0) from = runs[i + 4];
    to = runs[i + 4] + runs[i + 5];
  }
  // Nothing to draw is a negative count: three then leaves the draw call out.
  g.drawRange.start = Math.max(0, from);
  g.drawRange.count = from < 0 ? -1 : to - from;
}
