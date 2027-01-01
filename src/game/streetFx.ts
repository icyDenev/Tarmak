import { claim } from '../engine/frameWork';
import * as THREE from 'three';
import { BUMPER } from '../contracts/propBreak';
import { cityUniforms } from '../engine/cityMaterial';
import type { ScrapKind } from '../engine/scrap';
import type { GameEvent } from '../gameplay/session';
import type { Snapped } from '../world/breakables';
import type { Hole } from '../world/collision';
import { floorAt } from '../world/floor';
import type { Stage } from './stage';

/** What the street does when it is hit: props, trees, walls and signs. */
export class StreetFx {
  private d = new THREE.Vector3();

  /** `burstPipe` lets water out of the ground. */
  constructor(private stage: Stage, private burstPipe: (x: number, z: number) => void) {}

  impact(e: Extract<GameEvent, { type: 'impact' }>) {
    const { city, car, effects: { scars, shards, particles } } = this.stage;
    if (e.kind === 'post' && e.post >= 0) this.rustle(city.breakables.shake({ post: e.post, impulse: car.mass * e.strength, speed: e.strength, nx: -e.nx, nz: -e.nz, height: BUMPER }), e.strength);
    if (!e.wall || e.strength <= 5) return;
    const { nx, nz, shop } = e.wall;
    scars.add(e.x, floorAt(e.x, e.z), e.z, e.wall, e.strength);
    shards.burst(e.x, floorAt(e.x, e.z) + 0.8, e.z, nx * 3, nz * 3, Math.min(40, e.strength * 2.2), shop ? 'glass' : 'rubble');
    city.dropSigns(e.x, e.z, nx, nz, e.strength);
    particles.dust(e.x, e.z, e.strength);
  }

  /** Let fall what was hit, and tidy up after it. */
  update(dt: number) {
    const { city, rays, effects: { shards, scrap, leaves, particles } } = this.stage;
    for (const s of city.breakThings(dt)) {
      if (s.kind === 'tree' || s.kind === 'lamp') rays.spoil(s.x, s.z);
      if (s.kind === 'tree') {
        this.rustle(s, Math.hypot(s.vx, s.vz) * 1.4);
        const y = s.item.y + 0.5;
        scrap.spray('splinter', 9, s.x, y, s.z, s.vx * 0.35, s.vz * 0.35, 4, 3.5, 0.5, 1.3);
      }
      else if (s.kind === 'hydrant') this.burstPipe(s.x, s.z);
      else if (s.kind === 'lamp' || s.kind === 'signal') {
        particles.sparks(s.x, s.z, 10);
        shards.burst(s.x, s.item.y + 0.6, s.z, s.vx * 0.5, s.vz * 0.5, 8, 'plastic');
      }
    }
    // Crowns shed leaves when they land or are driven through.
    for (const r of city.loose.rustled) {
      const { pos, half, v } = r.body;
      this.d.set(0, half.y * 0.45, 0).applyQuaternion(r.body.q).add(pos);
      leaves.burst(this.d.x, this.d.y, this.d.z, 1.6, Math.min(34, r.speed * 4), v.x * 0.4, v.z * 0.4);
    }
    city.loose.rustled.length = 0;
    scrap.update();
    leaves.update(dt, this.stage.session.player);
    const { lightPatches } = city;
    while (lightPatches.length && claim(lightPatches[0].canvas.width * lightPatches[0].canvas.height * 4)) {
      const p = lightPatches.shift()!;
      const t = new THREE.CanvasTexture(p.canvas);
      t.flipY = false;
      t.generateMipmaps = false;
      this.stage.pipeline.renderer.copyTextureToTexture(t, cityUniforms.uLampMap.value!, null, new THREE.Vector2(p.x, p.y));
      t.dispose();
    }
  }

  /** Leaves and twigs from a tree that was hit. */
  private rustle(s: Snapped | null, strength: number) {
    if (!s?.crown || strength < 3) return;
    const { x, z, item, crown } = s;
    const palm = this.stage.cityConfig.tree === 'palm';
    const y = item.y + crown.y;
    this.stage.effects.leaves.burst(x, y, z, crown.r * 0.75, Math.min(palm ? 12 : 110, strength * 5), s.vx * 0.08, s.vz * 0.08, item.color);
    for (let n = Math.min(5, Math.floor(strength / 4)); n > 0; n--) {
      const a = Math.random() * 6.283, r = crown.r * (0.3 + Math.random() * 0.5);
      this.stage.effects.scrap.add('branch', x + Math.cos(a) * r, y - crown.r * 0.3 * Math.random(), z + Math.sin(a) * r, Math.cos(a) * 1.2, 0, Math.sin(a) * 1.2, 0.7 + Math.random() * 0.8);
    }
  }

  /** Bricks and plaster, or a shop window, come down around the hole. */
  crumbleWall(h: Hole, speed: number) {
    const y = floorAt(h.x, h.z);
    const { scrap, shards, smoke } = this.stage.effects;
    const along = () => (Math.random() - 0.5) * 2 * h.half;
    const at = (o: number, lift: number, kind: ScrapKind, size: number, out: number) => scrap.add(kind, h.x + h.nz * o + h.nx * 0.25, y + lift, h.z - h.nx * o + h.nz * 0.25, h.nx * out + (Math.random() - 0.5) * 2, Math.random() * 1.2, h.nz * out + (Math.random() - 0.5) * 2, size);
    if (h.shop) {
      for (let n = 0; n < 20; n++) at(along(), 0.5 + Math.random() * h.height, 'pane', 0.3 + Math.random() * 0.55, 1 + Math.random() * 2.5);
      for (let n = 0; n < 3; n++) shards.burst(h.x + h.nz * along(), y + 0.6 + n * 0.6, h.z - h.nx * along(), h.nx * 2, h.nz * 2, 40, 'glass');
    } else {
      for (let n = 0; n < Math.min(32, 12 + speed); n++) at(along(), 0.3 + Math.random() * h.height, 'brick', 0.8 + Math.random() * 0.5, 0.6 + Math.random() * 3);
      for (let n = 0; n < 7; n++) at(along() * 0.8, h.height * (0.5 + Math.random() * 0.5), 'masonry', 0.6 + Math.random() * 0.6, 0.6 + Math.random() * 1.4);
      shards.burst(h.x, y + 0.8, h.z, h.nx * 3, h.nz * 3, 50, 'rubble');
    }
    for (let n = 0; n < (h.shop ? 6 : 20); n++) smoke.puff(h.x + h.nz * along(), y + Math.random() * h.height, h.z - h.nx * along(), h.nx * (1 + Math.random() * 3), 0.6 + Math.random(), h.nz * (1 + Math.random() * 3), 2 + Math.random() * 2.5, 3.2, 0.42, 0.62);
  }
}
