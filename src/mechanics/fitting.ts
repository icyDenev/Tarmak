import type { CarConfig } from '../config';
import { BUILD_VERSION, type Build } from '../contracts/build';
import { type Layout, layoutOf } from './layout';
import { type Knobs, type Part, PARTS_OF, partOf, PLUS, PRESETS, type Preset, type Slot, SLOTS, TIMES } from './parts';

/** The parts on a car, one for each slot. */
export type Parts = Record<Slot, Part>;

/** Everything about a car that its parts decide: what fills `setup` in scripts/crash/drive.h, and what damage and the road ask about. */
export interface Fitted {
  layout: Layout;
  knobs: Knobs;
  mass: number;
  limit: number;
  /** Newton-metres at best, with the compressor at full pressure. */
  torque: number;
  rim: number;
  /** Grip compared with the tyres it came with, by what is under them. */
  tyre: { wet: number; snow: number; loose: number };
  sturdy: number;
  guarded: boolean;
  /** Id of the part in every slot that does not have the factory one. */
  parts: Partial<Record<Slot, string>>;
}
export type FittedCar = CarConfig & { mech: Fitted };

/** Something that does not go together, in words for the player. `slot` is the part that would have to give way. */
export interface Problem {
  slot: Slot;
  with: Slot | null;
  text: string;
}

export const NEUTRAL: Knobs = Object.fromEntries([...TIMES.map((k) => [k, 1]), ...PLUS.map((k) => [k, 0])]) as unknown as Knobs;
export function knobsOf(parts: Parts): Knobs {
  const out = { ...NEUTRAL };
  for (const slot of SLOTS) for (const [k, v] of Object.entries(parts[slot].set) as [keyof Knobs, number][]) out[k] = (TIMES as readonly string[]).includes(k) ? out[k] * v : out[k] + v;
  return out;
}

export const partsOf = (ids: Build['parts']): Parts => Object.fromEntries(SLOTS.map((s) => [s, partOf(s, ids[s])])) as Parts;
const idsOf = (parts: Parts): Build['parts'] => Object.fromEntries(SLOTS.filter((s) => parts[s].id !== 'stock').map((s) => [s, parts[s].id]));

/** How much more than the factory engine the factory gearbox, clutch and shafts can take. */
const SPARE = { gearbox: 1.22, clutch: 1.28, shafts: 1.3 } as const;
const PLACE = { front: 'in the nose', mid: 'behind the seats' } as const, DRIVEN = { front: 'front-wheel drive', rear: 'rear-wheel drive', all: 'four-wheel drive' } as const;
const BELLS = { six: 'six-cylinder', eight: 'V8', ten: 'V10', four: 'four-cylinder' } as const;

/** Why a part can never go on this car, or null. */
export function refuses(l: Layout, slot: Slot, part: Part): string | null {
  const n = part.needs;
  if (n?.drive && !n.drive.includes(l.drive)) return `Needs driven rear wheels. This car has ${DRIVEN[l.drive]}.`;
  if (n?.engine && !n.engine.includes(l.engine)) return `No room: the engine sits ${PLACE[l.engine]}.`;
  if (n?.along && l.across) return 'Needs an engine that lies along the car. This one lies across it.';
  if (n?.bell && !n.bell.includes(l.bell)) return `Does not bolt to the ${BELLS[l.bell]} engine.`;
  if (n?.blown === false && l.blown) return 'This engine already has a turbo.';
  if (n?.blown && !l.blown) return 'This engine has no turbo to replace.';
  if (n?.cylinders && l.cylinders < n.cylinders) return `Made for engines with ${n.cylinders} cylinders or more.`;
  if (n?.bay && l.bay < n.bay) return 'The engine bay is too tight.';
  if (n?.inlet && l.inlet < n.inlet) return 'The body is too small for it.';
  const largest = l.rim + Math.max(...PARTS_OF.wheels.map((w) => w.set.rim ?? 0));
  if (part.fits?.rimFrom && part.fits.rimFrom > largest) return `Needs wheels of ${part.fits.rimFrom} inches. ${largest} is the most this car takes.`;
  // A wheel that can rise further than the car is high would hit the arch, or the car would hit the road.
  if (slot === 'springs' && l.travel + (part.set.travel ?? 0) > l.clearance + (part.set.ride ?? 0) - 0.015) return 'The wheels would rise into the arches: the car sits too low.';
  if (slot === 'springs' && l.clearance + (part.set.ride ?? 0) < 0.065) return 'The car would sit on the road.';
  return null;
}

