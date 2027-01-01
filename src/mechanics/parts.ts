import type { Layout } from './layout';

/** What is changed on a car, in the order in which the page shows it. */
export const SLOTS = ['engine', 'cooling', 'clutch', 'gearbox', 'diff', 'shafts', 'springs', 'bars', 'brakes', 'wheels', 'tyres', 'guard'] as const;
export type Slot = (typeof SLOTS)[number];

/** Everything that a part can turn. The first group multiplies what the car has, the second is added to it. */
export interface Knobs {
  power: number; revs: number; flywheel: number; radiator: number; clutch: number; gearbox: number; shafts: number; first: number; last: number;
  spring: number; damper: number; barF: number; barR: number; stop: number; disc: number; cool: number; rimMass: number;
  dry: number; wet: number; snow: number; loose: number; drift: number; sturdy: number; lock: number;
  boost: number; spool: number; change: number; carry: number; gears: number; lockOn: number; lockOff: number; lockAlways: number; vector: number;
  ride: number; travel: number; fade: number; rim: number; guard: number; kg: number;
}
export const TIMES = ['power', 'revs', 'flywheel', 'radiator', 'clutch', 'gearbox', 'shafts', 'first', 'last', 'spring', 'damper', 'barF', 'barR', 'stop', 'disc', 'cool', 'rimMass', 'dry', 'wet', 'snow', 'loose', 'drift', 'sturdy', 'lock'] as const satisfies readonly (keyof Knobs)[];
export const PLUS = ['boost', 'spool', 'change', 'carry', 'gears', 'lockOn', 'lockOff', 'lockAlways', 'vector', 'ride', 'travel', 'fade', 'rim', 'guard', 'kg'] as const satisfies readonly (keyof Knobs)[];

/** What a part asks of the car itself. No other part can make up for it. */
export interface Needs {
  drive?: Layout['drive'][];
  engine?: Layout['engine'][];
  bell?: Layout['bell'][];
  /** Along the car only. */
  along?: boolean;
  /** An engine with or without a factory turbo. */
  blown?: boolean;
  cylinders?: number;
  bay?: number;
  inlet?: number;
}
/** What a part asks of other parts. */
export interface Fits {
  /** Inches: brakes need at least this wheel, tyres take at most this one. */
  rimFrom?: number;
  rimTo?: number;
  /** Brings clutches of its own, so that no other may be fitted. */
  ownClutch?: boolean;
}

export interface Part {
  id: string;
  name: string;
  /** What it gains and what it costs, for someone who knows nothing about cars. */
  note: string;
  set: Partial<Knobs>;
  needs?: Needs;
  fits?: Fits;
}
const stock = (name: string, note = 'What the car came with.'): Part => ({ id: 'stock', name, note, set: {} });

