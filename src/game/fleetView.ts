import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { StreetCar } from '../contracts/streetCar';
import { cityUniforms, POLICE_LIGHTS } from '../engine/cityMaterial';
import { ContactPatches, Rest } from '../engine/contactPatches';
import { makeConeMesh, setCone } from '../engine/volumetrics';
import { clamp01, span } from '../util';
import { unhurt } from '../vehicles/bruises';
import { Fleet, type FleetDetail, MODEL_BODY } from '../vehicles/fleet';
import type { StreetModels } from '../vehicles/streetFormat';
import { streetPano } from '../vehicles/streetMaterial';
import type { City, ParkedCar } from '../world/city';
import { makePropMaterial, part } from '../world/propModels';
import { groundAt } from '../world/terrain';
import type { Stage } from './stage';

const RED = new THREE.Color(1, 0.05, 0.04);
const BLUE = new THREE.Color(0.08, 0.22, 1);
const WHITE = new THREE.Color(1, 1, 1);
/** Black and white, as rays see a patrol car from afar. */
const POLICE_PAINT = new THREE.Color(0.3, 0.3, 0.32);
const SPOT = new THREE.Color(0.85, 0.93, 1);
const NO_DENTS = unhurt();
/** Metres that the camera moves before parked cars are looked through again. */
const MARGIN = 20;
/** Over how many metres parked cars come into view, pixel by pixel. */
const PARKED_FADE = 20;
/** What each quality spends on other cars, by the number of shadow cascades that goes with it, and how far away parked ones are drawn. */
const DETAIL: Record<0 | 2 | 4, FleetDetail & { parked: number }> = {
  0: { triangles: 24e3, from: [7, 30], parked: 125 },
  2: { triangles: 85e3, from: [15, 52], parked: 150 },
  4: { triangles: 205e3, from: [26, 85], parked: 170 },
};

/** Every car that is not the player's, the police lights and the helicopter. */
export class FleetView {
  fleet!: Fleet;
  /** Cones of light that belong into the haze. */
  readonly policeCones = makeConeMesh(20, 0.1);
  readonly spotCone = makeConeMesh(1, 0.03);
  readonly heli: THREE.Group;
  private rotor: THREE.Mesh;
  private heliMat = makePropMaterial();
  private patches!: ContactPatches;
  private v = new THREE.Vector3();
  private d = new THREE.Vector3();
  /** Filled anew for each car. */
  private one: StreetCar = { model: 'hatch', x: 0, z: 0, h: 0, yaw: 0, pitch: 0, roll: 0, paint: WHITE, brake: 0, lamps: 0, spin: 0, phase: 0, dents: NO_DENTS, size: 1 };

