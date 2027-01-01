import { claim } from './frameWork';
import * as THREE from 'three';
import { FIELD_BLOCKS, type LightJob, type LightReply, type LightSetup, type LightTile, unpackLight } from './bounceTiles';

/** Tiles along the side of the square whose light is on the graphics card. */
const AROUND = 6;
/** Light is given this far from the player, a little less than what is always there, so that new tiles arrive in time. */
const SPARE = 80;

/** Unpacks tiles away from the thread that draws. Without a worker, or if it fails, that is done here. */
class Unpacker {
  private worker: Worker | null = null;
  private waiting = new Map<number, { job: LightJob; done(t: LightTile): void; fail(e: Error): void }>();
  private serial = 0;

  constructor(private setup: LightSetup) {
    if (typeof Worker === 'undefined') return;
    const w = new Worker(new URL('./bounceWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data: m }: MessageEvent<LightReply>) => {
      const o = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if ('tile' in m) o?.done(m.tile);
      else o?.fail(new Error(m.error));
    };
    w.onerror = () => {
      w.terminate();
      this.worker = null;
      for (const { job, done, fail } of this.waiting.values()) unpackLight(setup, job).then(done, fail);
      this.waiting.clear();
    };
    w.postMessage(setup);
    this.worker = w;
  }
  unpack(key: string, evening: boolean): Promise<LightTile> {
    const job = { id: this.serial++, key, evening };
    if (!this.worker) return unpackLight(this.setup, job);
    return new Promise((done, fail) => {
      this.waiting.set(job.id, { job, done, fail });
      this.worker!.postMessage(job);
    });
  }
  dispose() {
    this.worker?.terminate();
    this.waiting.clear();
  }
}

/** One place in the square, which shows one of the many tiles that could be there. */
interface Slot {
  col: number;
  row: number;
  /** The tile whose light is there now, and the one that was asked for last. */
  /** The tile that is on the graphics card. */
  hasCol: number;
  hasRow: number;
  wants: string;
}

/**
 * The bounced light of a whole city. Only the tiles around the player are on the graphics card, in a texture that
 * repeats: a tile that comes within reach takes the place of the one that was left behind on the other side.
 */
export class BounceField {
  readonly levels: number;
  readonly half: number;
  readonly scale: [number, number, number];
  readonly texture: THREE.Data3DTexture;
  /** Middle of the lit square, and how far it reaches. */
  readonly at = new THREE.Vector3(0, 0, 0);
  private piece: THREE.Data3DTexture;
  private slots: Slot[];
  private unpacker: Unpacker;
  private arrived: { slot: Slot; key: string; tile: LightTile }[] = [];
  private evening = false;
  /** What was asked for last. */
  private asked = { col: NaN, row: NaN, evening: false };
  private to = new THREE.Vector3();

  constructor(private setup: LightSetup) {
    const { n, levels, tile, scale } = setup.head;
    this.levels = levels;
    this.scale = scale;
    this.half = (tile * AROUND) / 2;
    const volume = (side: number) => {
      const t = new THREE.Data3DTexture(new Uint8Array(side * side * levels * FIELD_BLOCKS * 4), side, side, levels * FIELD_BLOCKS);
      t.format = THREE.RGBAFormat;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.wrapR = THREE.ClampToEdgeWrapping;
      return t;
    };
    this.texture = volume(n * AROUND);
    this.texture.needsUpdate = true;
    this.piece = volume(n);
    this.slots = Array.from({ length: AROUND * AROUND }, () => ({ col: NaN, row: NaN, hasCol: NaN, hasRow: NaN, wants: '' }));
    this.unpacker = new Unpacker(setup);
  }

  use(evening: boolean) {
    this.evening = evening;
  }

  private name = (col: number, row: number) => `${col},${row}`;

