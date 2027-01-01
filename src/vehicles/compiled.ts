import { PLAIN, SIMD } from './crashCode';

const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/** The compiled code: see scripts/crash/crash.c. Browsers from before 2021 to 2023 lack SIMD and get a slower build of the same source. */
const fast = bytes(SIMD);
const code = await WebAssembly.compile(WebAssembly.validate(fast) ? fast : bytes(PLAIN));

/** What the compiled code offers. Everything else goes through its memory, at the places `layout` points to. */
export interface Exports {
  memory: WebAssembly.Memory;
  layout(): number;
  step(dt: number, fine: number, faces: number, poles: number): void;
  nudge(dx: number, dz: number, vx: number, vz: number, turn: number): void;
  shift(dx: number, dy: number, dz: number): void;
  arrest(nx: number, nz: number, share: number): void;
  frame(): void;
  motion(): void;
  begin(): void;
  follow(): number;
  /** Engine, wheels, brakes and springs; see scripts/crash/drive.h. */
  drive(dt: number): void;
  ready(): void;
}
/** Order of the pointers in `layout`. */
const PLACES = ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'ease', 'mass', 'restX', 'restY', 'restZ', 'strutA', 'strutB', 'len', 'whole', 'bend', 'real', 'spreadOut',
  'rings', 'skin', 'cabin', 'ground', 'hubN', 'hubW', 'gridN', 'gridW', 'dents', 'faces', 'poles', 'others', 'wheels', 'state', 'setup', 'now'] as const;
export type Place = (typeof PLACES)[number];

/** One copy of the compiled code with its memory: a car has one, for its crashes and for what turns its wheels. */
export interface Compiled {
  run: Exports;
  /** Every number of it, as single-precision and as whole numbers, and where each table starts. */
  f: Float32Array;
  i: Int32Array;
  start4: Record<Place, number>;
}
export function compiled(): Compiled {
  const run = new WebAssembly.Instance(code).exports as unknown as Exports;
  const f = new Float32Array(run.memory.buffer), i = new Int32Array(run.memory.buffer);
  return { run, f, i, start4: Object.fromEntries(PLACES.map((name, k) => [name, i[run.layout() / 4 + k] / 4])) as Record<Place, number> };
}
