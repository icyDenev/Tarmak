import { type LightJob, type LightReply, type LightSetup, unpackLight } from './bounceTiles';

const send = (m: LightReply, give: ArrayBuffer[] = []) => (self as unknown as Worker).postMessage(m, give);
let setup: LightSetup;

self.onmessage = async (e: MessageEvent<LightSetup | LightJob>) => {
  const m = e.data;
  if ('head' in m) {
    setup = m;
    return;
  }
  try {
    const tile = await unpackLight(setup, m);
    send({ id: m.id, tile }, [tile.buffer]);
  } catch (err) {
    send({ id: m.id, error: String(err) });
  }
};
