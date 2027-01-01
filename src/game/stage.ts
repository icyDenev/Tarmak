import type * as THREE from 'three';
import type { CarConfig, CityConfig, QualityConfig, WeatherId } from '../config';
import type { CameraRig } from '../engine/cameraRig';
import type { View } from '../engine/cull';
import type { Pipeline } from '../engine/pipeline';
import type { CarRays } from '../engine/rays';
import type { Session } from '../gameplay/session';
import type { PlayerCar } from '../vehicles/playerCar';
import type { City } from '../world/city';
import type { Effects } from './effects';

/** What the parts of a run share. `Game` is the only one that fills it; the parts read it and never each other's insides. */
export interface Stage {
  readonly scene: THREE.Scene;
  readonly pipeline: Pipeline;
  readonly rig: CameraRig;
  readonly cityConfig: CityConfig;
  readonly car: CarConfig;
  readonly q: QualityConfig;
  readonly weather: WeatherId;
  readonly sun: THREE.DirectionalLight;
  readonly city: City;
  readonly session: Session;
  readonly playerCar: PlayerCar;
  readonly rays: CarRays;
  readonly effects: Effects;
  /** What can be seen in this frame. */
  readonly view: View;
}
