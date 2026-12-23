import * as Tone from 'tone';
import { RhythmScheduler } from './RhythmScheduler.js';
import { LANE_ORDER, VEL } from './drumModel.js';
import { fromOnset } from './fromOnset.js';
import { drumUrl } from '../../constants/ownSamples.js';

// Every lane is a recorded hit of the studio kit; the synth below stands in for one that did not load.
const VELOCITY_GAIN = { [VEL.ghost]: 0.22, [VEL.normal]: 0.6, [VEL.accent]: 1 };
const METAL = [263, 400, 421, 474, 587, 845];
const MAX_VOICES = 256;

/** What the guide click plays for each mode: the lowest event level that sounds. */
const GUIDE_FLOOR = { off: 4, bar: 3, beat: 2, unit: 1 };

class DrumPlayer {
  constructor() {
    this.buffers = {};
    this.voices = new Set();
    this.generation = 0;
    this.options = null;
  }

  async init() {
    const generation = this.generation;
    await Tone.start();
    if (generation !== this.generation) return;
    if (!this.output) {
      const context = Tone.getContext().rawContext;
      this.context = context;
      this.output = context.createGain();
      this.output.gain.value = 0.4; // Headroom for stacked lanes.
      this.output.connect(context.destination);
      this.noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.scheduler = new RhythmScheduler({
        now: () => context.currentTime,
        play: note => this.play(note),
        cancelFuture: time => this.voices.forEach(v => { if (v.start > time) this.finish(v); }),
        stopVoices: () => this.voices.forEach(v => this.finish(v)),
      });
    }
    // A missing sample must not block playback: the synth stands in for it.
    this.samples ??= Promise.all(LANE_ORDER.map(async lane => {
      try {
        const audio = await Tone.ToneAudioBuffer.fromUrl(drumUrl(lane));
        this.buffers[lane] = fromOnset(audio.get(), this.context);
      } catch (error) {
        console.warn(`Drum sample ${lane} failed to load`, error);
      }
    }));
    await this.samples;
  }

  start(built, bpm, options) {
    this.stop();
    if (!this.scheduler) return;
    this.built = built;
    this.options = options;
    this.lastBar = 0;
    this.scheduler.start(built, bpm);
    // Tone's ticker runs in a worker, so it survives background tabs.
    this.tickContext = Tone.getContext();
    this.onTick = () => this.tick();
    this.tickContext.on('tick', this.onTick);
  }

  update(built, bpm, options) {
    this.options = options;
    if (!this.scheduler?.running) return;
    // A different cycle length restarts from the downbeat instead of landing mid-bar.
    if (Math.abs(built.length - this.built.length) > 1e-6) {
      this.start(built, bpm, options);
      return;
    }
    this.built = built;
    this.scheduler.update(built, bpm);
  }

  tick() {
    this.scheduler?.tick();
    const bar = this.bar();
    if (bar.number > this.lastBar) {
      this.lastBar = bar.number;
      this.options?.onBar?.(bar.number);
    }
  }

  /** Bar index since the count-in ended, and whether this bar is silent. */
  bar(beat = this.position()) {
    const { countIn, gap } = this.options ?? {};
    if (!this.built || beat < 0) return { number: 0, countIn: false, silent: false };
    const cycle = Math.floor((beat + 1e-6) / this.built.length);
    const number = cycle - (countIn ? 1 : 0);
    const silent = Boolean(gap?.on && number >= 0 && number % (gap.play + gap.mute) >= gap.play);
    return { number, countIn: number < 0, silent };
  }

  position() {
    return this.scheduler?.running ? this.scheduler.position() : -1;
  }

  play(note) {
    const { lanes, guide, gap } = this.options;
    const bar = this.bar(note.beat);
    if (note.state === 'guide') {
      // The count-in always marks the groups, even with the guide click off.
      const floor = bar.countIn ? Math.min(GUIDE_FLOOR[guide], GUIDE_FLOOR.beat) : GUIDE_FLOOR[guide];
      if (note.level < floor || (bar.silent && !gap.keepClick)) return;
      this.click(note.level, note.time);
      return;
    }
    if (bar.countIn || bar.silent) return;
    const lane = lanes.find(item => item.id === note.state);
    if (!lane || lane.mute || (!lane.solo && lanes.some(item => item.solo))) return;
    this.strike(lane.id, VELOCITY_GAIN[note.vel] * lane.vol, note.time + lane.nudge / 1000);
  }

  /** Play one hit now, used to audition a cell or a lane. */
  preview(lane, velocity = VEL.normal, volume = 0.8) {
    if (this.context) this.strike(lane, VELOCITY_GAIN[velocity] * volume, this.context.currentTime);
  }

  // ---------------------------------------------------------------- voices

  voice(time) {
    while (this.voices.size >= MAX_VOICES) this.finish(this.voices.values().next().value);
    const ctx = this.context;
    const start = Math.max(ctx.currentTime, time);
    const amp = ctx.createGain();
    amp.connect(this.output);
    const voice = { start, amp, sources: [], nodes: [amp], pending: 0 };
    this.voices.add(voice);
    return voice;
  }

  source(voice, node, duration, ...chain) {
    voice.sources.push(node);
    voice.pending++;
    voice.nodes.push(node, ...chain);
    [node, ...chain, voice.amp].reduce((from, to) => (from.connect(to), to));
    node.onended = () => { if (--voice.pending === 0) this.finish(voice, false); };
    node.start(voice.start);
    node.stop(voice.start + duration);
  }

