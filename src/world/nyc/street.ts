import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityUniforms, HAZE_GLSL } from '../../engine/cityMaterial';
import type { Placement } from '../../engine/instancing';
import { makeRng } from '../../util';
import type { CollisionWorld, PostKind } from '../collision';
import { BuildingIndex } from '../facade/plan';
import { type CityMap, pointInArea } from '../osmLoader';
import { box, cyl, GLOW, part } from '../propModels';
import type { Board } from '../shops';
import { groundAt } from '../terrain';
import { flagGeometry } from './places';
import { Parts, wallAt } from './walls';

/** What stands on New York's pavements and nowhere else in the game. */
export type StreetProp = 'newsboxes' | 'cart' | 'steam' | 'mailbox' | 'shed' | 'flag' | 'subway';

const [IRON, STEEL] = ['#24282a', '#b9bfc3'];
const models: Record<StreetProp, () => THREE.BufferGeometry> = {
  /** A row of plastic boxes with free papers. */
  newsboxes: () => mergeGeometries(['#c8342b', '#2456a8', '#e0a81f'].flatMap((c, i) => [part(box(0.42, 0.72, 0.4, (i - 1) * 0.5, 0.66, 0), c), part(box(0.3, 0.3, 0.02, (i - 1) * 0.5, 0.78, -0.21), '#dfe4e6', 0, 2), part(box(0.36, 0.3, 0.34, (i - 1) * 0.5, 0.15, 0), IRON)])),
  /** Stainless food cart under an umbrella. */
  cart: () => {
    const g = [part(box(2.1, 0.75, 1.05, 0, 0.78, 0), STEEL, 0, 2), part(box(2.2, 0.06, 1.15, 0, 1.18, 0), '#d5dadd', 0, 2), part(box(1.1, 0.5, 0.04, -0.4, 0.8, -0.55), '#e2b32a'), part(box(0.8, 0.3, 0.05, 0.6, 0.85, -0.55), '#c4302a'), part(box(1, 0.3, 0.6, -0.4, 1.35, 0), '#c3c9cc', 0, 2), part(cyl(0.03, 0.03, 1.7, 0.4, 1.2, 0, 6), '#d5dadd', 0, 1)];
    for (const x of [-0.7, 0.7]) for (const z of [-0.5, 0.5]) g.push(part(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12).rotateX(Math.PI / 2).translate(x, 0.24, z), '#1b1c1d'));
    // Eight panels, blue and yellow in turn.
    for (let i = 0; i < 8; i++) g.push(part(new THREE.ConeGeometry(1.45, 0.55, 2, 1, true, (i * Math.PI) / 4, Math.PI / 4).translate(0.4, 2.75, 0), i % 2 ? '#1f56a8' : '#f0bb2c'), part(new THREE.ConeGeometry(1.43, 0.53, 2, 1, true, (i * Math.PI) / 4, Math.PI / 4).scale(-1, 1, 1).translate(0.4, 2.74, 0), i % 2 ? '#1a4a90' : '#d3a322'));
    return mergeGeometries(g);
  },
  /** Orange and white chimney over a leaking steam pipe. */
  steam: () => mergeGeometries([...[0, 1, 2, 3, 4].map((i) => part(cyl(0.3, 0.3, 0.52, 0, 0.1 + i * 0.52, 0, 14), i % 2 ? '#f0eee6' : '#e8641b')), part(cyl(0.52, 0.42, 0.12, 0, 0, 0, 14), '#3a3d3f'), part(cyl(0.27, 0.27, 0.02, 0, 2.69, 0, 14), '#2a2422')]),
  mailbox: () => mergeGeometries([part(box(0.56, 0.86, 0.52, 0, 0.72, 0), '#20407c'), part(new THREE.CylinderGeometry(0.26, 0.26, 0.56, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 1.15, 0), '#20407c'), part(box(0.4, 0.05, 0.03, 0, 1.08, -0.27), '#d8dde0'), ...[-0.22, 0.22].flatMap((x) => [part(box(0.06, 0.3, 0.06, x, 0.15, 0.2), '#1a3568'), part(box(0.06, 0.3, 0.06, x, 0.15, -0.2), '#1a3568')])]),
  /** One bay of scaffolding over the pavement, 3 m long: it stands on its outer post, and -z is the wall's side. */
  shed: () => {
    const g = [part(box(3.02, 0.14, 2.5, 1.5, 3, -1.2), '#6b5a43'), part(box(3.02, 1.05, 0.06, 1.5, 3.6, 0.04), '#2d5a41'), part(box(0.04, 0.12, 0.04, 1.5, 2.85, -1.2), '#fff2cf', GLOW.lamp), part(box(1, 0.1, 0.12, 1.5, 2.88, -1.2), '#fff2cf', GLOW.lamp)];
    for (const z of [0, -2.35]) g.push(part(cyl(0.05, 0.05, 3, 0, 0, z, 6), '#8f979b', 0, 1), part(box(0.24, 0.04, 0.24, 0, 0.03, z), '#7a6448'), part(box(3, 0.1, 0.1, 1.5, 2.85, z), '#8f979b', 0, 1));
    for (const s of [-1, 1]) g.push(part(new THREE.CylinderGeometry(0.028, 0.028, 3.7, 5).rotateZ(s * 0.98).translate(1.5, 1.85, -2.35), '#8f979b', 0, 1));
    return mergeGeometries(g);
  },
  /** Stairs down to the trains behind green railings, with a lamp on each post at the open end (+z). */
  subway: () => {
    const p = new Parts(), put = p.frame(0, 0, 0, 0, 1), GREEN = '#1f4a37';
    put(box(1.5, 0.05, 4.5, 0, 0.07, 0), '#101213');
    for (let i = 0; i < 6; i++) put(box(1.4, 0.05, 0.3, 0, 0.12 - i * 0.004, 2 - i * 0.32), i % 2 ? '#4a4c4c' : '#5c5e5d');
    put(box(1.75, 0.28, 0.16, 0, 0.14, -2.35), '#8b8a84');
    for (const k of [-0.82, 0.82]) {
      put(box(0.16, 0.28, 4.8, k, 0.14, 0), '#8b8a84');
      for (const h of [0.45, 1.1]) put(box(0.05, 0.05, 4.7, k, h, 0), GREEN, 0, 0.5);
      for (let i = -7; i <= 7; i++) put(box(0.03, 0.85, 0.03, k, 0.7, i * 0.31), GREEN, 0, 0.5);
      put(cyl(0.06, 0.05, 2.6, k, 0, 2.35, 7), GREEN, 0, 0.5);
      put(new THREE.SphereGeometry(0.2, 12, 9).translate(k, 2.75, 2.35), '#3fae6a', GLOW.neon);
    }
    for (const h of [0.45, 1.1]) put(box(1.65, 0.05, 0.05, 0, h, -2.35), GREEN, 0, 0.5);
    return mergeGeometries(p.list);
  },
  flag: () => mergeGeometries([...flagGeometry().map((g) => part(g, '#ffffff')), part(cyl(0.05, 0.035, 6.2, 0, 0, 0, 6), '#e4e6e6', 0, 1), part(new THREE.SphereGeometry(0.08, 7, 5).translate(0, 6.25, 0), '#e8e2cc', 0, 1)]),
};
/** Reach in metres, copies drawn at most, how it breaks, and whether it throws a shadow. */
export const NYC_PROPS: Record<StreetProp, { model: () => THREE.BufferGeometry; reach: number; cap: number; breaks?: Exclude<PostKind, 'tree'>; shadow: boolean }> = {
  newsboxes: { model: models.newsboxes, reach: 95, cap: 50, breaks: 'bin', shadow: false },
  cart: { model: models.cart, reach: 130, cap: 24, breaks: 'bench', shadow: true },
  steam: { model: models.steam, reach: 200, cap: 20, breaks: 'bin', shadow: true },
  mailbox: { model: models.mailbox, reach: 95, cap: 30, breaks: 'bench', shadow: false },
  shed: { model: models.shed, reach: 180, cap: 160, breaks: 'bin', shadow: true },
  subway: { model: models.subway, reach: 150, cap: 12, shadow: true },
  flag: { model: models.flag, reach: 220, cap: 60, breaks: 'bollard', shadow: true },
};
/** Bin of steel mesh, as on every corner. */
export const meshBin = () => mergeGeometries([part(cyl(0.25, 0.33, 0.88, 0, 0.04, 0, 12), '#59625c', 0, 0.8), part(new THREE.TorusGeometry(0.34, 0.03, 5, 16).rotateX(Math.PI / 2).translate(0, 0.93, 0), '#7d8781', 0, 1), part(cyl(0.3, 0.3, 0.03, 0, 0.8, 0, 12), '#17181a')]);

