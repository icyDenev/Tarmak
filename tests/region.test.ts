import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cityById } from '../src/config';
import { oneShape } from '../src/contracts/lodSet';
import { InstanceField } from '../src/engine/instancing';
import { CollisionWorld } from '../src/world/collision';
import { Decks } from '../src/world/decks';
import { itemCount, packItems, unpackItems } from '../src/world/patch';
import type { Road } from '../src/world/roadGraph';
import { landAt, useTerrain } from '../src/world/terrain';
import { buffersOf, makeTile } from '../src/world/tileMaker';
import { openWhole } from './openMap';

const varna = await openWhole('varna');
const config = cityById('varna');
useTerrain(varna.map.terrain);
const { graph, terrain } = varna.map;
const tileAt = (x: number, z: number, far = false) => makeTile(varna, config, {}, { col: varna.col(x), row: varna.row(z), far });

describe('all of Varna', () => {
  it.each([
    ['Asparuhovo', -1737, 2599], ['Galata', 1575, 4316], ['Zvezditsa', -7400, 6000], ['Borovets', -1030, 5529], ['St. Constantine and Helena', 7400, -3400],
    ['Vinitsa', 5028, -4615], ['Mladost', -3623, -3086], ['Vladislavovo', -5516, -4732], ['the centre', -149, -375],
  ])('has the streets and houses of %s', async (_name, x, z) => {
    let houses = 0;
    for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) houses += (await varna.tileMap(varna.col(x) + dx, varna.row(z) + dz)).buildings.filter((b) => !b.guest).length;
    expect(houses).toBeGreaterThan(80);
    expect(graph.nearest(x, z, 300, (e) => e.drivable)).not.toBeNull();
  });
  it('lets a car drive Hemus from its western edge into the city', () => {
    const [a, b] = [graph.nearest(-14700, -4000, 200, (e) => e.drivable)!, graph.nearest(-149, -375, 200, (e) => e.drivable)!];
    const way = graph.route(graph.edges[a.edge].b, graph.edges[b.edge].a, true)!;
    expect(way.length).toBeGreaterThan(50);
  });
  it('puts woods, fields and crash barriers beside the motorway', async () => {
    const map = await varna.tileMap(varna.col(-9000), varna.row(-4300));
    expect(map.scenery!.fields.length).toBeGreaterThan(2);
    const p = await tileAt(-9000, -4300);
    expect(p.solids!.tags.length).toBeGreaterThan(100);
  });
  it('makes the same tile twice, and a lighter one for the distance', async () => {
    const [a, b, far] = [await tileAt(-149, -375), await tileAt(-149, -375), await tileAt(-149, -375, true)];
    const size = (p: typeof a) => [...buffersOf(p)].reduce((n, o) => n + o.byteLength, 0);
    expect(size(a)).toBe(size(b));
    expect(a.props.tree).toEqual(b.props.tree);
    expect(size(far) * 3).toBeLessThan(size(a));
  });
  it('goes on as land or sea beyond the edge of the map', async () => {
    const p = await makeTile(varna, config, {}, { col: varna.cols, row: 8, far: true });
    expect(p.ground.parts.length).toBeGreaterThan(0);
    expect(p.walls).toHaveLength(0);
  });
});

describe('bridges', () => {
  it('carry the road high over the ship canal', () => {
    let top = 0;
    for (const e of graph.edges) if (e.ys && Math.hypot(e.pts[0] + 1920, e.pts[1] - 900) < 400) top = Math.max(top, ...e.ys);
    expect(top).toBeGreaterThan(40);
  });
  it('never drop a car that keeps to its road', () => {
    const at = { x: 0, z: 0, dx: 0, dz: 0 };
    for (const e of graph.edges) {
      if (!e.ys || e.road.kind === 'w') continue;
      let h = e.ys[0];
      for (let s = 0; s <= e.len; s += 0.5) {
        graph.at(e, s, at);
        const y = terrain.decks!.floor(at.x, at.z, landAt(at.x, at.z), h);
        expect(Math.abs(y - h), `${at.x | 0}, ${at.z | 0}`).toBeLessThan(0.75);
        h = y;
      }
    }
  });
  it('keep the floors apart', () => {
    const road: Road = { pts: [-50, 0, 50, 0], ys: [8, 8], kind: 'm', width: 10, lanes: 2, oneway: true, parking: false, cobble: false, name: '', localName: '' };
    const d = new Decks([road]);
    expect(d.floor(0, 0, 0, 0)).toBe(0);
    expect(d.floor(0, 0, 0, 8)).toBe(8);
    expect(d.floor(0, 20, 0, 8)).toBe(0);
    const w = new CollisionWorld(100);
    w.lo = 7;
    w.hi = 9;
    w.addSegment(-50, 0, 50, 0);
    const car = { x: 0, z: 0.5, yaw: Math.PI / 2, hl: 2, hw: 0.9, vx: 0, vz: -5, yawRate: 0, mass: 1200, h: 0 };
    expect(w.resolve(car)).toBe(0);
    expect(w.resolve({ ...car, h: 8 })).toBeGreaterThan(1);
  });
});