export const PARTS_OF: Record<Slot, readonly Part[]> = {
  engine: [
    stock('Factory engine'),
    { id: 'intake', name: 'Free-breathing tune', note: 'Air gets in and out more easily. A tenth more power, a little more heat.', set: { power: 1.1, kg: -4 } },
    { id: 'revs', name: 'High-rev head', note: 'Revs higher and pulls hardest near the top. Feels lazier low down.', set: { revs: 1.1, power: 1.03 }, needs: { blown: false } },
    { id: 'turbo', name: 'Turbo kit', note: 'Exhaust gas drives a fan that pushes in more air. Much more power, after a short wait.', set: { power: 0.96, boost: 0.38, spool: 1.7, kg: 28 }, needs: { blown: false, bay: 2 } },
    { id: 'bigturbo', name: 'Bigger turbo', note: 'More push at high revs, and a longer wait before it arrives.', set: { power: 0.95, boost: 0.28, spool: -1.6, kg: 9 }, needs: { blown: true } },
    { id: 'blower', name: 'Supercharger', note: 'A belt drives the fan, so the extra power is there at once. Heavy and hot.', set: { boost: 0.34, spool: 14, kg: 40 }, needs: { blown: false, cylinders: 8, engine: ['front'], bay: 3 } },
  ],
  cooling: [
    stock('Factory radiator'),
    { id: 'big', name: 'Large radiator', note: 'Sheds four tenths more heat. A few kilos on the nose.', set: { radiator: 1.4, kg: 5 } },
    { id: 'race', name: 'Radiator with oil cooler', note: 'Sheds almost twice the heat, for long runs at full throttle.', set: { radiator: 1.9, kg: 11 }, needs: { inlet: 2 } },
  ],
  clutch: [
    stock('Factory clutch'),
    { id: 'light', name: 'Light flywheel', note: 'The engine gains and loses revs faster. Pulls harder in low gears.', set: { flywheel: 0.55, clutch: 1.2, kg: -5 } },
    { id: 'twin', name: 'Twin-plate clutch', note: 'Two discs carry twice the force without slipping.', set: { flywheel: 0.85, clutch: 2, kg: 2 } },
  ],
  gearbox: [
    stock('Factory gearbox'),
    { id: 'close', name: 'Short gears', note: 'Each gear is shorter: stronger pull, lower top speed.', set: { first: 0.94, last: 0.87, gearbox: 1.4 } },
    { id: 'tall', name: 'Tall gears', note: 'Each gear reaches further: calmer and faster at the top, softer off the line.', set: { first: 1.12, last: 1.12, gearbox: 1.4 } },
    { id: 'quick', name: 'Dual-clutch gearbox', note: 'The next gear is always ready, so the pull hardly stops. Heavy.', set: { change: -0.12, carry: 0.55, gearbox: 1.6, kg: 24 }, needs: { bell: ['six', 'ten', 'four'] }, fits: { ownClutch: true } },
    { id: 'dog', name: 'Racing gearbox', note: 'Straight-cut gears slam home and take almost any engine.', set: { change: -0.11, carry: 0.25, first: 0.97, last: 0.95, gearbox: 2.2, kg: 6 }, needs: { along: true, bell: ['six', 'eight'] } },
  ],
  diff: [
    stock('Factory differential'),
    { id: 'gear', name: 'Gear-type limited slip', note: 'Sends push away from a wheel that starts to spin. Smooth, nothing to wear out.', set: { lockOn: 0.32, lockOff: 0.12, drift: 1.05, kg: 3 } },
    { id: 'clutch', name: 'Clutch-type limited slip', note: 'Ties the two wheels together under power. Strong drive out of bends, turns in a little wider.', set: { lockOn: 0.5, lockOff: 0.3, lockAlways: 90, drift: 1.15, kg: 5 } },
    { id: 'welded', name: 'Welded', note: 'Both wheels always turn together. Slides predictably, fights tight turns.', set: { lockAlways: 6000, drift: 1.45 }, needs: { drive: ['rear', 'all'] } },
    { id: 'vector', name: 'Torque vectoring', note: 'Pushes the outer wheel harder and turns the car into the bend. Heavy.', set: { lockOn: 0.2, vector: 620, drift: 0.9, kg: 19 }, needs: { drive: ['rear', 'all'], inlet: 2 } },
  ],
  shafts: [
    stock('Factory drive shafts'),
    { id: 'strong', name: 'Forged drive shafts', note: 'Carry far more force to the wheels before they twist off.', set: { shafts: 2.2, kg: 6 } },
  ],
  springs: [
    stock('Factory suspension'),
    { id: 'sport', name: 'Sport springs', note: 'Lower and firmer. Leans less, feels every bump.', set: { spring: 1.45, damper: 1.35, ride: -0.018, travel: -0.018, dry: 1.015, loose: 0.94 } },
    { id: 'track', name: 'Track coilovers', note: 'Very stiff and low. Most grip on smooth roads, skips over rough ones.', set: { spring: 2.3, damper: 1.8, ride: -0.03, travel: -0.032, dry: 1.04, wet: 0.97, loose: 0.82, sturdy: 0.95 } },
    { id: 'rally', name: 'Long-travel rally legs', note: 'Tall, soft and tough. Floats over holes and kerbs, leans more in bends.', set: { spring: 0.82, damper: 1.35, ride: 0.05, travel: 0.045, dry: 0.97, loose: 1.16, sturdy: 1.35, kg: 12 } },
    { id: 'angle', name: 'Drift steering and coilovers', note: 'The front wheels turn further, to catch long slides.', set: { spring: 1.5, damper: 1.4, ride: -0.02, travel: -0.02, lock: 1.3, drift: 1.1, loose: 0.9 }, needs: { drive: ['rear', 'all'] } },
  ],
  bars: [
    stock('Factory anti-roll bars'),
    { id: 'rear', name: 'Stiff rear bar', note: 'Loosens the tail, so the car turns more eagerly.', set: { barR: 2.4, drift: 1.1, kg: 2 } },
    { id: 'front', name: 'Stiff front bar', note: 'Calms the car. It runs a little wide before it slides.', set: { barF: 2.2, drift: 0.85, kg: 2 } },
    { id: 'both', name: 'Stiff bars, both ends', note: 'Much less lean with the same balance.', set: { barF: 1.9, barR: 1.9, dry: 1.015, loose: 0.94, kg: 4 } },
    { id: 'off', name: 'Bars unhooked', note: 'Each wheel moves on its own, which helps on rough ground. Leans a lot.', set: { barF: 0.12, barR: 0.12, dry: 0.98, loose: 1.06, kg: -4 } },
  ],
  brakes: [
    stock('Factory brakes'),
    { id: 'big', name: 'Large iron discs', note: 'Stay strong stop after stop. They do not shorten the first stop, because the tyres decide that.', set: { stop: 1.12, disc: 1.5, cool: 1.35, fade: 50, kg: 9 }, fits: { rimFrom: 18 } },
    { id: 'carbon', name: 'Carbon-ceramic discs', note: 'Light, and nearly impossible to overheat.', set: { stop: 1.15, disc: 1.15, cool: 1.5, fade: 330, rimMass: 0.9, kg: -15 }, fits: { rimFrom: 19 } },
    { id: 'small', name: 'Shielded rally discs', note: 'Small enough for small wheels, and safe from stones. Get hot sooner.', set: { disc: 0.8, cool: 0.95, sturdy: 1.04, kg: -4 }, fits: { rimFrom: 15 } },
  ],
  wheels: [
    stock('Factory wheels'),
    { id: 'light', name: 'Forged light wheels', note: 'Less weight to spin up and to stop.', set: { rimMass: 0.72, dry: 1.005, kg: -14 } },
    { id: 'up', name: 'Wheels one inch larger', note: 'Room for larger brakes and sharper steering. The thin tyre leaves the rim open to kerbs.', set: { rim: 1, rimMass: 1.12, dry: 1.012, loose: 0.93, sturdy: 0.72, kg: 7 } },
    { id: 'down', name: 'Small rally wheels', note: 'A tall tyre cushions stones and kerbs. Large brakes do not fit inside.', set: { rim: -2, rimMass: 0.9, dry: 0.985, loose: 1.06, sturdy: 1.25, kg: -5 } },
  ],
  tyres: [
    stock('Sport tyres'),
    { id: 'touring', name: 'All-season tyres', note: 'Deep grooves clear water and bite in snow. A little less grip in the dry.', set: { dry: 0.96, wet: 1.13, snow: 1.24, loose: 1.06 } },
    { id: 'slick', name: 'Semi-slick tyres', note: 'The most grip on dry asphalt. Few grooves, so they float on water.', set: { dry: 1.09, wet: 0.8, snow: 0.64, loose: 0.78 } },
    { id: 'hard', name: 'Hard drift tyres', note: 'Let go early and slide smoothly.', set: { dry: 0.93, wet: 0.98, snow: 1, loose: 0.97, drift: 1.3 } },
    { id: 'gravel', name: 'Gravel tyres', note: 'Blocks dig into grass, sand and snow. They squirm on asphalt.', set: { dry: 0.9, wet: 1.06, snow: 1.5, loose: 1.34, sturdy: 1.06 }, fits: { rimTo: 18 } },
  ],
  guard: [
    stock('No skid plate'),
    { id: 'skid', name: 'Skid plate', note: 'A metal sheet under the nose. Kerbs and debris no longer hole the radiator.', set: { guard: 1, sturdy: 1.04, kg: 15 } },
  ],
};
export const partOf = (slot: Slot, id: string | undefined): Part => PARTS_OF[slot].find((p) => p.id === id) ?? PARTS_OF[slot][0];

