import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarConfig } from '../config';
import { cityMaterial, cityUniforms } from '../engine/cityMaterial';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import { groundPose } from '../world/terrain';
import { makeFlakeNormal } from '../world/textures';
import { buildCar, type CarParts } from './carBuilder';
import { NO_REFLECT } from '../engine/reflection';
import type { Vehicle } from './physics';

let flakes: THREE.Texture | null = null;

/** The hero car: separate meshes with clearcoat paint, tinted glass, and wheels that spin and steer. */
export class PlayerCar {
  readonly root = new THREE.Group();
  /** Body parts that pitch and roll on the suspension. */
  readonly body = new THREE.Group();
  readonly beams = makeConeMesh(2, 0.05);
  private parts: CarParts;
  private paint: THREE.MeshPhysicalMaterial;
  private head: THREE.MeshStandardMaterial;
  private tail: THREE.MeshStandardMaterial;
  private wheels: THREE.InstancedMesh[] = [];
  private calipers: THREE.InstancedMesh;
  private spin = 0;
  private steer = 0;
  private trash: { dispose(): void }[] = [];
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(readonly config: CarConfig, color: string) {
    this.parts = buildCar(config.body, 1);
    const std = (key: string, o: THREE.MeshStandardMaterialParameters) => {
      const m = cityMaterial(new THREE.MeshStandardMaterial(o), { key: `car-${key}` });
      this.trash.push(m);
      return m;
    };
    flakes ??= makeFlakeNormal();
    this.paint = cityMaterial(new THREE.MeshPhysicalMaterial({ metalness: 0.62, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.25 }), {
      key: 'car-paint',
      uniforms: { uFlakes: { value: flakes } },
      vertexPars: 'varying vec3 vObj;', vertexMain: 'vObj = position;',
      fragmentPars: 'varying vec3 vObj; uniform sampler2D uFlakes;',
      // Flakes tilt only the base coat; the clearcoat above stays mirror-smooth.
      normal: 'normal = normalize(normal + (texture2D(uFlakes, vObj.xz * 9.0 + vObj.y * 7.0).xyz * 2.0 - 1.0) * vec3(0.10, 0.10, 0.0) * clamp(6.0 / length(vViewPosition), 0.0, 1.0));',
    }) as THREE.MeshPhysicalMaterial;
    this.setColor(color);
    const glass = cityMaterial(new THREE.MeshPhysicalMaterial({ color: '#04070a', metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0, transparent: true, opacity: 0.88, envMapIntensity: 1.5 }), { key: 'car-glass' });
    this.trash.push(glass, this.paint);
    this.head = std('light', { color: '#dfe6ee', roughness: 0.1, metalness: 0.2, emissive: '#fff3dc' });
    this.tail = std('light', { color: '#7a0a0c', roughness: 0.2, emissive: '#ff1208' });
    const mats: Record<string, THREE.Material> = {
      paint: this.paint, glass, head: this.head, tail: this.tail,
      trim: std('std', { color: '#0c0d0f', roughness: 0.5 }), metal: std('std', { color: '#c4c8cc', roughness: 0.22, metalness: 1 }),
      signal: std('std', { color: '#b0560c', roughness: 0.3 }), white: std('std', { color: '#dcdcd6', roughness: 0.5 }),
    };
    for (const k of Object.keys(this.parts.soup.parts) as (keyof typeof this.parts.soup.parts)[]) {
      const g = this.parts.soup.merged(k)!;
      const mesh = new THREE.Mesh(g, mats[k]);
      mesh.castShadow = k === 'paint' || k === 'glass';
      // Small parts are lost in a wet-road reflection, so they skip that pass.
      if (k !== 'paint' && k !== 'glass' && k !== 'head' && k !== 'tail') mesh.layers.set(NO_REFLECT);
      mesh.receiveShadow = true;
      this.trash.push(g);
      this.body.add(mesh);
    }
    const { wheel, caliper } = this.parts;
    for (const [g, m] of [[wheel.tyre, std('std', { color: '#0e0e0f', roughness: 0.9 })], [wheel.rim, std('std', { color: '#8d9298', roughness: 0.26, metalness: 0.95 })], [wheel.disc, std('std', { color: '#6d6e70', roughness: 0.38, metalness: 0.9 })]] as const) {
      const im = new THREE.InstancedMesh(g, m, 4);
      im.castShadow = g === wheel.tyre;
      if (g !== wheel.tyre) im.layers.set(NO_REFLECT);
      im.frustumCulled = false;
      this.wheels.push(im);
      this.root.add(im);
      this.trash.push(g, im);
    }
    this.calipers = new THREE.InstancedMesh(mergeGeometries([caliper]), std('std', { color: '#c8161d', roughness: 0.4 }), 4);
    this.calipers.frustumCulled = false;
    this.calipers.layers.set(NO_REFLECT);
    this.root.add(this.calipers, this.body);
    this.trash.push(this.calipers, this.calipers.geometry, this.beams, this.beams.geometry, this.beams.material as THREE.Material);
    this.pose(0, 0, 0, 0, 0);
  }

