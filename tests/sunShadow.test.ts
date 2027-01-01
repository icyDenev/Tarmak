import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cascadeOf, CASTS, View } from '../src/engine/cull';
import { CASCADES, shadowUniforms, SunShadow, type Hero } from '../src/engine/sunShadow';

const sun = new THREE.Vector3(-0.78, 0.2, -0.55).normalize();
const camera = (x = 0, z = 0, yaw = 0) => {
  const c = new THREE.PerspectiveCamera(60, 2, 0.25, 1600);
  c.position.set(x, 3, z);
  c.quaternion.setFromEuler(new THREE.Euler(0, Math.PI + yaw, 0, 'YXZ'));
  c.updateMatrixWorld();
  return c;
};
const make = (hero: Partial<Hero> = {}) => {
  const body = new THREE.Object3D();
  const s = new SunShadow({ state: { scissor() {} }, clear() {} } as unknown as THREE.WebGLRenderer, { meshes: [body], at: new THREE.Vector3(0, 0.7, 6), radius: 2.9, scattered: false, ...hero });
  s.mapSize.set(1024, 1024);
  s.map = new THREE.WebGLRenderTarget(2048, 2048);
  return { s, body };
};
/** The cascades drawn in one picture, and those that the player's car is drawn into. */
const picture = ({ s, body }: ReturnType<typeof make>, c = camera()) => {
  s.aim(c, 0, sun, 180);
  const drawn: number[] = [], car: number[] = [];
  const n = s.getViewportCount();
  for (let k = 0; k < n; k++) {
    s.getViewport(k);
    const i = s.getCamera(k).userData.cascade as number;
    drawn.push(i);
    if (body.castShadow) car.push(i);
  }
  return { drawn, car };
};

describe('sun shadow cascades', () => {
  it('draws all four after a change of light, and then the two far ones in turn', () => {
    const m = make();
    expect(picture(m).drawn).toEqual([0, 1, 2, 3]);
    expect(picture(m).drawn).toEqual([0, 1, 2, 3]);
    const next = [picture(m).drawn, picture(m).drawn, picture(m).drawn].map((d) => d.join());
    expect(next.filter((d) => d === '0,1,2').length).toBeGreaterThan(0);
    expect(next.filter((d) => d === '0,1,3').length).toBeGreaterThan(0);
    m.s.invalidate();
    expect(picture(m).drawn).toEqual([0, 1, 2, 3]);
  });
  it('never draws more than one far cascade when the player looks round', () => {
    const m = make();
    for (let i = 0; i < 5; i++) picture(m);
    const back = camera(0, 0, Math.PI);
    const far = [picture(m, back).drawn, picture(m, back).drawn].map((d) => d.filter((i) => i > 1));
    expect(far.flat().sort()).toEqual([2, 3]);
    expect(far[0]).toHaveLength(1);
  });
  it('draws two cascades on Medium, the far one in every other picture', () => {
    const m = make();
    m.s.divide(2);
    expect(picture(m).drawn).toEqual([0, 1]);
    picture(m);
    expect([picture(m).drawn, picture(m).drawn, picture(m).drawn, picture(m).drawn].flat()).toEqual([0, 0, 1, 0, 0, 1]);
  });
  it('moves in whole texels only', () => {
    const m = make();
    for (let i = 0; i < 20; i++) {
      picture(m, camera(i * 0.137, i * 0.211, i * 0.01));
      shadowUniforms.uCascade.value.forEach((c) => {
        const texel = (2 * c.w) / 1024;
        for (const v of [c.x, c.y]) expect(Math.abs(v / texel - Math.round(v / texel))).toBeLessThan(1e-6);
      });
    }
  });
  it('keeps the car out of the cascades that nobody asks about it', () => {
    expect(picture(make()).car).toEqual([0]);
    expect(picture(make({ scattered: true })).car).toEqual([0, 1]);
    expect(picture(make({ at: new THREE.Vector3(0, 0.7, 13) })).car).toEqual([0, 1]);
  });
  it('covers everything in front of the camera up to the end of each cascade', () => {
    const v = new View();
    const { s } = make();
    v.update(camera(), null, s.aim(camera(), 0, sun, 180));
    expect(CASCADES).toBe(4);
    for (const [ahead, level] of [[8, 0], [100, 2], [170, 3]]) {
      const sees = v.sees(0, 0, ahead, 1, false, true);
      expect(sees & CASTS).toBe(CASTS);
      expect(cascadeOf(sees)).toBeLessThanOrEqual(level);
    }
    // Small things leave the coarse cascades out, and so do things that are not drawn that far away.
    expect(v.lastCascade(0.5)).toBe(1);
    expect(v.lastCascade(10)).toBe(3);
    expect(v.lastCascade(10, 110)).toBe(2);
  });
});
