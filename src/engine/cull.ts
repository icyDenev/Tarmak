import * as THREE from 'three';
import { span, span3 } from '../util';

/** What `View.sees` answers: in the picture or its mirror image, and throwing a shadow into it. */
export const SEEN = 1, CASTS = 2;
/** The finest shadow cascade that something which `CASTS` can touch. It is also in all that are coarser. */
export const cascadeOf = (sees: number) => sees >> 2;

/** The camera may turn this far (as a sine) and move this many metres before anything has to be looked at again. */
const TURN = 0.139;
export const MOVE = 6;
/** Margins for the mirror image, which swings twice as far as the slope of the road does. */
const MIRROR_TURN = 0.25, MIRROR_MOVE = 10;
/** A shadow is followed until it is this far below the foot of whatever throws it. */
const DROP = 20;

/** Where the sun's shadow map lies, finest cascade first. */
export interface ShadowBox {
  /** Unit vector towards the sun. */
  sun: THREE.Vector3;
  cascades: {
    target: THREE.Vector3;
    /** Half the side of the square that it covers. */
    range: number;
    /** Distance from the camera up to which it is needed. */
    split: number;
    /** Metres that one texel covers. */
    texel: number;
  }[];
}
/** How far a cascade may wander while the camera moves and turns as little as it may, and somewhat more. */
const drift = (split: number) => MOVE + 1 + 0.6 * TURN * split;

/**
 * Tells which of the many copies of props and cars can be seen, so that the rest is not drawn. It errs on the
 * side of drawing: whatever it leaves out would not have changed a single pixel, not even through its shadow.
 */
export class View {
  /** Goes up whenever the answers may have changed. */
  version = 0;
  private apex = new THREE.Vector3(Infinity, 0, 0);
  /** Directions of the corners of the picture, and the planes between them, facing inwards. */
  private corners = [0, 1, 2, 3].map(() => new THREE.Vector3());
  private planes = [0, 1, 2, 3].map(() => new THREE.Vector3());
  private mirror: THREE.Vector4 | null = null;
  private shadow: ShadowBox | null = null;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private now = [0, 1, 2, 3].map(() => new THREE.Vector3());
  private p = new THREE.Vector3();
  private q = new THREE.Vector3();

  /** `mirror` is the plane that reflects the scene, if one does. Call this once the camera is in place for the frame. */
  update(camera: THREE.PerspectiveCamera, mirror: THREE.Vector4 | null, shadow: ShadowBox | null) {
    const { now, corners, planes, apex, p } = this;
    camera.updateMatrixWorld();
    CORNERS.forEach(([x, y], i) => now[i].set(x, y, 0.5).unproject(camera).sub(p.setFromMatrixPosition(camera.matrixWorld)).normalize());
    p.setFromMatrixPosition(camera.matrixWorld);
    if (p.distanceTo(apex) < MOVE && now.every((c, i) => c.distanceTo(corners[i]) < TURN) && this.sameMirror(mirror, p) && this.sameShadow(shadow)) return;
    this.version++;
    apex.copy(p);
    now.forEach((c, i) => corners[i].copy(c));
    planes.forEach((n, i) => n.crossVectors(corners[(i + 1) % 4], corners[i]).normalize());
    this.mirror = mirror && mirror.clone();
    this.shadow = shadow && { sun: shadow.sun.clone(), cascades: shadow.cascades.map((c) => ({ ...c, target: c.target.clone() })) };
    if (shadow) {
      this.right.set(0, 1, 0).cross(shadow.sun).normalize();
      this.up.crossVectors(shadow.sun, this.right);
    }
  }

  /** Distance over the ground from where the camera was when the answers last changed. */
  away(x: number, z: number) {
    return span(x - this.apex.x, z - this.apex.z);
  }

  private sameMirror(m: THREE.Vector4 | null, p: THREE.Vector3) {
    const o = this.mirror;
    if (!m || !o) return !m && !o;
    // Turned by less than three degrees, and passing the camera less than a metre higher or lower.
    return m.x * o.x + m.y * o.y + m.z * o.z > 0.9986 && Math.abs((m.x - o.x) * p.x + (m.y - o.y) * p.y + (m.z - o.z) * p.z + m.w - o.w) < 1;
  }
  private sameShadow(s: ShadowBox | null) {
    const o = this.shadow;
    if (!s || !o) return !s && !o;
    return s.sun.distanceToSquared(o.sun) < 1e-6 && s.cascades.every((c, i) => c.range === o.cascades[i].range && c.texel === o.cascades[i].texel && c.target.distanceTo(o.cascades[i].target) < drift(c.split));
  }

