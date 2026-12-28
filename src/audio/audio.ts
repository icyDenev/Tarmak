import type { CarConfig } from '../config';
import { clamp, pick } from '../util';
import type { Vehicle } from '../vehicles/physics';
import type { TrafficCar } from '../vehicles/traffic';
import { SoundBank, type SoundId } from './bank';
import { ENGINE_SOUNDS, layerGains, type EngineSound } from './engines';

const SPEED_OF_SOUND = 343;

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
}
interface EngineVoice {
  sound: EngineSound;
  layers: { src: AudioBufferSourceNode; gain: GainNode; rpm: number }[];
  filter: BiquadFilterNode;
  drive: GainNode;
  gain: GainNode;
}
interface Siren {
  wail: Loop;
  yelp: Loop;
  pan: StereoPannerNode;
}
interface Honk {
  car: TrafficCar;
  src: AudioBufferSourceNode;
  rate: number;
  gain: GainNode;
  pan: StereoPannerNode;
  filter: BiquadFilterNode;
}
interface Mover {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

const CRASHES = {
  light: ['hit-1', 'hit-2', 'hit-3'],
  medium: ['crash-1', 'crash-2', 'crash-3'],
  heavy: ['smash-1', 'smash-2'],
} as const satisfies Record<string, readonly SoundId[]>;
const HORNS = [['horn-1', 'horn-1-long'], ['horn-2', 'horn-2-long'], ['horn-3', 'horn-3-long']] as const satisfies readonly (readonly [SoundId, SoundId])[];

/** Plays recorded sounds and bends them to what the cars are doing. Only the menu cues are synthesised. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private bank = new SoundBank();
  private master!: GainNode;
  private bus!: GainNode;
  private car: CarConfig | null = null;
  private engine: EngineVoice | null = null;
  private skid: Loop | null = null;
  private road: Loop | null = null;
  private rain: Loop | null = null;
  private rotor: (Loop & { pan: StereoPannerNode }) | null = null;
  private sirens: Siren[] = [];
  private honks: Honk[] = [];
  private lastHit = { time: -1, strength: 0, id: '' };
  volume = 0.8;

  /** Download the recordings ahead of the first tap. */
  preload() {
    this.bank.fetch();
  }

