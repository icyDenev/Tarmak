import type { CityConfig } from '../config';
import { buildPatch, type Patch } from './patch';
import type { Region } from './region';
import { pointInArea } from './osmLoader';

export interface TileJob {
  id: number;
  col: number;
  row: number;
  far: boolean;
}
/** The first message a worker gets; every other one is a TileJob. */
export interface TileSetup {
  url: string;
  coarse: number;
  config: CityConfig;
  aspects: Record<string, number>;
}
export type TileReply = { id: number; patch: Patch } | { id: number; error: string } | { ready: true } | { failed: string };

/** Build one tile of a city. The terrain of the city has to be in use. Tiles beyond the edge of the map are bare land or sea. */
export async function makeTile(region: Region, config: CityConfig, aspects: Record<string, number>, { col, row, far }: Omit<TileJob, 'id'>): Promise<Patch> {
  const map = await region.tileMap(col, row);
  const outside = col < 0 || row < 0 || col >= region.cols || row >= region.rows;
  const [x0, z0, x1, z1] = region.map.bounds;
  const sea = (x: number, z: number) => {
    const px = Math.max(x0 + 3, Math.min(x1 - 3, x)), pz = Math.max(z0 + 3, Math.min(z1 - 3, z));
    return region.map.water.some((w) => w.level < 0.5 && pointInArea(px, pz, w));
  };
  return buildPatch(map, config, { aspect: (name) => aspects[name] ?? 4, spare: region.spareShops, far, lite: region.coarse > 1, built: (x, z) => region.built(x, z), sea: outside ? sea : null });
}

/** Every block of memory in a patch, to be handed over and not copied. */
export function buffersOf(value: unknown, out = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) out.add(value.buffer as ArrayBuffer);
  else if (Array.isArray(value)) {
    if (typeof value[0] === 'object') for (const v of value) buffersOf(v, out);
  } else if (value && typeof value === 'object') for (const v of Object.values(value)) buffersOf(v, out);
  return out;
}

/** Makes tiles away from the thread that draws. Without workers, or if they fail, it makes them here. */
export class TileMaker {
  private workers: Worker[] = [];
  private waiting = new Map<number, { job: TileJob; done(p: Patch): void; fail(e: Error): void }>();
  private queue: number[] = [];
  private busy = new Map<Worker, number>();
  private serial = 0;
  private here = false;

  constructor(private region: Region, private config: CityConfig, private aspects: Record<string, number>, count: number) {
    if (typeof Worker === 'undefined') {
      this.here = true;
      return;
    }
    const setup: TileSetup = { url: region.url, coarse: region.coarse, config, aspects };
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<TileReply>) => this.hear(w, e.data);
      w.onerror = () => this.lose(w);
      w.postMessage(setup);
      // Not free until it has read the map.
      this.busy.set(w, -1);
      this.workers.push(w);
    }
  }

  /** How many tiles have been asked for and are not here yet. */
  get pending() {
    return this.waiting.size;
  }

  make(col: number, row: number, far: boolean): Promise<Patch> {
    const id = this.serial++;
    return new Promise((done, fail) => {
      this.waiting.set(id, { job: { id, col, row, far }, done, fail });
      this.queue.push(id);
      this.next();
    });
  }

  private next() {
    if (this.here) {
      if (this.busyHere) return;
      const w = this.waiting.get(this.queue.shift() ?? -1);
      if (!w) return;
      this.busyHere = true;
      // A pause between tiles lets the game draw.
      setTimeout(() => makeTile(this.region, this.config, this.aspects, w.job).then(w.done, w.fail).finally(() => {
        this.waiting.delete(w.job.id);
        this.busyHere = false;
        this.next();
      }), 0);
      return;
    }
    for (const w of this.workers) {
      if (this.busy.has(w)) continue;
      const id = this.queue.shift();
      if (id === undefined) return;
      this.busy.set(w, id);
      w.postMessage(this.waiting.get(id)!.job);
    }
  }
  private busyHere = false;

  private hear(w: Worker, m: TileReply) {
    if ('failed' in m) return this.lose(w);
    if ('id' in m) {
      const o = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if ('patch' in m) o?.done(m.patch);
      else o?.fail(new Error(m.error));
    }
    this.busy.delete(w);
    this.next();
  }

  /** A worker could not start: do its work here once none is left. */
  private lose(w: Worker) {
    const id = this.busy.get(w);
    this.busy.delete(w);
    this.workers = this.workers.filter((o) => o !== w);
    w.terminate();
    if (id !== undefined && id >= 0) this.queue.unshift(id);
    this.here = !this.workers.length;
    this.next();
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    this.workers.length = 0;
    this.queue.length = 0;
    this.waiting.clear();
  }
}