  /** Is a ball around `a`, or anything between it and `b`, in the picture? */
  private inside(a: THREE.Vector3, b: THREE.Vector3 | null, r: number, turn: number, move: number) {
    const { planes, apex } = this;
    const slack = -(r + move);
    const ax = a.x - apex.x, ay = a.y - apex.y, az = a.z - apex.z;
    const la = slack - turn * span3(ax, ay, az);
    const bx = b ? b.x - apex.x : 0, by = b ? b.y - apex.y : 0, bz = b ? b.z - apex.z : 0;
    const lb = b ? slack - turn * span3(bx, by, bz) : Infinity;
    for (const n of planes) if (ax * n.x + ay * n.y + az * n.z < la && (!b || bx * n.x + by * n.y + bz * n.z < lb)) return false;
    return true;
  }
  private flip(v: THREE.Vector3) {
    const m = this.mirror!;
    const d = 2 * (v.x * m.x + v.y * m.y + v.z * m.z + m.w);
    v.x -= m.x * d;
    v.y -= m.y * d;
    v.z -= m.z * d;
  }

  /**
   * The last cascade in which things of this size throw a shadow, -1 for none. Their shadow has to be worth a few
   * texels, and things that are only drawn up to `radius` must not leave out shadows halfway through a cascade.
   */
  lastCascade(size: number, radius = Infinity) {
    let last = -1;
    this.shadow?.cascades.forEach((c, i) => {
      if (c.split <= radius * 0.85 && size > c.texel * 6) last = i;
    });
    return last;
  }

  /** A sum of `SEEN`, `CASTS` and the cascade for a thing of radius `r`, which may show in mirrors and throw a shadow. */
  sees(x: number, y: number, z: number, r: number, mirrored: boolean, casts: boolean) {
    const { p, q, shadow } = this;
    const mirror = mirrored && this.mirror !== null;
    p.set(x, y, z);
    let out = this.inside(p, null, r, TURN, MOVE) ? SEEN : 0;
    if (mirror && !out) {
      this.flip(p);
      if (this.inside(p, null, r, MIRROR_TURN, MIRROR_MOVE)) out = SEEN;
      p.set(x, y, z);
    }
    if (!casts || !shadow) return out;
    const level = shadow.cascades.findIndex((c) => {
      q.subVectors(p, c.target);
      const reach = c.range + r + drift(c.split);
      return Math.abs(q.dot(this.right)) < reach && Math.abs(q.dot(this.up)) < reach;
    });
    if (level < 0) return out;
    const casting = CASTS | (level << 2);
    if (out) return out | casting;
    // Down to where its shadow ends.
    q.copy(p).addScaledVector(shadow.sun, -(2 * r + DROP) / Math.max(0.05, shadow.sun.y));
    if (this.inside(p, q, r, TURN, MOVE)) return casting;
    // The mirror shows shadows as well, on walls.
    if (this.mirror === null) return 0;
    this.flip(p);
    this.flip(q);
    return this.inside(p, q, r, MIRROR_TURN, MIRROR_MOVE) ? casting : 0;
  }
}
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;

/** Draw only the first `casters(cascade)` copies of a mesh into a shadow cascade; the others are too far from it to matter. */
export function limitCasters(mesh: THREE.InstancedMesh, casters: (cascade: number) => number) {
  let all = 0;
  mesh.onBeforeShadow = (_renderer, _scene, _camera, shadowCamera) => {
    all = mesh.count;
    mesh.count = casters(shadowCamera.userData.cascade ?? 0);
  };
  mesh.onAfterShadow = () => {
    mesh.count = all;
  };
}

/** Send only the first `count` entries of an attribute to the graphics card. */
export function sendFirst(a: THREE.InstancedBufferAttribute, count: number) {
  a.clearUpdateRanges();
  a.addUpdateRange(0, count * a.itemSize);
  a.needsUpdate = true;
}
