import * as THREE from 'three';
import type { SmokeConfig } from '../config';
import type { Plume } from '../vehicles/tyreHeat';
import { makeRng } from '../util';
import { groundAt } from '../world/terrain';
import { cityUniforms } from './cityMaterial';
import { boxes, COARSER, corner, LIFE, Trail, type Extent, type Grid } from './smokeGrid';
import { CRISP_FRAGMENT, EVEN_FRAGMENT, FLOW_FRAGMENT, FULL_VERTEX, LIGHT_FRAGMENT, PILE_FRAGMENT, PLUMES, PUSH_FRAGMENT, SMOKE_FRAGMENT, SOLIDS, VIEW_FRAGMENT, VIEW_VERTEX } from './smokeShaders';
import { volumeUniforms } from './volumetrics';

/** A car that pushes the air about. */
export interface Solid { x: number; z: number; yaw: number; vx: number; vz: number; hl: number; hw: number; top?: number; yawRate?: number }

/** How long the air is worked out at once, seconds: no more often than the first, and never more than the second. */
const OFTEN = 1 / 64, LONGEST = 1 / 24;
/** Radius of the smoke where it leaves the tyre, metres. */
const RADIUS = 0.17;
const WIND = new THREE.Vector3(0.4, 0, 0.15);

const EDDY_RES = 32;
/** Eddies that repeat in every direction: the curl of soft noise, so that they only stir. Alpha holds plain noise. */
function makeEddies(): THREE.Data3DTexture {
  const n = EDDY_RES, rng = makeRng(41);
  const field = () => {
    const out = new Float32Array(n * n * n);
    for (const [m, k] of [[4, 0.6], [8, 0.3], [16, 0.13]]) {
      const v = Float32Array.from({ length: m * m * m }, () => rng() * 2 - 1);
      const s = n / m;
      const ease = Array.from({ length: s }, (_, i) => (i / s) ** 2 * (3 - (2 * i) / s));
      for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const [i, j, l] = [Math.floor(x / s), Math.floor(y / s), Math.floor(z / s)];
        const [i1, j1, l1] = [(i + 1) % m, (j + 1) % m, (l + 1) % m];
        const [a, b, c] = [ease[x % s], ease[y % s], ease[z % s]];
        const g = (i: number, j: number, l: number) => v[(l * m + j) * m + i];
        const low = (g(i, j, l) * (1 - a) + g(i1, j, l) * a) * (1 - b) + (g(i, j1, l) * (1 - a) + g(i1, j1, l) * a) * b;
        const high = (g(i, j, l1) * (1 - a) + g(i1, j, l1) * a) * (1 - b) + (g(i, j1, l1) * (1 - a) + g(i1, j1, l1) * a) * b;
        out[(z * n + y) * n + x] += (low * (1 - c) + high * c) * k;
      }
    }
    return out;
  };
  const [px, py, pz, plain] = [field(), field(), field(), field()];
  const at = (f: Float32Array, x: number, y: number, z: number) => f[(((z + n) % n) * n + ((y + n) % n)) * n + ((x + n) % n)];
  const data = new Uint8Array(n * n * n * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = ((z * n + y) * n + x) * 4;
    data[o] = byte((at(pz, x, y + 1, z) - at(pz, x, y - 1, z) - at(py, x, y, z + 1) + at(py, x, y, z - 1)) * 1.6);
    data[o + 1] = byte((at(px, x, y, z + 1) - at(px, x, y, z - 1) - at(pz, x + 1, y, z) + at(pz, x - 1, y, z)) * 1.6);
    data[o + 2] = byte((at(py, x + 1, y, z) - at(py, x - 1, y, z) - at(px, x, y + 1, z) + at(px, x, y - 1, z)) * 1.6);
    data[o + 3] = byte(at(plain, x, y, z) * 1.5);
  }
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Two pictures of the same thing: one is read while the other is written. */
class Pair {
  now: THREE.WebGLRenderTarget;
  next: THREE.WebGLRenderTarget;
  constructor(readonly grid: Grid, format: THREE.PixelFormat) {
    this.now = target(grid, format);
    this.next = target(grid, format);
  }
  swap() {
    [this.now, this.next] = [this.next, this.now];
  }
  dispose() {
    this.now.dispose();
    this.next.dispose();
  }
}
const target = (g: Grid, format: THREE.PixelFormat) =>
  new THREE.WebGLRenderTarget(g.width, g.height, { type: THREE.HalfFloatType, format, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });

/** One box of air. */
class Box {
  readonly flow: Pair;
  readonly smoke: Pair;
  readonly press: Pair;
  readonly light: THREE.WebGLRenderTarget;
  /** Lower corner now and in the last step. */
  x = 0;
  z = 0;
  oldX = 0;
  oldZ = 0;
  /** The box moves in steps of this many metres. */
  readonly stride: number;

  constructor(readonly grids: { smoke: Grid; flow: Grid; light: Grid }, outermost: boolean) {
    this.flow = new Pair(grids.flow, THREE.RGBAFormat);
    this.smoke = new Pair(grids.smoke, THREE.RedFormat);
    this.press = new Pair(grids.flow, THREE.RGFormat);
    this.light = target(grids.light, THREE.RGBAFormat);
    this.stride = grids.smoke.cell * (outermost ? 1 : COARSER);
  }
  move(x: number, z: number) {
    this.oldX = this.x;
    this.oldZ = this.z;
    this.x = corner(this.grids.smoke, x, this.stride);
    this.z = corner(this.grids.smoke, z, this.stride);
  }
  dispose() {
    for (const p of [this.flow, this.smoke, this.press, this.light]) p.dispose();
  }
}

type Uniforms = Record<string, THREE.IUniform>;
const reads = (...names: string[]): Uniforms => Object.fromEntries(names.flatMap((n) => [[n, { value: null }], [`${n}Dim`, { value: new THREE.Vector4(1, 1, 1, 1) }], [`${n}Box`, { value: new THREE.Vector4(0, 0, 0, 1) }]]));
const vectors = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());

/**
 * Tyre smoke as a gas. The air around the car is divided into cells, 3.5 cm wide around the rear wheels, and in
 * every step the graphics chip works out how it moves: it is dragged along by the car and its tyres, rises
 * where it is hot, and can be neither squeezed nor stretched. The smoke goes where the air goes. Two bigger
 * boxes with cells of 14 and 56 cm take over what drifts out of the small one. Light is worked out per cell too,
 * so that clouds shade themselves and glow in headlights and tail lamps.
 *
 * While no tyre smokes and the last wisp has gone, none of this runs.
 */
export class TyreSmoke {
  /** 0 full detail, 1 and 2 for phones that fall behind: fewer steps a second, then fewer rounds and samples too. */
  thrift = 0;
  private levels: Box[];
  private moved: THREE.WebGLRenderTarget | null;
  private trail = new Trail();
  private owed = 0;
  private started = false;
  private clock = 0;
  private bounds: Extent = { x0: 0, x1: 0, z0: 0, z1: 0, high: 0 };
  private eddies = makeEddies();
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private quad = new THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>();
  private viewScene = new THREE.Scene();
  private view: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private mats: Record<'flow' | 'pile' | 'even' | 'push' | 'smoke' | 'crisp' | 'light', THREE.ShaderMaterial>;
  private solids = { uCarAt: { value: vectors(SOLIDS) }, uCarSize: { value: vectors(SOLIDS) }, uCarMove: { value: vectors(SOLIDS) } };
  private strokes = { uFrom: { value: vectors(PLUMES) }, uTo: { value: vectors(PLUMES) }, uPush: { value: vectors(PLUMES) }, uPlumes: { value: 0 } };
  private time = { uDt: { value: 0 }, uClock: { value: 0 } };

