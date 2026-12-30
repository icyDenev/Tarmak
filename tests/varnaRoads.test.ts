import { beforeAll, describe, expect, it } from 'vitest';
import { CATHEDRAL } from '../src/world/cathedral';
import { openWhole } from './openMap';

describe('the roads of Varna', () => {
  let v: Awaited<ReturnType<typeof openWhole>>;
  beforeAll(async () => { v = await openWhole('varna'); }, 60000);

  it('carry a car without steps', () => {
    const g = v.map.graph, land = v.map.terrain.grid, at = { x: 0, z: 0, dx: 0, dz: 0 };
    let bad = 0, metres = 0;
    for (const e of g.edges) {
      if (!e.drivable) continue;
      metres += e.len;
      let h = e.ys ? e.ys[0] : land.at(e.pts[0], e.pts[1]);
      for (let s = 0; s <= e.len; s += 0.5) {
        g.at(e, s, at);
        const y = v.map.terrain.decks!.floor(at.x, at.z, land.at(at.x, at.z), h);
        if (Math.abs(y - h) > 0.3) bad++;
        h = y;
      }
    }
    expect(metres).toBeGreaterThan(500_000);
    expect(bad).toBeLessThan(20);
  });
  it('go under the square at the Sea Garden', () => {
    const land = v.map.terrain.grid;
    const under = v.map.graph.edges.filter((e) => e.road.covered && e.ys && Math.hypot(e.pts[0] - 298, e.pts[1] - 14) < 250);
    expect(under.length).toBeGreaterThan(0);
    const depth = under.flatMap((e) => e.ys!.map((y, i) => land.at(e.pts[i * 2], e.pts[i * 2 + 1]) - y));
    expect(Math.max(...depth)).toBeGreaterThan(5);
  });
  it('lead past a cathedral on nearly level ground', () => {
    const land = v.map.terrain.grid, hs: number[] = [];
    for (let x = -12; x <= 12; x += 4) for (let z = -12; z <= 12; z += 4) hs.push(land.at(CATHEDRAL.x + x, CATHEDRAL.z + z));
    expect(Math.max(...hs) - Math.min(...hs)).toBeLessThan(1.3);
  });
});
