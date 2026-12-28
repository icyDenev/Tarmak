import { build, guess, type Built, type Fit } from './build';
import { reduce, type OwnMaterial, type RawMesh, type Stock } from './stock';

export type Job = { id: number; do: 'reduce'; meshes: RawMesh[]; materials: OwnMaterial[] } | { id: number; do: 'build'; stock: Stock; fit: Fit };
export type Answer = { id: number; error?: string; stock?: Stock; fit?: Fit; built?: Built };

const buffers = (o: object): ArrayBuffer[] => Object.values(o).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer as ArrayBuffer] : []));

self.onmessage = async (e: MessageEvent<Job>) => {
  const job = e.data;
  try {
    if (job.do === 'reduce') {
      const stock = await reduce(job.meshes, job.materials);
      self.postMessage({ id: job.id, stock, fit: guess(stock) } satisfies Answer);
    } else {
      const built = build(job.stock, job.fit);
      self.postMessage({ id: job.id, built } satisfies Answer, { transfer: [built.body, built.glass, built.wheel, built.caliper].flatMap(buffers) });
    }
  } catch (err) {
    self.postMessage({ id: job.id, error: String(err) } satisfies Answer);
  }
};
