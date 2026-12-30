/**
 * The light probes of a district as they are stored in cities/<id>.light.bin, made by scripts/light/bake.mjs.
 * Probes stand in columns on a square grid, at a few heights above the ground. Where a column has none
 * (inside a building, or far from any road), its light is filled in from its neighbours on loading.
 */

/** Numbers kept of every probe: sky 4, sun by day 6, sun in the evening 6, street lamps 2. */
export const PROBE_VALUES = 18;
const MAGIC = 0x31504c54; // "TLP1"
const HEADER = 32;

/** Height above the ground of a level of probes: 0, 4, 12, 28, 60 m. */
export const levelHeight = (l: number) => 4 * (2 ** l - 1);
/** GLSL for the same in reverse. */
export const LEVEL_GLSL = 'log2(1.0 + max(agl, 0.0) * 0.25)';

export interface ProbeFile {
  /** Half the side of the district, in metres. */
  half: number;
  /** Columns along each side, and levels in each column. */
  n: number;
  levels: number;
  count: number;
  /** What a stored brightness of 1 stands for: sky, sun, lamps. */
  scale: [number, number, number];
  /** One bit for every place on the grid, level by level: is there a probe? */
  there: Uint8Array;
  /** All probes' first number, then all their second... */
  values: Uint8Array;
}

/** Numbers that are a brightness; the others are directions, stored as a share of their brightness. */
const BRIGHT = [0, 4, 5, 6, 10, 11, 12, 16];
/** Which brightnesses a direction belongs to. */
const ownerOf = (k: number) => (k < 4 ? [0] : k < 10 ? [4, 5, 6] : k < 16 ? [10, 11, 12] : [16]);
const scaleOf = (k: number) => (k < 4 ? 0 : k < 16 ? 1 : 2);

/** What a stored brightness of 1 stands for, for these probes. */
export function scalesOf(light: Float32Array): number[] {
  const count = light.length / PROBE_VALUES;
  const scale = [1e-4, 1e-4, 1e-4];
  for (const k of BRIGHT) {
    // A few probes next to a sunlit wall must not cost all others their precision.
    const all = new Float32Array(count).map((_, i) => light[i * PROBE_VALUES + k]).sort();
    scale[scaleOf(k)] = Math.max(scale[scaleOf(k)], all[Math.ceil((count - 1) * 0.999)]);
  }
  return scale;
}

/** Pack what the ray tracer found. Roots keep the steps small where it is dark. */
export function packProbes(p: Omit<ProbeFile, 'values' | 'scale' | 'count'>, light: Float32Array, scale = scalesOf(light)): Uint8Array {
  const count = light.length / PROBE_VALUES;
  const out = new Uint8Array(HEADER + p.there.length + count * PROBE_VALUES);
  const v = new DataView(out.buffer);
  [MAGIC, count, p.n, p.levels].forEach((x, i) => v.setUint32(i * 4, x, true));
  [p.half, ...scale].forEach((x, i) => v.setFloat32(16 + i * 4, x, true));
  out.set(p.there, HEADER);
  let o = HEADER + p.there.length;
  for (let k = 0; k < PROBE_VALUES; k++) {
    let last = 0;
    for (let i = 0; i < count; i++) {
      const at = i * PROBE_VALUES;
      let x: number;
      if (BRIGHT.includes(k)) x = Math.sqrt(Math.min(1, light[at + k] / scale[scaleOf(k)])) * 255;
      else {
        const own = ownerOf(k).reduce((s, b, _, l) => s + light[at + b] / l.length, 0);
        x = 128 + Math.max(-1, Math.min(1, own > 1e-6 ? light[at + k] / own / 2 : 0)) * 127;
      }
      // Neighbours are alike, so differences compress better.
      const q = Math.round(x);
      out[o++] = (q - last) & 255;
      last = q;
    }
  }
  return out;
}

