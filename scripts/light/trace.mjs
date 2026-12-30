/** Worker: follows the light that reaches a probe back to where it came from. */
import { parentPort, workerData } from 'node:worker_threads';
import { Caster } from './bvh.mjs';

/** What is kept of every probe: four numbers for the sky, six for each sun, two for the street lamps. */
export const VALUES = 18;

const { scene, probes, out, next, rays, suns, lamps, area, layer, layerSize, layerColor } = workerData;
const caster = new Caster(scene);
const { tri, color } = scene;

// ---- lamps, in squares as wide as their light reaches
const REACH = 17;
const grid = new Map();
const square = (x, z) => Math.floor(x / REACH) * 65536 + Math.floor(z / REACH);
for (let i = 0; i < lamps.length; i += 3) {
  const k = square(lamps[i], lamps[i + 2]);
  grid.set(k, [...(grid.get(k) ?? []), i]);
}
/** The pool of light under a lamp, as `cityLight` and the lamp map draw it. */
const pool = (r) => (r < 0.25 ? 0.72 - r * 0.88 : r < 0.6 ? 0.5 - ((r - 0.25) / 0.35) * 0.34 : 0.16 - ((r - 0.6) / 0.4) * 0.16);
function lampLight(x, y, z, ny) {
  let sum = 0;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      for (const i of grid.get(square(x + a * REACH, z + b * REACH)) ?? []) {
        const r = Math.hypot(lamps[i] - x, lamps[i + 2] - z) / REACH;
        if (r < 1) sum += pool(r) * Math.exp(-Math.max(y - lamps[i + 1] - 5, 0) * 0.2);
      }
  sum = Math.min(sum, 1);
  return sum * sum * 4.6 * (0.45 + 0.55 * Math.max(ny, 0));
}

