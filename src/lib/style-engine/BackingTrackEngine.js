/**
 * BackingTrackEngine.js — the backing-track engine, bound to the browser.
 *
 * All the logic lives in BackingTrackEngineCore.js (state machine, window
 * generation, note scheduling, generative styles). This file only supplies the
 * browser I/O: SoundFontPlayer (FluidSynth WASM) for sound and
 * BackingTrackClock (Web Audio look-ahead scheduler) for time.
 *
 * Usage (unchanged):
 *   import { BackingTrackEngine } from './BackingTrackEngine'
 *
 *   const engine = new BackingTrackEngine()
 *   await engine.init(onProgress)
 *
 *   engine.setStyle(style)            // native JSON from StyleLoader (Yamaha-derived or generative)
 *   engine.setChordProgression([
 *     { symbol: 'Dm7', beats: 4 },
 *     { symbol: 'G7',  beats: 4 },
 *     { symbol: 'Cmaj7', beats: 8 },
 *   ])
 *
 *   engine.play()
 *   engine.stop()
 *
 * Callbacks:
 *   engine.onBeat          = ({ beat, bar, chord, loopBeat }) => ...
 *   engine.onChordChange   = ({ from, to, bar, beat }) => ...
 *   engine.onPhaseChange   = ({ phase, partName }) => ...
 *   engine.onSectionChange = ({ section, pass, timelineBar }) => ...   (generative styles)
 */

import * as SFP from '../soundfont/SoundFontPlayer.js'
import { BackingTrackClock } from './BackingTrackClock.js'
import { BackingTrackEngineCore } from './BackingTrackEngineCore.js'
import { PEDAL_STEEL } from './pedalSteel.js'

const browserIO = {
  init:             (onProgress, opts) => SFP.init(onProgress, opts),
  isReady:          () => SFP.isReady(),
  resumeAudio:      () => SFP.resumeAudio(),
  now:              () => SFP.getAudioContext().currentTime,
  noteOn:           (channel, pitch, velocity) => SFP.noteOn(channel, pitch, velocity),
  noteOff:          (channel, pitch) => SFP.noteOff(channel, pitch),
  allNotesOff:      () => SFP.allNotesOff(),
  setGain:          gain => SFP.setGain(gain),
  setChannelVolume: (channel, gain) => SFP.setChannelVolume(channel, gain),
  midiControl:      (channel, cc, value) => SFP.midiControl(channel, cc, value),
  createClock:      () => new BackingTrackClock(SFP.getAudioContext()),
  hasPowerChords:   () => !!SFP.getCurrentLibrary()?.powerChords,     // asked per note: the A/B lab swaps libraries mid-song
  hasPedalSteel:   channel => !!SFP.getCurrentLibrary()?.pedalSteel && SFP.channelProgram(channel) === PEDAL_STEEL,
}

export class BackingTrackEngine extends BackingTrackEngineCore {
  constructor() {
    super(browserIO)
  }
}
