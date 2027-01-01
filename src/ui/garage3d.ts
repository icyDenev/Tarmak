import * as THREE from 'three';
import type { CarConfig } from '../config';
import { flatTerrain, useTerrain } from '../world/terrain';
import { useBounce } from '../engine/bounce';
import { cityUniforms } from '../engine/cityMaterial';
import type { LensPass } from '../engine/lens';
import type { PlanarReflection } from '../engine/reflection';
import type { CityMap } from '../world/osmLoader';
import { getCarModel } from '../vehicles/carFormat';
import { PlayerCar } from '../vehicles/playerCar';
import { drawCityMap } from './mapDrawing';
import { clamp } from '../util';
import { makeNoiseTexture } from '../world/textures';

/** Middle and size of a part of the window, each as a share of it. */
export interface FreeSpace {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** What the turning car needs on the screen, in metres. */
const ROOM = { long: 5.2, high: 2.3 };
const FLOOR_SIZE = 19;
const STILL = new THREE.Vector3();

/** The launch scene: the chosen car on a dark mirror floor, over the street plan of the chosen city. */
export class GarageScene {
  readonly scene = new THREE.Scene();
  readonly floor: THREE.Mesh;
  private shown: PlayerCar | null = null;
  private turn = 0.6;
  private spin = 0;
  private dragging = false;
  private env: THREE.Texture;
  private mapTex: THREE.CanvasTexture;
  private mapFade = { value: 0 };
  private mats: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer, reflection: PlanarReflection) {
    this.scene.background = new THREE.Color(0.006, 0.0065, 0.008);
    this.env = this.makeStudio(renderer);
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.9;
    const key = new THREE.DirectionalLight('#fff1de', 1.5);
    key.position.set(3, 8, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -5;
    key.shadow.camera.right = key.shadow.camera.top = 5;
    key.shadow.radius = 6;
    key.shadow.bias = -0.0008;
    this.scene.add(key);

    const blank = document.createElement('canvas');
    blank.width = blank.height = 4;
    this.mapTex = new THREE.CanvasTexture(blank);
    cityUniforms.uNoise.value ??= makeNoiseTexture();
    this.mats = new THREE.ShaderMaterial({
      uniforms: { ...reflection.uniforms, uMap: { value: this.mapTex }, uFade: this.mapFade, uTime: cityUniforms.uTime, uNoise: cityUniforms.uNoise },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        varying vec3 vW;
        uniform sampler2D uReflect, uMap, uNoise;
        uniform mat4 uReflectMatrix;
        uniform float uReflectOn, uFade, uTime;
        void main() {
          float r = length(vW.xz);
          vec3 n = texture2D(uNoise, vW.xz * 0.21).rgb;
          vec3 c = vec3(0.012, 0.0125, 0.014) * (0.7 + 0.6 * n.g);
          // The street plan glows like fresh lane paint and fades towards the edges.
          vec2 uv = vW.xz / ${FLOOR_SIZE}.0 + 0.5;
          float ring = smoothstep(${(FLOOR_SIZE * 0.5).toFixed(1)}, 2.5, r);
          vec4 m = texture2D(uMap, uv);
          float sweep = smoothstep(0.0, 1.4, uFade * 14.0 - r);
          c += m.rgb * m.a * ring * sweep * 0.2;
          vec3 v = normalize(cameraPosition - vW);
          float f = 0.05 + 0.95 * pow(1.0 - max(v.y, 0.0), 4.0);
          if (uReflectOn > 0.5) {
            vec4 p = uReflectMatrix * vec4(vW, 1.0);
            vec2 q = p.xy / p.w + (n.rg - 0.5) * 0.008;
            vec3 s = textureLod(uReflect, q, 0.4 + 2.2 * n.b).rgb;
            c += min(s, vec3(6.0)) * (0.16 + 0.6 * f);
          }
          c = mix(c, vec3(0.006, 0.0065, 0.008), smoothstep(8.0, 19.0, r));
          // Contact shadow.
          vec2 b = abs(vW.xz);
          c *= 1.0 - 0.5 * exp(-r * r * 0.18);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(30, 48).rotateX(-Math.PI / 2), this.mats);
    this.scene.add(this.floor);
    // Overhead strip lights, visible as highlights on the paint and in the floor.
    for (const [x, w] of [[-2.6, 0.16], [0, 0.22], [2.6, 0.16]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, 6.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.8, 4.4) }));
      m.position.set(x, 5.2, -0.5);
      this.scene.add(m);
    }
  }

