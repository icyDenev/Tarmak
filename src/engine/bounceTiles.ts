import { type FieldHead, openProbes, type ProbeFile, readProbes, spreadProbes } from './lightProbes';

/** Sky, sunlight and its direction. */
export const FIELD_BLOCKS = 3;
/** One tile of light, ready for the graphics card: the blocks one after the other, four bytes for each place. */
export type LightTile = Uint8Array<ArrayBuffer>;
export interface LightJob {
  id: number;
  key: string;
  evening: boolean;
}
/** The first message the worker gets; every other one is a LightJob. */
export interface LightSetup {
  head: FieldHead;
  body: Uint8Array;
}
export type LightReply = { id: number; tile: LightTile } | { id: number; error: string };

/** Unpack one tile. Those without probes get the light of the open country. */
export async function unpackLight({ head, body }: LightSetup, { key, evening }: Omit<LightJob, 'id'>): Promise<LightTile> {
  const part = head.index[key];
  let p: ProbeFile;
  if (part) {
    const zipped = new Blob([body.slice(part[0], part[0] + part[1]) as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    p = readProbes(await new Response(zipped).arrayBuffer());
  } else p = openProbes(head);
  const s = spreadProbes(p);
  const { sun, way } = evening ? s.evening : s.day;
  const out = new Uint8Array(s.sky.length * FIELD_BLOCKS);
  [s.sky, sun, way].forEach((b, i) => out.set(b, i * b.length));
  return out;
}
