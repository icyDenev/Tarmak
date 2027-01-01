import { openRegion, type Region } from './region';
import { useTerrain } from './terrain';
import { buffersOf, makeTile, type TileJob, type TileReply, type TileSetup } from './tileMaker';

const send = (m: TileReply, give: ArrayBuffer[] = []) => (self as unknown as Worker).postMessage(m, give);
let setup: TileSetup;
let ready: Promise<Region>;

async function open({ url, coarse }: TileSetup) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The map could not be loaded (${res.status}).`);
  const region = await openRegion(new Uint8Array(await res.arrayBuffer()), url, coarse);
  useTerrain(region.map.terrain);
  return region;
}

self.onmessage = async (e: MessageEvent<TileSetup | TileJob>) => {
  const m = e.data;
  if ('url' in m) {
    setup = m;
    ready = open(m);
    ready.then(() => send({ ready: true }), (err) => send({ failed: String(err) }));
    return;
  }
  try {
    const patch = await makeTile(await ready, setup.config, setup.aspects, m);
    send({ id: m.id, patch }, [...buffersOf(patch)]);
  } catch (err) {
    send({ id: m.id, error: String((err as Error).stack ?? err) });
  }
};
