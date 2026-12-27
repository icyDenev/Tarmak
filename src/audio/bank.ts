import index from './sounds/index.json';

export type SoundId = keyof typeof index;
export interface Sound {
  buffer: AudioBuffer;
  /** Length of the seamless part in seconds; 0 for one-shots. */
  loop: number;
  /** Engine speed of an engine loop when played at its natural rate. */
  rpm: number;
}

const files = import.meta.glob<string>('./sounds/*.mp3', { query: '?url', import: 'default', eager: true });
/** Every loop file starts and ends with a little of the loop's other end, to hide the gaps MP3 adds. */
const LEAD = 0.05;

/** The recordings, fetched from the offline cache and decoded once. */
export class SoundBank {
  private sounds = new Map<SoundId, Sound>();
  private bytes = new Map<SoundId, Promise<ArrayBuffer>>();

  /** Start downloading. Needs no audio permission, so it can run before the first tap. */
  fetch() {
    for (const id of Object.keys(index) as SoundId[]) {
      if (this.bytes.has(id)) continue;
      const load = fetch(files[`./sounds/${id}.mp3`]).then((r) => {
        if (!r.ok) throw new Error(`${r.status} for sound ${id}`);
        return r.arrayBuffer();
      });
      load.catch(() => this.bytes.delete(id));
      this.bytes.set(id, load);
    }
  }

  /** Decode everything. A sound that fails to load stays silent; the game goes on without it. */
  async decode(ctx: BaseAudioContext) {
    this.fetch();
    await Promise.all([...this.bytes].map(async ([id, bytes]) => {
      try {
        const buffer = await ctx.decodeAudioData(await bytes);
        const info: { loop?: number; rpm?: number } = index[id];
        this.sounds.set(id, { buffer, loop: info.loop ?? 0, rpm: info.rpm ?? 0 });
      } catch (e) {
        console.warn(`Sound ${id} is unavailable`, e);
      }
    }));
    this.bytes.clear();
  }

  get(id: SoundId) {
    return this.sounds.get(id);
  }

  /** A source node for a sound; loops are set up to repeat without a seam. */
  source(ctx: BaseAudioContext, id: SoundId): AudioBufferSourceNode | null {
    const s = this.sounds.get(id);
    if (!s) return null;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    if (s.loop) {
      src.loop = true;
      src.loopStart = LEAD;
      src.loopEnd = LEAD + s.loop;
    }
    return src;
  }
}