/** Point, normal towards the ray and colour of what `caster` has just met. */
const at = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, r: 0, g: 0, b: 0 };
function land(ox, oy, oz, dx, dy, dz) {
  const { t, tri: k } = caster.hit, i = k * 9;
  const ux = tri[i + 3] - tri[i], uy = tri[i + 4] - tri[i + 1], uz = tri[i + 5] - tri[i + 2];
  const vx = tri[i + 6] - tri[i], vy = tri[i + 7] - tri[i + 1], vz = tri[i + 8] - tri[i + 2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = (nx * dx + ny * dy + nz * dz > 0 ? -1 : 1) / Math.hypot(nx, ny, nz);
  nx *= l; ny *= l; nz *= l;
  at.nx = nx; at.ny = ny; at.nz = nz;
  at.x = ox + dx * t + nx * 0.02; at.y = oy + dy * t + ny * 0.02; at.z = oz + dz * t + nz * 0.02;
  if (k >= 0 && color[k * 3] < 0) {
    // The ground: its colour depends on the spot.
    const u = Math.floor(((at.x - area[0]) / area[2]) * layerSize), w = Math.floor(((at.z - area[1]) / area[2]) * layerSize);
    const c = (u < 0 || w < 0 || u >= layerSize || w >= layerSize ? 5 : layer[w * layerSize + u]) * 3;
    at.r = layerColor[c]; at.g = layerColor[c + 1]; at.b = layerColor[c + 2];
  } else { at.r = color[k * 3]; at.g = color[k * 3 + 1]; at.b = color[k * 3 + 2]; }
}
const lit = (s) => {
  const cos = at.nx * s[0] + at.ny * s[1] + at.nz * s[2];
  return cos > 0 && !caster.cast(at.x, at.y, at.z, s[0], s[1], s[2], true) ? cos : 0;
};

// Directions spread evenly over the sphere; every probe turns them by an angle of its own.
const dirs = new Float32Array(rays * 3);
for (let i = 0; i < rays; i++) {
  const y = 1 - (2 * i + 1) / rays, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
  dirs.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
}

/** Sum of light and of light times direction: sky, then red, green, blue and three directions per sun, then lamps. */
const sum = new Float64Array(4 + suns.length * 6 + 4);
const first = new Float64Array(suns.length);

function probe(p) {
  const x = probes[p * 3], y = probes[p * 3 + 1], z = probes[p * 3 + 2];
  caster.seed = (p + 1) * 2654435761 | 1;
  const turn = caster.random() * Math.PI * 2, s = Math.sin(turn), c = Math.cos(turn);
  sum.fill(0);
  const L = 4 + suns.length * 6;
  for (let i = 0; i < rays; i++) {
    const dx = dirs[i * 3] * c + dirs[i * 3 + 2] * s, dy = dirs[i * 3 + 1], dz = dirs[i * 3 + 2] * c - dirs[i * 3] * s;
    const add = (o, v) => {
      sum[o] += v; sum[o + 1] += v * dx; sum[o + 2] += v * dy; sum[o + 3] += v * dz;
    };
    if (!caster.cast(x, y, z, dx, dy, dz, false)) {
      if (dy > 0) add(0, 1);
      continue;
    }
    land(x, y, z, dx, dy, dz);
    const { r, g, b, x: hx, y: hy, z: hz, nx, ny, nz } = at;
    for (let q = 0; q < suns.length; q++) first[q] = lit(suns[q]);
    let lamp = lampLight(hx, hy, hz, ny);
    let sky = 0;
    // One more leg, in a direction the surface scatters light from: the second bounce.
    const h = 2 * caster.random() - 1, a = caster.random() * Math.PI * 2, w = Math.sqrt(1 - h * h);
    let ex = nx + w * Math.cos(a), ey = ny + h, ez = nz + w * Math.sin(a);
    const l = Math.hypot(ex, ey, ez) || 1;
    ex /= l; ey /= l; ez /= l;
    let r2 = 0, g2 = 0, b2 = 0;
    if (!caster.cast(hx, hy, hz, ex, ey, ez, false)) sky = ey > 0 ? 1 : 0;
    else {
      land(hx, hy, hz, ex, ey, ez);
      r2 = at.r; g2 = at.g; b2 = at.b;
      const grey = (r2 + g2 + b2) / 3;
      sky = grey * 0.5;
      lamp += grey * lampLight(at.x, at.y, at.z, at.ny);
    }
    const grey = (r + g + b) / 3;
    add(0, grey * sky);
    add(L, grey * lamp);
    for (let q = 0; q < suns.length; q++) {
      const again = r2 + g2 + b2 > 0 ? lit(suns[q]) : 0, o = 4 + q * 6;
      const R = r * (first[q] + r2 * again), G = g * (first[q] + g2 * again), B = b * (first[q] + b2 * again);
      const v = (R + G + B) / 3;
      sum[o] += R; sum[o + 1] += G; sum[o + 2] += B;
      sum[o + 3] += v * dx; sum[o + 4] += v * dy; sum[o + 5] += v * dz;
    }
  }
  // Mean light, and twice its mean direction, so that light on a surface facing n is mean + direction · n.
  const o = p * VALUES;
  out[o] = sum[0] / rays;
  for (let k = 1; k < 4; k++) out[o + k] = (2 * sum[k]) / rays;
  for (let q = 0; q < suns.length; q++)
    for (let k = 0; k < 6; k++) out[o + 4 + q * 6 + k] = ((k < 3 ? 1 : 2) * sum[4 + q * 6 + k]) / rays;
  out[o + 16] = sum[L] / rays;
  out[o + 17] = (2 * sum[L + 2]) / rays;
}

/** Is there open air here? Going up out of a building, a ray meets its roof from below. */
function indoors(x, y, z) {
  if (!caster.cast(x, y, z, 0.013, 1, 0.017, false)) return false;
  const k = caster.hit.tri, i = k * 9;
  if (scene.solid[k] < 1) return false;
  const ux = tri[i + 3] - tri[i], uz = tri[i + 5] - tri[i + 2], vx = tri[i + 6] - tri[i], vz = tri[i + 8] - tri[i + 2];
  return uz * vx - ux * vz > 0;
}

if (workerData.check) {
  for (let i; (i = Atomics.add(next, 0, 256)) < out.length; ) {
    for (let p = i; p < Math.min(out.length, i + 256); p++) out[p] = indoors(probes[p * 3], probes[p * 3 + 1], probes[p * 3 + 2]) ? 1 : 0;
  }
} else {
  const n = probes.length / 3;
  for (let i; (i = Atomics.add(next, 0, 64)) < n; ) for (let p = i; p < Math.min(n, i + 64); p++) probe(p);
}
parentPort.postMessage('done');
