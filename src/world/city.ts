import * as THREE from 'three';
import type { CityConfig, CityId, QualityConfig } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import type { View } from '../engine/cull';
import { InstanceField, type Placement, type Simple } from '../engine/instancing';
import type { RayScene, RayWatcher, TreeKind } from '../engine/rayField';
import { NO_REFLECT, type PlanarReflection } from '../engine/reflection';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import type { ModelId } from '../vehicles/fleet';
import { Breakables, type Snapped } from './breakables';
import { LooseThings } from './loose';
import { wallMesh } from './buildings';
import { type CanopyArrays, canopyMaterial, canopyMesh, canopyUniforms } from './canopy';
import { type Adopted, CollisionWorld, type PostKind } from './collision';
import { type GroundArrays, buildWater, groundMaterials, groundMeshes, seaUniforms } from './ground';
import { buildPatch, itemCount, type PackedGeometry, type Patch, signalGroup, unpackItems } from './patch';
import { HOTEL_NAME, placeProps, type PlaceProp } from './places';
import { buildScreens } from './nyc/screens';
import { buildSteam, meshBin, NYC_PROPS, type StreetProp } from './nyc/street';
import { fenceGeometry, mastGeometry } from './streetKit';
import { signMaterial, type Board, SignAtlas } from './shops';
import { type Footings, SurfaceMap, surfaceKind } from './surfaces';
import { landAt, onDeck, useTerrain } from './terrain';
import { TileMaker } from './tileMaker';
import type { Region } from './region';
import { type Bounds, type CityMap, inBounds } from './osmLoader';
import { LAMP_HEAD, leafTime, lampGeometry, makeLeafMaterial, makePropMaterial, signalGeometry, simpleTree, smallProps, treeGeometry } from './propModels';
import { FIXTURE_REACH, fixtureGeometry, ON_PAVEMENT, type FixtureKind, type PavementKind } from './facade/furniture';
import { buildingMaterial } from './facade/material';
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

export const SIGNAL_GREEN = 11;
export const SIGNAL_AMBER = 2.6;
export const SIGNAL_ALL_RED = 1.4;
const HALF_CYCLE = SIGNAL_GREEN + SIGNAL_AMBER + SIGNAL_ALL_RED;

/** 0 red, 1 amber, 2 green, for the approach group (0 or 1) of a node at a given time. */
export function signalState(node: number, group: number, time: number): 0 | 1 | 2 {
  const t = (time + ((node * 7.3) % (HALF_CYCLE * 2)) + group * HALF_CYCLE) % (HALF_CYCLE * 2);
  return t < SIGNAL_GREEN ? 2 : t < SIGNAL_GREEN + SIGNAL_AMBER ? 1 : 0;
}
export { signalGroup };

const SIGNS = 'signs';
/** Tiles are made by this many threads at once. */
const WORKERS = 2;
/** Every kind of prop that a whole city may have. */
const KINDS = ['lamp', 'mast', 'fence', 'bush', 'signal', 'tree', 'parkTree', 'conifer', 'bollard', 'bin', 'extra', 'barrier', 'railing', 'aircon', 'statue', 'fountain', 'chair', ...Object.keys(placeProps), ...Object.keys(FIXTURE_REACH)];

interface SignField {
  f: InstanceField;
  attrs: THREE.InstancedBufferAttribute[];
  looks: number[][][];
}

const signItem = (b: Board): Placement => ({ x: b.x, y: b.y, z: b.z, yaw: b.yaw, sx: b.width, sy: b.height });

function unpackGeometry(p: PackedGeometry) {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(p)) g.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize));
  g.computeBoundingSphere();
  return g;
}

/** Fill areas on a canvas, each with its holes. */
function trace(g: CanvasRenderingContext2D, areas: number[][][]) {
  for (const rings of areas) {
    g.beginPath();
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) g[i ? 'lineTo' : 'moveTo'](r[i], r[i + 1]);
      g.closePath();
    }
    g.fill('evenodd');
  }
}

/** One kind of prop: its shape and material, how far away it is drawn and how many at most. */
interface PropSpec {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  radius: number;
  cap: number;
  shadow?: boolean;
  mirror?: boolean;
  post?: PostKind;
  coloured?: boolean;
  /** Drawn instead of the full shape further away. */
  simple?: Simple;
}
/** What was put in the scene for one patch. */
interface Placed {
  patch: Patch;
  meshes: THREE.Mesh[];
  geometries: THREE.BufferGeometry[];
  solids: Adopted | null;
  props: [kind: string, indices: number[]][];
  parked: number[];
  lamps: Placement[];
}
/** One square of a whole city. The far version stays while the near one is there, but is hidden. */
interface Tile {
  col: number;
  row: number;
  box: Bounds;
  near: Placed | null;
  far: Placed | null;
  /** Asked for or being put up. */
  busy: { near: boolean; far: boolean };
  failed: number;
  /** Tiles whose lamps shine into this one on the light map. */
  lit: Set<Tile>;
}

/** A tile is built in full when it comes this close, by the scale of the props, and let go this much further out. */
const nearReach = (q: QualityConfig) => 220 + 240 * q.propScale;
const LET_GO = 100;
/** Side of the ground that the light map of a whole city covers, in tiles. It repeats from there. */
const LIT_TILES = 4;
/** Copies that are unpacked in one go. */
const BATCH = 400;
/** Milliseconds of each frame that putting up new tiles may take. */
const BUDGET = 1.5;

