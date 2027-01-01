import { Vector3 } from 'three';
import type { Layout } from './layout';

/** Where the big parts sit in an undamaged car, in its own axes: x to its left, y up from the road, z forward. */
export interface Anatomy {
  layout: Layout;
  engine: Vector3;
  /** Half the length of the engine along its crankshaft. */
  half: number;
  gearbox: Vector3;
  radiator: Vector3;
  battery: Vector3;
  /** Differentials, or null where that axle is not driven. */
  diffF: Vector3 | null;
  diffR: Vector3 | null;
}

const HALF: Record<Layout['shape'], number> = { flat6: 0.27, v8: 0.31, v10: 0.36, line4: 0.25 };

/** `hubs` are the wheel centres, `hl` half the length of the car. */
export function anatomyOf(layout: Layout, hubs: readonly Vector3[], hl: number): Anatomy {
  const front = hubs[0].z, rear = hubs[2].z, half = HALF[layout.shape], axle = hubs[0].y, tail = hubs[2].y;
  const radiator = new Vector3(0, axle + 0.12, hl - 0.34), battery = new Vector3(-0.47, axle + 0.24, Math.min(front + 0.42, hl - 0.6));
  if (layout.engine === 'mid') {
    return { layout, half, engine: new Vector3(0, tail + 0.13, rear + 0.24 + half), gearbox: new Vector3(0, tail + 0.02, rear - 0.14), radiator, battery, diffF: null, diffR: new Vector3(0, tail, rear) };
  }
  if (layout.across) {
    return { layout, half, engine: new Vector3(-0.1, axle + 0.17, front + 0.16), gearbox: new Vector3(0.36, axle + 0.04, front + 0.12), radiator, battery: battery.setX(0.5), diffF: new Vector3(0.12, axle, front), diffR: null };
  }
  const engine = new Vector3(0, axle + 0.15, front + 0.02);
  return {
    layout, half, engine, gearbox: new Vector3(0, axle - 0.01, engine.z - half - 0.42), radiator, battery,
    diffF: layout.drive === 'all' ? new Vector3(0.14, axle - 0.03, front) : null, diffR: new Vector3(0, tail, rear),
  };
}
