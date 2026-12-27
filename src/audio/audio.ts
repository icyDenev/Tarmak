import type { CarConfig } from '../config';
import { clamp } from '../util';
import type { Vehicle } from '../vehicles/physics';

const SPEED_OF_SOUND = 343;

interface EngineVoice {
  oscs: OscillatorNode[];
  gain: GainNode;
  filter: BiquadFilterNode;
  noise: GainNode;
  stop(): void;
}
interface Siren {
  osc: OscillatorNode;
  osc2: OscillatorNode;
  gain: GainNode;
  pan: StereoPannerNode;
  filter: BiquadFilterNode;
}

/** Every sound is synthesised with the Web Audio API, so nothing is downloaded. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private bus!: GainNode;
  private noise!: AudioBuffer;
  private engine: EngineVoice | null = null;
  private skid!: { gain: GainNode; filter: BiquadFilterNode };
  private wind!: { gain: GainNode; filter: BiquadFilterNode };
  private rain!: GainNode;
  private rotor!: { gain: GainNode; lfo: OscillatorNode; pan: StereoPannerNode };
  private sirens: Siren[] = [];
  private lastGear = 1;
  private lastThud = 0;
  volume = 0.8;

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
    limiter.threshold.value = -14;
    limiter.ratio.value = 8;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(limiter);
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.bus.connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const loop = (type: BiquadFilterType, f: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.bus);
      src.start(0, Math.random());
      return { gain, filter };
    };
    this.skid = loop('bandpass', 1500, 3.5);
    this.wind = loop('lowpass', 500, 0.4);
    this.rain = loop('highpass', 3200, 0.3).gain;

    // Helicopter: low noise chopped by the blade-pass frequency.
    const rotor = loop('lowpass', 210, 1.2);
    rotor.gain.disconnect();
    const chop = ctx.createGain();
    chop.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = 'sawtooth';
    lfo.frequency.value = 13;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    lfo.connect(depth).connect(chop.gain);
    lfo.start();
    const pan = ctx.createStereoPanner();
    rotor.gain.connect(chop).connect(pan).connect(this.bus);
    this.rotor = { gain: rotor.gain, lfo, pan };

    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1250;
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const p = ctx.createStereoPanner();
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain).connect(p).connect(this.bus);
      osc.start();
      osc2.start();
      this.sirens.push({ osc, osc2, gain, pan: p, filter });
    }
  }

  /** Build the engine note of a car: firing frequency plus half orders for character. */
  startEngine(car: CarConfig) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.stopEngine();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = Math.tanh(((i - 128) / 128) * 2.6);
    shaper.curve = curve;
    filter.connect(shaper).connect(gain).connect(this.bus);
    // Cross-plane V8s and fours lean on the half order; high-revving engines are smoother.
    const rough = car.cylinders === 8 ? 0.55 : car.cylinders === 4 ? 0.42 : 0.22;
    const oscs = ([[1, 'sawtooth', 0.34], [0.5, 'square', rough * 0.5], [0.25, 'triangle', rough * 0.7], [2, 'sine', 0.12]] as const).map(([ratio, type, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = (Math.random() - 0.5) * 8;
      (o as OscillatorNode & { ratio: number }).ratio = ratio;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(filter);
      o.start();
      return o;
    });
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const noise = ctx.createGain();
    noise.gain.value = 0;
    src.connect(noise).connect(filter);
    src.start();
    this.engine = {
      oscs, gain, filter, noise,
      stop: () => {
        for (const o of oscs) o.stop();
        src.stop();
        gain.disconnect();
      },
    };
    this.lastGear = 1;
  }

  stopEngine() {
    this.engine?.stop();
    this.engine = null;
  }

  update(v: Vehicle, car: CarConfig, raining: number, police: readonly { x: number; z: number; vx: number; vz: number; phase: number }[], heli: { active: boolean; x: number; y: number; z: number }, time: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, value: number, tau = 0.03) => p.setTargetAtTime(value, t, tau);
    if (this.engine) {
      const e = this.engine;
      const fire = (v.rpm / 60) * (car.cylinders / 2);
      for (const o of e.oscs) set(o.frequency, fire * (o as OscillatorNode & { ratio: number }).ratio, 0.018);
      const load = v.shift > 0 ? 0.1 : v.throttle;
      const rev = v.rpm / car.redline;
      set(e.filter.frequency, 260 + rev * 1700 + load * 1500, 0.04);
      set(e.gain.gain, 0.1 + rev * 0.1 + load * 0.13, 0.04);
      set(e.noise.gain, 0.03 + load * 0.09 * rev);
      if (v.gear !== this.lastGear) {
        if (v.gear > this.lastGear && v.throttle > 0.7) this.burst(0.12, 900, 0.09, 'lowpass');
        this.lastGear = v.gear;
      }
    }
    const speed = v.speed;
    set(this.skid.gain.gain, v.skid * clamp(speed / 8, 0, 1) * 0.2 * (1 - raining * 0.45), 0.04);
    set(this.skid.filter.frequency, 900 + speed * 14 + (1 - raining) * 500);
    set(this.wind.gain.gain, clamp(speed / 70, 0, 1) ** 1.6 * 0.24);
    set(this.wind.filter.frequency, 260 + speed * 13);
    set(this.rain.gain, raining * 0.022);

    const ear = { x: v.x, z: v.z };
    const rx = -Math.cos(v.yaw), rz = Math.sin(v.yaw);
    const near = police.map((p) => ({ p, d: Math.hypot(p.x - ear.x, p.z - ear.z) })).sort((a, b) => a.d - b.d);
    this.sirens.forEach((s, i) => {
      const n = near[i];
      if (!n || n.d > 320) {
        set(s.gain.gain, 0, 0.1);
        return;
      }
      const { p, d } = n;
      const ux = (p.x - ear.x) / Math.max(d, 1), uz = (p.z - ear.z) / Math.max(d, 1);
      // Doppler: positive closing speed raises the pitch.
      const closing = (v.vx - p.vx) * ux + (v.vz - p.vz) * uz;
      const doppler = SPEED_OF_SOUND / (SPEED_OF_SOUND - clamp(closing, -90, 90));
      const yelp = d < 45;
      const cycle = (time * (yelp ? 2.6 : 0.28) + p.phase) % 1;
      const f = 620 + 780 * (cycle < 0.5 ? cycle * 2 : 2 - cycle * 2);
      set(s.osc.frequency, f * doppler, 0.02);
      set(s.osc2.frequency, f * doppler * 1.004, 0.02);
      set(s.gain.gain, 0.13 / (1 + (d / 26) ** 1.5), 0.05);
      set(s.pan.pan, clamp(ux * rx + uz * rz, -1, 1) * 0.8);
      set(s.filter.frequency, 1500 - clamp(d, 0, 250) * 3.4);
    });

    const hd = Math.hypot(heli.x - ear.x, heli.y, heli.z - ear.z);
    set(this.rotor.gain.gain, heli.active ? 2.4 / (1 + (hd / 40) ** 1.6) : 0, 0.2);
    set(this.rotor.pan.pan, clamp(((heli.x - ear.x) * rx + (heli.z - ear.z) * rz) / Math.max(hd, 1), -1, 1) * 0.7);
  }

  private burst(length: number, freq: number, level: number, type: BiquadFilterType) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t, Math.random(), length);
  }

  /** Collision: a low thud with a crunch on top, scaled by the impact speed. */
  thud(strength: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.currentTime - this.lastThud < 0.09) return;
    this.lastThud = ctx.currentTime;
    const k = clamp(strength / 14, 0.08, 1);
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(34, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.75 * k, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.35);
    this.burst(0.16 + k * 0.3, 700 + 2600 * k, 0.5 * k, 'lowpass');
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