/** Everything that stands still in a city. Districts are built at once, whole cities tile by tile around the player. */
export class City implements Footings {
  readonly group = new THREE.Group();
  readonly world: CollisionWorld;
  /** Pictures shared by the walls and by the rooms behind them. */
  readonly facade: FacadeSet;
  readonly ground = new THREE.Group();
  readonly parked: ParkedCar[] = [];
  /** Picks a model and colour for each car that is parked somewhere. */
  dressParked: ((car: ParkedCar) => void) | null = null;
  readonly coneMesh: THREE.InstancedMesh;
  /** Reference direction of each signalled node, used to split approaches in two groups. */
  readonly axes = new Map<number, [number, number]>();
  readonly breakables: Breakables;
  /** Everything that lies or flies about: parts, poles, trees, rubble. */
  readonly loose: LooseThings;
  /** What the car can mirror, by patch, and who wants to know when that changes. */
  private rayScenes = new Map<Placed, RayScene>();
  private mirror: RayWatcher | null = null;
  private fields = new Map<string, InstanceField>();
  private lamps!: InstanceField;
  /** Tall ones, in cities that have them. */
  private masts: InstanceField | null = null;
  private signals!: InstanceField;
  private signalInfo: { node: number; group: number }[] = [];
  private disposables: { dispose(): void }[] = [];
  /** Where the light of a lamp hangs: its height, and how far it reaches over the road. */
  private lampHead = (l: Placement) => (l.tall ? LAMP_HEAD.mast : this.config.american ? LAMP_HEAD.american : LAMP_HEAD.european);
  private coneColor = new THREE.Color();
  private lastNight = -1;
  /** Lamps that have a cone of light, and where the camera was when they were chosen. */
  private coneLamps: Placement[] = [];
  private coneReach = 0;
  private coneAt = new THREE.Vector2(Infinity, Infinity);
  /** Shoreline samples as x, z, water level. */
  private shores: number[][] = [];
  private groundMats: THREE.Material[];
  private wallMat: THREE.Material;
  private canopyMat: THREE.Material | null = null;
  private propMat = makePropMaterial();
  private fixtureMat = makePropMaterial(true);
  private leafMat = makeLeafMaterial();
  private atlas: SignAtlas;
  private surfaces: SurfaceMap | null = null;

  constructor(readonly map: CityMap, readonly config: CityConfig, readonly q: QualityConfig, reflection: PlanarReflection) {
    const { region } = map;
    this.world = new CollisionWorld(map.bounds);
    this.loose = new LooseThings(this.world);
    this.breakables = new Breakables(this.world, this.loose, config.american);
    this.group.add(this.ground, this.breakables.group);
    const tex = getTextures(q, config.id);
    this.facade = tex.facade;
    useTerrain(map.terrain);
    this.groundMats = groundMaterials(config.american, tex.ground, reflection, !!region, config.dress?.walk);
    this.wallMat = buildingMaterial(tex.facade, q.interiors);
    this.disposables.push(...this.groundMats, this.wallMat, this.propMat, this.fixtureMat, this.leafMat, this.leafMat.map!);
    // Cones of light under the lamps.
    this.coneMesh = makeConeMesh(110, 0.05);
    this.disposables.push(this.coneMesh, this.coneMesh.geometry, this.coneMesh.material as THREE.Material);
    seaUniforms.uMapEdge.value = region ? 1e6 : map.half;
    cityUniforms.uLampReach.value = region ? nearReach(q) - 20 : 1e6;

    if (region) {
      this.atlas = new SignAtlas([HOTEL_NAME, ...region.shared.names, ...region.spareShops.map((s) => s.name), ...region.shared.exits.map((e) => e.n).filter(Boolean)]);
      this.startLampMap((region.tile * LIT_TILES) / 2);
      // Every kind of prop is there from the start, so that its shader is ready before the first one is needed.
      for (const kind of KINDS) if (kind !== 'parkTree' || config.tree === 'palm') this.fieldFor(kind, null);
      this.canopyMat = canopyMaterial();
      this.disposables.push(this.canopyMat);
      this.addWater(buildWater(map));
      this.drawSea(region);
      this.maker = new TileMaker(region, config, Object.fromEntries(this.atlas.names.map((n) => [n, this.atlas.aspect(n)])), WORKERS);
      this.addSignField([]);
    } else {
      // The names are complete once the city's well-known places have added theirs, just before the first house is built.
      let atlas: SignAtlas | null = null;
      const names = () => (atlas ??= new SignAtlas(map.details.shops.map((s) => s.name)));
      this.startLampMap(map.half);
      const patch = buildPatch(map, config, { aspect: (n) => names().aspect(n), spare: null });
      this.atlas = names();
      const placed = this.place(patch);
      this.addSignField(patch.signs);
      for (const _ of this.fill(placed, map.box)) { /* all at once */ }
      if (patch.show) this.addShow(patch.show, map.box);
      this.surfaces = SurfaceMap.draw(map);
    }
    this.lamps ??= this.fieldFor('lamp', []);
    this.signals ??= this.fieldFor('signal', []);
    this.lamps.onList = () => this.showStates();
    if (this.masts) this.masts.onList = () => this.showStates();
    this.signals.onList = () => this.showSignals(true);
    const old = cityUniforms.uLampMap.value;
    cityUniforms.uLampMap.value = this.lampTexture();
    cityUniforms.uMapHalf.value = this.lampHalf;
    old?.dispose();
  }

