import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityConfig, CityId, QualityConfig } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import type { View } from '../engine/cull';
import { InstanceField, type Placement } from '../engine/instancing';
import type { RayScene } from '../engine/rayField';
import { NO_REFLECT, type PlanarReflection } from '../engine/reflection';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import { makeRng } from '../util';
import type { ModelId } from '../vehicles/fleet';
import { Breakables, POST_RULES, type Snapped } from './breakables';
import { LooseThings } from './loose';
import { girth, TRUNK, treeRule } from './timber';
import { buildBuildings } from './buildings';
import { CollisionWorld, type PostKind } from './collision';
import { buildGround, offsetSides, type Bank } from './ground';
import { buildLandmarks, completeMap } from './landmarks';
import { buildPlaces, clearPlaces, cycleTrack, GROVES, isOpen, lowerBeachBars, placeProps, type PlaceProp } from './places';
import { buildNyc, clearNyc } from './nyc/places';
import { buildScreens, coversPoint } from './nyc/screens';
import { buildSteam, meshBin, NYC_PROPS, placeStreet, type StreetProp } from './nyc/street';
import { separateOverlaps } from './overlaps';
import { applyPortraits, PORTRAITS } from './facade/portraits';
import { signMaterial, type Board, SignAtlas } from './shops';
import { groundAt, useTerrain } from './terrain';
import { pointInArea, type Area, type CityMap } from './osmLoader';
import { LAMP_HEAD, leafTime, lampGeometry, makeLeafMaterial, makePropMaterial, signalGeometry, smallProps, treeGeometry } from './propModels';
import { FIXTURE_REACH, fixtureGeometry, ON_PAVEMENT, type FixtureKind } from './facade/furniture';
import { makeFacadeSet, type FacadeSet } from './facade/textures';
import { makeMicroTexture } from './micro';
import { makeGroundTextures, makeNoiseTexture, type SurfaceSet } from './textures';

export interface ParkedCar {
  x: number;
  z: number;
  yaw: number;
  /** Chosen by the game when the run starts. */
  model?: ModelId;
  color?: THREE.Color;
  /** Hit and now part of the traffic. */
  gone?: boolean;
}

interface SharedTextures {
  ground: SurfaceSet;
  facade: FacadeSet;
  facadeSize: number;
  facadeCity: CityId;
}
let shared: SharedTextures | null = null;
/** The ground is painted once for all cities, the facades again for each city. */
export function getTextures(q: QualityConfig, city: CityId): SharedTextures {
  cityUniforms.uNoise.value ??= makeNoiseTexture();
  cityUniforms.uMicro.value ??= makeMicroTexture(q.bumps ? 2 : 1);
  if (!shared || shared.facadeSize !== q.facade || shared.facadeCity !== city) {
    shared?.facade.dispose();
    shared = { ground: shared?.ground ?? makeGroundTextures(512), facade: makeFacadeSet(q.facade, city), facadeSize: q.facade, facadeCity: city };
  }
  return shared;
}

/** The camera moves this far, in metres, before the lamps with a cone are chosen again. */
const CONE_STEP = 6;

/** Merge fixed geometry by square of the city, so that what is out of view is skipped. */
function bySquare(parts: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
  const squares = new Map<string, THREE.BufferGeometry[]>();
  for (const p of parts) {
    p.computeBoundingBox();
    const { min, max } = p.boundingBox!;
    const k = `${Math.floor((min.x + max.x) / 500)},${Math.floor((min.z + max.z) / 500)}`;
    squares.set(k, [...(squares.get(k) ?? []), p]);
  }
  return [...squares.values()].map((s) => mergeGeometries(s));
}

export const SIGNAL_GREEN = 11;
export const SIGNAL_AMBER = 2.6;
export const SIGNAL_ALL_RED = 1.4;
const HALF_CYCLE = SIGNAL_GREEN + SIGNAL_AMBER + SIGNAL_ALL_RED;

/** 0 red, 1 amber, 2 green, for the approach group (0 or 1) of a node at a given time. */
export function signalState(node: number, group: number, time: number): 0 | 1 | 2 {
  const t = (time + ((node * 7.3) % (HALF_CYCLE * 2)) + group * HALF_CYCLE) % (HALF_CYCLE * 2);
  return t < SIGNAL_GREEN ? 2 : t < SIGNAL_GREEN + SIGNAL_AMBER ? 1 : 0;
}
/** Approaches that point roughly the same way share a green light. */
export const signalGroup = (dx: number, dz: number, axisX: number, axisZ: number) => (Math.abs(dx * axisX + dz * axisZ) > 0.707 ? 0 : 1);

interface SignField {
  f: InstanceField;
  attrs: THREE.InstancedBufferAttribute[];
  looks: number[][][];
}

