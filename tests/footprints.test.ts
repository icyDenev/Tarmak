import { describe, expect, it } from 'vitest';
// @ts-expect-error A script without types.
import { freshHouses, quadkeys } from '../scripts/osm/footprints.mjs';

const same = (x: number, y: number) => [x, y];
const square = (x: number, y: number, s = 10) => [x, y, x + s, y, x + s, y + s, x, y + s];
const known = [[[0, 0], [10, 0], [10, 10], [0, 10]]];

describe('houses found from above', () => {
  const pick = (f: number[][], roads: unknown[] = [], open: unknown[] = []) => freshHouses(f, same, known, roads, open).length;
  it('are added only where the map has none', () => {
    expect(pick([[5, ...square(30, 0)]])).toBe(1);
    expect(pick([[5, ...square(4, 4)]])).toBe(0);
    expect(pick([[5, ...square(2, 2, 6)]])).toBe(0);
    expect(pick([[5, ...square(10.5, 0)]])).toBe(0);
  });
  it('are never on a street, in the water or on each other', () => {
    expect(pick([[5, ...square(30, 0)]], [{ pts: [[35, -90], [35, 90]], width: 6 }])).toBe(0);
    expect(pick([[5, ...square(30, 0)]], [], [[[20, -20], [60, -20], [60, 40], [20, 40]]])).toBe(0);
    expect(pick([[5, ...square(30, 0)], [5, ...square(33, 3)]])).toBe(1);
  });
  it('leaves out sheds and specks', () => expect(pick([[2, ...square(30, 0, 4)]])).toBe(0));
  it('knows which files to ask for', () => {
    const keys = quadkeys([43.143, 27.735, 43.283, 28.039]);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k).toMatch(/^12[0-3]{7}$/);
  });
});