  // ---- patches -----------------------------------------------------------------------------------

  private propSpec(kind: string): PropSpec {
    const { config, propMat, leafMat, q: { propScale: k }, map: { region } } = this;
    // Woods come right up to the road, which takes more trees than a street does.
    const woods = region ? 1.5 : 1;
    // In a whole city, a tile that has come within reach still needs a moment to be built.
    const reach = region ? nearReach(this.q) - 90 : 250 + 200 * k;
    const wood = (kind: Parameters<typeof simpleTree>[0], full: number, cap: number) => ({ geometry: treeGeometry(kind), material: leafMat, radius: reach, cap: Math.round(cap * k), shadow: true, post: 'tree' as const, coloured: true, simple: { geometry: simpleTree(kind), from: 40 + 70 * k, full } });
    switch (kind) {
      case 'lamp': return { geometry: lampGeometry(config.american), material: propMat, radius: 420 * k, cap: 420, shadow: true, mirror: true, post: 'lamp' };
      case 'mast': return { geometry: mastGeometry(), material: propMat, radius: 520 * k, cap: 420, shadow: true, mirror: true, post: 'lamp' };
      case 'fence': return { geometry: fenceGeometry(), material: propMat, radius: 130 * k, cap: 220, shadow: true, post: 'bollard' };
      case 'bush': return { geometry: treeGeometry('bush'), material: leafMat, radius: 150 * k, cap: Math.round(620 * k), shadow: true, coloured: true };
      case 'signal': return { geometry: signalGeometry(config.american), material: propMat, radius: 380 * k, cap: 200, mirror: true, post: 'signal' };
      case 'tree': return { ...wood(config.tree, 420 * woods, 2800), mirror: true };
      case 'parkTree': return wood('boulevard', 260, 1000);
      case 'conifer': return wood('conifer', 160 * woods, 1000);
      case 'bollard': return { geometry: smallProps.bollard(), material: propMat, radius: 90, cap: 160, post: 'bollard' };
      case 'bin': return { geometry: config.id === 'nyc' ? meshBin() : smallProps.bin(), material: propMat, radius: 110, cap: 70, post: 'bin' };
      case 'extra': return { geometry: config.american ? smallProps.hydrant() : smallProps.bench(), material: propMat, radius: 110, cap: 70, post: config.american ? 'hydrant' : 'bench' };
      case 'barrier': return { geometry: smallProps.barrier(), material: propMat, radius: 400, cap: 120, mirror: true };
      case 'railing': return { geometry: smallProps.railing(), material: propMat, radius: 260, cap: 420 };
      case 'aircon': return { geometry: smallProps.aircon(), material: propMat, radius: 380 * k, cap: 260 };
      case 'tank': return { geometry: smallProps.tank(), material: propMat, radius: 420 * k, cap: 160, shadow: true };
      case 'statue': return { geometry: smallProps.statue(), material: propMat, radius: 200, cap: 40, shadow: true };
      case 'fountain': return { geometry: smallProps.fountain(), material: propMat, radius: 220, cap: 30, shadow: true };
      case 'chair': return { geometry: smallProps.chair(), material: propMat, radius: 90, cap: 260, post: 'bin' };
    }
    if (kind in placeProps) {
      const beach = kind === 'parasol' || kind === 'straw' || kind === 'lounger' || kind === 'table';
      return { geometry: placeProps[kind as PlaceProp](), material: propMat, radius: (kind === 'lounger' || kind === 'table' ? 80 : 170) * k, cap: Math.round((beach ? 170 : 90) * k), shadow: kind !== 'lounger', post: beach ? 'bin' : undefined };
    }
    if (kind in NYC_PROPS) {
      const p = NYC_PROPS[kind as StreetProp];
      return { geometry: p.model(), material: propMat, radius: p.reach * k, cap: Math.round(p.cap * k), shadow: p.shadow, post: p.breaks };
    }
    const fixture = kind as FixtureKind | PavementKind;
    const [radius, cap] = FIXTURE_REACH[fixture];
    const street = ON_PAVEMENT.has(fixture);
    return { geometry: fixtureGeometry[fixture](), material: street ? propMat : this.fixtureMat, radius: radius * k, cap: Math.round(cap * k), shadow: fixture === 'balconySolid' || fixture === 'balconyClosed' || fixture === 'awning', post: street ? 'bin' : undefined };
  }

