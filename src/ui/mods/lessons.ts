import type { Measured } from '../../mechanics/bench';
import type { Layout } from '../../mechanics/layout';
import type { Knobs, Slot } from '../../mechanics/parts';

/** What is measured for the player, in words. */
export interface Figure {
  name: string;
  text: (m: Measured) => string;
  of: (m: Measured) => number;
  /** Less is better. */
  less?: boolean;
}
const figure = (name: string, of: Figure['of'], text: (v: number) => string, less = false): Figure => ({ name, of, text: (m) => text(of(m)), less });
export const FIGURES = {
  sprint: figure('0 to 100 km/h', (m) => m.sprint, (v) => `${v.toFixed(1)} s`, true),
  pull: figure('80 to 160 km/h', (m) => m.pull, (v) => `${v.toFixed(1)} s`, true),
  top: figure('Top speed', (m) => m.top, (v) => `${Math.round(v)} km/h`),
  stop: figure('Braking from 100', (m) => m.stop, (v) => `${v.toFixed(1)} m`, true),
  tired: figure('Braking when hot', (m) => m.tired, (v) => `${v.toFixed(1)} m`, true),
  dry: figure('Cornering', (m) => m.dry, (v) => `${v.toFixed(2)} g`),
  wet: figure('Grip in rain', (m) => m.wet, (v) => `${v.toFixed(2)} g`),
  snow: figure('Grip in snow', (m) => m.snow, (v) => `${v.toFixed(2)} g`),
  rough: figure('Grip on grass', (m) => m.rough, (v) => `${v.toFixed(2)} g`),
  heat: figure('Engine after a hard run', (m) => m.heat, (v) => `${Math.round(v)} °C`, true),
  shafts: figure('Engine they can take', (m) => m.shafts, (v) => `${Math.round(v)} Nm`),
  tough: figure('Crash strength', (m) => m.tough, (v) => `${Math.round(v * 100)}%`),
} satisfies Record<string, Figure>;
export type FigureId = keyof typeof FIGURES;
/** How much better `b` is than `a`, as a share. Negative when it is worse. */
export const better = (f: Figure, a: Measured, b: Measured) => (f.less ? f.of(a) / f.of(b) : f.of(b) / f.of(a)) - 1;

/** A part explained: how it works, what it joins, and a knob to turn. */
export interface Lesson {
  how: string;
  joins: (l: Layout) => string;
  knob: string;
  low: string;
  high: string;
  /** What the knob does to the car, from -1 to 1. At 0 the car is as it is now. */
  turn: (x: number, now: Knobs) => Partial<Knobs>;
  /** Shown next to cornering, braking, top speed, grip in rain and crash strength. */
  also: FigureId[];
  tip: string;
}
/** `by` at the far end, 1 in the middle, and 1 / `by` at the near end. */
const times = (v: number, by: number, x: number) => v * by ** x;

