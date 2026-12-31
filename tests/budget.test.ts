import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the check
import { BUDGET, SHARES } from '../scripts/verify/budget.mjs';

const table = readFileSync('DESIGN_PRINCIPLES.md', 'utf8').split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
const numbers = (name: string) => {
  const line = table.find((l) => l[0].startsWith(name));
  if (!line) throw new Error(`No line "${name}" in DESIGN_PRINCIPLES.md`);
  return line.slice(1).map((c) => {
    const [, n, k] = /(\d+(?:\.\d+)?)\s*(k\b|M\b)?/.exec(c)!;
    return Number(n) * (k === 'k' ? 1e3 : k === 'M' ? 1e6 : 1);
  });
};
const tiers = [BUDGET.low, BUDGET.medium, BUDGET.high];

it('checks the game against the numbers in the design principles', () => {
  const lines: [string, string][] = [
    ['Target Frame Time', 'frame'], ['Max WebGL Draw Calls (P95', 'calls'], ['Max WebGL Draw Calls (worst', 'worst'], ['Max Visible Triangles', 'triangles'],
    ['Max Triangles (all', 'all'], ['Shaders Built', 'programs'], ['Max Upload', 'upload'],
  ];
  for (const [name, key] of lines) expect(numbers(name), name).toEqual(tiers.map((t) => t[key]));
  const shadows = table.find((l) => l[0] === 'Shadows')!;
  expect(shadows.slice(2).map((c) => [Number(/(\d+)px/.exec(c)![1]), Number(/(\d+)-cascade/.exec(c)![1])])).toEqual([BUDGET.medium.shadow, BUDGET.high.shadow]);
});

it('does not hand out more than there is', () => {
  for (const tier of ['low', 'medium', 'high'] as const) {
    const all = Object.values(SHARES as Record<string, Record<string, number[]>>).map((s) => s[tier]);
    expect(all.reduce((a, s) => a + s[0], 0)).toBeLessThan(BUDGET[tier].calls);
    expect(all.reduce((a, s) => a + s[1], 0) * 1000).toBeLessThan(BUDGET[tier].triangles);
  }
});