  /** The field that draws a kind of prop. `items` are all there will ever be; null for a field that is filled and emptied later. */
  private fieldFor(kind: string, items: Placement[] | null): InstanceField {
    let f = this.fields.get(kind);
    if (f) return f;
    const { geometry, material, radius, cap, shadow, mirror, post, coloured, simple } = this.propSpec(kind);
    f = new InstanceField(geometry, material, items ?? [], radius, cap, kind === 'lamp' || kind === 'mast' || kind === 'signal', items ? undefined : { coloured: !!coloured }, simple);
    // Every prop shares one shader, which reads a per-instance state.
    for (const mesh of f.meshes) {
      mesh.geometry.setAttribute('iState', new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count), 1));
      mesh.castShadow = !!shadow;
      if (material.userData.depth) mesh.customDepthMaterial = material.userData.depth;
      mesh.receiveShadow = true;
      if (!mirror) mesh.layers.set(NO_REFLECT);
      this.group.add(mesh);
      this.disposables.push(mesh.geometry, mesh);
    }
    this.fields.set(kind, f);
    if (post) {
      this.propPosts.set(kind, post);
      this.breakables.register(f, post);
    }
    if (kind === 'lamp') this.lamps = f;
    if (kind === 'mast') this.masts = f;
    if (kind === 'signal') this.signals = f;
    return f;
  }

  private mesh(placed: Placed, m: THREE.Mesh, into = this.group) {
    into.add(m);
    placed.meshes.push(m);
    placed.geometries.push(m.geometry);
    return m;
  }

  /** The large shapes of a patch, in the scene. */
  private place(patch: Patch, far = false): Placed {
    const placed: Placed = { patch, meshes: [], geometries: [], solids: null, props: [], parked: [], lamps: [] };
    for (const m of groundMeshes(patch.ground, this.groundMats, far).meshes) this.mesh(placed, m, this.ground);
    for (const w of patch.walls) {
      const m = this.mesh(placed, wallMesh(w, this.wallMat));
      m.castShadow = !far;
      m.receiveShadow = true;
    }
    if (patch.backdrop) {
      const m = this.mesh(placed, wallMesh(patch.backdrop, this.wallMat));
      m.receiveShadow = true;
    }
    if (patch.canopy) this.mesh(placed, canopyMesh(patch.canopy as CanopyArrays, this.canopyMat!)).layers.set(NO_REFLECT);
    for (const g of patch.fixed) {
      const m = this.mesh(placed, new THREE.Mesh(unpackGeometry(g), this.propMat));
      m.castShadow = m.receiveShadow = true;
      m.matrixAutoUpdate = false;
    }
    return placed;
  }

  /** Everything solid, small or movable in a patch, in small steps. */
  private *fill(placed: Placed, box: Bounds): Generator<void> {
    const { patch, props, parked, lamps } = placed;
    const trees: RayScene['trees'] = [];
    const crowns: Record<string, TreeKind> = { tree: this.config.tree, parkTree: 'boulevard', conifer: 'conifer' };
    const slots = patch.parked.map((p) => {
      const slot = this.freeSlots.pop() ?? this.parked.length;
      this.parked[slot] = { ...p };
      this.dressParked?.(this.parked[slot]);
      parked.push(slot);
      return slot;
    });
    if (patch.solids) placed.solids = this.world.adopt(patch.solids, (i) => slots[i]);
    yield;
    const post = (i: number) => placed.solids!.posts[i];
    for (const [node, axis] of patch.axes) this.axes.set(node, axis);
    for (const [kind, packed] of Object.entries(patch.props)) {
      const known = !!this.map.region;
      const n = itemCount(packed);
      if (!n) continue;
      const mine: number[] = [];
      props.push([kind, mine]);
      if (!known) {
        const items = unpackItems(packed, 0, n, post);
        for (let i = 0; i < n; i++) mine.push(i);
        if (kind === 'signal') this.signalInfo = patch.signalInfo;
        if (kind === 'mast') for (const it of items) it.tall = true;
        if (kind === 'lamp' || kind === 'mast') lamps.push(...items);
        if (crowns[kind]) for (const item of items) trees.push({ item, kind: crowns[kind] });
        this.fieldFor(kind, items);
        continue;
      }
      const f = this.fields.get(kind)!;
      const rule = this.propPosts.get(kind) ?? null;
      for (let from = 0; from < n; from += BATCH) {
        const items = unpackItems(packed, from, from + BATCH, post);
        const at = f.add(items);
        if (rule) this.breakables.register(f, rule, at);
        if (kind === 'signal') at.forEach((i, k) => (this.signalInfo[i] = patch.signalInfo[from + k]));
        if (kind === 'mast') for (const it of items) it.tall = true;
        if (kind === 'lamp' || kind === 'mast') lamps.push(...items);
        if (crowns[kind]) for (const item of items) trees.push({ item, kind: crowns[kind] });
        for (const i of at) mine.push(i);
        yield;
      }
    }
    if (this.map.region) this.addSigns(placed);
    const scene: RayScene = { houses: patch.mirrored, greens: patch.soft.map((rings) => ({ rings })), trees, lamps, lampHead: this.lampHead };
    this.rayScenes.set(placed, scene);
    this.mirror?.put(scene);
    // Unpacked by now.
    patch.props = {};
    patch.solids = null;
    this.shores.push(patch.shore);
    this.paintCell(box, patch.footprints, lamps);
    yield;
  }
  private freeSlots: number[] = [];
  private propPosts = new Map<string, PostKind>();

  /** Tell someone what the car can mirror, now and whenever it changes. */
  watch(w: RayWatcher) {
    this.mirror = w;
    for (const s of this.rayScenes.values()) w.put(s);
  }

  /** Take a patch out of the scene. */
  private clear(p: Placed) {
    const scene = this.rayScenes.get(p);
    if (scene) this.mirror?.out(scene);
    this.rayScenes.delete(p);
    for (const m of p.meshes) m.removeFromParent();
    for (const g of p.geometries) g.dispose();
    for (const [kind, indices] of p.props) {
      const f = kind === SIGNS ? this.signFields[0].f : this.fields.get(kind)!;
      this.breakables.forget(f, indices);
      f.remove(indices);
    }
    if (p.solids) this.world.drop(p.solids);
    for (const slot of p.parked) {
      this.parked[slot].gone = true;
      this.freeSlots.push(slot);
    }
    this.shores = this.shores.filter((s) => s !== p.patch.shore);
  }

  // ---- whole cities ------------------------------------------------------------------------------

  private tiles = new Map<string, Tile>();
  private maker: TileMaker | null = null;
  /** Tiles that are being put up, step by step. */
  private jobs: Generator<void>[] = [];
  private askedAt = new THREE.Vector2(Infinity, Infinity);

  /** Build what can be seen from a point. The rest of the city follows while driving. */
  async load(x: number, z: number, progress: (share: number) => void) {
    if (!this.map.region) return;
    this.request(x, z);
    const all = [...this.tiles.values()].filter((t) => this.gap(t, x, z) < this.farReach);
    // The streets next door have to be there; those further away may arrive during the first seconds.
    const wanted = () => all.filter((t) => t.failed < 3 && (this.gap(t, x, z) < 200 ? !t.near : !t.near && !t.far)).length;
    const total = wanted();
    for (let left = total; left > 0; left = wanted()) {
      progress(1 - left / total);
      await new Promise((r) => setTimeout(r, 8));
      for (const j of this.jobs) for (const _ of j) { /* nobody is playing yet */ }
      this.jobs.length = 0;
      this.request(x, z);
    }
    this.lightPatches.length = 0;
    cityUniforms.uLampMap.value!.needsUpdate = true;
  }

  private get farReach() {
    return this.q.viewDistance + 250;
  }
  /** Distance from a point to a tile. */
  private gap({ box: [x0, z0, x1, z1] }: Tile, x: number, z: number) {
    return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
  }

  /** Ask for the tiles that have come within reach, and let go of those that are out of it. */
  private request(x: number, z: number) {
    const region = this.map.region!;
    const [bx, bz] = region.map.box;
    const near = nearReach(this.q), far = this.farReach;
    const at = (v: number, o: number) => Math.floor((v - o) / region.tile);
    for (let col = at(x - far, bx); col <= at(x + far, bx); col++)
      for (let row = at(z - far, bz); row <= at(z + far, bz); row++) {
        const key = `${col},${row}`;
        if (!this.tiles.has(key)) this.tiles.set(key, { col, row, box: region.boxOf(col, row), near: null, far: null, busy: { near: false, far: false }, failed: 0, lit: new Set() });
      }
    const byGap = [...this.tiles].map(([key, t]) => ({ key, t, d: this.gap(t, x, z) })).sort((a, b) => a.d - b.d);
    for (const { key, t, d } of byGap) {
      if (t.near && !t.busy.near && d > near + LET_GO) {
        this.clear(t.near);
        t.near = null;
        t.lit.clear();
        this.show(t.far, true);
      }
      if (d > far + LET_GO) {
        if (t.far && !t.busy.far) {
          this.clear(t.far);
          t.far = null;
        }
        if (!t.far && !t.near && !t.busy.far && !t.busy.near) this.tiles.delete(key);
        continue;
      }
      if (t.failed > 2) continue;
      if (d < near && !t.near && !t.busy.near) this.ask(t, false);
      else if (d < far && !t.far && !t.busy.far && !t.busy.near) this.ask(t, true);
    }
  }

  private ask(t: Tile, far: boolean) {
    const kind = far ? 'far' : 'near';
    t.busy[kind] = true;
    this.maker!.make(t.col, t.row, far).then(
      (patch) => this.jobs.push(this.putUp(t, patch, far)),
      (e) => {
        console.error(`Tile ${t.col}, ${t.row}`, e);
        t.busy[kind] = false;
        t.failed++;
      },
    );
  }

  private show(p: Placed | null, on: boolean) {
    for (const m of p?.meshes ?? []) m.visible = on;
  }

  /** Bring a finished tile into the scene over several frames, and swap it for its other version once it is complete. */
  private *putUp(t: Tile, patch: Patch, far: boolean): Generator<void> {
    const placed = this.place(patch, far);
    // Sent to the graphics card one by one, without being drawn.
    const real = placed.meshes.map((m) => ({ m, cull: m.frustumCulled, parent: m.parent! }));
    for (const { m } of real) {
      m.removeFromParent();
      m.frustumCulled = false;
      m.geometry.setDrawRange(0, 0);
    }
    yield;
    for (const { m, parent } of real) {
      parent.add(m);
      this.uploaded = true;
      yield;
    }
    if (far) t.far = placed;
    else {
      for (const _ of this.fill(placed, t.box)) yield;
      this.shareLight(t, placed);
      t.near = placed;
      this.outlineVersion++;
      this.show(t.far, false);
    }
    for (const { m, cull } of real) {
      m.frustumCulled = cull;
      m.geometry.setDrawRange(0, Infinity);
    }
    if (far && t.near) this.show(placed, false);
    t.busy[far ? 'far' : 'near'] = false;
  }
  /** A new shape waits to be sent to the graphics card, which is enough for one frame. */
  private uploaded = false;

  private stream(x: number, z: number) {
    if (Math.hypot(x - this.askedAt.x, z - this.askedAt.y) > 12) {
      this.askedAt.set(x, z);
      this.request(x, z);
    }
    const start = performance.now();
    this.uploaded = false;
    while (this.jobs.length && !this.uploaded && performance.now() - start < BUDGET) if (this.jobs[0].next().done) {
      this.jobs.shift();
      // There may be one to let go of now.
      this.askedAt.x = Infinity;
    }
  }

  /** What the wheels stand on. */
  at(x: number, z: number) {
    if (this.surfaces) return this.surfaces.at(x, z);
    const region = this.map.region!;
    const t = this.tiles.get(`${region.col(x)},${region.row(z)}`);
    const cells = t?.near?.patch.surface;
    if (!cells || onDeck(x, z)) return 'paved';
    const n = t.box[2] - t.box[0];
    const i = Math.floor(x - t.box[0]), j = Math.floor(z - t.box[1]);
    return i < 0 || j < 0 || i >= n || j >= n ? 'paved' : surfaceKind(cells[j * n + i]);
  }

  /** Goes up when houses and parks for the small map have come or gone. */
  outlineVersion = 0;
  /** Houses and parks around the player, for the small map. */
  outlines(): { buildings: number[][][]; parks: number[][][] } {
    const near = [...this.tiles.values()].flatMap((t) => (t.near ? [t.near.patch] : []));
    return { buildings: near.flatMap((p) => p.footprints), parks: near.flatMap((p) => p.greens) };
  }

  private addWater(arrays: GroundArrays) {
    const { meshes, geometries } = groundMeshes(arrays, this.groundMats);
    this.ground.add(...meshes);
    this.disposables.push(...geometries);
  }

  /** A coarse picture of all water, for ground that is seen from afar. */
  private drawSea(region: Region) {
    const [x0, z0, x1, z1] = region.map.bounds;
    const step = 12;
    const c = document.createElement('canvas');
    c.width = Math.round((x1 - x0) / step);
    c.height = Math.round((z1 - z0) / step);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.setTransform(1 / step, 0, 0, 1 / step, -x0 / step, -z0 / step);
    g.fillStyle = '#fff';
    trace(g, region.map.water.map((w) => w.rings));
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const cells = new Uint8Array(c.width * c.height);
    for (let i = 0; i < cells.length; i++) cells[i] = px[i * 4 + 3];
    const t = new THREE.DataTexture(cells, c.width, c.height, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    seaUniforms.uSea.value = t;
    seaUniforms.uSeaAt.value.set(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
    this.disposables.push(t);
  }

  /** Single trees give way to the closed roof of a wood where the last of them fade out. */
  private raiseWoods() {
    if (!this.map.region) return;
    const reach = Math.max(30, this.fields.get('tree')!.reach);
    const { value } = canopyUniforms.uWood;
    // Gently, so that the woods do not jump when more trees come into reach.
    const to = value.y + (reach - value.y) * 0.05;
    value.set(to * 0.7, to);
  }

  // ---- signs -------------------------------------------------------------------------------------

  private looksOf(b: Board, atlas = this.atlas): number[][] {
    const color = new THREE.Color();
    return [atlas.rect(b.shop.name), color.set(b.shop.back).toArray(), color.set(b.shop.letters).toArray()];
  }

  private addSignField(boards: Board[], atlas = this.atlas, radius = 260, cap = 320) {
    this.disposables.push(atlas.texture);
    const { region } = this.map;
    if (!boards.length && !region) return;
    const geo = new THREE.BoxGeometry(1, 1, 0.14);
    geo.translate(0, 0, 0.07);
    const mat = signMaterial(atlas);
    const f = new InstanceField(geo, mat, boards.map(signItem), radius * this.q.propScale, cap, false, region ? { coloured: false } : undefined);
    const attrs = ['iRect', 'iBack', 'iInk'].map((name, i) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(f.mesh.instanceMatrix.count * (i ? 3 : 4)), i ? 3 : 4);
      geo.setAttribute(name, a);
      return a;
    });
    const signs: SignField = { f, attrs, looks: boards.map((b) => this.looksOf(b, atlas)) };
    this.signFields.push(signs);
    f.onList = () => this.showLooks(signs);
    this.group.add(f.mesh);
    this.disposables.push(geo, mat, f.mesh);
  }
  private addSigns(p: Placed) {
    const { f, looks } = this.signFields[0];
    const boards = p.patch.signs;
    const at = f.add(boards.map(signItem));
    at.forEach((i, k) => (looks[i] = this.looksOf(boards[k])));
    p.props.push([SIGNS, at]);
  }
  private signFields: SignField[] = [];

  /** Big screens with their light on the street, steam, and signs in letters of their own. */
  private addShow({ screens, glows, boards, steam }: NonNullable<Patch['show']>, box: Bounds) {
    const s = buildScreens(screens), clouds = buildSteam(steam);
    clouds.mesh.layers.set(NO_REFLECT);
    this.group.add(s.mesh, clouds.mesh);
    this.disposables.push(...s.disposables, ...clouds.disposables);
    const atlas = new SignAtlas(boards.map((b) => b.shop.name));
    // Large letters are read from far away, and name signs only from nearby.
    this.addSignField(boards.filter((b) => b.height >= 1.5), atlas, 900, 60);
    this.addSignField(boards.filter((b) => b.height < 1.5), atlas, 150, 160);
    // Lit screens throw a wider and weaker light than a lamp.
    const g = this.lampCanvas.getContext('2d')!, k = this.lampCanvas.width / (this.lampHalf * 2), R = 25.5 * k;
    g.save();
    g.globalCompositeOperation = 'lighten';
    g.globalAlpha = 0.6;
    for (const l of glows) if (inBounds(box, l.x, l.z, 0)) g.drawImage(this.lampSpot, (l.x + this.lampHalf) * k - R, (l.z + this.lampHalf) * k - R, R * 2, R * 2);
    g.restore();
  }

  // ---- light map ---------------------------------------------------------------------------------

  /** Top-down map of the ground: street-lamp light in red, darkening beside walls in green, water in blue. */
  private startLampMap(half: number) {
    this.lampHalf = half;
    const c = document.createElement('canvas');
    c.width = c.height = this.q.lampMap;
    // Kept out of the graphics chip: fetching a patch back from there holds up the game when a lamp falls.
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    const spot = document.createElement('canvas');
    spot.width = spot.height = 64;
    const sg = spot.getContext('2d', { willReadFrequently: true })!;
    const grd = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,0,0,0.72)');
    grd.addColorStop(0.25, 'rgba(255,0,0,0.5)');
    grd.addColorStop(0.6, 'rgba(255,0,0,0.16)');
    grd.addColorStop(1, 'rgba(255,0,0,0)');
    sg.fillStyle = grd;
    sg.fillRect(0, 0, 64, 64);
    this.lampCanvas = c;
    this.lampSpot = spot;
  }
  private lampTexture() {
    const t = new THREE.CanvasTexture(this.lampCanvas);
    t.flipY = false;
    t.colorSpace = THREE.NoColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    if (this.map.region) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  /** Where the light of a lamp falls on the map, in pixels. */
  private lampAt(l: Placement): [number, number] {
    const n = this.lampCanvas.width, k = n / (this.lampHalf * 2);
    const { reach } = this.lampHead(l);
    const x = (l.x + Math.cos(l.yaw) * reach + this.lampHalf) * k, y = (l.z - Math.sin(l.yaw) * reach + this.lampHalf) * k;
    return this.map.region ? [x - Math.floor(x / n) * n, y - Math.floor(y / n) * n] : [x, y];
  }

  /** Draw one patch into its place on the light map. */
  private paintCell(box: Bounds, footprints: number[][][], lamps: Placement[]) {
    const g = this.lampCanvas.getContext('2d')!;
    const n = this.lampCanvas.width, k = n / (this.lampHalf * 2);
    const w = Math.round((box[2] - box[0]) * k);
    const px = Math.round((box[0] + this.lampHalf) * k), py = Math.round((box[1] + this.lampHalf) * k);
    const cx = px - Math.floor(px / n) * n, cy = py - Math.floor(py / n) * n;
    // Occlusion: footprints drawn small and scaled up, which blurs them on every browser.
    const small = document.createElement('canvas');
    small.width = small.height = w / 4;
    const s = small.getContext('2d')!;
    s.fillStyle = '#0f0';
    s.setTransform(k / 4, 0, 0, k / 4, (-box[0] * k) / 4, (-box[1] * k) / 4);
    trace(s, footprints);
    g.save();
    g.beginPath();
    g.rect(cx, cy, w, w);
    g.clip();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(cx, cy, w, w);
    g.imageSmoothingEnabled = true;
    g.drawImage(small, cx, cy, w, w);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#00f';
    g.setTransform(k, 0, 0, k, cx - box[0] * k, cy - box[1] * k);
    trace(g, this.map.water.map((a) => a.rings));
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.paintLamps(g, lamps, box);
    g.restore();
    if (this.map.region && cityUniforms.uLampMap.value) this.sendLight(cx, cy, w, w);
  }
  private paintLamps(g: CanvasRenderingContext2D, lamps: Placement[], box: Bounds) {
    const n = this.lampCanvas.width, k = n / (this.lampHalf * 2), R = 17 * k;
    const [mx, mz] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    for (const l of lamps) {
      const [x, y] = this.lampAt(l);
      if (!this.map.region) {
        g.drawImage(this.lampSpot, x - R, y - R, R * 2, R * 2);
        continue;
      }
      if (!inBounds(box, l.x, l.z, -40)) continue;
      // The copy of the repeating map that lies on the same side as the tile.
      const cx = (((mx + this.lampHalf) * k) % n + n) % n, cy = (((mz + this.lampHalf) * k) % n + n) % n;
      const near = (v: number, c: number) => v + Math.round((c - v) / n) * n;
      g.drawImage(this.lampSpot, near(x, cx) - R, near(y, cy) - R, R * 2, R * 2);
    }
  }
  /** Lamps beside the edge of a tile shine into the next one. */
  private shareLight(t: Tile, placed: Placed) {
    const g = this.lampCanvas.getContext('2d')!;
    const n = this.lampCanvas.width, k = n / (this.lampHalf * 2);
    const add = (to: Tile, lamps: Placement[], from: Tile) => {
      if (to.lit.has(from)) return;
      to.lit.add(from);
      const [x0, z0, x1, z1] = [Math.max(to.box[0], from.box[0] - 24), Math.max(to.box[1], from.box[1] - 24), Math.min(to.box[2], from.box[2] + 24), Math.min(to.box[3], from.box[3] + 24)];
      if (!lamps.some((l) => l.x > x0 - 24 && l.x < x1 + 24 && l.z > z0 - 24 && l.z < z1 + 24)) return;
      const px = (((x0 + this.lampHalf) * k) % n + n) % n, py = (((z0 + this.lampHalf) * k) % n + n) % n;
      const w = (x1 - x0) * k, h = (z1 - z0) * k;
      g.save();
      g.beginPath();
      g.rect(px, py, w, h);
      g.clip();
      g.globalCompositeOperation = 'lighter';
      this.paintLamps(g, lamps, [x0, z0, x1, z1]);
      g.restore();
      this.sendLight(px, py, w, h);
    };
    for (const o of this.tiles.values()) {
      if (o === t || !o.near || Math.abs(o.col - t.col) > 1 || Math.abs(o.row - t.row) > 1) continue;
      add(o, placed.lamps, t);
      add(t, o.near.lamps, o);
    }
  }
  /** Have a part of the light map brought up to date on the graphics card. */
  private sendLight(x: number, y: number, w: number, h: number) {
    const n = this.lampCanvas.width;
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const [cw, ch] = [Math.min(n, Math.ceil(x + w)) - x0, Math.min(n, Math.ceil(y + h)) - y0];
    if (cw < 1 || ch < 1) return;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(this.lampCanvas, x0, y0, cw, ch, 0, 0, cw, ch);
    this.lightPatches.push({ canvas, x: x0, y: y0 });
  }

  // ---- per frame -------------------------------------------------------------------------------

  /** Level of the closest water whose reflections could be seen from here, or null. */
  nearWater(x: number, z: number, r: number): number | null {
    let level: number | null = null;
    for (const s of this.shores) for (let i = 0; i < s.length; i += 3) {
      const d = Math.max(Math.abs(s[i] - x), Math.abs(s[i + 1] - z));
      if (d < r) [r, level] = [d, s[i + 2]];
    }
    return level;
  }

  /** Lamps knocked out since the last frame, as patches for the baked light map. */
  readonly lightPatches: { canvas: HTMLCanvasElement; x: number; y: number }[] = [];
  private lampCanvas!: HTMLCanvasElement;
  private lampSpot!: HTMLCanvasElement;
  /** Half the ground that the light map covers. In a whole city it repeats, and shows the tiles around the player. */
  private lampHalf = 1000;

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
      if (it.pose || Math.hypot(it.x - x, it.z - z) > it.sx / 2 + room || it.y > landAt(it.x, it.z) + 9) continue;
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
    const k = n / (this.lampHalf * 2);
    const R = 17 * k;
    const [x, y] = this.lampAt(l);
    const g = this.lampCanvas.getContext('2d')!;
    g.globalCompositeOperation = 'difference';
    g.drawImage(this.lampSpot, x - R, y - R, R * 2, R * 2);
    this.sendLight(x - R - 1, y - R - 1, R * 2 + 3, R * 2 + 3);
    this.lastNight = -1;
  }

  /** Fallen lamps go dark; state 3 lights nothing. */
  private showStates() {
    for (const f of [this.lamps, this.masts]) {
      if (!f) continue;
      const a = f.mesh.geometry.getAttribute('iState') as THREE.InstancedBufferAttribute;
      f.live.forEach((i, k) => a.setX(k, f.items[i].down ? 3 : 0));
      a.needsUpdate = true;
    }
  }

  update(cam: THREE.Vector3, time: number) {
    if (this.map.region) this.stream(cam.x, cam.z);
    leafTime.uTimeV.value = time;
    this.time = time;
    for (const f of this.fields.values()) f.update(cam.x, cam.z);
    this.raiseWoods();
    for (const { f } of this.signFields) f.update(cam.x, cam.z);
    this.showSignals();
    const night = cityUniforms.uNight.value;
    if (night !== this.lastNight || Math.hypot(cam.x - this.coneAt.x, cam.z - this.coneAt.y) > CONE_STEP) this.placeCones(cam, night);
    this.dimCones(cam, night);
  }

  /** Draw only the props that can be seen. */
  cull(view: View) {
    for (const f of this.fields.values()) f.cull(view);
    for (const { f } of this.signFields) f.cull(view);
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
      ? [this.lamps, this.masts].flatMap((f) => f?.near.map((i) => f.items[i]) ?? [])
        .filter((l) => !l.down)
        .map((l) => [Math.hypot(l.x - cam.x, l.z - cam.z), l] as const)
        .filter(([d]) => d < range + CONE_STEP)
        .sort((a, b) => a[0] - b[0])
      : [];
    this.coneReach = near.length > max ? Math.min(range, near[max][0] - CONE_STEP) : range;
    this.coneLamps = near.slice(0, max).map(([, l]) => l);
    this.coneLamps.forEach((l, i) => {
      const { y, reach } = this.lampHead(l);
      from.set(l.x + Math.cos(l.yaw) * reach, l.y + y * l.sy, l.z - Math.sin(l.yaw) * reach);
      setCone(mesh, i, from, down, y * l.sy + 0.3, l.tall ? 4 : 3.3, color, 0);
    });
    mesh.count = this.coneLamps.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.maker?.dispose();
    for (const t of this.tiles.values()) for (const l of [t.near, t.far]) l?.geometries.forEach((g) => g.dispose());
    for (const d of this.disposables) d.dispose();
    this.breakables.dispose();
    this.group.removeFromParent();
    this.coneMesh.removeFromParent();
  }
}