export const SLOT_NAMES: Record<Slot, string> = {
  engine: 'Engine', cooling: 'Cooling', clutch: 'Clutch and flywheel', gearbox: 'Gearbox', diff: 'Differential', shafts: 'Drive shafts', springs: 'Springs and dampers', bars: 'Anti-roll bars',
  brakes: 'Brakes', wheels: 'Wheels', tyres: 'Tyres', guard: 'Underbody',
};

export interface Preset {
  id: string;
  name: string;
  /** What it is good at, and what that costs. */
  good: string;
  cost: string;
  /** For each slot the parts it would like, best first. The first that suits the car is taken. */
  wants: Partial<Record<Slot, string[]>>;
}
export const PRESETS: readonly Preset[] = [
  { id: 'stock', name: 'Stock', good: 'Balanced and forgiving.', cost: 'Best at nothing.', wants: {} },
  { id: 'daily', name: 'Daily Plus', good: 'Sure-footed in rain and snow, with a little more power.', cost: 'A touch less grip in the dry.', wants: { engine: ['intake'], cooling: ['big'], tyres: ['touring'] } },
  { id: 'drift', name: 'Drift Spec', good: 'Long, easy slides with power to spare.', cost: 'Slow in tight turns, little grip.', wants: { engine: ['blower', 'turbo', 'bigturbo', 'intake'], cooling: ['race', 'big'], diff: ['welded', 'clutch'], springs: ['angle', 'sport'], bars: ['rear'], tyres: ['hard'], clutch: ['twin'] } },
  { id: 'track', name: 'Grip Track', good: 'Fastest on dry, smooth roads.', cost: 'Nervous in rain, poor on grass.', wants: { tyres: ['slick'], springs: ['track', 'sport'], brakes: ['carbon', 'big'], engine: ['revs', 'intake'], cooling: ['race', 'big'], gearbox: ['quick', 'dog', 'close'], diff: ['vector', 'clutch'], bars: ['both'], wheels: ['light'] } },
  { id: 'rally', name: 'Rough-Road Rally', good: 'Shrugs off kerbs, grass, sand and snow.', cost: 'Leans and slides early on asphalt.', wants: { wheels: ['down'], tyres: ['gravel', 'touring'], brakes: ['small'], springs: ['rally'], bars: ['off'], gearbox: ['close'], diff: ['gear'], shafts: ['strong'], cooling: ['big'], guard: ['skid'] } },
];
