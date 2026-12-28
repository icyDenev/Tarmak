// Plain lists without any imports, because the worker that converts players' cars needs them too.

/** Surfaces a car is made of. The numbers are stored per vertex. `own` keeps the colours of a player's file. */
export const SURF = { paint: 0, trim: 1, glass: 2, head: 3, tail: 4, red: 5, blue: 6, metal: 7, tyre: 8, signal: 9, white: 10, paint2: 11, dark: 12, cabin: 13, accent: 14, mirror: 15, rim: 16, disc: 17, caliper: 18, carbon: 19, own: 20 } as const;

/**
 * Panels that can come off. Keep these lists in step with scripts/cars/carlib.py, except for the lamps at the
 * end: the files store each lamp with the panel around it, and `mountLamps` gives it a mount of its own.
 */
export const PARTS = ['body', 'hood', 'bumperF', 'fenderFL', 'fenderFR', 'doorL', 'doorR', 'quarterL', 'quarterR', 'hatch', 'bumperR', 'mirrorL', 'mirrorR', 'roof', 'lampFL', 'lampFR', 'lampRL', 'lampRR'] as const;
export type PartId = (typeof PARTS)[number];
/** Panes and lamps that can break. */
export const ZONES = ['none', 'windshield', 'winL', 'winR', 'sideL', 'sideR', 'rear', 'headL', 'headR', 'tailL', 'tailR', 'screen'] as const;
export type ZoneId = (typeof ZONES)[number];
