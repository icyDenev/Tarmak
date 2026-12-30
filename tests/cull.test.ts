import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CASTS, SEEN, View } from '../src/engine/cull';

const camera = (yaw = 0, pitch = 0) => {
  const c = new THREE.PerspectiveCamera(60, 2, 0.25, 1600);
  c.position.set(100, 3, -50);
  // Yaw 0 looks along +z.
  c.quaternion.setFromEuler(new THREE.Euler(pitch, Math.PI + yaw, 0, 'YXZ'));
  return c;
};
/** Something `ahead` metres in front of the camera and `side` metres to its left. */
const see = (v: View, ahead: number, side: number, r = 1, mirrored = false, casts = false) => v.sees(100 + side, 0, -50 + ahead, r, mirrored, casts);

describe('leaving out what cannot be seen', () => {
  it('keeps what is ahead and drops what is behind or far to the side', () => {
    const v = new View();
    v.update(camera(), null, null);
    expect(see(v, 50, 0)).toBe(SEEN);
    expect(see(v, 100, 100)).toBe(SEEN);
    expect(see(v, -40, 0)).toBe(0);
    expect(see(v, 20, 100)).toBe(0);
    expect(see(v, -4, 0)).toBe(SEEN);
  });
  it('never misses anything while the camera moves less than it takes to look again', () => {
    const v = new View();
    v.update(camera(), null, null);
    const first = v.version;
    const frustum = new THREE.Frustum(), ball = new THREE.Sphere();
    for (let i = 0; i < 60; i++) {
      const c = camera(Math.sin(i) * 0.09, Math.cos(i * 1.7) * 0.05);
      c.position.x += Math.sin(i * 2.3) * 3;
      c.position.z += Math.cos(i * 1.3) * 3;
      v.update(c, null, null);
      expect(v.version).toBe(first);
      c.updateMatrixWorld();
      frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
      for (let k = 0; k < 200; k++) {
        ball.set(new THREE.Vector3(100 + Math.sin(k * 7.1) * k * 1.5, (k % 5) * 2, -50 + Math.cos(k * 3.3) * k * 1.5), 1);
        if (frustum.intersectsSphere(ball)) expect(v.sees(ball.center.x, ball.center.y, ball.center.z, 1, false, false)).toBe(SEEN);
      }
    }
    v.update(camera(0.3), null, null);
    expect(v.version).toBe(first + 1);
  });
  it('keeps what throws a shadow into view, as far as the shadow map reaches', () => {
    const v = new View();
    // The sun is behind the camera and low.
    const sun = new THREE.Vector3(0, 0.3, -1).normalize();
    v.update(camera(), null, { sun, cascades: [{ target: new THREE.Vector3(100, 0, -5), range: 95, split: 90, texel: 0.1 }] });
    expect(see(v, -25, 0, 4, false, true)).toBe(CASTS);
    expect(see(v, -25, 0, 4, false, false)).toBe(0);
    expect(see(v, 50, 0, 4, false, true)).toBe(SEEN | CASTS);
    expect(see(v, 300, 200, 4, false, true)).toBe(SEEN);
  });
  it('keeps what only shows in the wet road', () => {
    const v = new View();
    const c = camera(0, -0.7);
    v.update(c, new THREE.Vector4(0, 1, 0, 0), null);
    expect(v.sees(100, 40, 10, 2, false, false)).toBe(0);
    expect(v.sees(100, 40, 10, 2, true, false)).toBe(SEEN);
  });
});