/** What is wrong between the parts of a build. Empty when it can be driven. */
export function problems(l: Layout, parts: Parts): Problem[] {
  const out: Problem[] = [];
  for (const slot of SLOTS) {
    const text = refuses(l, slot, parts[slot]);
    if (text) out.push({ slot, with: null, text });
  }
  const k = knobsOf(parts), own = parts.gearbox.fits?.ownClutch;
  const torque = (k.power * (1 + l.boost + k.boost)) / (1 + l.boost);
  for (const slot of ['gearbox', 'clutch', 'shafts'] as const) {
    if (slot === 'clutch' && own) continue;
    const most = holds(l, k, slot);
    if (torque * peak(l) > most + 1e-3) out.push({ slot, with: 'engine', text: `${parts[slot].name}: good for ${Math.round(most)} Nm, but the engine makes ${Math.round(torque * peak(l))} Nm.` });
  }
  if (own && parts.clutch.id !== 'stock') out.push({ slot: 'clutch', with: 'gearbox', text: 'The dual-clutch gearbox brings its own clutches.' });
  const rim = l.rim + k.rim, from = parts.brakes.id === 'stock' ? l.brakeRim : parts.brakes.fits?.rimFrom ?? 0, to = parts.tyres.fits?.rimTo ?? Infinity;
  if (rim < from) out.push({ slot: 'brakes', with: 'wheels', text: `${parts.brakes.name} need wheels of ${from} inches or more. These have ${rim}.` });
  if (rim > to) out.push({ slot: 'wheels', with: 'tyres', text: `${parts.tyres.name} need a tall side wall: wheels of ${to} inches or less. These have ${rim}.` });
  return out;
}
/** Newton-metres that a part behind the engine can take. Four driven wheels share the load on the shafts. */
export const holds = (l: Layout, k: Knobs, slot: keyof typeof SPARE) => SPARE[slot] * k[slot] * (slot === 'shafts' && l.drive === 'all' ? 1.35 : 1) * peak(l);
const peak = (l: Layout) => l.torque * (1 + l.boost);

/**
 * Fit one part and change whatever stands in its way, as little as possible. `keep` are slots that must stay as they
 * are. Null when this car cannot take the part at all.
 */
export function fitting(l: Layout, parts: Parts, slot: Slot, part: Part, keep: readonly Slot[] = []): { parts: Parts; changed: Slot[] } | null {
  const now: Parts = { ...parts, [slot]: part }, changed: Slot[] = [];
  const fixed = new Set<Slot>([slot, ...keep]);
  if (refuses(l, slot, part)) return null;
  for (let round = 0; round < 8; round++) {
    const [p] = problems(l, now);
    if (!p) return { parts: now, changed };
    const gives = ([p.slot, p.with].filter((s) => s && !fixed.has(s)) as Slot[]).find((s) => {
      const better = PARTS_OF[s].find((o) => !refuses(l, s, o) && !problems(l, { ...now, [s]: o }).some((q) => q.slot === p.slot && q.with === p.with));
      if (!better) return false;
      now[s] = better;
      return true;
    });
    if (!gives) return null;
    // Once changed for the sake of this part, it is not changed back for another.
    fixed.add(gives);
    changed.push(gives);
  }
  return null;
}

/** The parts that a preset puts on a car. */
export function presetParts(l: Layout, preset: Preset): Parts {
  let parts = partsOf({});
  const done: Slot[] = [];
  for (const [slot, ids] of Object.entries(preset.wants) as [Slot, string[]][]) {
    for (const id of ids) {
      const r = fitting(l, parts, slot, partOf(slot, id), done);
      if (!r) continue;
      parts = r.parts;
      done.push(slot);
      break;
    }
  }
  return parts;
}
export const presetBuild = (car: CarConfig, id: string): Build => ({ version: BUILD_VERSION, preset: id, parts: idsOf(presetParts(layoutOf(car), PRESETS.find((p) => p.id === id) ?? PRESETS[0])) });
/** A build with these parts. It keeps the name of a preset for as long as it is that preset. */
export function buildWith(car: CarConfig, parts: Parts): Build {
  const ids = JSON.stringify(idsOf(parts));
  return { version: BUILD_VERSION, preset: PRESETS.find((p) => JSON.stringify(presetBuild(car, p.id).parts) === ids)?.id ?? 'custom', parts: idsOf(parts) };
}

/** The parts of a saved build that go together on this car. What does not, because the game has changed since, is left off. */
export function fitParts(car: CarConfig, build: Build): Parts {
  const l = layoutOf(car);
  let parts = partsOf(build.parts);
  for (let round = 0; round < SLOTS.length; round++) {
    const [p] = problems(l, parts);
    if (!p) return parts;
    const gives = parts[p.slot].id !== 'stock' ? p.slot : p.with;
    if (!gives) break;
    parts = { ...parts, [gives]: partOf(gives, 'stock') };
  }
  return partsOf({});
}

/** What the parts make of the car. `tweak` turns single knobs further, for the explainers. */
export function fittedOf(car: CarConfig, parts: Parts, tweak: Partial<Knobs> = {}): FittedCar {
  const layout = layoutOf(car), knobs = { ...knobsOf(parts), ...tweak };
  return {
    ...car, mass: car.mass + knobs.kg, redline: car.redline * knobs.revs, gears: car.gears + knobs.gears, grip: car.grip * knobs.dry, brake: car.brake * knobs.dry,
    drift: Math.min(1.2, car.drift * knobs.drift),
    mech: {
      layout, knobs, mass: car.mass + knobs.kg, limit: (car.redline * knobs.revs * Math.PI) / 30, torque: layout.torque * knobs.power * (1 + layout.boost + knobs.boost), rim: layout.rim + knobs.rim,
      tyre: { wet: knobs.wet, snow: knobs.snow, loose: knobs.loose }, sturdy: knobs.sturdy, guarded: knobs.guard > 0, parts: idsOf(parts),
    },
  };
}
