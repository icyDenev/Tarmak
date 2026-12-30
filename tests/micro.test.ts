import { describe, expect, it } from 'vitest';
import { MICRO, makeMicroTexture, microReliefs } from '../src/world/micro';

const n = 64;
describe('grain of surfaces', () => {
  it('repeats without a seam', () => {
    for (const [id, { height: h }] of Object.entries(microReliefs(n))) {
      let inside = 0, seam = 0;
      for (let y = 0; y < n; y++) {
        for (let x = 1; x < n; x++) inside = Math.max(inside, Math.abs(h[y * n + x] - h[y * n + x - 1]));
        seam = Math.max(seam, Math.abs(h[y * n] - h[y * n + n - 1]));
      }
      expect(seam, id).toBeLessThanOrEqual(inside * 1.05);
    }
  });

  it('is level on average, so that it does not tilt the light', () => {
    const data = makeMicroTexture(1, n).image.data as Uint8Array;
    for (const [id, layer] of Object.entries(MICRO)) for (const c of [0, 1]) {
      let sum = 0;
      for (let i = 0; i < n * n; i++) sum += data[(layer * n * n + i) * 4 + c];
      expect(Math.abs(sum / (n * n) - 127.5), id).toBeLessThan(3);
    }
  });
});
