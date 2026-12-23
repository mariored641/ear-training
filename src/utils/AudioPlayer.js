import * as Tone from 'tone';
import { InstrumentChoice } from './ownSampler';
import { onLeavePage, onThisPage } from './pageSounds';
import { isAudioAwake, startAudio } from './startAudio';

/**
 * Centralized audio management using Tone.js with high-quality samples
 * Piano and guitar are our own recordings, served by the app (constants/ownSamples.js)
 */
class AudioPlayer {
  constructor() {
    this.choice = new InstrumentChoice(instrument => ({ volume: instrument === 'guitar' ? -3 : 0 }));
    this.run = 0;                     // stop() and every new melody cancel what still waits for its sound
    onLeavePage(() => this.stop());
  }

  /** Awake, and loaded with the instrument asked for last? Exercises call init() before playing when it is not. */
  get initialized() {
    return isAudioAwake() && this.choice.ready;
  }

  /** The sounds load at once; the audio itself may have to wait for the first touch. */
  init() {
    return onThisPage(Promise.all([startAudio(), this.choice.load()]));
  }

  /** The audio is awake and the chosen instrument is loaded. */
  async ready() {
    if (!this.initialized) await this.init();
  }

  /**
   * Change the instrument sound
   * @param {string} instrument - 'piano' or 'guitar'
   * @returns {Promise} Promise that resolves when instrument is set
   */
  async setInstrument(instrument) {
    this.choice.wanted = instrument;
    await this.ready();
  }

  /**
   * Get current instrument
   * @returns {string} Current instrument type
   */
  getInstrument() {
    return this.choice.wanted;
  }

  /**
   * Play a single note
   * @param {string} note - Note to play (e.g., 'C4', 'E5')
   * @param {number} duration - Duration in seconds
   */
  async playNote(note, duration = 1) {
    const run = this.run;
    await this.ready();
    if (run === this.run) this.choice.sampler.triggerAttackRelease(note, duration);
  }

  /**
   * Play a sequence of notes
   * @param {Array<string>} notes - Array of note strings
   * @param {number} tempo - Tempo in BPM
   * @param {Function} onNoteStart - Callback called for each note with (index, time)
   */
  async playSequence(notes, tempo = 100, onNoteStart = null) {
    // Stop what is sounding, and any melody that still waits for its sound
    this.stop();
    const run = this.run;
    await this.ready();
    if (run !== this.run) return;     // stopped, or the student has left, while it was loading

    const noteDuration = 60 / tempo; // Duration of each quarter note in seconds
    const now = Tone.now();

    notes.forEach((note, index) => {
      const time = now + index * noteDuration;

      if (onNoteStart) {
        // Call callback 0.2 seconds before the note
        setTimeout(() => { if (run === this.run) onNoteStart(index, time); }, (time - now - 0.2) * 1000);
      }

      this.choice.sampler.triggerAttackRelease(note, noteDuration * 0.8, time);
    });
  }

  /**
   * Play an ascending scale from a tonic.
   * Used by M3 (scale identification).
   * @param {string} scaleName - key into allScalesData (e.g. 'major', 'dorian')
   * @param {string} tonic - root note (e.g. 'C')
   * @param {number} tempo - BPM (default 140)
   * @param {string} octave - starting octave (default '4')
   */
  async playScaleAscending(scaleName, tonic = 'C', tempo = 140, octave = 4) {
    const { SCALE_INTERVALS } = await import('../constants/scaleQualities.js');
    const intervals = SCALE_INTERVALS[scaleName];
    if (!intervals?.length) {
      console.warn('[AudioPlayer] Scale not found:', scaleName);
      return;
    }
    const PC = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const tonicPc = PC.indexOf(tonic);
    if (tonicPc < 0) return;
    const notes = intervals.map(iv => {
      const pc = (tonicPc + iv) % 12;
      const oct = octave + Math.floor((tonicPc + iv) / 12);
      return PC[pc] + oct;
    });
    notes.push(PC[tonicPc] + (octave + 1));
    return this.playSequence(notes, tempo);
  }

  /**
   * Stop all audio, also a melody that has not begun because its sound is still loading
   */
  stop() {
    this.run++;
    this.choice.sampler?.silence();
  }

  /**
   * Dispose of the audio player
   */
  dispose() {
    this.stop();
    this.choice.dispose();
  }
}

export default new AudioPlayer();
