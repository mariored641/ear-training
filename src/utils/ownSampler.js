import * as Tone from 'tone';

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
    const old = this.sampler;
    this.sampler = this.make();
    this.used = false;
    old.volume.rampTo(-80, 0.05);
    setTimeout(() => old.dispose(), 200);
  }

  dispose() {
    this.sampler.dispose();
  }
}
