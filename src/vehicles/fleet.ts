import * as THREE from 'three';
import { cityMaterial } from '../engine/cityMaterial';
import { fleetGeometry, SURF, TRAFFIC_BODIES } from './carBuilder';

export type ModelId = 'sedan' | 'suv' | 'van' | 'taxi' | 'police' | 'policeSuv';
export const MODEL_BODY = {
  sedan: TRAFFIC_BODIES.sedan, suv: TRAFFIC_BODIES.suv, van: TRAFFIC_BODIES.van, taxi: TRAFFIC_BODIES.sedan,
  police: TRAFFIC_BODIES.interceptor, policeSuv: TRAFFIC_BODIES.suv,
};
const CAPACITY: Record<ModelId, number> = { sedan: 90, suv: 60, van: 24, taxi: 30, police: 14, policeSuv: 8 };

/** Draws every car that is not the player's: one InstancedMesh per body shape. */
export class Fleet {
  readonly group = new THREE.Group();
  private meshes = {} as Record<ModelId, THREE.InstancedMesh>;
  private info = {} as Record<ModelId, THREE.InstancedBufferAttribute>;
  private shadow: THREE.InstancedMesh;
  private material: THREE.MeshStandardMaterial;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor() {
    this.material = cityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.1 }), {
      key: 'fleet',
      vertexPars: 'attribute vec3 aSurf; attribute vec4 iCar; flat varying float vSurf; varying vec4 vCar; varying vec3 vBody;',
      beginNormal: /* glsl */ `
        #include <beginnormal_vertex>
        float spinS = sin(iCar.z), spinC = cos(iCar.z);
        bool isWheel = aSurf.x > 99.0;
        if (isWheel) objectNormal.yz = vec2(objectNormal.y * spinC - objectNormal.z * spinS, objectNormal.y * spinS + objectNormal.z * spinC);`,
      vertexMain: /* glsl */ `
        vSurf = mod(aSurf.x, 100.0); vCar = iCar; vBody = position;
        if (isWheel) {
          vec2 r = transformed.yz - aSurf.yz;
          transformed.yz = aSurf.yz + vec2(r.x * spinC - r.y * spinS, r.x * spinS + r.y * spinC);
        }
        #ifdef USE_INSTANCING_COLOR
          // Only the paintwork takes the instance colour.
          if (vSurf > 0.5) vColor.rgb = color;
        #endif`,
      // iCar: x brake lights, y 0 parked / 1 lights on / 2 police, z wheel angle, w strobe phase.
      fragmentPars: 'flat varying float vSurf; varying vec4 vCar; varying vec3 vBody;',
      color: /* glsl */ `
        // Black-and-white livery: dark bonnet and boot, white doors and roof.
        if (vCar.y > 1.5 && vSurf < 0.5) diffuseColor.rgb = abs(vBody.z + 0.25) < 0.95 ? vec3(0.78) : vec3(0.012, 0.014, 0.02);
        // Road film on the sills and around the wheels, thicker on wet days and different on every car.
        float film = smoothstep(0.75, 0.2, vBody.y + (texture2D(uNoise, vBody.zy * 0.7 + vCar.w).g - 0.5) * 0.5) * (0.25 + 0.5 * max(uWet, uSnow)) * step(vSurf, 1.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.105, 0.085), film);`,
      // Parked cars collect snow; moving ones keep a little on the roof.
      snow: 'smoothstep(0.55, 0.85, snowUp + (texture2D(uNoise, vBody.xz * 0.4 + vCar.w).g - 0.5) * 0.4) * (vCar.y < 0.5 ? 1.0 : 0.75 * smoothstep(1.2, 1.35, vBody.y))',
      roughness: 'roughnessFactor = vSurf < 0.5 ? 0.28 - 0.14 * uWet : abs(vSurf - 2.0) < 0.5 ? 0.05 : abs(vSurf - 7.0) < 0.5 ? 0.3 : 0.7;',
      metalness: 'metalnessFactor = vSurf < 0.5 ? 0.35 : abs(vSurf - 7.0) < 0.5 ? 0.9 : 0.0;',
      emissive: /* glsl */ `
        int surf = int(vSurf + 0.5);
        float on = step(0.5, vCar.y) * step(0.2, uNight);
        if (surf == ${SURF.head}) totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * on * 7.0;
        else if (surf == ${SURF.tail}) totalEmissiveRadiance += vec3(1.0, 0.05, 0.03) * (on * 1.3 + vCar.x * 6.0);
        else if (surf == ${SURF.white} && vCar.y < 1.5) totalEmissiveRadiance += vec3(1.0, 0.85, 0.5) * on * 1.6;
        else if (vCar.y > 1.5 && (surf == ${SURF.red} || surf == ${SURF.blue})) {
          float t = fract(uTime * 2.1 + vCar.w);
          float quick = step(0.35, fract(t * 6.0));
          float side = surf == ${SURF.red} ? step(t, 0.5) : step(0.5, t);
          totalEmissiveRadiance += (surf == ${SURF.red} ? vec3(1.0, 0.03, 0.03) : vec3(0.05, 0.18, 1.0)) * (0.5 + side * quick * 16.0);
        }`,
    });
    for (const id of Object.keys(CAPACITY) as ModelId[]) {
      const geo = fleetGeometry(MODEL_BODY[id], id === 'police' || id === 'policeSuv', id === 'taxi');
      const n = CAPACITY[id];
      const mesh = new THREE.InstancedMesh(geo, this.material, n);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      this.info[id] = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      geo.setAttribute('iCar', this.info[id]);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.meshes[id] = mesh;
      this.group.add(mesh);
    }
    // Soft contact shadow under every car, for the times when no sun casts one.
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shadow = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; void main() { vec2 a = smoothstep(vec2(1.0), vec2(0.45), abs(vUv)); gl_FragColor = vec4(0.0, 0.0, 0.0, 0.82 * a.x * a.y); }',
    }), 170);
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = -5;
    this.group.add(this.shadow);
    this.begin();
  }

  begin() {
    for (const id of Object.keys(this.meshes) as ModelId[]) this.meshes[id].count = 0;
    this.shadow.count = 0;
  }

  addShadow(x: number, z: number, yaw: number, length: number, width: number) {
    const i = this.shadow.count;
    if (i >= this.shadow.instanceMatrix.count) return;
    this.shadow.count++;
    this.m.compose(this.p.set(x, 0.025, z), this.q.setFromEuler(this.e.set(0, yaw, 0)), this.s.set(width * 1.35, 1, length * 1.16));
    this.shadow.setMatrixAt(i, this.m);
  }

  add(id: ModelId, x: number, z: number, yaw: number, color: THREE.Color, brake: number, lights: 0 | 1 | 2, spin: number, phase: number, pitch = 0, roll = 0) {
    const mesh = this.meshes[id];
    const i = mesh.count;
    if (i >= CAPACITY[id]) return;
    mesh.count++;
    this.m.compose(this.p.set(x, 0, z), this.q.setFromEuler(this.e.set(pitch, yaw, roll, 'YXZ')), this.s.set(1, 1, 1));
    mesh.setMatrixAt(i, this.m);
    mesh.setColorAt(i, color);
    this.info[id].setXYZW(i, brake, lights, spin, phase);
    const b = MODEL_BODY[id];
    this.addShadow(x, z, yaw, b.length, b.width);
  }

  end() {
    for (const id of Object.keys(this.meshes) as ModelId[]) {
      const m = this.meshes[id];
      m.visible = m.count > 0;
      if (!m.count) continue;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
      this.info[id].needsUpdate = true;
    }
    this.shadow.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const id of Object.keys(this.meshes) as ModelId[]) {
      this.meshes[id].geometry.dispose();
      this.meshes[id].dispose();
    }
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
    this.shadow.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }
}