  private makeStudio(renderer: THREE.WebGLRenderer): THREE.Texture {
    const s = new THREE.Scene();
    s.background = new THREE.Color(0.018, 0.02, 0.025);
    const add = (k: [number, number, number], x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshBasicMaterial({ color: new THREE.Color(...k) }));
      m.position.set(x, y, z);
      s.add(m);
    };
    for (const x of [-4.2, 0, 4.2]) add([11, 10.6, 9.8], x, 7, 0, 0.9, 0.1, 13);
    add([2.4, 2.7, 3.3], -13, 2.6, 2, 0.1, 3.4, 11);
    add([3.6, 2.4, 1.1], 13, 2.2, -3, 0.1, 2.2, 9);
    add([1.3, 1.3, 1.4], 0, 2.4, 14, 14, 1.2, 0.1);
    add([0.03, 0.03, 0.032], 0, -2, 0, 40, 0.1, 40);
    const p = new THREE.PMREMGenerator(renderer);
    const t = p.fromScene(s, 0.012).texture;
    p.dispose();
    return t;
  }

  /** Neutralise the shared city lighting while the garage is on screen. */
  enter(reflection: PlanarReflection) {
    reflection.idle = false;
    reflection.uniforms.uMirror.value.set(0, 1, 0, 0);
    useTerrain(flatTerrain(1000));
    useBounce(null);
    const u = cityUniforms;
    u.uNight.value = u.uWet.value = u.uHeadPower.value = u.uHazeDensity.value = 0;
    u.uSpot.value.w = 0;
    for (const p of u.uPolice.value) p.w = 0;
  }

  /** A portrait lens: the car is sharp, the floor and the lights behind it are not. */
  focus(lens: LensPass, cam: THREE.PerspectiveCamera, dt: number) {
    const d = cam.position.length();
    lens.follow(STILL, dt, true);
    lens.aim({ near: d - 2.6, far: d + 2.6, blur: 0.007 }, dt, true);
  }

  /** The car that stands here now, or null while the first one is on its way. */
  get car() {
    return this.shown;
  }

  private wanted = '';

  /** Shows the car as soon as its model is ready; a later choice wins. */
  async setCar(cfg: CarConfig, color: string) {
    this.wanted = cfg.id + color;
    if (this.car?.config === cfg) {
      this.car.setColor(color);
      return;
    }
    const model = await getCarModel(cfg);
    if (this.wanted !== cfg.id + color) return;
    this.shown?.dispose();
    this.shown = new PlayerCar(cfg, model, color);
    this.shown.pose(0.4, 0.38, 0, 0, 0);
    this.shown.setLights(1, false);
    this.scene.add(this.shown.root);
  }

  setCity(map: CityMap, accent: string) {
    const c = drawCityMap(map, 1024, { land: 'none', water: 'rgba(30,95,150,0.35)', park: 'rgba(40,110,60,0.22)', road: accent, walk: 'rgba(255,255,255,0.35)', minWidth: 1.5 });
    this.mapTex.dispose();
    this.mapTex = new THREE.CanvasTexture(c);
    this.mapTex.colorSpace = THREE.SRGBColorSpace;
    this.mapTex.flipY = false;
    this.mapTex.anisotropy = 8;
    this.mats.uniforms.uMap.value = this.mapTex;
    this.mapFade.value = 0;
  }

  drag(dx: number) {
    this.dragging = true;
    this.spin = dx * 0.55;
  }
  release() {
    this.dragging = false;
  }

  private shiftX = 0;
  private shiftY = 0;
  private distance = 0;

  /** `free` is the part of the window that no panel covers, as shares of its width and height. The car goes to its middle, as large as fits. */
  update(dt: number, cam: THREE.PerspectiveCamera, free: FreeSpace) {
    this.mapFade.value = Math.min(1, this.mapFade.value + dt * 0.9);
    this.spin += ((this.dragging ? 0 : 0.16) - this.spin) * Math.min(1, dt * 3);
    this.turn += this.spin * dt;
    if (this.car) this.car.root.rotation.y = this.turn;
    const portrait = cam.aspect < 1;
    cam.fov = portrait ? 44 : 36;
    const tall = 2 * Math.tan((cam.fov * Math.PI) / 360);
    const fit = clamp(Math.max(ROOM.long / (tall * cam.aspect * Math.max(0.2, free.w)), ROOM.high / (tall * Math.max(0.2, free.h))), 6.6, 14);
    // The first picture starts where it belongs; later the car glides.
    const k = this.distance ? 1 - Math.exp(-9 * dt) : 1;
    this.distance += (fit - this.distance) * k;
    this.shiftX += (free.x - 0.5 - this.shiftX) * k;
    this.shiftY += (0.5 - free.y - this.shiftY) * k;
    const r = this.distance;
    cam.position.set(0, r * 0.225, r);
    cam.lookAt(0, 0.62, 0);
    cam.updateProjectionMatrix();
    // Shear the projection so the car sits in the free part of the screen.
    cam.projectionMatrix.elements[8] = -this.shiftX * 2;
    cam.projectionMatrix.elements[9] = -this.shiftY * 2;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }
}