  constructor(private stage: Stage) {
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const body = new THREE.Mesh(mergeGeometries([
      part(new THREE.SphereGeometry(1, 16, 12).scale(1.05, 1.1, 2.1), '#101a2e'), part(new THREE.SphereGeometry(0.93, 14, 10).scale(1.03, 0.95, 1.1).translate(0, 0.12, 1.15), '#06080c', 0, 1),
      part(new THREE.CylinderGeometry(0.16, 0.36, 5, 8).rotateX(-Math.PI / 2).translate(0, 0.35, -4), '#101a2e'), part(box(0.1, 1.5, 0.8, 0, 0.95, -6.3), '#e6e8ea'),
      part(box(0.12, 0.1, 3.4, 0.95, -1.5, 0.2), '#2a2d31'), part(box(0.12, 0.1, 3.4, -0.95, -1.5, 0.2), '#2a2d31'), part(box(2, 0.08, 0.08, 0, -1.2, 0.9), '#2a2d31'), part(box(2, 0.08, 0.08, 0, -1.2, -0.6), '#2a2d31'),
      part(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 8).translate(0, 1.35, 0), '#2a2d31'),
    ]), this.heliMat);
    this.rotor = new THREE.Mesh(mergeGeometries([part(box(0.28, 0.04, 10.5, 0, 1.7, 0), '#17191c'), part(box(10.5, 0.04, 0.28, 0, 1.7, 0), '#17191c')]), this.heliMat);
    this.heli = new THREE.Group();
    this.heli.add(body, this.rotor);
    this.heli.visible = false;
  }

  fill(models: StreetModels) {
    this.patches = new ContactPatches(170);
    this.fleet = new Fleet(models, this.patches, DETAIL[this.stage.q.cascades], this.stage.cityConfig.american);
  }

  update(dt: number, time: number) {
    this.updatePoliceLights(time);
    this.updateHelicopter(dt);
  }

  private updatePoliceLights(time: number) {
    const { x, z } = this.stage.session.player;
    const near = this.stage.session.police.units.map((u) => ({ u, d: span(u.car.x - x, u.car.z - z) })).sort((a, b) => a.d - b.d);
    const mesh = this.policeCones;
    let n = 0;
    for (let i = 0; i < POLICE_LIGHTS; i++) {
      const slot = cityUniforms.uPolice.value[i];
      const e = near[i];
      if (!e || e.d > 130) {
        slot.w = 0;
        continue;
      }
      const t = (time * 2.1 + e.u.phase) % 1;
      const quick = (t * 6) % 1 > 0.35 ? 1 : 0.25;
      slot.set(e.u.car.x, groundAt(e.u.car.x, e.u.car.z, e.u.car.h) + 1.9, e.u.car.z, 1.9 * quick * (0.35 + 0.65 * cityUniforms.uNight.value));
      cityUniforms.uPoliceColor.value[i].copy(t < 0.5 ? RED : BLUE);
    }
    for (const { u, d } of near.slice(0, 10)) {
      if (d > 160) break;
      const a = time * 7.5 + u.phase * 6.28;
      const y = groundAt(u.car.x, u.car.z, u.car.h) + (u.suv ? 1.95 : 1.62);
      for (const k of [0, 1]) {
        const b = a + k * Math.PI;
        this.v.set(u.car.x, y, u.car.z);
        this.d.set(Math.sin(b), -0.03, Math.cos(b)).normalize();
        setCone(mesh, n++, this.v, this.d, 8.5, 1.7, k ? BLUE : RED, 0.5 * (0.25 + 0.75 * cityUniforms.uNight.value));
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }

  private updateHelicopter(dt: number) {
    const h = this.stage.session.police.heli;
    this.heli.visible = h.active;
    cityUniforms.uSpot.value.w = 0;
    this.spotCone.count = 0;
    if (!h.active) return;
    const hy = h.y + groundAt(h.x, h.z);
    this.heli.position.set(h.x, hy, h.z);
    this.heli.rotation.set(h.tilt, h.yaw, 0, 'YXZ');
    this.rotor.rotation.y += dt * 27;
    const k = 0.25 + 0.75 * cityUniforms.uNight.value;
    cityUniforms.uSpot.value.set(h.spotX, 0, h.spotZ, 2.6 * k);
    this.v.set(h.x, hy - 1.3, h.z);
    this.d.set(h.spotX - h.x, groundAt(h.spotX, h.spotZ) - hy + 1.3, h.spotZ - h.z);
    const len = this.d.length();
    setCone(this.spotCone, 0, this.v, this.d.normalize(), len * 1.25, 7 * 1.25, SPOT, 0.55 * k);
    this.spotCone.count = 1;
    this.spotCone.instanceMatrix.needsUpdate = true;
    this.spotCone.instanceColor!.needsUpdate = true;
  }

  private nearby: ParkedCar[] = [];
  private gathered = { x: Infinity, z: Infinity, reach: 0, version: -1 };
  /** Parked cars within `reach`, and some beyond it. Most of a city's are far away, so they are looked through only now and then. */
  private parkedNear(city: City, { x, z }: THREE.Vector3, reach: number) {
    const { nearby, gathered: g } = this;
    if (g.version === city.parkedVersion && g.reach === reach && span(x - g.x, z - g.z) < MARGIN) return nearby;
    Object.assign(g, { x, z, reach, version: city.parkedVersion });
    nearby.length = 0;
    for (const p of city.parked) if (!p.gone && span(p.x - x, p.z - z) < reach + MARGIN) nearby.push(p);
    return nearby;
  }

  /** List the cars that can be seen. */
  draw() {
    const { session, city, car, rays, view, playerCar, pipeline } = this.stage;
    const { fleet, one } = this;
    rays.begin();
    streetPano.value = playerCar.root.visible ? 1 : 0;
    const v = session.player, cam = pipeline.camera;
    fleet.begin(view, cam.position.x, cam.position.z);
    const reach = DETAIL[this.stage.q.cascades].parked;
    if (playerCar.root.visible) this.patches.add(v.x, v.z, v.yaw, car.body.length, car.body.width, v.h);
    Object.assign(one, { h: -1e4, pitch: 0, roll: 0, brake: 0, lamps: 0, spin: 0, phase: 0, dents: NO_DENTS });
    for (const p of this.parkedNear(city, cam.position, reach)) {
      if (p.gone) continue;
      if (Math.abs(p.x - v.x) + Math.abs(p.z - v.z) < 60) rays.add(p.x, p.z, p.yaw, MODEL_BODY[p.model!], p.color!, false);
      const dx = p.x - cam.position.x, dz = p.z - cam.position.z;
      if (dx * dx + dz * dz >= reach * reach) continue;
      const d = span(dx, dz);
      one.model = p.model!;
      one.x = p.x;
      one.z = p.z;
      one.yaw = p.yaw;
      one.paint = p.color!;
      // No two parked cars need look alike in dirt, rims and seats.
      one.phase = (((p.x * 0.377 + p.z * 0.618) % 1) + 1) % 1;
      one.size = clamp01((reach - d) / PARKED_FADE);
      fleet.add(one, (p.rest ??= new Rest()));
    }
    one.size = 1;
    for (const t of session.traffic.cars) rays.add(t.x, t.z, t.yaw, MODEL_BODY[t.model], t.color, true, t.h);
    for (const u of session.police.units) rays.add(u.car.x, u.car.z, u.car.yaw, MODEL_BODY[u.model], POLICE_PAINT, true, u.car.h);
    for (const t of session.traffic.cars) {
      one.model = t.model;
      one.x = t.x;
      one.z = t.z;
      one.h = t.h;
      one.yaw = t.yaw;
      one.paint = t.color;
      one.brake = t.braking;
      one.lamps = 1;
      one.spin = t.spin;
      one.phase = t.phase;
      one.dents = t.bruises;
      fleet.add(one);
    }
    for (const { model, car: c, spin, phase } of session.police.units) {
      one.model = model;
      one.x = c.x;
      one.z = c.z;
      one.h = c.h;
      one.yaw = c.yaw;
      one.pitch = c.pitch;
      one.roll = c.roll;
      one.paint = WHITE;
      one.brake = c.braking ? 1 : 0;
      one.lamps = 2;
      one.spin = spin;
      one.phase = phase;
      one.dents = c.bruises;
      fleet.add(one);
    }
    fleet.end();
  }

  dispose() {
    this.fleet.dispose();
    for (const m of [this.policeCones, this.spotCone]) {
      m.removeFromParent();
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    this.heliMat.dispose();
  }
}