export function readProbes(buf: ArrayBuffer): ProbeFile {
  const v = new DataView(buf);
  if (buf.byteLength < HEADER || v.getUint32(0, true) !== MAGIC) throw new Error('Not a light probe file');
  const [count, n, levels] = [4, 8, 12].map((o) => v.getUint32(o, true));
  const bits = Math.ceil((n * n * levels) / 8);
  if (buf.byteLength !== HEADER + bits + count * PROBE_VALUES) throw new Error('The light probe file is incomplete');
  const values = new Uint8Array(buf.slice(HEADER + bits));
  for (let k = 0, i = 0; k < PROBE_VALUES; k++) for (let last = 0, e = i + count; i < e; i++) values[i] = last = (values[i] + last) & 255;
  return {
    half: v.getFloat32(16, true), n, levels, count, scale: [20, 24, 28].map((o) => v.getFloat32(o, true)) as ProbeFile['scale'],
    there: new Uint8Array(buf, HEADER, bits), values,
  };
}

/**
 * Spread the probes over the whole grid: `sky` (brightness, direction), and for each sun `sun` (red, green, blue,
 * lamps) and `way` (direction, height of the lamps' light), four bytes for each place.
 */
export function spreadProbes(p: ProbeFile) {
  const { n, levels, count, there, values } = p;
  const cells = n * n * levels;
  const filled = new Uint8Array(cells);
  const at = new Int32Array(cells).fill(-1);
  for (let i = 0, c = 0; i < cells; i++) if (there[i >> 3] & (1 << (i & 7))) {
    at[i] = c++;
    filled[i] = 1;
  }
  const all = new Uint8Array(cells * PROBE_VALUES);
  for (let i = 0; i < cells; i++) if (at[i] >= 0) for (let k = 0; k < PROBE_VALUES; k++) all[i * PROBE_VALUES + k] = values[k * count + at[i]];

  // First the places right beside a probe, so that light stays on its own side of a house, then the rest from ever coarser averages.
  const sum = new Uint32Array(PROBE_VALUES);
  for (let l = 0; l < levels; l++) {
    const base = l * n * n;
    const beside: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const o = base + j * n + i;
      if (filled[o]) continue;
      let w = 0;
      sum.fill(0);
      for (let b = Math.max(0, j - 1); b <= Math.min(n - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(n - 1, i + 1); a++) {
        const q = base + b * n + a;
        if (at[q] < 0) continue;
        const k = a === i || b === j ? 3 : 1;
        w += k;
        for (let c = 0; c < PROBE_VALUES; c++) sum[c] += all[q * PROBE_VALUES + c] * k;
      }
      if (!w) continue;
      for (let c = 0; c < PROBE_VALUES; c++) all[o * PROBE_VALUES + c] = sum[c] / w;
      beside.push(o);
    }
    for (const o of beside) filled[o] = 1;
    for (let size = 4; ; size *= 2) {
      let missing = false;
      const done: number[] = [];
      for (let bj = 0; bj < n; bj += size) for (let bi = 0; bi < n; bi += size) {
        let w = 0, gaps = 0;
        sum.fill(0);
        for (let j = bj; j < Math.min(n, bj + size); j++) for (let i = bi; i < Math.min(n, bi + size); i++) {
          const o = base + j * n + i;
          if (!filled[o]) { gaps++; continue; }
          w++;
          for (let c = 0; c < PROBE_VALUES; c++) sum[c] += all[o * PROBE_VALUES + c];
        }
        if (!gaps) continue;
        if (!w) { missing = true; continue; }
        for (let j = bj; j < Math.min(n, bj + size); j++) for (let i = bi; i < Math.min(n, bi + size); i++) {
          const o = base + j * n + i;
          if (filled[o]) continue;
          for (let c = 0; c < PROBE_VALUES; c++) all[o * PROBE_VALUES + c] = sum[c] / w;
          done.push(o);
        }
      }
      for (const o of done) filled[o] = 1;
      if (!missing || size >= n) break;
    }
  }
  const take = (from: number[]) => {
    const out = new Uint8Array(cells * 4);
    for (let i = 0; i < cells; i++) for (let c = 0; c < 4; c++) out[i * 4 + c] = all[i * PROBE_VALUES + from[c]];
    return out;
  };
  return {
    sky: take([0, 1, 2, 3]),
    day: { sun: take([4, 5, 6, 16]), way: take([7, 8, 9, 17]) },
    evening: { sun: take([10, 11, 12, 16]), way: take([13, 14, 15, 17]) },
  };
}