  /** Create or resume the audio context. Call from a tap or key press. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.build(new Ctx());
    }
    if (this.ctx!.state !== 'running') void this.ctx!.resume().catch(() => {});
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Fade the driving sounds, for menus and the pause screen. */
  setActive(on: boolean) {
    if (this.ctx) this.bus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.08);
  }

  private build(ctx: AudioContext) {
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.002;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(limiter);
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(this.master);
    void this.bank.decode(ctx).then(() => {
      this.startLoops();
      if (this.car) this.startEngine(this.car);
    });
  }

  private loop(id: SoundId, type: BiquadFilterType, freq: number, to: AudioNode = this.bus, phase = Math.random()): Loop | null {
    const ctx = this.ctx!;
    const src = this.bank.source(ctx, id);
    if (!src) return null;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(to);
    src.start(0, src.loopStart + phase * (src.loopEnd - src.loopStart));
    return { src, gain, filter };
  }

  private startLoops() {
    const ctx = this.ctx!;
    this.skid = this.loop('skid', 'lowpass', 9000);
    this.road = this.loop('road', 'lowpass', 1200);
    this.rain = this.loop('rain', 'highpass', 400);
    const panned = () => {
      const pan = ctx.createStereoPanner();
      pan.connect(this.bus);
      return pan;
    };
    const pan = panned();
    const rotor = this.loop('rotor', 'lowpass', 4000, pan);
    if (rotor) this.rotor = { ...rotor, pan };
    for (let i = 0; i < 3; i++) {
      const p = panned();
      const wail = this.loop('wail', 'lowpass', 5000, p, i / 3);
      const yelp = this.loop('yelp', 'lowpass', 5000, p, i / 3);
      if (wail && yelp) this.sirens.push({ wail, yelp, pan: p });
    }
  }

  /** Start the engine of a car: loops recorded at several engine speeds, blended by the current rpm. */
  startEngine(car: CarConfig) {
    this.stopEngine();
    this.car = car;
    const ctx = this.ctx;
    if (!ctx) return;
    const sound = ENGINE_SOUNDS[car.sound ?? car.id] ?? ENGINE_SOUNDS.norda;
    const mix = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    // Pulling hard adds a little saturation, as a loaded exhaust does.
    const drive = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = Float32Array.from({ length: 513 }, (_, i) => Math.tanh(((i - 256) / 256) * 2) / 2);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    mix.connect(filter).connect(drive).connect(shaper).connect(gain).connect(this.bus);
    const layers = sound.layers.flatMap((id) => {
      const src = this.bank.source(ctx, id);
      if (!src) return [];
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g).connect(mix);
      src.start(0, src.loopStart);
      return [{ src, gain: g, rpm: this.bank.get(id)!.rpm * sound.pitch }];
    });
    if (layers.length) this.engine = { sound, layers, filter, drive, gain };
  }

  stopEngine() {
    this.car = null;
    if (!this.engine) return;
    for (const l of this.engine.layers) l.src.stop();
    this.engine.gain.disconnect();
    this.engine = null;
  }

  update(v: Vehicle, car: CarConfig, raining: number, police: readonly Mover[], heli: { active: boolean; x: number; y: number; z: number }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, value: number, tau = 0.03) => p.setTargetAtTime(value, t, tau);
    if (this.engine) {
      const e = this.engine;
      const load = v.shift > 0 ? 0 : v.throttle;
      const rev = clamp(v.rpm / car.redline, 0, 1);
      const gains = layerGains(e.layers.map((l) => l.rpm), v.rpm);
      e.layers.forEach((l, i) => {
        set(l.gain.gain, gains[i], 0.03);
        set(l.src.playbackRate, Math.max(0.05, v.rpm / l.rpm), 0.02);
      });
      set(e.filter.frequency, 900 + e.sound.open * 1800 + rev * 2500 + load * (2500 + e.sound.open * 5000), 0.05);
      set(e.drive.gain, 0.8 + load * 1.4, 0.05);
      set(e.gain.gain, e.sound.level * (0.3 + rev * 0.28 + load * 0.2) * clamp(v.rpm / 600, 0, 1), 0.05);
    }
    const speed = v.speed;
    if (this.skid) {
      set(this.skid.gain.gain, clamp(v.skid * 1.2, 0, 1) * clamp(speed / 8, 0, 1) * 0.55 * (1 - raining * 0.6), 0.05);
      set(this.skid.src.playbackRate, 0.82 + clamp(speed / 50, 0, 1) * 0.3, 0.1);
      set(this.skid.filter.frequency, 9000 - raining * 5000);
    }
    if (this.road) {
      set(this.road.gain.gain, clamp(speed / 60, 0, 1.2) ** 1.4 * 0.7);
      set(this.road.src.playbackRate, 0.75 + clamp(speed / 60, 0, 1.2) * 0.5, 0.1);
      set(this.road.filter.frequency, 500 + speed * 45);
    }
    if (this.rain) set(this.rain.gain.gain, raining * 0.09);

    const near = police.map((p) => ({ p, d: Math.hypot(p.x - v.x, p.z - v.z) })).sort((a, b) => a.d - b.d);
    this.sirens.forEach((s, i) => {
      const n = near[i];
      const at = n && n.d < 320 ? this.place(v, n.p) : null;
      const level = at ? 0.6 / (1 + (at.d / 28) ** 1.5) : 0;
      // Close behind the player, sirens switch from the slow wail to the quick yelp.
      const close = at !== null && at.d < 45;
      set(s.wail.gain.gain, close ? 0 : level, 0.08);
      set(s.yelp.gain.gain, close ? level : 0, 0.08);
      if (!at) return;
      set(s.pan.pan, at.pan * 0.8, 0.05);
      for (const l of [s.wail, s.yelp]) {
        set(l.src.playbackRate, at.doppler * (1 + i * 0.02), 0.03);
        set(l.filter.frequency, 5000 - clamp(at.d, 0, 250) * 15);
      }
    });

    for (const h of this.honks) this.aimHonk(h, v, 0.04);

    if (this.rotor) {
      const at = this.place(v, { ...heli, vx: v.vx, vz: v.vz });
      const d = Math.hypot(at.d, heli.y);
      set(this.rotor.gain.gain, heli.active ? 1.6 / (1 + (d / 40) ** 1.6) : 0, 0.2);
      set(this.rotor.pan.pan, at.pan * 0.6 * (at.d / Math.max(d, 1)), 0.1);
    }
  }

  /** Distance, stereo position and Doppler pitch of something moving, heard from the player's car. */
  private place(v: Vehicle, o: Mover) {
    const dx = o.x - v.x, dz = o.z - v.z;
    const d = Math.hypot(dx, dz);
    const ux = dx / Math.max(d, 1), uz = dz / Math.max(d, 1);
    const closing = (v.vx - o.vx) * ux + (v.vz - o.vz) * uz;
    return {
      d,
      pan: clamp(-ux * Math.cos(v.yaw) + uz * Math.sin(v.yaw), -1, 1),
      doppler: SPEED_OF_SOUND / (SPEED_OF_SOUND - clamp(closing, -90, 90)),
    };
  }

  private aimHonk(h: Honk, v: Vehicle, tau: number) {
    const t = this.ctx!.currentTime;
    const at = this.place(v, h.car);
    const put = (p: AudioParam, value: number) => (tau ? p.setTargetAtTime(value, t, tau) : p.setValueAtTime(value, t));
    put(h.gain.gain, 0.75 / (1 + (at.d / 22) ** 1.5));
    put(h.pan.pan, at.pan * 0.8);
    put(h.src.playbackRate, h.rate * at.doppler);
    put(h.filter.frequency, clamp(9000 - at.d * 70, 1500, 9000));
  }

  /** Another driver sounds the horn. The sound follows the car. */
  honk(car: TrafficCar, long: boolean, player: Vehicle) {
    const ctx = this.ctx;
    if (!ctx || this.honks.length >= 5) return;
    // Every car keeps its own horn, and vans have deeper ones.
    const kind = HORNS[Math.floor(car.phase * 997) % HORNS.length];
    const src = this.bank.source(ctx, kind[long ? 1 : 0]);
    if (!src) return;
    const h: Honk = {
      car, src, rate: (0.92 + ((car.phase * 31) % 1) * 0.18) * (car.model === 'camper' ? 0.82 : 1),
      gain: ctx.createGain(), pan: ctx.createStereoPanner(), filter: ctx.createBiquadFilter(),
    };
    h.filter.type = 'lowpass';
    src.connect(h.filter).connect(h.gain).connect(h.pan).connect(this.bus);
    this.aimHonk(h, player, 0);
    src.onended = () => {
      h.pan.disconnect();
      this.honks.splice(this.honks.indexOf(h), 1);
    };
    this.honks.push(h);
    src.start();
  }

  private shot(id: SoundId, level: number, rate: number, lowpass = 16000) {
    const ctx = this.ctx!;
    const src = this.bank.source(ctx, id);
    if (!src) return;
    src.playbackRate.value = rate;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    const gain = ctx.createGain();
    gain.gain.value = level;
    src.connect(filter).connect(gain).connect(this.bus);
    src.onended = () => gain.disconnect();
    src.start();
  }

  /** Collision at a closing speed in m/s: a scrape of metal, a crash, or a wreck with breaking glass. */
  crash(strength: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const since = ctx.currentTime - this.lastHit.time;
    // One collision reports several contacts; only a clearly harder one deserves another sound.
    if (since < 0.09 || (since < 0.4 && strength < this.lastHit.strength * 1.3)) return;
    const k = clamp(strength / 14, 0.08, 1);
    const set: readonly SoundId[] = strength < 4 ? CRASHES.light : strength < 9 ? CRASHES.medium : CRASHES.heavy;
    const id = pick(Math.random, set.filter((s) => s !== this.lastHit.id));
    this.lastHit = { time: ctx.currentTime, strength, id };
    const rate = 0.9 + Math.random() * 0.2;
    this.shot(id, 0.28 + k * 0.6, rate);
    // The weight of the car behind it: the same kind of recording, slowed until only the thump is left.
    this.shot('crash-2', 0.35 + k * 0.95, 0.42 + Math.random() * 0.06, 260);
    if (strength > 7) this.shot('glass', 0.4 + k * 0.4, 0.9 + Math.random() * 0.25);
  }

  /** Two-note cue: rising for a heat level, falling for busted. */
  cue(kind: 'heat' | 'busted') {
    const ctx = this.ctx;
    if (!ctx) return;
    (kind === 'heat' ? [392, 523, 659] : [330, 247, 165]).forEach((f, i) => {
      const t = ctx.currentTime + i * (kind === 'heat' ? 0.09 : 0.24);
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'heat' ? 0.22 : 0.6));
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.7);
    });
  }
}