/** "West 42nd Street" as it stands on the green signs. */
export const shortName = (name: string) => name.replace(/^West /, 'W ').replace(/^East /, 'E ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/ Street$/, ' St').replace(/ Avenue$/, ' Ave').replace(/ Place$/, ' Pl').toUpperCase();

export interface NycStreet {
  props: Record<StreetProp, Placement[]>;
  names: Board[];
}

/** Metro entrances, as pairs of crossing streets. */
const STATIONS: [string, string][] = [
  ['7th Avenue', 'West 42nd Street'], ['8th Avenue', 'West 42nd Street'], ['6th Avenue', 'West 42nd Street'], ['5th Avenue', 'West 42nd Street'], ['Lexington Avenue', 'East 42nd Street'], ['3rd Avenue', 'East 42nd Street'],
  ['7th Avenue', 'West 49th Street'], ['8th Avenue', 'West 50th Street'], ['6th Avenue', 'West 50th Street'], ['Lexington Avenue', 'East 51st Street'], ['5th Avenue', 'East 53rd Street'], ['Lexington Avenue', 'East 53rd Street'],
  ['7th Avenue', 'West 53rd Street'], ['6th Avenue', 'West 34th Street'], ['Lexington Avenue', 'East 59th Street'], ['5th Avenue', 'East 60th Street'], ['8th Avenue', 'West 34th Street'], ['7th Avenue', 'West 34th Street'], ['Park Avenue', 'East 33rd Street'],
];

/** Furnish the pavements. The walls, posts and parked cars must already stand in `world`. */
export function placeStreet(map: CityMap, world: CollisionWorld, signals: Placement[], signalNodes: number[]): NycStreet {
  const { graph } = map, rng = makeRng(1904), index = new BuildingIndex(map);
  const props: Record<StreetProp, Placement[]> = { newsboxes: [], cart: [], steam: [], mailbox: [], shed: [], flag: [], subway: [] };
  const names: Board[] = [];
  const lim = map.half - 6;
  const free = (x: number, z: number, room: number, gap: number) => Math.abs(x) < lim && Math.abs(z) < lim && graph.clearance(x, z, 8) > gap && world.distance(x, z, room + 0.1) > room && !index.near(x, z).some((i) => map.buildings[i].base < 3 && pointInArea(x, z, map.buildings[i]));
  const at = { x: 0, z: 0, dx: 0, dz: 0 };
  const all = Object.values(props);
  const crowded = (x: number, z: number, r: number) => all.some((l) => l.some((o) => Math.hypot(o.x - x, o.z - z) < r));

  // Entrances to the metro: green railings round a stairway, with a lamp on each corner post.
  const entries: [number, number][] = [];
  for (const [a, b] of STATIONS) {
    const node = graph.nodes.find((n) => [a, b].every((s) => n.edges.some((e) => graph.edges[e].road.name === s)));
    if (!node) continue;
    let left = 2;
    for (const id of node.edges) {
      const e = graph.edges[id], out = e.a === node.id;
      for (const s of [1, -1]) for (const far of [9, 13, 18, 24]) {
        const d = node.radius + far;
        if (!left || d > e.len - 8) continue;
        graph.at(e, out ? d : e.len - d, at);
        const o = e.road.width / 2 + 1.75, [x, z] = [at.x - at.dz * s * o, at.z + at.dx * s * o];
        // Its long side runs along the kerb, and people must still get past between it and the wall.
        if (entries.some(([i, j]) => Math.hypot(i - x, j - z) < 16) || ![-2.4, 0, 2.4].every((k) => free(x + at.dx * k, z + at.dz * k, 1.15, 0.6))) continue;
        left--;
        entries.push([x, z]);
        const g = groundAt(x, z), yaw = Math.atan2(at.dx, at.dz);
        props.subway.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
        for (const [k, turn] of [[2.36, 0], [-2.36, Math.PI]]) names.push({ x: x + at.dx * k, y: g + (k > 0 ? 2.15 : 0.8), z: z + at.dz * k, yaw: yaw + turn, width: 1.6, height: 0.36, shop: { x, z, name: 'SUBWAY', back: '#17191a', letters: '#ffffff', trade: 'other' } });
        world.addBox({ x, z, yaw, hl: 2.4, hw: 0.88 });
      }
    }
  }

  // Sheds over the pavement along some fronts, as wherever a wall is being mended.
  for (const b of map.buildings) {
    if (b.base > 1 || b.height < 18 || b.height > 130 || props.shed.length > 330 || rng() > 0.11) continue;
    const r = b.rings[0], i = Math.floor(rng() * (r.length / 2)) * 2, j = (i + 2) % r.length;
    const w = wallAt(map, (r[i] + r[j]) / 2, (r[i + 1] + r[j + 1]) / 2, 9, 2);
    if (!w || w.len > 62 || map.details.shops.some((s) => s.trade === 'show' && Math.hypot(s.x - w.x, s.z - w.z) < w.len / 2 + 6)) continue;
    const n = Math.floor(w.len / 3), run: Placement[] = [];
    // Local -z points at the wall and local +x along it.
    const yaw = Math.atan2(w.nx, w.nz), [ax, az] = [Math.cos(yaw), -Math.sin(yaw)];
    for (let k = 0; k < n; k++) {
      const a = (k - n / 2) * 3, x = w.x + ax * a + w.nx * 2.5, z = w.z + az * a + w.nz * 2.5;
      if (!free(x, z, 0.35, 0.5) || !free(x + ax * 1.5, z + az * 1.5, 0.35, 0.5) || crowded(x, z, 2)) { run.length = 0; break; }
      run.push({ x, y: 0, z, yaw, sx: 1, sy: 1 });
    }
    props.shed.push(...run);
  }

  for (const e of graph.edges) {
    const r = e.road;
    if (r.kind === 'w' || r.kind === 'm') continue;
    const hw = r.width / 2, put = (list: Placement[], s0: number, s: number, off: number, room: number, gap: number, apart: number) => {
      graph.at(e, s0, at);
      const [rx, rz] = [-at.dz * s, at.dx * s], x = at.x + rx * off, z = at.z + rz * off;
      if (!free(x, z, room, gap) || crowded(x, z, apart)) return;
      // The front looks at the pavement.
      list.push({ x, y: 0, z, yaw: Math.atan2(-rx, -rz), sx: 1, sy: 1 });
    };
    const cut = Math.min(e.len / 2, 14);
    for (const s of [1, -1]) for (const end of [cut, e.len - cut]) {
      const roll = rng();
      if (roll < 0.34) put(props.newsboxes, end, s, hw + 0.85, 0.75, 0.4, 5);
      else if (roll < 0.52) put(props.cart, end, s, hw + 1.05, 1.1, 0.5, 12);
      else if (roll < 0.62) put(props.mailbox, end, s, hw + 0.8, 0.5, 0.4, 6);
    }
    // Steam comes up at the edge of the carriageway, where cars are parked.
    if (r.parking && e.len > 45 && props.steam.length < 18 && rng() < 0.5) for (let n = 0; n < 6; n++) {
      graph.at(e, e.len * (0.25 + rng() * 0.5), at);
      const s = rng() < 0.5 ? 1 : -1, x = at.x - at.dz * s * (hw - 1), z = at.z + at.dx * s * (hw - 1);
      if (Math.abs(x) > lim || Math.abs(z) > lim || world.distance(x, z, 1.6) < 1.4 || graph.clearance(x, z, 6, e.id) < 3 || props.steam.some((o) => Math.hypot(o.x - x, o.z - z) < 90)) continue;
      props.steam.push({ x, y: 0, z, yaw: 0, sx: 1, sy: 1 });
      break;
    }
  }

  // Green name signs on two poles of every crossing with lights.
  const used = new Map<number, number>();
  signals.forEach((pole, i) => {
    const node = graph.nodes[signalNodes[i]], n = used.get(node.id) ?? 0;
    if (n > 1) return;
    used.set(node.id, n + 1);
    const seen = new Set<string>();
    for (const id of node.edges) {
      const e = graph.edges[id];
      if (!e.road.name || seen.has(e.road.name) || seen.size > 1) continue;
      seen.add(e.road.name);
      const start = e.a === node.id;
      graph.at(e, start ? Math.min(e.len, 12) : Math.max(0, e.len - 12), at);
      const text = shortName(e.road.name), width = Math.max(0.75, Math.min(1.35, text.length * 0.13));
      // Each blade reaches away from the pole along its street.
      const side = seen.size > 1 ? 1 : -1;
      names.push({ x: pole.x + at.dx * side * (width / 2 + 0.08), y: pole.y + 3.2 + seen.size * 0.3, z: pole.z + at.dz * side * (width / 2 + 0.08), yaw: Math.atan2(at.dz, -at.dx), width, height: 0.26, shop: { x: 0, z: 0, name: text, back: '#0f5a3c', letters: '#ffffff', trade: 'other' } });
    }
  });
  return { props, names };
}

/** Soft puffs that rise from the chimneys: one mesh, moved by its shader. */
export function buildSteam(stacks: Placement[]) {
  const PUFFS = 7, geo = new THREE.InstancedBufferGeometry(), plane = new THREE.PlaneGeometry(1, 1);
  geo.index = plane.index;
  geo.setAttribute('position', plane.getAttribute('position'));
  geo.setAttribute('uv', plane.getAttribute('uv'));
  const spots = new Float32Array(stacks.length * PUFFS * 4);
  stacks.forEach((s, i) => { for (let k = 0; k < PUFFS; k++) spots.set([s.x, s.y + 2.7, s.z, k / PUFFS + ((i * 0.37) % 1)], (i * PUFFS + k) * 4); });
  geo.setAttribute('aSpot', new THREE.InstancedBufferAttribute(spots, 4));
  geo.instanceCount = stacks.length * PUFFS;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: cityUniforms.uTime, uNight: cityUniforms.uNight, uHaze: cityUniforms.uHaze, uHazeDensity: cityUniforms.uHazeDensity, uSunDir: cityUniforms.uSunDir, uSunHaze: cityUniforms.uSunHaze },
    vertexShader: /* glsl */ `
      attribute vec4 aSpot; uniform float uTime; varying vec2 vUv; varying float vA; varying vec3 vW;
      void main() {
        float age = fract(uTime * 0.16 + aSpot.w), far = distance(aSpot.xz, cameraPosition.xz);
        vec3 c = aSpot.xyz + vec3(age * age * 2.6, age * 5.2, age * 1.1 + sin(aSpot.w * 40.0) * 0.35 * age);
        vA = (1.0 - age) * smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(140.0, 190.0, far));
        vUv = uv;
        vW = c;
        vec4 v = viewMatrix * vec4(c, 1.0);
        float turn = aSpot.w * 30.0 + age * 1.5;
        // Out of reach the puff shrinks to nothing and costs no pixels.
        v.xy += mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * position.xy * mix(0.6, 3.4, age) * step(0.001, vA);
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vA; varying vec3 vW; uniform float uNight; ${HAZE_GLSL}
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float lump = 0.12 * sin(q.x * 7.0 + vA * 9.0) * sin(q.y * 6.0 - 1.7);
        float a = smoothstep(1.0, 0.1, length(q) + lump) * vA * 0.42;
        gl_FragColor = vec4(applyHaze(vec3(0.85) * mix(1.0, 0.22, uNight), vW), a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, disposables: [geo, mat, plane] };
}