  finish(voice, stop = true) {
    if (!this.voices.delete(voice)) return;
    voice.sources.forEach(node => {
      node.onended = null;
      if (stop) node.stop();
    });
    voice.nodes.forEach(node => node.disconnect());
    if (this.openHat === voice) this.openHat = null;
  }

  envelope(voice, level, decay, attack = 0.001) {
    const { gain } = voice.amp;
    gain.setValueAtTime(0, voice.start);
    gain.linearRampToValueAtTime(level, voice.start + attack);
    gain.exponentialRampToValueAtTime(0.0001, voice.start + attack + decay);
  }

  tone(voice, type, from, to, sweep, duration, ...chain) {
    const osc = this.context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, voice.start);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, voice.start + sweep);
    this.source(voice, osc, duration, ...chain);
  }

  hiss(voice, duration, ...chain) {
    const src = this.context.createBufferSource();
    src.buffer = this.noise;
    this.source(voice, src, duration, ...chain);
  }

  filter(type, frequency, q = 0.8) {
    const node = this.context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    return node;
  }

  click(level, time) {
    const voice = this.voice(time);
    const pitch = { 3: 2000, 2: 1500, 1: 1050 }[level];
    this.envelope(voice, { 3: 0.8, 2: 0.55, 1: 0.28 }[level], 0.045);
    this.tone(voice, 'sine', pitch, pitch, 0, 0.06);
  }

  strike(lane, level, time) {
    if (level <= 0) return;
    const voice = this.voice(time);
    // A closed hat chokes a ringing open hat, as on a real kit.
    if (lane === 'hat' && this.openHat) {
      this.openHat.amp.gain.setTargetAtTime(0, voice.start, 0.012);
    }
    if (this.buffers[lane]) {
      if (lane === 'openHat') this.openHat = voice;
      voice.amp.gain.setValueAtTime(level, voice.start);
      const src = this.context.createBufferSource();
      src.buffer = this.buffers[lane];
      this.source(voice, src, src.buffer.duration);
      return;
    }
    switch (lane) {
      case 'kick':
        this.envelope(voice, level, 0.35);
        this.tone(voice, 'sine', 150, 48, 0.09, 0.4);
        break;
      case 'snare':
        this.envelope(voice, level * 0.9, 0.18);
        this.hiss(voice, 0.2, this.filter('highpass', 1500));
        this.tone(voice, 'triangle', 220, 160, 0.08, 0.12);
        break;
      case 'hat':
        this.envelope(voice, level * 0.7, 0.05);
        this.hiss(voice, 0.07, this.filter('highpass', 7500));
        break;
      case 'openHat':
        this.openHat = voice;
        this.envelope(voice, level * 0.55, 0.45);
        this.hiss(voice, 0.5, this.filter('highpass', 6800));
        break;
      case 'ride': {
        this.envelope(voice, level * 0.16, 0.9);
        const band = this.filter('highpass', 5200);
        METAL.forEach(f => this.tone(voice, 'square', f * 2.1, f * 2.1, 0, 1, band));
        break;
      }
      case 'rim':
        this.envelope(voice, level, 0.035);
        this.tone(voice, 'triangle', 1750, 1750, 0, 0.05);
        this.hiss(voice, 0.02, this.filter('bandpass', 3500, 2));
        break;
      case 'clap': {
        const { gain } = voice.amp;
        [0, 0.012, 0.024].forEach(offset => {
          gain.setValueAtTime(level, voice.start + offset);
          gain.exponentialRampToValueAtTime(level * 0.2, voice.start + offset + 0.01);
        });
        gain.setValueAtTime(level * 0.8, voice.start + 0.036);
        gain.exponentialRampToValueAtTime(0.0001, voice.start + 0.18);
        this.hiss(voice, 0.2, this.filter('bandpass', 1300, 1.1));
        break;
      }
      case 'tom':
        this.envelope(voice, level * 0.9, 0.28);
        this.tone(voice, 'sine', 230, 140, 0.15, 0.32);
        break;
      case 'floorTom':
        this.envelope(voice, level, 0.42);
        this.tone(voice, 'sine', 135, 78, 0.2, 0.46);
        break;
      case 'cowbell': {
        this.envelope(voice, level * 0.35, 0.22);
        const band = this.filter('bandpass', 800, 1.4);
        this.tone(voice, 'square', 562, 562, 0, 0.25, band);
        this.tone(voice, 'square', 845, 845, 0, 0.25, band);
        break;
      }
      case 'clave':
        this.envelope(voice, level * 0.8, 0.07);
        this.tone(voice, 'sine', 2500, 2500, 0, 0.09);
        break;
      case 'shaker':
        this.envelope(voice, level * 0.45, 0.08, 0.018);
        this.hiss(voice, 0.11, this.filter('bandpass', 6000, 0.9));
        break;
      default:
        this.finish(voice, false);
    }
  }

  stop() {
    if (this.onTick) this.tickContext?.off('tick', this.onTick);
    this.onTick = null;
    this.tickContext = null;
    this.scheduler?.stop();
  }

  dispose() {
    this.generation++;
    this.stop();
    this.output?.disconnect();
    this.output = null;
    this.scheduler = null;
  }
}

export default new DrumPlayer();