/** The light of a whole city, in square tiles that are read one by one: a mark, the length of the header, the header, the tiles. */
export interface FieldHead {
  box: [number, number, number, number];
  /** Side of a tile in metres, columns along it, and levels. */
  tile: number;
  n: number;
  levels: number;
  scale: [number, number, number];
  /** Light in the open country, for tiles without probes: the numbers of one probe for every level. */
  open: number[];
  /** Where the compressed probes of each tile lie, by "column,row". */
  index: Record<string, [number, number]>;
}
const FIELD_MAGIC = 0x46504c54; // "TLPF"

export function packField(head: Pick<FieldHead, 'box' | 'tile' | 'n' | 'levels'>, parts: { key: string; there: Uint8Array; light: Float32Array; built: number }[], zip: (b: Uint8Array) => Uint8Array): Uint8Array {
  const all = new Float32Array(parts.reduce((s, p) => s + p.light.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p.light, o);
    o += p.light.length;
  }
  const scale = scalesOf(all) as FieldHead['scale'];
  const { n, levels, tile } = head;
  const index: FieldHead['index'] = {};
  const open = new Float64Array(levels * PROBE_VALUES), seen = new Float64Array(levels);
  const blobs: Uint8Array[] = [];
  let at = 0;
  for (const p of parts) {
    const raw = packProbes({ half: tile / 2, n, levels, there: p.there }, p.light, scale);
    if (p.built < 0.1) {
      const { count, values } = readProbes(raw.slice().buffer as ArrayBuffer);
      for (let i = 0, c = 0; i < n * n * levels; i++) if (p.there[i >> 3] & (1 << (i & 7))) {
        const l = Math.floor(i / (n * n));
        for (let k = 0; k < PROBE_VALUES; k++) open[l * PROBE_VALUES + k] += values[k * count + c];
        seen[l]++;
        c++;
      }
    }
    const b = zip(raw);
    index[p.key] = [at, b.length];
    at += b.length;
    blobs.push(b);
  }
  const text = new TextEncoder().encode(JSON.stringify({ ...head, scale, open: [...open].map((v, i) => Math.round(v / Math.max(1, seen[Math.floor(i / PROBE_VALUES)]))), index }));
  const out = new Uint8Array(8 + text.length + at);
  const v = new DataView(out.buffer);
  v.setUint32(0, FIELD_MAGIC, true);
  v.setUint32(4, text.length, true);
  out.set(text, 8);
  at = 8 + text.length;
  for (const b of blobs) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}
/** The header of a city's light, or null if the file holds a single district. `start` is where the tiles begin. */
export function readField(b: Uint8Array): { head: FieldHead; start: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 8 || v.getUint32(0, true) !== FIELD_MAGIC) return null;
  const start = 8 + v.getUint32(4, true);
  return { head: JSON.parse(new TextDecoder().decode(b.subarray(8, start))) as FieldHead, start };
}
/** A tile without probes, as if every place had one. */
export function openProbes({ n, levels, open, scale, tile }: FieldHead): ProbeFile {
  const count = n * n * levels;
  const values = new Uint8Array(count * PROBE_VALUES);
  for (let k = 0; k < PROBE_VALUES; k++) for (let l = 0; l < levels; l++) values.fill(open[l * PROBE_VALUES + k], k * count + l * n * n, k * count + (l + 1) * n * n);
  return { half: tile / 2, n, levels, count, scale, there: new Uint8Array(Math.ceil(count / 8)).fill(255), values };
}