  /** Ask for the tiles around a point that are not there yet. */
  private ask(x: number, z: number) {
    const { box, tile } = this.setup.head;
    const c0 = Math.round((x - box[0]) / tile) - AROUND / 2, r0 = Math.round((z - box[1]) / tile) - AROUND / 2;
    const { asked } = this;
    if (asked.col === c0 && asked.row === r0 && asked.evening === this.evening) return;
    Object.assign(asked, { col: c0, row: r0, evening: this.evening });
    // Texture coordinates count from the origin of the world, tiles from the corner of the map.
    const place = (v: number, corner: number) => (((v + Math.round(corner / tile) + AROUND / 2) % AROUND) + AROUND) % AROUND;
    for (let row = r0; row < r0 + AROUND; row++)
      for (let col = c0; col < c0 + AROUND; col++) {
        const slot = this.slots[place(row, box[1]) * AROUND + place(col, box[0])];
        const key = this.name(col, row), wants = `${key},${this.evening}`;
        if (slot.wants === wants) continue;
        [slot.col, slot.row, slot.wants] = [col, row, wants];
        this.unpacker.unpack(key, this.evening).then(
          (t) => this.arrived.push({ slot, key: wants, tile: t }),
          (e) => console.warn(`No bounced light for tile ${key}`, e),
        );
      }
  }

  /** Put one tile that has arrived on the graphics card. False if there was none. */
  private put(renderer: THREE.WebGLRenderer, sparing: boolean): boolean {
    let a = this.arrived.shift();
    // The player may have turned round, or the time of day may have changed, since it was asked for.
    while (a && a.slot.wants !== a.key) a = this.arrived.shift();
    if (!a) return false;
    if (sparing && !claim(a.tile.byteLength)) {
      this.arrived.unshift(a);
      return false;
    }
    const { n, levels } = this.setup.head;
    const i = this.slots.indexOf(a.slot), side = n * AROUND;
    const x = (i % AROUND) * n, y = Math.floor(i / AROUND) * n;
    this.to.set(x, y, 0);
    // Also kept here, for when the graphics card forgets everything.
    const all = this.texture.image.data as Uint8Array;
    for (let l = 0; l < levels * FIELD_BLOCKS; l++) for (let j = 0; j < n; j++) all.set(a.tile.subarray((l * n + j) * n * 4, (l * n + j + 1) * n * 4), ((l * side + y + j) * side + x) * 4);
    this.piece.image.data = a.tile;
    renderer.copyTextureToTexture(this.piece, this.texture, null, this.to);
    a.slot.hasCol = a.slot.col;
    a.slot.hasRow = a.slot.row;
    return true;
  }

  /** How far from a point the light is complete. */
  private complete(x: number, z: number) {
    const { box, tile } = this.setup.head;
    let reach = this.half - tile / 2 - SPARE;
    for (const { col, row, hasCol, hasRow } of this.slots) {
      if (hasCol === col && hasRow === row) continue;
      const x0 = box[0] + col * tile, z0 = box[1] + row * tile;
      reach = Math.min(reach, Math.max(x0 - x, x - x0 - tile, z0 - z, z - z0 - tile));
    }
    return Math.max(0, reach);
  }

  /** Keep the square around the player. At most one tile is sent to the graphics card at a time. */
  follow(renderer: THREE.WebGLRenderer, x: number, z: number, dt: number) {
    this.ask(x, z);
    this.put(renderer, true);
    const reach = this.complete(x, z);
    this.at.set(x, z, Math.min(reach, this.at.z + dt * 600));
  }

  /** Have all the light around a point, before the game starts. Gives up on what takes too long. */
  async fill(renderer: THREE.WebGLRenderer, x: number, z: number) {
    this.ask(x, z);
    const end = performance.now() + 8000;
    while (this.slots.some((s) => s.hasCol !== s.col || s.hasRow !== s.row) && performance.now() < end) {
      while (this.put(renderer, false)) { /* nobody is playing yet */ }
      await new Promise((r) => setTimeout(r, 4));
    }
    this.at.set(x, z, this.complete(x, z));
  }

  dispose() {
    this.unpacker.dispose();
    this.arrived.length = 0;
    this.texture.dispose();
  }
}
