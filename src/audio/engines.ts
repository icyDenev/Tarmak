import { clamp, smoothstep } from '../util';
import type { SoundId } from './bank';

export interface EngineSound {
  /** Loops recorded at rising engine speeds. */
  layers: SoundId[];
  /** Above 1 for an engine that sounds deeper than the recorded one. */
  pitch: number;
  /** How open the exhaust sounds, 0..1. */
  open: number;
  level: number;
}

/** Which recordings each car in the garage uses. */
export const ENGINE_SOUNDS: Record<string, EngineSound> = {
  norda: { layers: ['v10-1', 'v6-1', 'v6-2', 'v6-3'], pitch: 1, open: 0.45, level: 0.85 },
  bulwark: { layers: ['v8-1', 'v8-2', 'v8-3', 'v8-4'], pitch: 1, open: 1, level: 1.1 },
  vento: { layers: ['v10-1', 'v10-2', 'v10-3', 'v10-4', 'v10-5'], pitch: 1, open: 0.9, level: 1 },
  pip: { layers: ['i4-1', 'i4-2', 'i4-3', 'i4-4'], pitch: 1, open: 0.6, level: 0.9 },
  massif: { layers: ['v8-1', 'v8-2', 'v8-3', 'v8-4'], pitch: 1.1, open: 0.35, level: 1 },
};

/**
 * Loudness of each layer at an engine speed. Neighbours cross-fade at equal power in the middle of the
 * gap between them, so at most two are heard at once.
 */
export function layerGains(rpms: readonly number[], rpm: number): number[] {
  const out = rpms.map(() => 0);
  let i = 0;
  while (i < rpms.length - 1 && rpm > rpms[i + 1]) i++;
  if (i === rpms.length - 1 || rpm <= rpms[0]) {
    out[i] = 1;
    return out;
  }
  const at = clamp(Math.log(rpm / rpms[i]) / Math.log(rpms[i + 1] / rpms[i]), 0, 1);
  const k = smoothstep(0.25, 0.75, at) * (Math.PI / 2);
  out[i] = Math.cos(k);
  out[i + 1] = Math.sin(k);
  return out;
}
