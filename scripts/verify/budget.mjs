// The table in DESIGN_PRINCIPLES.md, and how it is shared out between the parts of the picture.
// tests/budget.test.ts keeps the two the same.

/** `calls` holds for 95 of 100 frames of a drive, `worst` for every one; triangles hold for every frame. */
export const BUDGET = {
  low: { frame: 33.3, calls: 120, worst: 132, triangles: 250e3, all: 250e3, dpr: 1, shadow: [0, 0], post: 'none', programs: 0, upload: 256 },
  medium: { frame: 16.6, calls: 250, worst: 275, triangles: 700e3, all: 1.3e6, dpr: 1.5, shadow: [1024, 2], post: 'bloom', programs: 0, upload: 256 },
  high: { frame: 16.6, calls: 400, worst: 440, triangles: 1.5e6, all: 2.4e6, dpr: 2, shadow: [1536, 4], post: 'all', programs: 0, upload: 256 },
};

/** Draw calls and triangles in view, in thousands. What is left belongs to nobody until a phone has confirmed the limits. */
export const SHARES = {
  ground: { low: [22, 60], medium: [40, 150], high: [56, 250] },
  buildings: { low: [20, 65], medium: [34, 180], high: [56, 450] },
  props: { low: [26, 40], medium: [42, 120], high: [70, 300] },
  cars: { low: [10, 25], medium: [16, 90], high: [26, 220] },
  player: { low: [6, 35], medium: [12, 70], high: [20, 110] },
  shadows: { low: [0, 0], medium: [40, 0], high: [70, 0] },
  mirror: { low: [0, 0], medium: [26, 0], high: [44, 0] },
  effects: { low: [20, 10], medium: [24, 30], high: [36, 60] },
};
export const SHARE_NAMES = {
  ground: 'Ground', buildings: 'Buildings', props: 'Props, trees, landmarks', cars: 'Other cars', player: 'Player\u2019s car', shadows: 'Shadows', mirror: 'Mirror', effects: 'Effects',
};

/** Phones promise no more textures than this to one shader. */
export const SAMPLERS = 16;
/** Physics steps in one frame, so that a slow frame cannot make the next one slow too. */
export const STEPS = 6;
/** Kilobytes of memory taken per frame while driving steadily. */
export const CHURN = 64;
/** Growth below this share can be chance: the same code differs by up to 3 %, mostly because traffic is somewhere else. */
export const NOISE = 0.05;
/** The same for the triangles of other cars: how many are close by is down to the traffic, and the same code has differed by 16 %. */
export const TRAFFIC_NOISE = 0.2;

/**
 * One line of the report. `max` is null for a number without a limit. `noise` is the share by which an over-budget number
 * may grow before it counts as worse.
 */
export const row = (name, value, max = null, noise = NOISE, unit = '') => ({ name, value, max, noise, unit });
