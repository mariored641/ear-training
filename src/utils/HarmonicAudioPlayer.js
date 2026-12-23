import * as Tone from 'tone';
import { EXTENDED_CHORDS, CHORD_DEFINITIONS, getInversion, getChordWithTensions } from '../constants/harmonicDefaults';
import { getCadence } from '../constants/cadenceDefinitions';
import { GUITAR, PIANO } from '../constants/ownSamples';
import { OwnSampler, loadSet } from './ownSampler';
import { onLeavePage, onThisPage, pause } from './pageSounds';
import { startAudio } from './startAudio';

function resolveChordNotes(chord) {
  if (Array.isArray(chord)) return chord;
  if (typeof chord === 'string') {
    if (CHORD_DEFINITIONS[chord]) return CHORD_DEFINITIONS[chord];
    if (EXTENDED_CHORDS[chord]) return EXTENDED_CHORDS[chord].notes;
  }
  return null;
}

/**
 * Audio player for harmonic exercises (4A, 4B, 4C)
 * Handles chord and note playback with different instruments
 */
class HarmonicAudioPlayer {
  constructor() {
    this.initialized = false;
    this.starting = null; // the promise of init(), shared by everybody who calls it
    this.instrument = 'piano';
    this.sampler = null; // For chords and single notes (4A, 4C)
    this.melodySampler = null; // For melody notes (4B)
    this.pianoSampler = null; // Always available for chords
    this.run = 0; // stop() cancels what still waits for its sound
    onLeavePage(() => this.stop());
  }

  /** Everybody who asks while it is still loading waits for the same start. */
  init() {
    this.starting ??= (async () => {
      await startAudio();

      // Load piano sampler for chords (always available)
      await this.loadPianoSampler();

      // Load main instrument
      await this.loadInstrument(this.instrument);

      this.initialized = true;
    })().catch(error => {
      this.starting = null;
      throw error;
    });
    return onThisPage(this.starting);
  }

  /** Chords on the piano, soft enough to let the melody stand out. */
  async loadPianoSampler() {
    const buffers = await loadSet(PIANO);
    this.pianoSampler?.dispose();
    this.pianoSampler = new OwnSampler(buffers, { release: 1, volume: -8 });
  }

  /**
   * Load instrument sampler
   * @param {string} instrument - 'piano' | 'guitar'
   */
  async loadInstrument(instrument) {
    this.instrument = instrument;
    const guitar = instrument === 'guitar';
    const buffers = await loadSet(guitar ? GUITAR : PIANO);
    if (instrument !== this.instrument) return;          // changed again while it was loading
    this.sampler?.dispose();
    this.sampler = new OwnSampler(buffers, { release: 1, volume: guitar ? 3 : 0 }); // the guitar stands out above chords
    this.melodySampler = this.sampler;
  }

  /**
   * Change instrument
   * @param {string} instrument - 'piano' | 'guitar'
   */
  async setInstrument(instrument) {
    await this.loadInstrument(instrument);
  }

  /**
   * Play a single note
   * @param {string} note - Note name with octave (e.g., 'C4', 'E4')
   * @param {number} duration - Duration in seconds
   * @param {number} time - When to play (Tone.js time)
   */
  playNote(note, duration = 1.5, time = undefined) {
    if (!this.sampler) return;
    this.sampler.triggerAttackRelease(note, duration, time);
  }

  /**
   * Play a melody note (for Exercise 4B - uses melody sampler)
   * @param {string} note - Note name with octave (e.g., 'C4', 'E4')
   * @param {number} duration - Duration in seconds
   * @param {number} time - When to play (Tone.js time)
   */
  playMelodyNote(note, duration = 1.5, time = undefined) {
    // Use melody sampler if available, otherwise use main sampler
    const samplerToUse = this.melodySampler || this.sampler;
    if (!samplerToUse) return;
    samplerToUse.triggerAttackRelease(note, duration, time);
  }

