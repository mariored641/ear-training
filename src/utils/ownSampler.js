import * as Tone from 'tone';
import { GUITAR, PIANO } from '../constants/ownSamples';

const sets = new Map(); // baseUrl → promise of { note: AudioBuffer }

/** The recordings of an instrument, decoded once for every player. A failed load is forgotten, so the next call tries again. */
export function loadSet(set) {
  if (!sets.has(set.baseUrl)) {
    const load = Promise.all(Object.entries(set.urls).map(async ([note, file]) => [note, (await Tone.ToneAudioBuffer.fromUrl(set.baseUrl + file)).get()]))
      .then(Object.fromEntries)
      .catch(error => {
        sets.delete(set.baseUrl);
        console.error('Error loading samples:', error);
        throw error;
      });
    sets.set(set.baseUrl, load);
  }
  return sets.get(set.baseUrl);
}

/**
 * A Tone.Sampler that can really be silenced. Tone forgets a note as soon as its end is scheduled, so releaseAll() never
 * reached anything played with triggerAttackRelease(): cadences and melodies went on after stop(). silence() takes the
 * sampler away with everything that is sounding or scheduled, and puts a fresh one on the same recordings in its place.
 */
export class OwnSampler {
  constructor(buffers, options = {}) {
    this.make = () => new Tone.Sampler({ urls: buffers, ...options }).toDestination();
    this.sampler = this.make();
    this.until = 0;       // when the last note it was given ends, in audio time
  }

  triggerAttackRelease(notes, duration, time, velocity) {
    this.until = Math.max(this.until, this.sampler.toSeconds(time) + this.sampler.toSeconds(duration));
    this.sampler.triggerAttackRelease(notes, duration, time, velocity);
  }

  silence() {
    if (!this.until) return;
    this.dispose();
    this.sampler = this.make();
    this.until = 0;
  }

  /** Fades out first: cut in the middle of a note it would click. */
  dispose() {
    const old = this.sampler;
    old.volume.rampTo(-80, 0.05);
    setTimeout(() => old.dispose(), 200);
  }
}

/**
 * The instrument of a player, piano or guitar: whichever was asked for last. Everybody who waits shares one load, also
 * when the choice changes meanwhile. Without a connection the instrument that is there goes on playing, and the next
 * play tries again.
 */
export class InstrumentChoice {
  /** @param {(instrument: string) => object} options  Tone.Sampler options for each instrument */
  constructor(options) {
    this.options = options;
    this.wanted = 'piano';
    this.loaded = null;   // what `sampler` plays
    this.sampler = null;
    this.leaving = new Set(); // samplers of an earlier choice that still play what they were given
    this.loading = null;
  }

  get ready() {
    return this.loaded === this.wanted;
  }

  load() {
    this.loading ??= (async () => {
      while (!this.ready) {
        const instrument = this.wanted;
        const buffers = await loadSet(instrument === 'guitar' ? GUITAR : PIANO).catch(error => {
          if (instrument === this.wanted && !this.sampler) throw error;
          return null;
        });
        if (instrument !== this.wanted) continue;
        if (!buffers) return;
        if (this.sampler) this.retire(this.sampler);
        this.sampler = new OwnSampler(buffers, this.options(instrument));
        this.loaded = instrument;
      }
    })().finally(() => { this.loading = null; });
    return this.loading;
  }

  /** The choice changed in the middle of a cadence: it is played to its end, and the new instrument has the next one. */
  retire(sampler) {
    const left = sampler.until - Tone.now();
    if (left <= 0) {
      sampler.dispose();
      return;
    }
    this.leaving.add(sampler);
    setTimeout(() => { if (this.leaving.delete(sampler)) sampler.dispose(); }, (left + 1) * 1000);
  }

  silence() {
    this.sampler?.silence();
    this.leaving.forEach(sampler => sampler.dispose());
    this.leaving.clear();
  }

  dispose() {
    this.silence();
    this.sampler?.dispose();
    this.sampler = null;
    this.loaded = null;
  }
}
