import { type Extras, NO_EXTRAS } from './engine/extras';
import type { Build } from './contracts/build';
import type { CityId, ModeId, QualityId, SteeringId, TimeId, WeatherId } from './config';

export interface Settings {
  car: string;
  colors: Record<string, string>;
  /** What has been fitted to each car. */
  builds: Record<string, Build>;
  city: CityId;
  time: TimeId;
  weather: WeatherId;
  mode: ModeId;
  quality: QualityId;
  steering: SteeringId;
  sensitivity: number;
  units: 'kmh' | 'mph';
  volume: number;
  camera: number;
  /** The list of parts next to the car condition is open. */
  condition: boolean;
  /** Depth of field, motion blur and film grain. */
  effects: boolean;
  /** Slower effects that the player has switched on for Medium or Low. */
  extras: Extras;
  /** Frames per second and what they are spent on are shown while driving. */
  meter: boolean;
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;

function guessQuality(): QualityId {
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 6;
  if (!isTouch()) return 'high';
  return cores >= 6 && memory >= 4 ? 'medium' : 'low';
}

const KEY = 'tarmak-settings';

export function loadSettings(): Settings {
  const base: Settings = {
    car: 'norda', colors: {}, builds: {}, extras: { ...NO_EXTRAS }, city: 'sofia', time: 'night', weather: 'rain', mode: 'drive', quality: guessQuality(),
    steering: isTouch() ? 'tilt' : 'buttons', sensitivity: 1, units: 'kmh', volume: 0.8, camera: 0, condition: false, meter: false,
    effects: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return base;
  }
}
export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private browsing: settings last for this visit only.
  }
}
