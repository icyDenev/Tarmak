import * as THREE from 'three';
import { GROUND_LIFT, GROUND_OFFSET } from '../world/ground';
import { groundPose } from '../world/terrain';
import { sendFirst } from './cull';

/** How a car that stands still lies on the ground, worked out once. Not a number until then. */
export class Rest {
  y = NaN;
  readonly matrix = new THREE.Matrix4();
  patchY = NaN;
  readonly patch = new THREE.Quaternion();
}

/** Soft dark patches where things meet the ground, for the times when no sun casts a shadow there. All in one draw call. */
export class ContactPatches {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor(capacity: number) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: GROUND_OFFSET * 1.3, polygonOffsetUnits: -8,
      vertexShader: `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; vec4 v = viewMatrix * instanceMatrix * vec4(position, 1.0); v.xyz *= ${GROUND_LIFT}; gl_Position = projectionMatrix * v; }`,
      fragmentShader: 'varying vec2 vUv; void main() { vec2 a = smoothstep(vec2(1.0), vec2(0.45), abs(vUv)); gl_FragColor = vec4(0.0, 0.0, 0.0, 0.82 * a.x * a.y); }',
    }), capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
  }

  /** Start the list of this frame. */
  begin() {
    this.mesh.count = 0;
  }
  /** `h` is the height it was last seen at, which tells a bridge from what lies below. */
  add(x: number, z: number, yaw: number, length: number, width: number, h: number, rest?: Rest) {
    const i = this.mesh.count;
    if (i >= this.mesh.instanceMatrix.count) return;
    this.mesh.count++;
    const q = rest?.patch ?? this.q;
    const y = rest && rest.patchY === rest.patchY ? rest.patchY : groundPose(x, z, yaw, length * 0.3, width * 0.5, q, h);
    if (rest) rest.patchY = y;
    this.m.compose(this.p.set(x, y + 0.025, z), q, this.s.set(width * 1.35, 1, length * 1.16));
    this.mesh.setMatrixAt(i, this.m);
  }
  end() {
    sendFirst(this.mesh.instanceMatrix, this.mesh.count);
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