describe('tiles that come and go', () => {
  it('take their walls and posts with them', () => {
    const tile = new CollisionWorld(null);
    tile.addSegment(-5, 10, 5, 10);
    tile.addPost(20, 0, 0.2, null);
    const w = new CollisionWorld(100);
    for (let i = 0; i < 3; i++) {
      const got = w.adopt(tile.pack(), (n) => n);
      expect(w.distance(0, 8, 5)).toBeCloseTo(2);
      expect(w.distance(20, 1, 5)).toBeCloseTo(0.8);
      w.drop(got);
      expect(w.distance(0, 8, 5)).toBe(5);
      expect(w.distance(20, 1, 5)).toBe(5);
    }
  });
  it('hand props over without losing any of their looks', () => {
    const items = [{ x: 1, y: 2, z: 3, yaw: 0.5, sx: 1, sy: 2, post: 4, color: new THREE.Color(0.25, 0.5, 0.75) }, { x: 5, y: 0, z: 0, yaw: 0, sx: 1, sy: 1, sz: 3, state: 2 }];
    const packed = packItems(items);
    expect(itemCount(packed)).toBe(2);
    expect(unpackItems(packed, 0, 9, (i) => i + 100)).toEqual([{ ...items[0], post: 104 }, items[1]]);
  });
  it('reuse the places of props that are gone', () => {
    const f = new InstanceField(oneShape(new THREE.BoxGeometry(), 10), new THREE.MeshBasicMaterial(), [], 50, false, { coloured: false });
    const at = (x: number) => ({ x, y: 0, z: 0, yaw: 0, sx: 1, sy: 1 });
    const a = f.add([at(0), at(10)]);
    f.update(0, 0);
    expect(f.near).toHaveLength(2);
    f.remove([a[0]]);
    f.update(0, 0);
    expect(f.near).toEqual([a[1]]);
    expect(f.add([at(3)])).toEqual([a[0]]);
    expect(f.items).toHaveLength(2);
  });
});

describe('the ground on Low', async () => {
  const fine = await openWhole('varna'), coarse = await openWhole('varna', 2);
  const gap = (r: typeof fine, x: number, z: number, y: number) => y - r.map.terrain.grid.at(x, z);
  it('has a quarter of the points and lies where the fine one does', () => {
    const [a, b] = [fine.map.terrain.grid, coarse.map.terrain.grid];
    expect(b.v.length).toBeLessThan(a.v.length * 0.26);
    const off = fine.map.graph.edges.filter((e) => !e.ys).map((e) => Math.abs(a.at(e.pts[0], e.pts[1]) - b.at(e.pts[0], e.pts[1]))).sort((p, q) => p - q);
    expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(0.15);
  });
  it('meets the ends of bridges as closely', () => {
    let ends = 0;
    fine.map.roads.forEach((r, i) => {
      if (!r.ys) return;
      for (const k of [0, r.ys.length - 1]) {
        const [x, z] = [r.pts[k * 2], r.pts[k * 2 + 1]], was = gap(fine, x, z, r.ys[k]);
        if (Math.abs(was) >= 0.5) continue;
        ends++;
        expect(gap(coarse, x, z, coarse.map.roads[i].ys![k])).toBeCloseTo(was, 3);
      }
    });
    expect(ends).toBeGreaterThan(50);
  });
});