  constructor(readonly q: SmokeConfig) {
    this.levels = boxes(q).map((g, i) => new Box(g, i === 2));
    this.moved = q.crisp ? target(this.levels[0].grids.smoke, THREE.RedFormat) : null;
    const u = cityUniforms;
    const eddies = { uEddies: { value: this.eddies } };
    const pass = (fragmentShader: string, uniforms: Uniforms) => new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: FULL_VERTEX, fragmentShader,
      uniforms: { uDim: { value: new THREE.Vector4() }, uBox: { value: new THREE.Vector4() }, ...uniforms },
    });
    const has = () => ({ uHasOuter: { value: false }, uHasInner: { value: false } });
    this.mats = {
      flow: pass(FLOW_FRAGMENT, { ...reads('uFlow', 'uOuter'), ...has(), ...this.solids, ...this.strokes, ...this.time, ...eddies, uWind: { value: WIND } }),
      pile: pass(PILE_FRAGMENT, { ...reads('uFlow', 'uPress'), ...this.strokes, uShift: { value: new THREE.Vector3() } }),
      even: pass(EVEN_FRAGMENT, reads('uPress')),
      push: pass(PUSH_FRAGMENT, { ...reads('uFlow', 'uPress', 'uInner'), ...has() }),
      smoke: pass(SMOKE_FRAGMENT, { ...reads('uSmoke', 'uOuter', 'uInner', 'uFlow'), ...has(), ...this.solids, ...this.strokes, ...this.time, ...eddies, uFinish: { value: true } }),
      crisp: pass(CRISP_FRAGMENT, { ...reads('uSmoke', 'uMoved', 'uFlow'), ...this.solids, ...this.strokes, ...this.time, ...eddies }),
      light: pass(LIGHT_FRAGMENT, {
        ...reads('uSmoke', 'uOuter'), ...has(), uShaded: { value: false }, uShadow: { value: null }, uShadowAt: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() },
        uGround: u.uGround, uGroundSize: u.uGroundSize, uNight: u.uNight, uMapHalf: u.uMapHalf, uHeadPower: u.uHeadPower, uLampMap: u.uLampMap, uLampColor: u.uLampColor, uHaze: u.uHaze,
        uHeadPos: u.uHeadPos, uHeadDir: u.uHeadDir, uSunDir: u.uSunDir, uSunLight: u.uSunLight, uPolice: u.uPolice, uPoliceColor: u.uPoliceColor, uTail: u.uTail, uSpot: u.uSpot,
      }),
    };
    this.quad.geometry = new THREE.PlaneGeometry(2, 2);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.view = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.ShaderMaterial({
      // The far sides, so that the camera may be inside.
      side: THREE.BackSide, depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: VIEW_VERTEX, fragmentShader: VIEW_FRAGMENT,
      uniforms: {
        ...reads('uSmoke0', 'uSmoke1', 'uSmoke2', 'uLight0', 'uLight1', 'uLight2'), ...volumeUniforms, ...eddies, uClock: this.time.uClock,
        uGround: u.uGround, uGroundSize: u.uGroundSize, uHaze: u.uHaze, uHazeDensity: u.uHazeDensity, uSunDir: u.uSunDir, uSunHaze: u.uSunHaze,
        uLow: { value: new THREE.Vector3() }, uHigh: { value: new THREE.Vector3() }, uAhead: { value: new THREE.Vector3() }, uFade: { value: 1 }, uSteps: { value: q.steps },
      },
    }));
    this.view.frustumCulled = false;
    this.viewScene.add(this.view);
  }

  /** There is smoke to be seen. */
  get active() {
    return this.started && !this.trail.empty;
  }

  /** Bring the smoke up to date. `solids` starts with the player's car, which the boxes follow. */
  update(r: THREE.WebGLRenderer, dt: number, plumes: Plume[], solids: Solid[], axle: number, sun: THREE.DirectionalLight, eye: THREE.Vector3) {
    if (dt <= 0) return;
    this.trail.update(dt);
    const live = plumes.filter((p) => p.rate > 0.02);
    this.trail.add(live);
    if (this.trail.empty) {
      this.started = false;
      this.owed = 0;
    } else {
      this.owed += dt;
      // On screens that show more than 60 pictures a second, the air does not need to move for each of them.
      if (this.owed < (this.thrift ? 1 / 36 : OFTEN) && this.started) return;
      this.step(r, live, solids, axle, sun, eye);
      this.owed = 0;
    }
    for (const p of plumes) [p.fromX, p.fromZ] = [p.x, p.z];
  }

  private step(r: THREE.WebGLRenderer, live: Plume[], solids: Solid[], axle: number, sun: THREE.DirectionalLight, eye: THREE.Vector3) {
    const dt = Math.min(this.owed, LONGEST);
    this.clock += dt;
    this.time.uDt.value = dt;
    this.time.uClock.value = this.clock;
    const { uFrom, uTo, uPush, uPlumes } = this.strokes;
    const first = live.slice(0, PLUMES);
    uPlumes.value = first.length;
    first.forEach((p, i) => {
      uFrom.value[i].set(p.fromX, 0.09, p.fromZ, RADIUS);
      uTo.value[i].set(p.x, 0.09, p.z, p.rate * this.owed);
      uPush.value[i].set(p.push[0], p.push[1], p.push[2], 700 * p.heat);
    });
    const car = solids[0];
    for (let i = 0; i < SOLIDS; i++) {
      const c = solids[i];
      this.solids.uCarMove.value[i].w = 0;
      if (!c) continue;
      this.solids.uCarAt.value[i].set(c.x, c.z, Math.sin(c.yaw), Math.cos(c.yaw));
      this.solids.uCarSize.value[i].set(c.hl, c.hw, c.top ?? 1.45, c.yawRate ?? 0);
      this.solids.uCarMove.value[i].set(c.vx, c.vz, 0, 1);
    }
    // The small box sits around the rear wheels, shifted towards where their smoke is left behind.
    const speed = Math.hypot(car.vx, car.vz), back = 0.9 / Math.max(1, speed);
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    const at = [[car.x - s * axle - car.vx * back, car.z - c * axle - car.vz * back], [car.x - s * 0.5 - car.vx * back, car.z - c * 0.5 - car.vz * back]];
    this.levels.forEach((b, i) => b.move(...(at[Math.min(i, 1)] as [number, number])));

    this.aside(r, () => {
      if (!this.started) {
        // Forget what is left of earlier smoke.
        r.setClearColor(0x000000, 0);
        for (const b of this.levels) {
          b.oldX = b.x;
          b.oldZ = b.z;
          for (const t of [b.flow.now, b.smoke.now, b.press.now, b.light]) {
            r.setRenderTarget(t);
            r.clear(true, false, false);
          }
        }
        this.started = true;
      }
      this.levels.forEach((b, i) => this.move(r, b, this.levels[i - 1], this.levels[i + 1], i));
      this.levels.forEach((b, i) => this.shine(r, b, this.levels[i + 1], sun, eye));
    });
  }

  /** One step of one box. The box inside it is already up to date; the one around it is still a step behind. */
  private move(r: THREE.WebGLRenderer, b: Box, inner: Box | undefined, outer: Box | undefined, i: number) {
    const { flow, pile, even, push, smoke, crisp } = this.mats;
    const { grids } = b;
    this.read(flow, 'uFlow', b.flow.now, grids.flow, b.oldX, b.oldZ);
    flow.uniforms.uHasOuter.value = !!outer;
    if (outer) this.read(flow, 'uOuter', outer.flow.now, outer.grids.flow, outer.x, outer.z, true, outer);
    this.run(r, flow, grids.flow, b, b.flow.next);
    b.flow.swap();

    const g = grids.flow;
    this.read(pile, 'uFlow', b.flow.now, g, b.x, b.z);
    this.read(pile, 'uPress', b.press.now, g, b.x, b.z);
    (pile.uniforms.uShift.value as THREE.Vector3).set(Math.round((b.x - b.oldX) / g.cell), 0, Math.round((b.z - b.oldZ) / g.cell));
    this.run(r, pile, g, b, b.press.next);
    b.press.swap();
    const rounds = Math.max(3, Math.round(this.q.rounds * (i ? 0.5 : 1) * (this.thrift > 1 ? 0.6 : 1)));
    for (let k = 1; k < rounds; k++) {
      this.read(even, 'uPress', b.press.now, g, b.x, b.z);
      this.run(r, even, g, b, b.press.next);
      b.press.swap();
    }
    this.read(push, 'uFlow', b.flow.now, g, b.x, b.z);
    this.read(push, 'uPress', b.press.now, g, b.x, b.z);
    push.uniforms.uHasInner.value = !!inner;
    if (inner) this.read(push, 'uInner', inner.flow.now, inner.grids.flow, inner.x, inner.z);
    this.run(r, push, g, b, b.flow.next);
    b.flow.swap();

    const sharp = i === 0 && this.moved && this.thrift < 2 ? this.moved : null;
    this.read(smoke, 'uSmoke', b.smoke.now, grids.smoke, b.oldX, b.oldZ);
    this.read(smoke, 'uFlow', b.flow.now, g, b.x, b.z);
    smoke.uniforms.uHasOuter.value = !!outer;
    smoke.uniforms.uHasInner.value = !!inner;
    smoke.uniforms.uFinish.value = !sharp;
    if (outer) this.read(smoke, 'uOuter', outer.smoke.now, outer.grids.smoke, outer.x, outer.z, true, outer);
    if (inner) this.read(smoke, 'uInner', inner.smoke.now, inner.grids.smoke, inner.x, inner.z);
    this.run(r, smoke, grids.smoke, b, sharp ?? b.smoke.next);
    if (sharp) {
      this.read(crisp, 'uSmoke', b.smoke.now, grids.smoke, b.oldX, b.oldZ);
      this.read(crisp, 'uMoved', sharp, grids.smoke, b.x, b.z);
      this.read(crisp, 'uFlow', b.flow.now, g, b.x, b.z);
      this.run(r, crisp, grids.smoke, b, b.smoke.next);
    }
    b.smoke.swap();
  }

  private shine(r: THREE.WebGLRenderer, b: Box, outer: Box | undefined, sun: THREE.DirectionalLight, eye: THREE.Vector3) {
    const m = this.mats.light, u = m.uniforms;
    this.read(m, 'uSmoke', b.smoke.now, b.grids.smoke, b.x, b.z);
    u.uHasOuter.value = !!outer;
    if (outer) this.read(m, 'uOuter', outer.smoke.now, outer.grids.smoke, outer.x, outer.z);
    // The shadows of houses, as drawn for the last picture. Without them the smoke is lit as if it stood in the open.
    const map = sun.castShadow ? sun.shadow.map?.depthTexture : null;
    u.uShaded.value = !!map?.compareFunction;
    u.uShadow.value = map?.compareFunction ? map : null;
    if (map) u.uShadowAt.value.copy(sun.shadow.matrix);
    u.uEye.value.copy(eye);
    this.run(r, m, b.grids.light, b, b.light);
  }

  /** Let a pass read a box. `stale` boxes have been moved but still hold the picture from before. */
  private read(m: THREE.ShaderMaterial, name: string, t: THREE.WebGLRenderTarget, g: Grid, x: number, z: number, stale = false, b?: Box) {
    m.uniforms[name].value = t.texture;
    (m.uniforms[`${name}Dim`].value as THREE.Vector4).set(g.nx, g.ny, g.nz, g.cols);
    (m.uniforms[`${name}Box`].value as THREE.Vector4).set(stale && b ? b.oldX : x, 0, stale && b ? b.oldZ : z, g.cell);
  }

  private run(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, g: Grid, b: Box, to: THREE.WebGLRenderTarget) {
    m.uniforms.uDim.value.set(g.nx, g.ny, g.nz, g.cols);
    m.uniforms.uBox.value.set(b.x, 0, b.z, g.cell);
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.scene, this.camera);
  }

  /** Draw into other targets without disturbing the renderer. */
  private aside(r: THREE.WebGLRenderer, draw: () => void) {
    const old = r.getRenderTarget(), auto = r.autoClear, alpha = r.getClearAlpha();
    const color = r.getClearColor(COLOR);
    r.autoClear = false;
    draw();
    r.autoClear = auto;
    r.setClearColor(color, alpha);
    r.setRenderTarget(old);
  }

  /** Draw the smoke as the camera sees it into `to`: colour, and cover in the alpha channel. Needs the depth of the scene. */
  draw(r: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, to: THREE.WebGLRenderTarget) {
    const u = this.view.material.uniforms;
    const e = this.trail.extent(this.bounds), far = this.levels[2], g = far.grids.smoke;
    const low = u.uLow.value as THREE.Vector3, high = u.uHigh.value as THREE.Vector3;
    low.set(Math.max(e.x0, far.x), Infinity, Math.max(e.z0, far.z));
    high.set(Math.min(e.x1, far.x + g.nx * g.cell), -Infinity, Math.min(e.z1, far.z + g.nz * g.cell));
    for (let i = 0; i < 25; i++) {
      const y = groundAt(low.x + ((high.x - low.x) * (i % 5)) / 4, low.z + ((high.z - low.z) * Math.floor(i / 5)) / 4);
      low.y = Math.min(low.y, y - 0.05);
      high.y = Math.max(high.y, y + Math.min(e.high, g.ny * g.cell));
    }
    const seen = high.x > low.x && high.z > low.z;
    this.view.position.copy(low).add(high).multiplyScalar(0.5);
    this.view.scale.copy(high).sub(low);
    camera.getWorldDirection(u.uAhead.value);
    u.uFade.value = Math.min(1, (LIFE - this.trail.quiet) / 2);
    u.uSteps.value = Math.round(this.q.steps * (this.thrift > 1 ? 0.65 : 1));
    this.levels.forEach((b, i) => {
      this.read(this.view.material, `uSmoke${i}`, b.smoke.now, b.grids.smoke, b.x, b.z);
      this.read(this.view.material, `uLight${i}`, b.light, b.grids.light, b.x, b.z);
    });
    this.aside(r, () => {
      r.setClearColor(0x000000, 0);
      r.setRenderTarget(to);
      r.clear(true, false, false);
      if (seen) r.render(this.viewScene, camera);
    });
  }

  /** Build every shader while the game loads, by letting a tyre smoke for one step that is then forgotten. */
  prepare(r: THREE.WebGLRenderer, car: Solid, sun: THREE.DirectionalLight, eye: THREE.Vector3) {
    this.owed = 1 / 60;
    this.step(r, [{ x: car.x, z: car.z, fromX: car.x, fromZ: car.z, rate: 1, push: [0, 0, 0], heat: 1 }], [car], 1.3, sun, eye);
    this.aside(r, () => r.compile(this.viewScene, this.camera));
    this.owed = 0;
    this.started = false;
  }

  dispose() {
    for (const b of this.levels) b.dispose();
    this.moved?.dispose();
    this.eddies.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.quad.geometry.dispose();
    this.view.geometry.dispose();
    this.view.material.dispose();
  }
}
const COLOR = new THREE.Color();