/** Everything that stands still in a district. */
export class City {
  readonly group = new THREE.Group();
  readonly world: CollisionWorld;
  /** Pictures shared by the walls and by the rooms behind them. */
  readonly facade: FacadeSet;
  readonly ground: THREE.Group;
  readonly parked: ParkedCar[] = [];
  readonly coneMesh: THREE.InstancedMesh;
  /** Reference direction of each signalled node, used to split approaches in two groups. */
  readonly axes = new Map<number, [number, number]>();
  readonly breakables: Breakables;
  /** Everything that lies or flies about: parts, poles, trees, rubble. */
  readonly loose: LooseThings;
  /** What the car can mirror. */
  readonly rayScene: RayScene;
  private fields: InstanceField[] = [];
  private lamps!: InstanceField;
  private signals!: InstanceField;
  private signalInfo: { node: number; group: number }[] = [];
  private disposables: { dispose(): void }[] = [];
  private lampHead: { y: number; reach: number };
  private coneColor = new THREE.Color();
  private lastNight = -1;
  /** Lamps that have a cone of light, and where the camera was when they were chosen. */
  private coneLamps: Placement[] = [];
  private coneReach = 0;
  private coneAt = new THREE.Vector2(Infinity, Infinity);
  /** Shoreline samples as x, z, water level. */
  private shorePoints: number[] = [];

