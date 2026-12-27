import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS build tool
import { clipLine, coastToSea, joinLines, pointInRing, ringArea } from '../scripts/osm/geo.mjs';
// @ts-expect-error plain JS build tool
import { convert } from '../scripts/osm/convert.mjs';
// @ts-expect-error plain JS fixture
import { TOWN, fakeOverpass } from './fakeOverpass.mjs';

describe('map converter', () => {
  it('puts the sea on the right-hand side of a coastline', () => {
    const [sea] = coastToSea([[[20, -200], [20, 200]]], 100);
    expect(pointInRing([60, 0], sea.outer)).toBe(true);
    expect(pointInRing([-60, 0], sea.outer)).toBe(false);
    expect(Math.abs(ringArea(sea.outer))).toBeCloseTo(80 * 200, 3);
  });
  it('handles a sea on the west side and an island', () => {
    const island = [[-60, -5], [-50, -5], [-50, 5], [-60, 5], [-60, -5]];
    const [sea] = coastToSea([[[-20, 200], [-20, -200]], island], 100);
    expect(pointInRing([-70, 0], sea.outer)).toBe(true);
    expect(pointInRing([0, 0], sea.outer)).toBe(false);
    expect(sea.holes).toHaveLength(1);
  });
  it('follows two separate coasts across a channel', () => {
    const seas = coastToSea([[[-20, 200], [-20, -200]].reverse(), [[20, 200], [20, -200]]], 100);
    expect(seas).toHaveLength(1);
    expect(pointInRing([0, 0], seas[0].outer)).toBe(true);
    expect(pointInRing([50, 0], seas[0].outer)).toBe(false);
  });
  it('clips and joins lines', () => {
    expect(clipLine([[-200, 0], [200, 0]], 100)).toEqual([[[-100, 0], [100, 0]]]);
    expect(joinLines([[[0, 0], [1, 0]], [[2, 0], [1, 0]]])[0]).toHaveLength(3);
  });
  it('bakes roads, buildings, signals and sea', () => {
    const { district, water } = fakeOverpass();
    const geo = convert(TOWN, district, water);
    const count = (t: string) => geo.features.filter((f: any) => f.properties.t === t).length;
    expect(count('road')).toBeGreaterThan(30);
    expect(count('building')).toBeGreaterThan(900);
    expect(count('signal')).toBeGreaterThan(20);
    expect(count('water')).toBe(1);
    for (const f of geo.features) if (f.properties.t === 'road') expect(f.properties.w).toBeGreaterThanOrEqual(5);
  });
});
