import { expect, it } from 'vitest';
import { QUALITY } from '../src/config';
import { graphics, NO_EXTRAS } from '../src/engine/extras';

it('keeps to the limits of each quality unless an effect is asked for', () => {
  expect(graphics('high', NO_EXTRAS)).toEqual(QUALITY.high);
  expect(graphics('medium', NO_EXTRAS)).toMatchObject({ occlusion: 0, shafts: false, lens: 0, aberration: false, bloomLevels: QUALITY.medium.bloomLevels });
  expect(graphics('low', NO_EXTRAS)).toMatchObject({ bloomLevels: 0, volumetric: 0 });
  expect(graphics('medium', { shade: true, rays: true, blur: true, glow: false })).toEqual(QUALITY.medium);
  expect(graphics('low', { ...NO_EXTRAS, glow: true })).toEqual(QUALITY.low);
});
