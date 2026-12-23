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
    this.used = false;
  }

  triggerAttackRelease(...args) {
    this.used = true;
    this.sampler.triggerAttackRelease(...args);
  }

  silence() {
    if (!this.used) return;
    this.dispose();
    this.sampler = this.make();
    this.used = false;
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
        this.sampler?.dispose();
        this.sampler = new OwnSampler(buffers, this.options(instrument));
        this.loaded = instrument;
      }
    })().finally(() => { this.loading = null; });
    return this.loading;
  }

  dispose() {
    this.sampler?.dispose();
    this.sampler = null;
    this.loaded = null;
  }
}
