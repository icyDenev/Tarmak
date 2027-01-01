/** What a car is under its skin. Parts may change the numbers, but not where things sit or what drives which wheels. */
export interface Layout {
  /** Where the engine sits, and which wheels it drives. */
  engine: 'front' | 'mid';
  drive: 'front' | 'rear' | 'all';
  /** The engine lies along the car or across it. */
  across: boolean;
  shape: 'flat6' | 'v8' | 'v10' | 'line4';
  cylinders: number;
  /** Has a turbocharger or a compressor from the factory. */
  blown: boolean;
  /** Bolt pattern between engine and gearbox. Only gearboxes made for it fit. */
  bell: 'six' | 'eight' | 'ten' | 'four';
  /** Newton-metres at best, and how they spread over the revs from standstill to the limit. */
  torque: number;
  curve: readonly number[];
  /** Share that a factory turbo adds when it is up to speed, and how fast it gets there. */
  boost: number;
  spool: number;
  /** kg m2 of crankshaft, flywheel and clutch. */
  flywheel: number;
  /** Metres per second at the rev limit in first and in top gear. */
  first: number;
  last: number;
  /** Share of the push at the front wheels of a car that drives all four. */
  ahead: number;
  lockOn: number;
  lockOff: number;
  /** Share of the weight on the front wheels, height of the centre of mass. */
  front: number;
  tall: number;
  /** Swings per second of a corner on its spring, and lean in radians at 1 g of cornering. */
  bounce: number;
  lean: number;
  /** Share of the leaning that the front springs and bar hold. */
  even: number;
  /** Metres under the car, and metres that a wheel can rise. */
  clearance: number;
  travel: number;
  /** Inches: the wheel it came with, and the smallest one that its brakes fit into. */
  rim: number;
  brakeRim: number;
  /** Space under the bonnet, and for air to the radiator: 1 tight, 3 plenty. */
  bay: number;
  inlet: number;
  /** Air resistance in 1/m, tuned with `torque` so that the car pulls and tops out as it always has. */
  air: number;
  /** Grip for pulling away compared with grip for braking, tuned likewise. */
  bite: number;
}

const EVEN_PULL = [0.45, 0.62, 0.78, 0.9, 0.97, 1, 0.98, 0.9, 0.76];
const LOW_PULL = [0.6, 0.78, 0.92, 1, 1, 0.98, 0.93, 0.84, 0.7];
const TURBO_PULL = [0.42, 0.56, 0.74, 0.88, 0.97, 1, 1, 0.97, 0.9];
const BROAD_PULL = [0.6, 0.8, 0.95, 0.96, 0.94, 0.95, 0.98, 1, 0.98];

export const LAYOUTS: Record<string, Layout> = {
  norda: {
    engine: 'front', drive: 'rear', across: false, shape: 'flat6', cylinders: 6, blown: false, bell: 'six', torque: 732, curve: EVEN_PULL, boost: 0, spool: 0, flywheel: 0.17,
    first: 24.5, last: 77.6, ahead: 0, lockOn: 0.35, lockOff: 0.1, front: 0.51, tall: 0.47, bounce: 1.6, lean: 0.047, even: 0.56, clearance: 0.13, travel: 0.085, rim: 19, brakeRim: 17, bay: 2, inlet: 2, air: 9.35e-4, bite: 0.988,
  },
  bulwark: {
    engine: 'front', drive: 'rear', across: false, shape: 'v8', cylinders: 8, blown: false, bell: 'eight', torque: 1099, curve: LOW_PULL, boost: 0, spool: 0, flywheel: 0.26,
    first: 26.2, last: 84.6, ahead: 0, lockOn: 0.38, lockOff: 0.14, front: 0.52, tall: 0.46, bounce: 1.5, lean: 0.047, even: 0.54, clearance: 0.12, travel: 0.085, rim: 19, brakeRim: 18, bay: 3, inlet: 3, air: 8.84e-4, bite: 1.269,
  },
  vento: {
    engine: 'mid', drive: 'rear', across: false, shape: 'v10', cylinders: 10, blown: false, bell: 'ten', torque: 839, curve: EVEN_PULL, boost: 0, spool: 0, flywheel: 0.14,
    first: 27, last: 103.1, ahead: 0, lockOn: 0.4, lockOff: 0.16, front: 0.42, tall: 0.42, bounce: 1.9, lean: 0.044, even: 0.52, clearance: 0.1, travel: 0.065, rim: 20, brakeRim: 19, bay: 2, inlet: 3, air: 7.05e-4, bite: 1.046,
  },
  pip: {
    engine: 'front', drive: 'front', across: true, shape: 'line4', cylinders: 4, blown: true, bell: 'four', torque: 370, curve: TURBO_PULL, boost: 0.35, spool: 6, flywheel: 0.13,
    first: 17.3, last: 62, ahead: 1, lockOn: 0.12, lockOff: 0, front: 0.61, tall: 0.52, bounce: 1.6, lean: 0.05, even: 0.5, clearance: 0.14, travel: 0.09, rim: 17, brakeRim: 16, bay: 1, inlet: 1, air: 1.04e-3, bite: 1.018,
  },
  massif: {
    engine: 'front', drive: 'all', across: false, shape: 'v8', cylinders: 8, blown: true, bell: 'eight', torque: 551, curve: BROAD_PULL, boost: 0.35, spool: 6, flywheel: 0.24,
    first: 23.5, last: 75.1, ahead: 0.42, lockOn: 0.25, lockOff: 0, front: 0.53, tall: 0.66, bounce: 1.45, lean: 0.055, even: 0.55, clearance: 0.21, travel: 0.11, rim: 20, brakeRim: 18, bay: 3, inlet: 3, air: 7.2e-4, bite: 1.06,
  },
};

/** A player's own car takes the insides of the car that it drives like. */
export const layoutOf = (car: { id: string; sound?: string }): Layout => LAYOUTS[car.sound ?? car.id] ?? LAYOUTS.norda;