  /**
   * Play a chord (always uses piano in Exercise 4B)
   * @param {Array} notes - Array of note names (e.g., ['C4', 'E4', 'G4'])
   * @param {number} duration - Duration in seconds
   * @param {string} voicing - 'strummed' | 'arpeggiated'
   * @param {number} time - When to play (Tone.js time)
   * @param {boolean} usePiano - Force using piano sampler (for Exercise 4B)
   */
  playChord(notes, duration = 1.5, voicing = 'strummed', time = undefined, usePiano = false) {
    const samplerToUse = usePiano ? this.pianoSampler : this.sampler;
    if (!samplerToUse || !notes || notes.length === 0) return;

    if (voicing === 'strummed') {
      // Play all notes simultaneously
      notes.forEach(note => {
        samplerToUse.triggerAttackRelease(note, duration, time);
      });
    } else if (voicing === 'arpeggiated') {
      // Play notes sequentially (bottom to top)
      const staggerTime = 0.08; // 80ms between notes
      notes.forEach((note, index) => {
        const noteTime = time ? time + (index * staggerTime) : `+${index * staggerTime}`;
        samplerToUse.triggerAttackRelease(note, duration * 0.9, noteTime);
      });
    }
  }

  /**
   * Adjust octave to avoid overlap with chords
   * For Exercise 4B when using piano for melody
   * @param {string} note - Note with octave (e.g., 'C4')
   * @param {Array} chordNotes - Array of chord notes
   * @returns {string} Adjusted note
   */
  adjustOctaveForSeparation(note, chordNotes) {
    // Extract note name and octave
    const noteName = note.replace(/[0-9]/g, '');
    const noteOctave = parseInt(note.replace(/[^0-9]/g, ''));

    // Get chord octaves
    const chordOctaves = chordNotes.map(cn => parseInt(cn.replace(/[^0-9]/g, '')));
    const minChordOctave = Math.min(...chordOctaves);
    const maxChordOctave = Math.max(...chordOctaves);

    // If melody note is in same octave range as chord, shift it
    if (noteOctave >= minChordOctave && noteOctave <= maxChordOctave) {
      // Shift melody up by 1 octave if it overlaps
      return `${noteName}${noteOctave + 1}`;
    }

    return note;
  }

  /**
   * Play a progression of chords
   * @param {Array} progression - Array of chord objects [{notes: ['C4', 'E4', 'G4'], bass: 'C2'}, ...]
   * @param {number} chordDuration - Duration of each chord in seconds
   * @param {string} voicing - 'strummed' | 'arpeggiated'
   * @param {boolean} withBass - Whether to include bass notes
   */
  playProgression(progression, chordDuration = 2.0, voicing = 'strummed', withBass = false) {
    if (!this.sampler || !progression || progression.length === 0) return;

    let currentTime = Tone.now();

    progression.forEach((chordObj, index) => {
      const { notes, bass } = chordObj;

      // Play bass note if requested
      if (withBass && bass) {
        this.sampler.triggerAttackRelease(bass, chordDuration, currentTime);
      }

      // Play chord
      this.playChord(notes, chordDuration, voicing, currentTime);

      // Move to next chord time
      currentTime += chordDuration + 0.2; // 200ms gap between chords
    });
  }

  /**
   * Play a melody (sequence of single notes)
   * @param {Array} melody - Array of note objects [{note: 'E4', duration: 0.5}, ...]
   * @param {number} tempo - BPM (default 100)
   */
  playMelody(melody, tempo = 100) {
    if (!this.sampler || !melody || melody.length === 0) return;

    const beatDuration = 60 / tempo; // Duration of one beat in seconds
    let currentTime = Tone.now();

    melody.forEach(({ note, duration }) => {
      const noteDuration = beatDuration * duration; // Convert beats to seconds
      this.sampler.triggerAttackRelease(note, noteDuration * 0.9, currentTime);
      currentTime += noteDuration;
    });
  }