  setColor(c: string) {
    this.paint.color.set(c);
  }

  /** Suspension pose: wheel spin and steer angles in radians, body pitch, roll and heave. */
  pose(spin: number, steer: number, pitch: number, roll: number, heave: number) {
    this.body.rotation.set(pitch, 0, roll);
    this.body.position.y = heave;
    this.parts.hubs.forEach((h, i) => {
      const front = i < 2;
      const side = i % 2 ? Math.PI : 0;
      const place = (mesh: THREE.InstancedMesh, turn: number) => {
        // Steer, then flip the right-hand wheels so the rim faces out, then spin about the axle.
        this.q.setFromEuler(this.e.set(0, (front ? -steer : 0) + side, 0));
        this.m.compose(h, this.q, this.one);
        this.m.multiply(M_SPIN.makeRotationX(side ? -turn : turn));
        mesh.setMatrixAt(i, this.m);
      };
      for (const w of this.wheels) place(w, spin);
      place(this.calipers, 0);
    });
    for (const w of [...this.wheels, this.calipers]) w.instanceMatrix.needsUpdate = true;
  }

  /** Follow the physics body and drive the lights. */
  update(v: Vehicle, dt: number, night: number) {
    const { wheelbase, width } = this.config.body;
    this.root.position.set(v.x, groundPose(v.x, v.z, v.yaw, wheelbase / 2, width / 2, this.root.quaternion), v.z);
    this.spin += (v.forwardSpeed / this.config.body.wheelRadius) * dt * (v.handbrake ? 0.15 : 1);
    this.steer += (v.steerAngle - this.steer) * Math.min(1, dt * 18);
    this.pose(this.spin, this.steer, v.pitch, v.roll, v.heave);
    this.paint.envMapIntensity = 1.25 + night * 1.6;
    const lights = night > 0.2 ? 1 : 0;
    this.setLights(lights, v.braking);
    cityUniforms.uHeadPower.value = lights * (0.5 + 0.5 * night);
    const [a, b] = this.parts.headlights;
    const dir = cityUniforms.uHeadDir.value.set(0, -0.045, 1).normalize().applyQuaternion(this.root.quaternion);
    this.root.updateMatrixWorld();
    cityUniforms.uHeadPos.value.copy(this.v.copy(a).add(b).multiplyScalar(0.5)).applyMatrix4(this.root.matrixWorld);
    this.beams.count = lights ? 2 : 0;
    if (lights) {
      [a, b].forEach((p, i) => setCone(this.beams, i, this.v.copy(p).applyMatrix4(this.root.matrixWorld), this.d.copy(dir), 17, 3.4, WARM, 0.32 * night));
      this.beams.instanceMatrix.needsUpdate = true;
      this.beams.instanceColor!.needsUpdate = true;
    }
  }

  setLights(on: number, braking: boolean) {
    this.head.emissiveIntensity = on ? 9 : 0.25;
    this.tail.emissiveIntensity = braking ? 8 : on ? 1.1 : 0.05;
  }

  dispose() {
    for (const t of this.trash) t.dispose();
    this.root.removeFromParent();
    this.beams.removeFromParent();
  }
}
const M_SPIN = new THREE.Matrix4();
const WARM = new THREE.Color(1, 0.93, 0.8);