  constructor(readonly map: CityMap, readonly config: CityConfig, readonly q: QualityConfig, reflection: PlanarReflection) {
    this.world = new CollisionWorld(map.half);
    this.loose = new LooseThings(this.world);
    this.breakables = new Breakables(this.world, this.loose, config.american);
    this.group.add(this.breakables.group);
    this.lampHead = config.american ? LAMP_HEAD.american : LAMP_HEAD.european;
    const tex = getTextures(q, config.id);
    this.facade = tex.facade;
    useTerrain(map.terrain);
    completeMap(map);
    clearPlaces(map, config.id);
    applyPortraits(map, PORTRAITS[config.id] ?? []);
    lowerBeachBars(map, config.id);
    if (config.id === 'nyc') clearNyc(map);
    separateOverlaps(map);
    const banks: Bank[] = [];
    const shore = this.placeShore(banks);
    const land = buildGround(map, config.american, tex.ground, reflection, banks, config.paving, { ...config.dress, cycle: cycleTrack(config.id) });
    this.ground = land.group;
    const built = buildBuildings(map, config, tex.facade, q.interiors, this.world);
    this.world.tag = 0;
    const places = buildPlaces(config.id, map, this.world);
    const nyc = config.id === 'nyc' ? buildNyc(map) : null;
    if (nyc) {
      places.parts.push(...nyc.parts);
      for (const solid of nyc.solids) solid(this.world);
      // Balconies and fire escapes make way for the screens.
      for (const list of Object.values(built.fixtures)) list.splice(0, list.length, ...list.filter((f) => !nyc.screens.some((s) => coversPoint(s, f.x, f.y, f.z))));
    }
    this.group.add(this.ground, ...built.meshes);
    this.disposables.push(...land.disposables, built.material, ...built.meshes.map((m) => m.geometry));

    const propMat = makePropMaterial();
    const wallMat = makePropMaterial(true);
    const leafMat = makeLeafMaterial();
    this.disposables.push(propMat, wallMat, leafMat, leafMat.map!);
    const street = this.placeStreet();
    for (const l of places.lamps) street.lamps.push({ ...l, post: this.world.addPost(l.x, l.z, 0.13, POST_RULES.lamp) });
    const k = q.propScale;
    const field = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Placement[], radius: number, cap: number, shadow: boolean, mirror: boolean, kind?: PostKind | 'roof') => {
      if (kind !== 'roof') for (const it of items) it.y += groundAt(it.x, it.z);
      const f = new InstanceField(geo, mat, items, radius, cap, kind === 'lamp' || kind === 'signal');
      // Every prop shares one shader, which reads a per-instance state.
      geo.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(f.mesh.instanceMatrix.count), 1));
      f.mesh.castShadow = shadow;
      if (mat.userData.depth) f.mesh.customDepthMaterial = mat.userData.depth;
      f.mesh.receiveShadow = true;
      if (!mirror) f.mesh.layers.set(NO_REFLECT);
      this.group.add(f.mesh);
      this.fields.push(f);
      if (kind && kind !== 'roof') {
        // Lamps, signals and trees got their post when they were placed; the small things get one now.
        if (kind !== 'tree') for (const it of items) it.post ??= this.world.addPost(it.x, it.z, POST_RULES[kind].radius, POST_RULES[kind]);
        this.breakables.register(f, kind);
      }
      this.disposables.push(geo, f.mesh);
      return f;
    };
    this.lamps = field(lampGeometry(config.american), propMat, street.lamps, 420 * k, 420, true, true, 'lamp');
    this.signals = field(signalGeometry(config.american), propMat, street.signals, 380 * k, 200, true, true, 'signal');
    this.lamps.onList = () => this.showStates();
    this.signals.onList = () => this.showSignals(true);
    field(treeGeometry(config.tree), leafMat, street.trees, 330 * k, 420, true, true, 'tree');
    if (config.tree === 'palm') field(treeGeometry('boulevard'), leafMat, street.parkTrees, 300 * k, 260, true, false, 'tree');
    field(smallProps.bollard(), propMat, street.bollards, 90, 160, true, false, 'bollard');
    field(nyc ? meshBin() : smallProps.bin(), propMat, street.bins, 110, 70, true, false, 'bin');
    field(config.american ? smallProps.hydrant() : smallProps.bench(), propMat, street.extras, 110, 70, true, false, config.american ? 'hydrant' : 'bench');
    field(smallProps.barrier(), propMat, street.barriers, 400, 120, true, true);
    field(smallProps.railing(), propMat, shore, 260, 420, true, false);
    this.rayScene = {
      map, lamps: street.lamps, lampHead: this.lampHead,
      trees: [...street.trees.map((item) => ({ item, kind: config.tree })), ...street.conifers.map((item) => ({ item, kind: 'conifer' as const })), ...(config.tree === 'palm' ? street.parkTrees.map((item) => ({ item, kind: 'boulevard' as const })) : [])],
    };
    const rng = makeRng(88);
    const roofItems = built.roofs.map((r): Placement => ({ x: r.x, y: r.y, z: r.z, yaw: r.yaw, sx: 0.8 + rng() * 0.9, sy: 0.8 + rng() * 0.8 }));
    const tanks = config.id === 'nyc' ? roofItems.filter((_, i) => i % 3 === 0) : [];
    field(smallProps.aircon(), propMat, tanks.length ? roofItems.filter((_, i) => i % 3 !== 0) : roofItems, 380 * k, 260, false, false, 'roof');
    if (tanks.length) field(smallProps.tank(), propMat, tanks, 420 * k, 160, true, false, 'roof');
    if (street.conifers.length) field(treeGeometry('conifer'), leafMat, street.conifers, 300 * k, 160, true, false, 'tree');
    if (street.statues.length) field(smallProps.statue(), propMat, street.statues, 200, 40, true, false);
    if (street.fountains.length) field(smallProps.fountain(), propMat, street.fountains, 220, 30, true, false);
    const marks = buildLandmarks(map);
    if (marks.chairs.length) field(smallProps.chair(), propMat, marks.chairs, 90, 260, true, false, 'bin');
    for (const kind of Object.keys(placeProps) as PlaceProp[]) if (places.props[kind].length) {
      const beach = kind === 'parasol' || kind === 'straw' || kind === 'lounger' || kind === 'table';
      field(placeProps[kind](), propMat, places.props[kind], (kind === 'lounger' || kind === 'table' ? 80 : 170) * k, Math.round((beach ? 170 : 90) * k), true, false, beach ? 'bin' : undefined);
    }
    if (nyc) {
      const kerb = placeStreet(map, this.world, street.signals, this.signalInfo.map((i) => i.node));
      kerb.props.flag.push(...nyc.flags);
      for (const [kind, p] of Object.entries(NYC_PROPS) as [StreetProp, (typeof NYC_PROPS)[StreetProp]][]) field(p.model(), propMat, kerb.props[kind], p.reach * k, Math.round(p.cap * k), p.shadow, false, p.breaks);
      const screens = buildScreens(nyc.screens), steam = buildSteam(kerb.props.steam);
      steam.mesh.layers.set(NO_REFLECT);
      this.group.add(screens.mesh, steam.mesh);
      this.disposables.push(...screens.disposables, ...steam.disposables);
      const boards = [...nyc.boards, ...kerb.names], atlas = new SignAtlas(boards.map((b) => b.shop.name));
      // Large letters are read from far away, and name signs only from nearby.
      this.addSigns(boards.filter((b) => b.height >= 1.5), atlas, 900, 60);
      this.addSigns(boards.filter((b) => b.height < 1.5), atlas, 150, 160);
    }
    for (const geometry of [marks.geometry, ...bySquare(places.parts)]) {
      if (!geometry) continue;
      const mesh = new THREE.Mesh(geometry, propMat);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.disposables.push(geometry);
    }
    this.addSigns([...built.signs, ...places.signs], built.atlas);
    for (const [kind, items] of Object.entries(built.fixtures) as [FixtureKind, Placement[]][]) {
      if (!items.length) continue;
      const [radius, cap] = FIXTURE_REACH[kind];
      field(fixtureGeometry[kind](), ON_PAVEMENT.has(kind) ? propMat : wallMat, items, radius * k, Math.round(cap * k), kind !== 'cross' && kind !== 'spectacles', false, ON_PAVEMENT.has(kind) ? 'bin' : 'roof');
    }

    // Cones of light under the lamps.
    this.coneMesh = makeConeMesh(110, 0.05);
    this.disposables.push(this.coneMesh, this.coneMesh.geometry, this.coneMesh.material as THREE.Material);

    const old = cityUniforms.uLampMap.value;
    cityUniforms.uLampMap.value = this.bakeLampMap(street.lamps, nyc?.glows);
    cityUniforms.uMapHalf.value = map.half;
    old?.dispose();
  }

  // ---- placement -------------------------------------------------------------------------------

  /** Sea walls where land meets water, and railings on bridges. Both are solid. */
  private placeShore(banks: Bank[]): Placement[] {
    const { map, world } = this;
    const out: Placement[] = [];
    const lim = map.half - 1;
    const add = (x0: number, z0: number, x1: number, z1: number, visible: boolean) => {
      world.addSegment(x0, z0, x1, z1);
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (visible && len > 0.8) out.push({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2, yaw: Math.atan2(-(z1 - z0), x1 - x0), sx: len / 3, sy: 1 });
    };
    const STEP = 3;
    for (const w of map.water)
      for (const r of w.rings)
        for (let i = 0; i < r.length; i += 2) {
          const j = (i + 2) % r.length;
          const [x0, z0, x1, z1] = [r[i], r[i + 1], r[j], r[j + 1]];
          if (Math.min(x0, x1) > lim || Math.max(x0, x1) < -lim || Math.min(z0, z1) > lim || Math.max(z0, z1) < -lim) continue;
          const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / STEP));
          for (let k = 0; k < n; k++) {
            const a = [x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n];
            const b = [x0 + ((x1 - x0) * (k + 1)) / n, z0 + ((z1 - z0) * (k + 1)) / n];
            const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
            if (Math.abs(mx) > lim || Math.abs(mz) > lim) continue;
            if (k % 5 === 0) this.shorePoints.push(mx, mz, w.level);
            banks.push({ x0: a[0], z0: a[1], x1: b[0], z1: b[1], foot: w.level - 0.6 });
            if (map.graph.clearance(mx, mz, 6) < 2.2) continue;
            const beach = map.beaches.some((q) => pointInArea(mx + 6, mz, q) || pointInArea(mx - 6, mz, q) || pointInArea(mx, mz + 6, q) || pointInArea(mx, mz - 6, q));
            add(a[0], a[1], b[0], b[1], !beach);
          }
        }
    const wet = (x: number, z: number) => map.water.some((w) => pointInArea(x, z, w));
    for (const e of map.graph.edges) {
      const off = e.road.width / 2 + (e.road.kind === 'w' ? 0 : 1.9);
      const side = offsetSides(e.pts, off);
      for (let i = 0; i < e.cum.length - 1; i++)
        for (const s of [0, 2]) {
          const [x0, z0, x1, z1] = [side[i * 4 + s], side[i * 4 + s + 1], side[i * 4 + 4 + s], side[i * 4 + 5 + s]];
          const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / STEP));
          for (let k = 0; k < n; k++) {
            const mx = x0 + ((x1 - x0) * (k + 0.5)) / n, mz = z0 + ((z1 - z0) * (k + 0.5)) / n;
            if (!wet(mx, mz) || map.graph.clearance(mx, mz, 4, e.id) < 0.8) continue;
            banks.push({ x0: x0 + ((x1 - x0) * k) / n, z0: z0 + ((z1 - z0) * k) / n, x1: x0 + ((x1 - x0) * (k + 1)) / n, z1: z0 + ((z1 - z0) * (k + 1)) / n, thick: 0.9 });
            add(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n, x0 + ((x1 - x0) * (k + 1)) / n, z0 + ((z1 - z0) * (k + 1)) / n, true);
          }
        }
    }
    return out;
  }

  private placeStreet() {
    const { map, world, config } = this;
    const { graph } = map;
    const rng = makeRng(2024);
    const lamps: Placement[] = [], trees: Placement[] = [], parkTrees: Placement[] = [], signals: Placement[] = [];
    const bollards: Placement[] = [], bins: Placement[] = [], extras: Placement[] = [], barriers: Placement[] = [];
    const conifers: Placement[] = [], statues: Placement[] = [], fountains: Placement[] = [];
    const lim = map.half - 4;
    const leafTint = () => new THREE.Color().setHSL(0.24 + rng() * 0.05, 0.3, 0.82 + rng() * 0.16);
    /** Free spot: not on a road, in a wall or in water. */
    const free = (x: number, z: number, room: number, roadGap: number) =>
      Math.abs(x) < lim && Math.abs(z) < lim && !isOpen(config.id, x, z) && graph.clearance(x, z, 8) > roadGap && world.distance(x, z, room + 0.1) > room && !map.water.some((w) => pointInArea(x, z, w));
    const at = { x: 0, z: 0, dx: 0, dz: 0 };
    /** A tree with a trunk of its own, which decides whether a car can break it. */
    const trunks = makeRng(515);
    const tree = (x: number, z: number, sc: number, stretch: number, old: boolean): Placement => {
      const thick = config.tree === 'palm' ? 0.75 + trunks() * 0.4 : girth(trunks, old);
      const sy = sc * (0.9 + rng() * stretch);
      const rule = treeRule(TRUNK * sc * thick, 7 * sy);
      return { x, y: 0, z, yaw: rng() * 6.28, sx: sc, sy, color: leafTint(), state: thick, post: world.addPost(x, z, rule.radius, rule) };
    };

    // Surveyed trees and monuments first; invented ones only fill the gaps between them.
    const { details } = map;
    const surveyed = new Set<string>();
    const cell = (x: number, z: number) => `${Math.floor(x / 24)},${Math.floor(z / 24)}`;
    const known = (x: number, z: number) => surveyed.has(cell(x, z));
    const grand = map.parks.find((p) => p.landmark === 'bryant');
    for (const [list, out] of [[details.trees, trees], [details.conifers, conifers]] as const)
      for (let i = 0; i < list.length; i += 2) {
        const [x, z] = [list[i], list[i + 1]];
        if (!free(x, z, 0.4, 0.3)) continue;
        const sc = (0.85 + rng() * 0.4) * (grand && pointInArea(x, z, grand) ? 1.75 : 1);
        out.push(tree(x, z, sc, 0.25, true));
        surveyed.add(cell(x, z));
      }
    for (let i = 0; i < details.statues.length; i += 3) {
      const [x, z, size] = details.statues.slice(i, i + 3);
      if (!free(x, z, 1, 0.8)) continue;
      const sc = size > 1 ? 1.7 : 1;
      statues.push({ x, y: 0, z, yaw: rng() * 6.28, sx: sc, sy: sc });
      world.addBox({ x, z, yaw: 0, hl: 0.65 * sc, hw: 0.65 * sc });
    }
    for (let i = 0; i < details.jets.length; i += 2) {
      const [x, z] = [details.jets[i], details.jets[i + 1]];
      if (!free(x, z, 1, 1)) continue;
      fountains.push({ x, y: 0, z, yaw: 0, sx: 1, sy: 1 });
      world.addPost(x, z, 0.9);
    }
    const line = (pts: number[]) => {
      for (let i = 0; i + 3 < pts.length; i += 2) world.addSegment(pts[i], pts[i + 1], pts[i + 2], pts[i + 3]);
    };
    for (const w of details.walls) line(w.pts);
    for (const p of details.pools) line([...p.rings[0], p.rings[0][0], p.rings[0][1]]);

    for (const e of graph.edges) {
      const r = e.road;
      const hw = r.width / 2;
      const walk = r.kind === 'w';
      const off = walk ? hw - 0.8 : hw + 0.75;
      const cutA = graph.degree(graph.nodes[e.a]) >= 3 ? graph.nodes[e.a].radius + 2 : 2;
      const cutB = graph.degree(graph.nodes[e.b]) >= 3 ? graph.nodes[e.b].radius + 2 : 2;
      const spacing = 28;
      const n = Math.floor((e.len - cutA - cutB) / spacing + 0.6);
      const wide = hw > 6;
      for (let i = 0; i < n; i++)
        for (const s of wide ? [1, -1] : [i % 2 ? 1 : -1]) {
          graph.at(e, cutA + (i + 0.5) * ((e.len - cutA - cutB) / n), at);
          const [rx, rz] = [-at.dz * s, at.dx * s];
          const x = at.x + rx * off, z = at.z + rz * off;
          if (!free(x, z, 0.35, walk ? -99 : 0.3)) continue;
          lamps.push({ x, y: 0, z, yaw: Math.atan2(rz, -rx), sx: 1, sy: 1, post: world.addPost(x, z, 0.13, POST_RULES.lamp) });
        }
      // Trees and small props share the kerb line, between the lamps.
      for (let s0 = cutA + 5; s0 < e.len - cutB - 3; s0 += 9.5 + rng() * 5)
        for (const s of [1, -1]) {
          graph.at(e, s0, at);
          const [rx, rz] = [-at.dz * s, at.dx * s];
          const w = walk ? hw - 1 : hw + 1.15;
          const x = at.x + rx * w, z = at.z + rz * w;
          const roll = rng();
          const yaw = Math.atan2(rz, -rx) + Math.PI / 2;
          if (roll < (r.kind === 'r' ? 0.3 : 0.52)) {
            if (known(x, z) || !free(x, z, 1.5, walk ? -99 : 0.55) || lamps.slice(-12).some((l) => Math.hypot(l.x - x, l.z - z) < 3)) continue;
            const sc = 0.8 + rng() * 0.45;
            trees.push(tree(x, z, sc, 0.25, false));
          } else if (roll < 0.62 && free(x, z, 0.5, 0.3)) bins.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          else if (roll < 0.72 && free(x, z, 0.9, 0.5)) extras.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          else if (roll < 0.8 && r.kind !== 'r') for (let b = 0; b < 4; b++) {
            const bx = x + at.dx * b * 1.7, bz = z + at.dz * b * 1.7;
            if (free(bx, bz, 0.3, 0.25)) bollards.push({ x: bx, y: 0, z: bz, yaw: 0, sx: 1, sy: 1 });
          }
        }
      if (r.parking)
        for (let s0 = cutA + 9; s0 < e.len - cutB - 8; s0 += 6)
          for (const s of [1, -1]) {
            if (rng() > 0.52) continue;
            graph.at(e, s0 + 1.8, at);
            const [rx, rz] = [-at.dz * s, at.dx * s];
            const x = at.x + rx * (hw - 1.12), z = at.z + rz * (hw - 1.12);
            if (Math.abs(x) > lim || Math.abs(z) > lim || world.distance(x, z, 2.6) < 1.2 || graph.clearance(x, z, 4, e.id) < 2.4) continue;
            const yaw = Math.atan2(at.dx, at.dz) + (!r.oneway && s < 0 ? Math.PI : 0) + (rng() - 0.5) * 0.04;
            this.parked.push({ x, z, yaw });
            world.tag = this.parked.length;
            world.addBox({ x, z, yaw, hl: 2.15, hw: 0.88 });
            world.tag = 0;
          }
    }

    for (const node of graph.nodes) {
      if (Math.max(Math.abs(node.x), Math.abs(node.z)) > map.half - 0.6 && node.edges.length === 1) {
        // The road leaves the district here: close it off.
        const e = graph.edges[node.edges[0]];
        const end = e.a === node.id;
        graph.at(e, end ? 3 : e.len - 3, at);
        const count = Math.ceil((e.road.width + 1) / 3.3);
        for (let i = 0; i < count; i++) {
          const o = (i - (count - 1) / 2) * 3.3;
          const x = at.x - at.dz * o, z = at.z + at.dx * o;
          const yaw = Math.atan2(at.dx, at.dz);
          barriers.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
          world.addBox({ x, z, yaw, hl: 0.35, hw: 1.6 });
        }
      }
      if (!node.signal || graph.degree(node) < 3) continue;
      let axis: [number, number] | null = null;
      for (const id of node.edges) {
        const e = graph.edges[id];
        if (e.road.kind === 'w') continue;
        const start = e.a === node.id;
        const back = Math.min(node.radius + 1.6, e.len * 0.45);
        graph.at(e, start ? back : e.len - back, at);
        // Direction of travel for cars arriving at the node.
        const dx = start ? -at.dx : at.dx, dz = start ? -at.dz : at.dz;
        axis ??= [dx, dz];
        this.axes.set(node.id, axis);
        if (e.road.oneway && start) continue;
        const o = e.road.width / 2 + 0.8;
        const x = at.x - dz * o, z = at.z + dx * o;
        if (graph.clearance(x, z, 6) < 0.15 || Math.abs(x) > lim || Math.abs(z) > lim) continue;
        this.signalInfo.push({ node: node.id, group: signalGroup(dx, dz, axis[0], axis[1]) });
        // Local -z faces the traffic, and local +x reaches back over the road.
        signals.push({ x, y: 0, z, yaw: Math.atan2(dx, dz), sx: 1, sy: 1, post: world.addPost(x, z, 0.16, POST_RULES.signal) });
      }
    }

    // Old, tall trees stand close together in some parks.
    for (const g of GROVES[config.id] ?? [])
      for (let i = 0; i < g.tries; i++) {
        const a = rng() * 6.2832, d = Math.sqrt(rng()) * g.r;
        const x = g.x + Math.cos(a) * d, z = g.z + Math.sin(a) * d;
        if (g.view(x, z) || !map.parks.some((p) => pointInArea(x, z, p)) || !free(x, z, 2.2, 1.8)) continue;
        trees.push(tree(x, z, 1.35 + rng() * 0.65, 0.3, true));
      }
    const target = config.tree === 'palm' ? parkTrees : trees;
    const scatter = (a: Area, density: number, cap: number) => {
      const r = a.rings[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
      }
      const n = Math.min(cap, (x1 - x0) * (z1 - z0) * density);
      for (let i = 0; i < n; i++) {
        const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0);
        if (known(x, z) || !pointInArea(x, z, a) || !free(x, z, 1.8, 1.6)) continue;
        const sc = 0.9 + rng() * 0.75;
        const it = tree(x, z, sc, 0.3, true);
        if (config.tree === 'palm' && rng() < 0.45) trees.push(it);
        else target.push(it);
      }
    };
    for (const p of map.parks) if (p !== grand && !(grand && pointInArea(p.rings[0][0], p.rings[0][1], grand))) scatter(p, 0.0075, 1500);
    return { conifers, statues, fountains, lamps, trees, parkTrees, signals, bollards, bins, extras, barriers };
  }

  private addSigns(boards: Board[], atlas: SignAtlas, radius = 260, cap = 320) {
    if (!boards.length) return;
    const geo = new THREE.BoxGeometry(1, 1, 0.14);
    geo.translate(0, 0, 0.07);
    const items = boards.map((b): Placement => ({ x: b.x, y: b.y, z: b.z, yaw: b.yaw, sx: b.width, sy: b.height }));
    const color = new THREE.Color();
    const looks = boards.map((b) => [atlas.rect(b.shop.name), color.set(b.shop.back).toArray(), color.set(b.shop.letters).toArray()]);
    const mat = signMaterial(atlas);
    const f = new InstanceField(geo, mat, items, radius * this.q.propScale, cap);
    const attrs = ['iRect', 'iBack', 'iInk'].map((name, i) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(f.mesh.instanceMatrix.count * (i ? 3 : 4)), i ? 3 : 4);
      geo.setAttribute(name, a);
      return a;
    });
    const signs: SignField = { f, attrs, looks };
    this.signFields.push(signs);
    f.onList = () => this.showLooks(signs);
    this.group.add(f.mesh);
    this.disposables.push(atlas.texture, geo, mat, f.mesh);
  }
  private signFields: SignField[] = [];

  /** Top-down map of the district: street-lamp light in red, darkening beside walls in green, water in blue. */
  private bakeLampMap(lamps: Placement[], glows: Placement[] = []): THREE.Texture {
    const n = this.q.lampMap;
    const k = n / (this.map.half * 2);
    const c = document.createElement('canvas');
    c.width = c.height = n;
    // Kept out of the graphics chip: fetching a patch back from there holds up the game when a lamp falls.
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const spot = document.createElement('canvas');
    spot.width = spot.height = 64;
    const sg = spot.getContext('2d')!;
    const grd = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,0,0,0.72)');
    grd.addColorStop(0.25, 'rgba(255,0,0,0.5)');
    grd.addColorStop(0.6, 'rgba(255,0,0,0.16)');
    grd.addColorStop(1, 'rgba(255,0,0,0)');
    sg.fillStyle = grd;
    sg.fillRect(0, 0, 64, 64);
    // Occlusion: footprints drawn small and scaled up, which blurs them on every browser.
    const small = document.createElement('canvas');
    small.width = small.height = n / 4;
    const s = small.getContext('2d')!;
    s.fillStyle = '#0f0';
    for (const b of this.map.buildings) {
      if (b.base > 3) continue;
      s.beginPath();
      for (const r of b.rings) {
        for (let i = 0; i < r.length; i += 2) s[i ? 'lineTo' : 'moveTo'](((r[i] + this.map.half) * k) / 4, ((r[i + 1] + this.map.half) * k) / 4);
        s.closePath();
      }
      s.fill('evenodd');
    }
    g.fillStyle = '#000';
    g.fillRect(0, 0, n, n);
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, n, n);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#00f';
    for (const w of this.map.water) {
      g.beginPath();
      for (const r of w.rings) {
        for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo']((r[i] + this.map.half) * k, (r[i + 1] + this.map.half) * k);
        g.closePath();
      }
      g.fill('evenodd');
    }
    const R = 17 * k;
    for (const l of lamps) {
      const x = (l.x + Math.cos(l.yaw) * this.lampHead.reach + this.map.half) * k;
      const z = (l.z - Math.sin(l.yaw) * this.lampHead.reach + this.map.half) * k;
      g.drawImage(spot, x - R, z - R, R * 2, R * 2);
    }
    // Lit screens throw a wider and weaker light than a lamp.
    g.globalCompositeOperation = 'lighten';
    g.globalAlpha = 0.6;
    for (const l of glows) g.drawImage(spot, (l.x + this.map.half) * k - R * 1.5, (l.z + this.map.half) * k - R * 1.5, R * 3, R * 3);
    g.globalAlpha = 1;
    this.lampCanvas = c;
    this.lampSpot = spot;
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    return t;
  }

  // ---- per frame -------------------------------------------------------------------------------

  /** On grass or sand, away from any road. */
  offroad(x: number, z: number) {
    return (this.map.parks.some((a) => pointInArea(x, z, a)) || this.map.beaches.some((a) => pointInArea(x, z, a))) && this.map.graph.clearance(x, z, 12) > 1.5;
  }

  /** Level of the closest water whose reflections could be seen from here, or null. */
  nearWater(x: number, z: number, r: number): number | null {
    const s = this.shorePoints;
    let level: number | null = null;
    for (let i = 0; i < s.length; i += 3) {
      const d = Math.max(Math.abs(s[i] - x), Math.abs(s[i + 1] - z));
      if (d < r) [r, level] = [d, s[i + 2]];
    }
    return level;
  }

  /** Lamps knocked out since the last frame, as patches for the baked light map. */
  readonly lightPatches: { canvas: HTMLCanvasElement; x: number; y: number }[] = [];
  private lampCanvas!: HTMLCanvasElement;
  private lampSpot!: HTMLCanvasElement;

  /** Let whatever was hit fall, and switch off the lamps among it. */
  breakThings(dt: number): Snapped[] {
    const hit = this.breakables.collect();
    for (const s of hit) {
      if (s.kind === 'lamp') this.douse(s.item);
      // The street names come down with their pole.
      if (s.kind === 'signal' && s.broken) this.dropSigns(s.item.x, s.item.z, 0, 0, 99, 0.6);
    }
    if (hit.length) this.showStates();
    this.breakables.update(dt);
    return hit;
  }

  /** Shake down the shop signs above a wall that was hit at `x`, `z`. */
  dropSigns(x: number, z: number, nx: number, nz: number, strength: number, room = 1.5) {
    if (strength < 8) return;
    for (const signs of this.signFields) for (const i of signs.f.near) {
      const { f, looks } = signs;
      const it = f.items[i];
      if (it.pose || Math.hypot(it.x - x, it.z - z) > it.sx / 2 + room || it.y > groundAt(it.x, it.z) + 9) continue;
      this.breakables.drop(f, i, new THREE.Vector3(it.sx / 2, it.sy / 2, it.sx * 0.07), new THREE.Vector3(0, 0, 0.07), new THREE.Vector3(nx * 1.6, 0, nz * 1.6));
      // A negative height keeps the lettering and cuts the light.
      const [u, v, w, h] = looks[i][0];
      looks[i] = [[u, v, w, -h], looks[i][1], looks[i][2]];
      this.showLooks(signs);
    }
  }

  private showLooks({ f, attrs, looks }: SignField) {
    attrs.forEach((a, n) => {
      f.live.forEach((i, k) => a.set(looks[i][n], k * a.itemSize));
      a.needsUpdate = true;
    });
  }

  /** Subtract one lamp's pool of light from the baked map. */
  private douse(l: Placement) {
    const n = this.lampCanvas.width;
    const k = n / (this.map.half * 2);
    const R = 17 * k;
    const x = (l.x + Math.cos(l.yaw) * this.lampHead.reach + this.map.half) * k, y = (l.z - Math.sin(l.yaw) * this.lampHead.reach + this.map.half) * k;
    const g = this.lampCanvas.getContext('2d')!;
    g.globalCompositeOperation = 'difference';
    g.drawImage(this.lampSpot, x - R, y - R, R * 2, R * 2);
    const size = Math.ceil(R * 2) + 2;
    const px = Math.max(0, Math.min(n - size, Math.floor(x - R) - 1)), py = Math.max(0, Math.min(n - size, Math.floor(y - R) - 1));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(this.lampCanvas, px, py, size, size, 0, 0, size, size);
    this.lightPatches.push({ canvas, x: px, y: py });
    this.lastNight = -1;
  }

  /** Fallen lamps go dark; state 3 lights nothing. */
  private showStates() {
    const a = this.lamps.mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute;
    this.lamps.live.forEach((i, k) => a.setX(k, this.lamps.items[i].down ? 3 : 0));
    a.needsUpdate = true;
  }

  update(cam: THREE.Vector3, time: number) {
    leafTime.uTimeV.value = time;
    this.time = time;
    for (const f of this.fields) f.update(cam.x, cam.z);
    for (const s of this.signFields) s.f.update(cam.x, cam.z);
    this.showSignals();
    const night = cityUniforms.uNight.value;
    if (night !== this.lastNight || Math.hypot(cam.x - this.coneAt.x, cam.z - this.coneAt.y) > CONE_STEP) this.placeCones(cam, night);
    this.dimCones(cam, night);
  }

  /** Draw only the props that can be seen. */
  cull(view: View) {
    for (const f of this.fields) f.cull(view);
    for (const s of this.signFields) s.f.cull(view);
  }

  private time = 0;
  /** Turn the lights to where they are in their cycle; `all` when other signals have come into view. */
  private showSignals(all = false) {
    const state = this.signals.mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute;
    let dirty = all;
    this.signals.live.forEach((i, k) => {
      const v = this.signals.items[i].down ? 3 : signalState(this.signalInfo[i].node, this.signalInfo[i].group, this.time);
      if (state.getX(k) !== v) {
        state.setX(k, v);
        dirty = true;
      }
    });
    if (dirty) state.needsUpdate = true;
  }

  /** Cones fade with distance on every frame, so none is seen to switch on or off. */
  private dimCones(cam: THREE.Vector3, night: number) {
    const a = this.coneMesh.instanceColor!;
    const { r, g, b } = this.coneColor;
    this.coneLamps.forEach((l, i) => {
      const k = 0.2 * night * Math.max(0, 1 - Math.hypot(l.x - cam.x, l.z - cam.z) / this.coneReach);
      a.setXYZ(i, r * k, g * k, b * k);
    });
    a.needsUpdate = true;
  }

  private placeCones(cam: THREE.Vector3, night: number) {
    this.lastNight = night;
    this.coneAt.set(cam.x, cam.z);
    const mesh = this.coneMesh;
    const color = this.coneColor.copy(cityUniforms.uLampColor.value);
    const from = new THREE.Vector3();
    const down = new THREE.Vector3(0, -1, 0);
    const max = mesh.instanceMatrix.count;
    const range = Math.min(190, this.lamps.reach);
    const near = night > 0.2
      ? this.lamps.near
        .map((i) => this.lamps.items[i])
        .filter((l) => !l.down)
        .map((l) => [Math.hypot(l.x - cam.x, l.z - cam.z), l] as const)
        .filter(([d]) => d < range + CONE_STEP)
        .sort((a, b) => a[0] - b[0])
      : [];
    this.coneReach = near.length > max ? Math.min(range, near[max][0] - CONE_STEP) : range;
    this.coneLamps = near.slice(0, max).map(([, l]) => l);
    this.coneLamps.forEach((l, i) => {
      from.set(l.x + Math.cos(l.yaw) * this.lampHead.reach, l.y + this.lampHead.y, l.z - Math.sin(l.yaw) * this.lampHead.reach);
      setCone(mesh, i, from, down, this.lampHead.y + 0.3, 3.3, color, 0);
    });
    mesh.count = this.coneLamps.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
    this.breakables.dispose();
    this.group.removeFromParent();
    this.coneMesh.removeFromParent();
  }
}
