import { clamp, clamp01 } from '../util';
import { PARTS, ZONES, type PartId, type ZoneId } from './carFormat';
import { type CarDamage, FULL } from './damage';

/** Zones of the bodywork, as drawn from above. */
export const BODY_ZONES = ['bumperF', 'hood', 'fenderFL', 'fenderFR', 'doorL', 'doorR', 'roof', 'quarterL', 'quarterR', 'hatch', 'bumperR'] as const satisfies readonly PartId[];
export type BodyZone = (typeof BODY_ZONES)[number];
export const PANES = ['windshield', 'rear', 'headL', 'headR', 'tailL', 'tailR'] as const satisfies readonly ZoneId[];
export type Pane = (typeof PANES)[number];
export const SYSTEMS = ['engine', 'radiator', 'gearbox', 'battery', 'steering', 'suspension'] as const;
export type SystemId = (typeof SYSTEMS)[number];

/** Everything the condition display shows. Health runs from 1, as new, to 0. */
export interface Condition {
  /** Engine temperature in °C, and how healthy that is. */
  heat: number;
  cool: number;
  /** Share of the coolant that is left. */
  coolant: number;
  tyres: { bar: number; health: number; toe: number; gone: boolean }[];
  body: Record<BodyZone, { health: number; gone: boolean }>;
  panes: Record<Pane, { health: number; gone: boolean }>;
  systems: Record<SystemId, number>;
}

/** Metres of dent that count as ruined for panels that cannot tear off. */
const RUINED = 0.46;
/** The engine is happy up to the first temperature and wears out at the second. */
const WARM = 100, BOILING = 128;
/** A hub this far out of place has broken its suspension. */
const HUB_BREAKS = 0.17;

const record = <K extends string, V>(keys: readonly K[], of: (k: K) => V) => Object.fromEntries(keys.map((k) => [k, of(k)])) as Record<K, V>;

/** The one place that knows how the damage model stores things; the display only sees a `Condition`. */
export function readCondition(d: CarDamage): Condition {
  return {
    heat: d.heat,
    cool: 1 - clamp01((d.heat - WARM) / (BOILING - WARM)),
    coolant: d.coolant,
    tyres: d.wheels.map((w) => ({ bar: w.pressure, health: w.gone ? 0 : clamp01((w.pressure - 0.4) / (FULL - 0.4)), toe: w.toe, gone: w.gone })),
    body: record(BODY_ZONES, (id) => {
      const p = d.panels[PARTS.indexOf(id)];
      const health = 1 - clamp01(p.hurt / Math.min(p.tear, RUINED));
      // A panel that hangs loose is at best half good, however straight it is.
      return { health: p.state === 'gone' ? 0 : p.state === 'loose' ? Math.min(health, 0.5) : health, gone: p.state === 'gone' };
    }),
    panes: record(PANES, (id) => {
      const z = d.zones[ZONES.indexOf(id)];
      return { health: clamp(1 - z / 2, 0, 1), gone: z > 1 };
    }),
    systems: {
      engine: d.engine,
      radiator: d.radiator,
      gearbox: d.gearbox,
      battery: d.battery,
      steering: 1 - d.bent,
      suspension: Math.min(...d.wheels.map((w) => (w.broken ? 0 : 1 - 0.8 * clamp01(w.hurt / HUB_BREAKS)))),
    },
  };
}

export type Rgb = [number, number, number];
/** Soft green, straw yellow, amber and brick red: muted, and light enough in the middle to tell apart without seeing hue. */
const SCALE: [number, Rgb][] = [[0, [217, 83, 74]], [0.25, [226, 128, 74]], [0.55, [231, 196, 98]], [1, [92, 176, 134]]];

/** Colour for a health of 0..1. */
export function healthColor(health: number): string {
  const h = clamp01(health);
  const i = Math.max(1, SCALE.findIndex(([at]) => at >= h));
  const [a, from] = SCALE[i - 1], [b, to] = SCALE[i];
  const t = (h - a) / (b - a);
  // Mixed in linear light, so the steps in between do not turn muddy.
  return `rgb(${from.map((c, k) => Math.round(Math.sqrt(c * c * (1 - t) + to[k] * to[k] * t))).join(' ')})`;
}

/** The same scale in words, for the list and for screen readers. */
export const healthWord = (health: number) => (health > 0.9 ? 'Good' : health > 0.55 ? 'Worn' : health > 0.01 ? 'Bad' : 'Failed');