  /**
   * Play a cadence (PAC, IAC, HC, Plagal, Deceptive) in any key/mode.
   * @param {string} type - 'PAC' | 'IAC' | 'HC' | 'Plagal' | 'Deceptive'
   * @param {string} tonic - 'C', 'D', etc.
   * @param {string} instrument - 'piano' | 'guitar' (already-loaded instrument is used)
   * @param {string} mode - 'major' | 'minor'
   * @param {number} chordDuration - seconds per chord
   * @returns {Promise<void>}
   */
  async playCadence(type = 'PAC', tonic = 'C', instrument = null, mode = 'major', chordDuration = 1.2) {
    if (!await this.readyWith(instrument)) return;
    const chordNames = getCadence(type, tonic, mode);
    let t = Tone.now();
    chordNames.forEach((name, i) => {
      const notes = resolveChordNotes(name);
      if (!notes) return;
      this.playChord(notes, chordDuration, 'strummed', t);
      t += chordDuration + 0.05;
    });
    const total = chordNames.length * (chordDuration + 0.05);
    return pause(total * 1000);
  }

  /** Awake and loaded with this instrument? False when stop() was called meanwhile: the student has left or moved on. */
  async readyWith(instrument) {
    const run = this.run;
    if (!this.initialized) await this.init();
    if (instrument && instrument !== this.instrument) await onThisPage(this.setInstrument(instrument));
    return run === this.run;
  }

  /**
   * Play a chord in a specific inversion.
   * @param {string} chordName - chord symbol from EXTENDED_CHORDS
   * @param {number} inversion - 0..3
   * @param {object} opts - { voicing, duration, instrument }
   */
  async playInversion(chordName, inversion = 0, { voicing = 'strummed', duration = 1.5, instrument = null } = {}) {
    if (!await this.readyWith(instrument)) return;
    const notes = getInversion(chordName, inversion);
    if (!notes) return;
    this.playChord(notes, duration, voicing);
  }

  /**
   * Play a progression with one voice emphasized (louder, distinct timbre).
   * @param {Array} progression - [{ chord, bass, soprano }, ...]
   * @param {string} voice - 'bass' | 'soprano'
   * @param {object} opts - { chordDuration, instrument }
   */
  async playWithEmphasis(progression, voice = 'bass', { chordDuration = 1.4, instrument = null } = {}) {
    if (!await this.readyWith(instrument)) return;
    if (!progression?.length) return;
    let t = Tone.now();
    progression.forEach(item => {
      const notes = resolveChordNotes(item.chord) || resolveChordNotes(item.notes);
      if (!notes) return;
      // Play full chord softly via piano sampler
      if (this.pianoSampler) {
        notes.forEach(n => this.pianoSampler.triggerAttackRelease(n, chordDuration, t, 0.35));
      }
      // Emphasize bass / soprano via main sampler (louder)
      const target = voice === 'bass' ? item.bass : item.soprano;
      if (target && this.sampler) {
        this.sampler.triggerAttackRelease(target, chordDuration, t, 0.95);
      }
      t += chordDuration + 0.05;
    });
    const total = progression.length * (chordDuration + 0.05);
    return pause(total * 1000);
  }

  /**
   * Play a chord with optional tensions stacked on top.
   * @param {string} rootChord - chord symbol (e.g. 'C7')
   * @param {string[]} tensions - ['9','b9','#11', ...]
   * @param {object} opts - { duration, voicing, instrument }
   */
  async playWithTensions(rootChord, tensions = [], { duration = 2.0, voicing = 'strummed', instrument = null } = {}) {
    if (!await this.readyWith(instrument)) return;
    const notes = getChordWithTensions(rootChord, tensions);
    if (!notes) return;
    this.playChord(notes, duration, voicing);
  }

  /**
   * Stop all sounds
   */
  stop() {
    this.run++;
    this.sampler?.silence();
    this.pianoSampler?.silence();
  }

  /**
   * Dispose of the audio player
   */
  dispose() {
    this.stop();
    if (this.sampler) {
      this.sampler.dispose();
      this.sampler = null;
    }
    if (this.pianoSampler) {
      this.pianoSampler.dispose();
      this.pianoSampler = null;
    }
    this.melodySampler = null;
    this.initialized = false;
    this.starting = null;
  }
}

export default new HarmonicAudioPlayer();