export const LESSONS: Record<Slot, Lesson> = {
  engine: {
    how: 'Each cylinder draws in air and fuel, squeezes it, burns it and pushes the smoke out. The burn pushes the piston down, and the crankshaft turns that push into rotation. More air means a stronger push.',
    joins: (l) => `The crankshaft is bolted to the clutch${l.engine === 'mid' ? ', behind the seats' : ''}. The radiator keeps the engine from overheating.`,
    knob: 'Air in each cylinder', low: 'Less', high: 'More', turn: (x, n) => ({ power: times(n.power, 1.35, x) }), also: ['pull', 'sprint', 'heat'],
    tip: 'From a standstill the tyres set the limit, so more power shows once the car is moving. It also makes more heat.',
  },
  cooling: {
    how: 'Coolant flows past the hot cylinders, soaks up their heat and carries it to the radiator. Air that streams through the thin fins takes the heat away.',
    joins: () => 'Two hoses run to the engine. It sits right behind the front bumper, so it is often the first thing that a crash breaks.',
    knob: 'Size of the radiator', low: 'Small', high: 'Large', turn: (x, n) => ({ radiator: times(n.radiator, 1.9, x), kg: n.kg + 5 * x }), also: ['heat'],
    tip: 'It does not make the car faster. It keeps a strong engine alive on a long run.',
  },
  clutch: {
    how: 'A disc is pressed against the spinning flywheel. Pressed hard, both turn as one. Let go, and the engine turns alone while the gearbox changes gear.',
    joins: () => 'It sits between the engine and the gearbox and has to carry everything that the engine makes.',
    knob: 'Weight of the flywheel', low: 'Light', high: 'Heavy', turn: (x, n) => ({ flywheel: times(n.flywheel, 2.2, x), kg: n.kg + 4 * x }), also: ['pull', 'sprint'],
    tip: 'A light flywheel lets the engine pick up speed sooner. A heavy one is calmer.',
  },
  gearbox: {
    how: 'A small gear that turns a large one makes the output slow and strong. In high gears the two are almost the same size, which gives speed instead of push.',
    joins: () => 'It takes the force from the clutch and sends it down the drive shafts. Its bolts and its strength have to suit the engine.',
    knob: 'Length of the gears', low: 'Short', high: 'Long', turn: (x, n) => ({ first: times(n.first, 1.3, x), last: times(n.last, 1.3, x) }), also: ['pull', 'sprint'],
    tip: 'Short gears pull harder and run out of speed earlier.',
  },
  diff: {
    how: 'In a bend the outer wheel travels further than the inner one, and the small gears inside let it. But they also send the force to whichever wheel turns most easily. Clutch plates that lock them stop that.',
    joins: (l) => `It gets its force from the ${l.drive === 'front' ? 'gearbox' : 'long drive shaft'} and splits it between two wheels${l.drive === 'all' ? '. This car has one at each end' : ''}.`,
    knob: 'How firmly it locks', low: 'Open', high: 'Locked', turn: (x, n) => ({ lockAlways: Math.max(0, n.lockAlways + (x > 0 ? 2500 * x * x : n.lockAlways * x)), lockOn: n.lockOn + 0.45 * x }), also: ['sprint'],
    tip: 'Locked wheels pull together on ice and out of bends, but they push the nose wide in tight turns.',
  },
  shafts: {
    how: 'A steel rod carries the turning force to the wheels. It winds up a little each time you step on the gas. Too much force twists it until it snaps.',
    joins: (l) => (l.drive === 'front' ? 'Two short shafts run from the gearbox to the front wheels, with joints that let them steer and bounce.' : 'A long shaft runs from the gearbox to the differential, and a short one from there to each driven wheel.'),
    knob: 'Thickness', low: 'Thin', high: 'Thick', turn: (x, n) => ({ shafts: times(n.shafts, 1.9, x), kg: n.kg + 6 * x }), also: ['shafts', 'sprint'],
    tip: 'Thicker shafts only add weight, until the engine is strong enough to need them.',
  },
  springs: {
    how: 'The spring lets the wheel rise over a bump while the body stays calm. The damper inside it is a piston in oil that stops the bouncing.',
    joins: () => 'It stands between the body and the arms that hold each wheel. Anti-roll bars work together with it.',
    knob: 'Stiffness', low: 'Soft', high: 'Stiff', turn: (x, n) => ({ spring: times(n.spring, 2, x), damper: times(n.damper, 1.5, x), dry: n.dry * (1 + 0.02 * x), loose: times(n.loose, 0.88, x), sturdy: times(n.sturdy, 0.92, x) }), also: ['rough'],
    tip: 'Stiff springs hold the car flat on smooth roads. Soft ones keep the wheels on rough ground.',
  },
  bars: {
    how: 'In a bend the car leans on its outer wheels. The bar is a long spring that joins left and right: when one side goes down, it pulls the other side down too.',
    joins: () => 'Each end is hooked to the suspension of one wheel. There is one bar at the front and one at the rear.',
    knob: 'Which end is stiffer', low: 'Front', high: 'Rear', turn: (x, n) => ({ barR: times(n.barR, 2.6, x), barF: times(n.barF, 1 / 2.2, x) }), also: ['rough'],
    tip: 'The stiffer end loses grip first. A stiff front runs wide, and a stiff rear slides.',
  },
  brakes: {
    how: 'Pads squeeze a spinning disc. Rubbing turns the speed of the car into heat. When the disc gets too hot, the pads begin to slip: brakes fade.',
    joins: () => 'The disc is bolted to the hub behind each wheel, so a larger disc needs a larger wheel around it.',
    knob: 'Size of the discs', low: 'Small', high: 'Large', turn: (x, n) => ({ stop: times(n.stop, 1.2, x), disc: times(n.disc, 1.6, x), cool: times(n.cool, 1.45, x), fade: n.fade + 40 * x, kg: n.kg + 9 * x }), also: ['tired'],
    tip: 'Large discs help on the fifth hard stop, not on the first. There the tyres are the limit.',
  },
  wheels: {
    how: 'The tyre is filled with air and its side wall bends over stones and kerbs. A larger rim leaves less tyre to bend, so the car reacts faster and the rim takes the blows.',
    joins: () => 'It is bolted to the hub. Brakes have to fit inside it and the tyre outside.',
    knob: 'Size of the rim', low: 'Small', high: 'Large', turn: (x, n) => ({ rimMass: times(n.rimMass, 1.25, x), dry: n.dry * (1 + 0.018 * x), loose: times(n.loose, 0.93, x), sturdy: times(n.sturdy, 0.74, x), kg: n.kg + 8 * x }), also: ['sprint', 'rough'],
    tip: 'Small wheels survive kerbs. Large ones corner a little better and make room for brakes.',
  },
  tyres: {
    how: 'Four patches as large as a hand are all that touches the road. On a wet road, water has to escape through the grooves, or the tyre floats. Grooves leave less rubber on the road when it is dry.',
    joins: () => 'They hold on to the wheels and pass every force to the road: pull, braking and cornering.',
    knob: 'Depth of the grooves', low: 'Smooth', high: 'Deep', turn: (x, n) => ({ dry: times(n.dry, 0.92, x), wet: times(n.wet, 1.2, x), snow: times(n.snow, 1.3, x), loose: times(n.loose, 1.15, x) }), also: ['snow', 'rough'],
    tip: 'No other part changes the car as much. Choose tyres for the weather first.',
  },
  guard: {
    how: 'A metal sheet under the nose takes the blows from stones, kerbs and debris, so that they slide off instead of reaching the radiator.',
    joins: () => 'It is bolted to the frame in front of the front axle, under the radiator and the engine.',
    knob: 'Thickness of the plate', low: 'None', high: 'Thick', turn: (x, n) => ({ sturdy: times(n.sturdy, 1.08, x), kg: n.kg + 15 * x }), also: ['sprint'],
    tip: 'It adds weight at the front, and it does not help in a head-on crash.',
  },
};
