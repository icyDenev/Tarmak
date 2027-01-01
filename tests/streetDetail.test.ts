import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CITIES } from '../src/config';
import { InstanceField, type Placement } from '../src/engine/instancing';
import { Breakables, POST_RULES } from '../src/world/breakables';
import { pickRuns } from '../src/engine/runs';
import { buildBuildings, type WallArrays } from '../src/world/buildings';
import { CollisionWorld } from '../src/world/collision';
import { layerOf } from '../src/world/facade/modules';
import { LONGEST, MOTIF, motifCode, motifs, WIDEST } from '../src/world/facade/motifs';
import { LooseThings } from '../src/world/loose';
import { lampFar, lampGeometry, smallProps } from '../src/world/props/models';
import { Vehicle } from '../src/vehicles/physics';
import { openMap } from './openMap';

const spec = { topKmh: 250, accel: 8, brake: 11, grip: 1.1, drift: 0.4, mass: 1500, redline: 7000, gears: 6, wheelbase: 2.8, length: 4.6, width: 1.85 };
const triangles = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const size = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!.getSize(new THREE.Vector3());
};

describe('rows of modules', () => {
  it('survive the trip into the shader', () => {
    motifs().forEach((row, id) => {
      expect(row.length).toBeLessThanOrEqual(LONGEST);
      if (row.every((m) => m === row[0])) return;
      const code = motifCode(row, 9)!;
      expect(Math.floor((code - MOTIF) / 64)).toBe(id);
      expect((code - MOTIF) % 64).toBe(9);
      // It has to fit a short.
      expect(motifCode(row, WIDEST)).toBeLessThan(32768);
      expect(motifCode(row, WIDEST + 1)).toBeNull();
    });
  });
  it('are single modules when they repeat just one', () => {
    const row = motifs().find((r) => r.length > 1)!;
    expect(motifCode([row[0], row[0]], 200)).toBe(layerOf(row[0]));
  });
});

describe('walls', async () => {
  const config = CITIES.find((c) => c.id === 'nyc')!;
  const map = await openMap('nyc');
  const { walls } = buildBuildings(map, config, new CollisionWorld(2000), () => 4);
  const count = (l: WallArrays[]) => l.reduce((n, w) => n + w.index.length / 3, 0);
  const near = walls.filter((w) => w.close), base = walls.filter((w) => !w.close);
  it('keep their fine parts apart, house by house, so that they can be left out', () => {
    expect(near.length).toBeGreaterThan(10);
    for (const { runs, index } of walls) {
      let next = 0;
      for (let i = 0; i < runs.length; i += 6) {
        expect(runs[i + 4]).toBe(next);
        next += runs[i + 5];
      }
      expect(next).toBe(index.length);
    }
    for (const { runs } of near) for (let i = 3; i < runs.length; i += 6) expect(runs[i]).toBeLessThan(330);
  });
  it('are drawn from the first house in view to the last', () => {
    const { runs, index } = base.find((w) => w.runs.length > 30)!;
    const g = new THREE.BufferGeometry(), camera = new THREE.PerspectiveCamera(60, 2, 0.1, 2000);
    const look = (yaw: number, reach?: number) => {
      camera.position.set(runs[0], 2, runs[2]);
      camera.rotation.y = yaw;
      camera.updateMatrixWorld();
      pickRuns(g, runs, camera, reach);
      return g.drawRange;
    };
    for (const yaw of [0, 2, 4]) {
      const { start, count } = look(yaw);
      // The camera stands in the first house.
      expect(start).toBe(0);
      expect(count).toBeLessThanOrEqual(index.length);
    }
    expect(look(0, 1).count).toBeLessThan(index.length);
    camera.position.y = 2;
    runs.forEach((_, i) => i % 6 === 0 && (runs[i] += 1e5));
    camera.position.set(0, 2, 0);
    camera.rotation.y = Math.PI / 2;
    camera.updateMatrixWorld();
    pickRuns(g, runs, camera);
    expect(g.drawRange.count).toBe(-1);
  });
  it('stay light from afar', () => {
    expect(count(base)).toBeLessThan(330_000);
    expect(base.length).toBeLessThan(110);
  });
  it('have only whole triangles and finite corners', () => {
    for (const w of walls) {
      expect(Array.from(w.index).reduce((m, i) => Math.max(m, i), 0)).toBeLessThan(w.position.length / 3);
      expect(w.position.every(Number.isFinite)).toBe(true);
    }
  });
});

describe('props from afar', () => {
  it.each([
    ['lamp', lampGeometry(false), lampFar(false)], ['American lamp', lampGeometry(true), lampFar(true)], ['fountain', smallProps.fountain(), smallProps.fountainFar()],
    ['statue', smallProps.statue(), smallProps.statueFar()], ['bench', smallProps.bench(), smallProps.benchFar()], ['railing', smallProps.railing(), smallProps.railingFar()],
    ['bollard', smallProps.bollard(), smallProps.bollardFar()], ['bin', smallProps.bin(), smallProps.binFar()],
  ] as const)('a %s is as big as close by, with half the triangles', (_, near, far) => {
    expect(triangles(far)).toBeLessThan(triangles(near) * 0.5);
    const a = size(near), b = size(far);
    for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThan(0.1 + a[k] * 0.12);
  });
});

describe('breaking', () => {
  function ram(kind: 'lamp' | 'bench' | 'bollard', american: boolean) {
    const world = new CollisionWorld(300), rule = POST_RULES[kind];
    const item: Placement = { x: 0, y: 0, z: 8, yaw: 0, sx: 1, sy: 1, post: world.addPost(0, 8, rule.radius, rule) };
    const shape = (g: THREE.BufferGeometry) => g.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
    const [near, far] = kind === 'lamp' ? [lampGeometry(american), lampFar(american)] : kind === 'bench' ? [smallProps.bench(), smallProps.benchFar()] : [smallProps.stoneBollard(), smallProps.stoneBollardFar()];
    const field = new InstanceField([{ geometry: shape(near), from: 0, cap: 2 }, { geometry: shape(far), from: 40, cap: 2 }], new THREE.MeshBasicMaterial(), [item], 100);
    const loose = new LooseThings(world), things = new Breakables(world, loose, american);
    things.register(field, kind);
    field.update(0, 0);
    const v = new Vehicle(spec);
    v.vz = 18;
    const hits = [];
    for (let i = 0; i < 1200; i++) {
      v.step({ steer: 0, throttle: 0, brake: 0, handbrake: false }, 1 / 120);
      world.resolve(v);
      hits.push(...things.collect());
      loose.step(1 / 120, [v]);
      if (i % 2) things.update(1 / 60);
    }
    return { hits, item, loose };
  }
  it('takes a bench apart into its ends and slats', () => {
    const { hits, loose } = ram('bench', false);
    expect(hits).toHaveLength(1);
    expect(loose.bodies.length).toBeGreaterThanOrEqual(9);
    for (const b of loose.bodies) expect(b.lowest).toBeGreaterThan(-0.1);
  });
  it('puts a fallen lamp out in both of its shapes', () => {
    expect(ram('lamp', false).item.state).toBe(3);
  });
  it('tells a stone bollard from an iron one', () => {
    expect(ram('bollard', true).hits[0].stone).toBe(true);
    expect(ram('bollard', false).hits[0].stone).toBe(false);
  });
});
