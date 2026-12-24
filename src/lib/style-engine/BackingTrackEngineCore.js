/**
 * BackingTrackEngineCore.js — the playback engine, free of browser dependencies.
 *
 * All audio / clock access goes through an injected `io` object, so the very
 * same scheduling logic runs in the browser (BackingTrackEngine.js binds it to
 * SoundFontPlayer + BackingTrackClock) and offline in Node
 * (scripts/lib/offline-engine.mjs renders it to MIDI / WAV).
 *
 * Supported styles:
 *   - Yamaha-derived native JSON (parts + CTAB) → ChordEngine, as before
 *   - kind: 'band'       → BandSession, chart-aware instrument parts
 *   - kind: 'generative' → GenSession (src/lib/gen-engine/), bar by bar
 *   - kind: 'template'   → TemplateSession (src/lib/template-engine/), bar by bar:
 *     a whole recorded performance replayed over the user's chords
 *   - any of them with `counted` (a meter the style was not written in) → CountSession (src/lib/count-engine/)
 *
 * Original header follows.
 *
 * BackingTrackEngine.js — Main backing track engine facade (Stage 5)
 *
 * Connects all Stage 1-4 components into a single playback engine:
 *   SoundFontPlayer  ← audio output (FluidSynth WASM)
 *   BackingTrackClock ← Web Audio beat scheduler
 *   ChordEngine      ← Yamaha .sty pattern → adapted MIDI notes
 *   Humanizer        ← timing / velocity randomness
 *
 * Usage:
 *   import { BackingTrackEngine } from './BackingTrackEngine'
 *
 *   const engine = new BackingTrackEngine()
 *   await engine.init(onProgress)
 *
 *   engine.setStyle(parsedStyle)      // from StyleParser.parseSty()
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
 *   engine.onBeat        = ({ beat, bar, chord, loopBeat }) => ...
 *   engine.onChordChange = ({ from, to, bar, beat }) => ...
 *   engine.onBeforePass  = ({ pass }) => ...   before the first notes of another round are written:
 *                          the last moment for a new key or tempo (practice mode)
 */

import {
  generatePhrasesForChord,
  generatePhrasesForChordSequence,
  parseChordSymbol,
} from './ChordEngine.js'
import { humanizeNotes, DEFAULT_CONFIG } from './Humanizer.js'
import { arrangeForTempo } from './TempoArranger.js'
import {
  pickVariation, isFillOrBreak, getFillName,
  getTransitionFillName, getIntroName, getEndingName,
} from './VariationSelector.js'
import { BandSession } from '../band/session.js'
import { GenSession } from '../gen-engine/session.js'
import { TemplateSession } from '../template-engine/session.js'
import { CountSession } from '../count-engine/session.js'
import { clockRate } from '../meter.js'
import { hasTrackMix, GROUP_MIXER_CHANNEL, DRUM_CHANNEL as TPL_DRUMS } from '../template-engine/schema.js'

/** Styles composed bar by bar by a session object (not Yamaha parts). */
const isBarStyle = style => style?.kind === 'generative' || hasTrackMix(style)
import { resolveTransportBeat } from '../arpeggioLookahead.js'
import { joinPowerChords, STRUM_SECONDS } from './powerChords.js'
import { slideKeys } from './pedalSteel.js'

// ─── AccType → SoundFontPlayer MIDI channel ───────────────────────────────────
// AccType names come from ChordEngine (BASS, CHORD1, RHYTHM, …)
// MIDI channel numbers match SFP.CHANNELS constants
const ACCTYPE_TO_CHANNEL = {
  RHYTHM:    9,   // SFP.CHANNELS.DRUMS  — channel 10 in 1-indexed MIDI
  SUBRHYTHM: 9,   // merged to drums
  BASS:      1,   // SFP.CHANNELS.BASS
  CHORD1:    0,   // SFP.CHANNELS.PIANO
  CHORD2:    2,   // SFP.CHANNELS.GUITAR
  PAD:       3,   // SFP.CHANNELS.PAD
  PHRASE1:   4,   // SFP.CHANNELS.MELODY
  PHRASE2:   4,   // merged to same melody channel
}

const DRUM_CHANNEL = 9

// ─────────────────────────────────────────────────────────────────────────────

/** Same harmony (root + quality) — chord objects are per-item, so identity is not enough. */
function sameChord(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  return a.rootPitch === b.rootPitch && a.typeName === b.typeName
}

export class BackingTrackEngineCore {
  /**
   * @param {object} io  { init, isReady, resumeAudio, now, noteOn, noteOff,
   *                       allNotesOff, setGain, setChannelVolume, createClock, hasPowerChords?, hasPedalSteel? }
   */
  constructor(io) {
    this._io = io

    // State
    this._style          = null
    this._tempo          = 120  // performance BPM. The cached style keeps its native tempo.
    this._chordItems     = []    // [{ chord, startBeat, endBeat }, ...]
    this._totalProgBeats = 0
    this._partName       = 'Main_A'
    this._partSize       = 0
    this._beatsPerBar    = 4
    this._humanConfig    = DEFAULT_CONFIG

    // Part cycling — progression-aligned
    this._mainPartIdx             = 0     // index into available main parts
    this._progressionLoopsPerPart = 2     // switch main part every N full progression loops
    this._progressionLoopCount    = 0     // how many complete prog loops on current main part
    this._pendingPartAdvance      = false // true after a fill plays, triggers advance next window
    this._windowStartProgBeat     = 0    // progBeat at which the current window started
    this._prevLoopBeat            = -1   // previous loopBeat, for detecting progression wrap

    // Playback phase state machine: 'stopped' | 'intro' | 'main' | 'fill' | 'ending'
    this._playbackPhase  = 'stopped'
    this._pendingStop    = false  // user pressed stop, or all rounds were played: waiting for ending
    this._plannedPasses  = 0      // rounds of the chart before the ending (0 = until stopped)
    this._chartChanged   = false  // a new chart that the next bar has to take over
    this._run            = 0      // a stop cancels a play() that still waits for the audio to wake up
    this._skipIntro      = false  // skip style Intro part (when count-in is disabled)
    this._introOffsetBeats = 0   // progBeat at which the main section starts (after intro)

    // Mid-progression variation for long progressions (>8 bars)
    // Array of { startBeat, partName } segments, or null for short progressions
    this._midProgSegments = null

    // Runtime
    this._clock          = null
    // Latest beat the scheduler has published (may be slightly in the future)
    // and the beat that has actually started. The fretboard look-ahead reads these.
    this._beatAnchor     = null
    this._soundingAnchor = null
    this._noteTimers     = []
    this._releases       = new Set()  // note-offs still to come, see _rescaleReleases()
    this._partLoopCount  = 0
    this._lastChord      = null

    // Per-beat scheduling: notes are generated once per window,
    // then dispatched one beat at a time (fixes setTimeout jitter at seams).
    this._pendingNotes   = null  // { phrases, windowAudioTime, beatDuration }

    // Public callbacks
    this.onBeat        = null   // ({ beat, bar, chord, loopBeat }) → void
    this.onChordChange = null   // ({ from, to, bar, beat }) → void
    this.onPhaseChange = null   // ({ phase, partName }) → void
    this.onBeforePass    = null // ({ pass }) → void  before the first notes of round `pass` (1, 2, …) are written
    this.onSectionChange = null // ({ section, pass, timelineBar }) → void  (generative styles)

    // Generative styles (kind: 'generative') — see src/lib/gen-engine/
    this._gen         = null   // runtime: { session, started, metas, meta, baseTempo, scale, uiSection }
    this._genPlan     = null   // arrangement plan (JSON) or null → auto-suggested
    this._genSeed     = 1
    this._mixerGains  = {}     // mixer fader per channel (0..1), as last set by setChannelVolume
    this._progression = []     // raw [{ symbol, beats }] as given to setChordProgression
    this._noteTokens  = new Map()
    this._powerChannels = new Set()  // channels that play whole power chords, see powerChords.js
  }

  // ── Initialization ─────────────────────────────────────────────────────────

  /**
   * Load the synth + the instrument presets the style needs. Call before play().
   * Safe to call again with other presets — only missing ones are loaded.
   * @param {Function} onProgress (message: string, percent: number) => void
   * @param {Array<{bank?: number, program: number}>} [presets]  default: SFP.DEFAULT_PRESETS
   */
  async init(onProgress, presets) {
    await this._io.init(onProgress, { presets })
  }

  isReady() {
    return this._io.isReady()
  }

  // ── Configuration ──────────────────────────────────────────────────────────

  /** Channels whose instrument holds whole power chords on extra keys (powerChords.js). */
  setPowerChordChannels(channels = []) {
    this._powerChannels = new Set(channels)
  }

  /** The notes of one channel in one beat, on the special keys of its instrument: slides and whole power chords. */
  _playedNotes(channel, played, beatDuration) {
    const notes = this._io.hasPedalSteel?.(channel) === false ? played : slideKeys(played)
    if (!this._powerChannels.has(channel) || this._io.hasPowerChords?.() === false) return notes
    return joinPowerChords(notes, STRUM_SECONDS / beatDuration)
  }

  /**
   * Set the parsed Yamaha style (from StyleParser.parseSty()).
   * Reads tempo, time signature, and the active part size.
   * partSize is aligned to a multiple of beatsPerBar to prevent
   * window boundaries from drifting mid-bar.
   */
  setStyle(style) {
    this._tempo = style.tempo || 120
    if (hasTrackMix(this._style) && this._style !== style) this._resetTrackMix(this._style)
    if (isBarStyle(style)) {
      this._style = style
      if (hasTrackMix(style)) this._applyTrackMix()
      const [n] = (style.timeSignature || '4/4').split('/').map(Number)
      this._beatsPerBar = n
      this._partName = 'Gen'
      this._partSize = n
      if (this._clock) this._clock.setTempo(style.tempo || 120)
      return
    }
    this._style = style

    const [num] = (style.timeSignature || '4/4').split('/').map(Number)
    this._beatsPerBar = num

    // Reset part cycling to first available main part
    this._mainPartIdx = 0
    this._partName    = 'Main_A'
    const part = style.parts[this._partName]
    if (part) this._partSize = this._alignPartSize(part.sizeInBeats, num)

    if (this._clock) this._clock.setTempo(style.tempo || 120)
  }

  /**
   * Choose which style part to loop (e.g. 'Main_A', 'Main_B').
   * Safe to call while playing — takes effect on next part boundary.
   */
  setActivePart(partName) {
    this._partName = partName
    const part = this._style?.parts[partName]
    if (part) this._partSize = this._alignPartSize(part.sizeInBeats, this._beatsPerBar)
  }

  /**
   * Set the chord progression to loop over.
   * @param {Array} progression  [{ symbol: 'Dm7', beats: 4 }, ...]
   */
  setChordProgression(progression) {
    const now = this._progression
    if (now.length === progression.length && now.every((c, i) => c.symbol === progression[i].symbol && c.beats === progression[i].beats)) return
    let cursor = 0
    this._chordItems = progression.map(item => {
      const chord     = parseChordSymbol(item.symbol)
      const startBeat = cursor
      cursor += item.beats
      return { chord, startBeat, endBeat: cursor }
    })
    this._totalProgBeats = cursor
    this._progression = progression.map(item => ({ symbol: item.symbol, beats: item.beats }))
    this._chartChanged = Boolean(this._clock)
    this._gen?.session.setProgression(this._progression)
  }

  // ── Generative styles ──────────────────────────────────────────────────────

  /** True when the current style is played bar by bar by a session. */
  isGenerative() {
    return isBarStyle(this._style)
  }

  /** Arrangement plan (sections, transforms — see gen-engine/arranger.js). null → auto. */
  setArrangement(plan) {
    this._genPlan = plan ?? null
  }

  /** Seed for generative styles: same seed → same performance. */
  setSeed(seed) {
    this._genSeed = seed
  }

  /** How many times to play the chart before the ending (0 = until stopped). */
  setPlannedPasses(n) {
    this._plannedPasses = Number.isFinite(n) && n > 0 ? n : 0
    this._gen?.session.setPasses(this._plannedPasses)
  }

  /** Override humanization config (use PRESETS.jazz etc. from Humanizer.js). */
  setHumanizerConfig(config) {
    this._humanConfig = config
  }

  /** Override tempo (updates live if playing). */
  setTempo(bpm) {
    this._rescaleReleases(this._tempo / bpm)
    this._tempo = bpm
    if (this._gen) {
      this._gen.baseTempo = bpm
      this._gen.session.setTempo(bpm)
      if (this._clock) this._clock.setTempo(bpm * this._gen.scale)
      return
    }
    if (this._clock) this._clock.setTempo(bpm)
  }

  /**
   * Held notes are measured in beats. After a change of tempo their ends move with the beats still to come,
   * or a long note rings into the next chord (faster) or leaves a hole (slower).
   */
  _rescaleReleases(ratio) {
    if (!this._clock || !Number.isFinite(ratio) || ratio === 1) return
    const now = this._io.now()
    const from = Math.max(now, this._nextBeatAt ?? now)      // the beat under way keeps its length
    this._moveReleases(end => (end > from ? from + (end - from) * ratio : end))
  }

  /** Give the notes that still ring another end: move(end, start) → end, in audio time. */
  _moveReleases(move) {
    const now = this._io.now()
    for (const r of this._releases) {
      const at = move(r.at, r.start)
      if (at === r.at) continue
      r.at = at
      clearTimeout(r.timer)
      r.timer = setTimeout(r.end, Math.max(0, (at - now) * 1000))
      this._noteTimers.push(r.timer)
    }
  }

  /**
   * Called just before a beat gets its length and its notes. A new round of the chart starts here: practice mode may
   * give it another key or tempo, or it is one more than was asked for and the ending comes instead.
   */
  _beforeBeat(beat, bar, at) {
    if (beat === 0 && this._chartChanged) this._takeNewChart(at)       // edited by the student since the last bar
    const g = this._gen
    if (g) {
      const pass = beat === 0 && g.started ? g.session.nextPass() : null
      if (pass) this._startPass(pass, at)
      return
    }
    if (this._pendingStop || !this._chartPosition(beat, bar).newRound) return
    this._pass++
    if (this._plannedPasses && this._pass >= this._plannedPasses) this._pendingStop = true
    else this._startPass(this._pass, at)
  }

  /** The app may change key or tempo here. */
  _startPass(pass, at) {
    this.onBeforePass?.({ pass })
    if (!this._chartChanged) return
    this._takeNewChart(at)
    this._pendingNotes = null         // a round in another key starts its pattern again
  }

  /** From this bar on the new chords count: what still rings in the old ones ends, and the rest of the pattern is written again. */
  _takeNewChart(at) {
    this._chartChanged = false
    this._moveReleases((end, start) => (end > at ? Math.max(at, start + 0.03) : end))
    if (this._pendingNotes) this._pendingNotes.tempo = null
  }

  /** Where a beat falls in the chart, and whether a new round starts with it. */
  _chartPosition(beat, bar) {
    if (this._playbackPhase === 'intro') return { loopBeat: 0, newRound: false }   // the chart starts after the count-in
    const beats = bar * this._beatsPerBar + beat - this._introOffsetBeats
    const loopBeat = beats % this._totalProgBeats
    const playing = this._playbackPhase === 'main' || this._playbackPhase === 'fill'
    return { loopBeat, newRound: playing && beats > 0 && this._prevLoopBeat > loopBeat }
  }

  /** Set master output gain (0.0 – 10.0). */
  setGain(gain) {
    this._io.setGain(gain)
  }

  /**
   * Per-channel volume via MIDI CC#7.
   * @param {number} channel  output MIDI channel (0=Piano, 1=Bass, 2=Guitar, 3=Pad, 4=Melody, 9=Drums)
   * @param {number} gain     0..1
   */
  setChannelVolume(channel, gain) {
    this._mixerGains[channel] = gain
    if (hasTrackMix(this._style)) { this._applyTrackMix(); return }
    this._io.setChannelVolume(channel, gain)
  }

  // ── Multi-track styles: mix ───────────────────────────────────────────────────
  // Bands and templates use one channel per track (up to 15). The app's
  // mixer has six groups; each track follows the fader of its group, scaled
  // by the track's level, with independent pan, reverb and chorus.
  _applyTrackMix() {
    const st = this._style
    if (!hasTrackMix(st)) return
    for (const tr of st.tracks) {
      const fader = this._mixerGains[GROUP_MIXER_CHANNEL[tr.group] ?? 0] ?? 1
      this._io.setChannelVolume(tr.channel, fader * (tr.volume ?? 100) / 127)
      if (tr.channel !== TPL_DRUMS) {
        this._io.midiControl?.(tr.channel, 10, tr.pan ?? 64)
        this._io.midiControl?.(tr.channel, 91, tr.reverb ?? 40)
        this._io.midiControl?.(tr.channel, 93, tr.chorus ?? 0)
      }
    }
  }

  _resetTrackMix(old) {
    for (const tr of old.tracks ?? []) {
      this._io.midiControl?.(tr.channel, 10, 64)
      this._io.midiControl?.(tr.channel, 91, 40)
      this._io.midiControl?.(tr.channel, 93, 0)
      const g = this._mixerGains[tr.channel]
      if (g != null) this._io.setChannelVolume(tr.channel, g)
    }
  }

  /** Currently loaded style (for UI introspection — which AccTypes are active). */
  getStyle() {
    return this._style
  }

  /** Currently active StylePart name (e.g. 'Main_A', 'Fill_In_AA'). */
  getActivePartName() {
    return this._partName
  }

  /** Skip the style's Intro part on play() (when external count-in is used). */
  setSkipIntro(skip) {
    this._skipIntro = !!skip
  }

  // ── Transport ──────────────────────────────────────────────────────────────

  async play() {
    if (!this._style) {
      console.warn('BackingTrackEngine.play(): no style set')
      return
    }
    if (this._chordItems.length === 0) {
      console.warn('BackingTrackEngine.play(): no chord progression set')
      return
    }
    if (!this._io.isReady()) {
      console.warn('BackingTrackEngine.play(): SoundFont not loaded')
      return
    }

    // Ensure AudioContext is running (browsers require a user gesture first)
    const run = this._run
    await this._io.resumeAudio()
    if (run !== this._run) return       // stopped, or the student has left the page, meanwhile

    // A soft stop may still be waiting for its ending: two clocks must never feed one engine.
    if (this._clock) this._hardStop()
    this._resetForPlay()

    if (isBarStyle(this._style)) {
      this._playGenerative()
      return
    }

    // Create clock
    this._clock = this._io.createClock()
    this._clock.setTempo(this._tempo)
    this._clock.setTimeSignature(this._beatsPerBar)

    this._clock.onBeforeBeat = ({ beat, bar, audioTime }) => this._beforeBeat(beat, bar, audioTime)
    this._clock.onScheduleBeat = ({ beat, bar, audioTime, beatDuration }) => {
      this._onScheduleBeat(beat, bar, audioTime, beatDuration)
    }
    this._clock.onBeat = ({ beat, bar }) => {
      this._onBeat(beat, bar)
    }

    this._clock.start()
  }

  /**
   * Reset the playback state machine to the start (Intro if the style has one, else Main_A).
   * Shared by play() and the offline video renderer, which then drives _onScheduleBeat /
   * _onBeat itself, beat by beat, instead of the audio clock.
   * Generative styles only get the state reset; _playGenerative() does the rest.
   */
  _resetForPlay() {
    // Reset runtime state
    this._noteTimers              = []
    this._releases.clear()
    this._pass                    = 0
    this._chartChanged            = false
    this._noteTokens.clear()
    this._partLoopCount           = 0
    this._mainPartIdx             = 0
    this._pendingPartAdvance      = false
    this._windowStartProgBeat     = 0
    this._prevLoopBeat            = -1
    this._lastChord               = null
    this._pendingNotes            = null
    this._pendingStop             = false
    this._introOffsetBeats        = 0
    this._progressionLoopCount    = 0

    if (isBarStyle(this._style)) return

    // Decide starting part: Intro if available (and not skipped), else Main_A
    const introName = this._skipIntro ? null : getIntroName('Main_A', this._style.parts)
    if (introName) {
      this._partName = introName
      this._partSize = this._alignPartSize(
        this._style.parts[introName].sizeInBeats, this._beatsPerBar
      )
      this._playbackPhase = 'intro'
    } else {
      this._partName = 'Main_A'
      const part = this._style.parts['Main_A']
      if (part) this._partSize = this._alignPartSize(part.sizeInBeats, this._beatsPerBar)
      this._playbackPhase = 'main'
      this._computeMidProgSegments('Main_A')
    }

    this._emitPhaseChange()
  }

  /**
   * Stop playback.
   * @param {boolean} hard  If true, stop immediately. If false (default),
   *   wait for the current progression loop to end, play an Ending part
   *   (if available), then stop.
   */
  stop(hard = false) {
    if (hard || !this._clock) {
      this._hardStop()
      return
    }
    // Soft stop: flag it — the ending will play at the next progression boundary
    this._pendingStop = true
    this._gen?.session.requestEnd()
  }

  _hardStop() {
    this._run++
    this._clock?.stop()
    this._clock = null

    this._noteTimers.forEach(clearTimeout)
    this._noteTimers   = []
    this._releases.clear()
    this._pendingNotes = null
    this._playbackPhase = 'stopped'
    this._pendingStop   = false
    this._beatAnchor = null
    this._soundingAnchor = null
    this._gen           = null

    this._io.allNotesOff()

    this._lastChord = null
    this._emitPhaseChange()
  }

  /**
   * Where the transport is, in audio-clock beats, for the fretboard look-ahead.
   * `secondsPerBeat` follows the live tempo. Position stays on the beat that
   * is actually sounding when the scheduler has already published the next one.
   */
  getTransportPosition() {
    const tempo = this._clock?.tempo ?? this._tempo
    const secondsPerBeat = 60 / (tempo || 120)
    const playing = Boolean(this._clock?.isRunning)
    if (!playing || !this._beatAnchor) {
      return { playing: false, phase: this._playbackPhase, inProgression: false, loopBeat: 0, secondsPerBeat }
    }
    const now = this._io.now()
    if (now >= this._beatAnchor.audioTime) this._soundingAnchor = this._beatAnchor
    const resolved = resolveTransportBeat({ scheduled: this._beatAnchor, sounding: this._soundingAnchor, now })
    return {
      playing: true,
      phase: resolved?.phase ?? this._playbackPhase,
      inProgression: Boolean(resolved?.inProgression),
      loopBeat: resolved?.loopBeat ?? 0,
      secondsPerBeat,
    }
  }

  get isPlaying() {
    return this._clock?.isRunning ?? false
  }

  // ── Internal — beat dispatch ───────────────────────────────────────────────

  _onScheduleBeat(beat, bar, audioTime, beatDuration) {
    if (!this._style || this._partSize === 0 || this._totalProgBeats === 0) return
    if (this._playbackPhase === 'stopped') return

    const progBeat = bar * this._beatsPerBar + beat
    this._nextBeatAt = audioTime + beatDuration

    const { loopBeat, newRound } = this._chartPosition(beat, bar)
    this._prevLoopBeat = loopBeat

    // partBeat: beats elapsed since the current window started.
    const partBeat = progBeat - this._windowStartProgBeat

    // ── Handle phase transitions at progression boundaries ──────────
    if (newRound) {
      this._progressionLoopCount++

      // Soft stop requested, or all rounds played → play ending
      if (this._pendingStop) {
        this._pendingPartAdvance = false
        this._startEnding()
        // Fall through to generate the ending window below
      }
      // A fill played in the last bar(s) of the loop → the next Main part starts on the downbeat
      else if (this._playbackPhase === 'fill' && this._pendingPartAdvance) {
        this._pendingPartAdvance = false
        this._doAdvanceMainPart()
        this._progressionLoopCount = 0
        this._pendingNotes = null
      }
      // Time to advance to next Main part (no fill fitted before the boundary)
      else if (this._progressionLoopCount >= this._progressionLoopsPerPart) {
        this._advanceMainPart()
        // If a fill was inserted, _playbackPhase is now 'fill'
        // and _pendingNotes will be regenerated below
      }
    }

    // ── Fill in the last bar(s) of the loop, before a part change ───
    // (an arranger plays the fill leading INTO the next section, not on its downbeat)
    if (!newRound && this._playbackPhase === 'main' && !this._pendingStop &&
        this._progressionLoopCount === this._progressionLoopsPerPart - 1) {
      const fillName = this._nextFillName()
      const fillSize = fillName
        ? this._alignPartSize(this._style.parts[fillName].sizeInBeats, this._beatsPerBar)
        : 0
      if (fillSize > 0 && fillSize < this._totalProgBeats &&
          loopBeat === this._totalProgBeats - fillSize) {
        this._partName = fillName
        this._partSize = fillSize
        this._playbackPhase = 'fill'
        this._pendingPartAdvance = true
        this._pendingNotes = null
        this._emitPhaseChange()
      }
    }

    // ── Start a new window when the current one is complete ─────────
    if (this._pendingNotes === null || partBeat >= this._partSize) {

      // Intro just finished → transition to Main
      if (this._playbackPhase === 'intro' && this._pendingNotes !== null) {
        this._introOffsetBeats = progBeat  // offset so main starts at loopBeat 0
        this._partName = 'Main_A'
        const part = this._style.parts['Main_A']
        if (part) this._partSize = this._alignPartSize(part.sizeInBeats, this._beatsPerBar)
        this._playbackPhase = 'main'
        this._progressionLoopCount = 0
        this._computeMidProgSegments('Main_A')
        this._emitPhaseChange()
      }

      // Fill just finished → do the actual main-part advance
      // (only once the fill window has actually played — _pendingNotes is null right after
      //  the fill was chosen, and the fill must not be skipped)
      if (this._pendingPartAdvance && this._playbackPhase === 'fill' && this._pendingNotes !== null) {
        this._pendingPartAdvance = false
        this._doAdvanceMainPart()
      }

      // Ending just finished → hard stop
      if (this._playbackPhase === 'ending' && this._pendingNotes !== null) {
        this._hardStop()
        return
      }

      // Mid-progression variation: check if we need to switch part for this segment
      if (this._playbackPhase === 'main' && this._midProgSegments) {
        const segPart = this._getSegmentPartForBeat(loopBeat)
        if (segPart && segPart !== this._partName) {
          this._partName = segPart
          const part = this._style.parts[segPart]
          if (part) this._partSize = this._alignPartSize(part.sizeInBeats, this._beatsPerBar)
        }
      }

      this._windowStartProgBeat = progBeat
      this._pendingNotes = this._generateWindow(loopBeat, this._partLoopCount)
      this._partLoopCount++
    } else if (this._pendingNotes.tempo !== this._tempo) {
      // Revoice the same part from its original harmony, without restarting a
      // variation, advancing a fill or replaying the already scheduled beats.
      const { startBeat, loopIdx } = this._pendingNotes
      this._pendingNotes = this._generateWindow(startBeat, loopIdx)
    }

    // Schedule only the notes whose onset falls within this beat.
    if (this._pendingNotes) {
      this._scheduleBeatNotes(progBeat - this._windowStartProgBeat, audioTime, beatDuration)
    }

    // Anchor after phase changes so the beat that leaves the count-in is already
    // loop position 0. Intro beats stay at -1 and do not blink the next chord.
    if (this._playbackPhase === 'stopped' || this._totalProgBeats <= 0) return
    const inTune = this._playbackPhase !== 'intro'
    const effective = progBeat - this._introOffsetBeats
    const anchorLoop = inTune
      ? ((effective % this._totalProgBeats) + this._totalProgBeats) % this._totalProgBeats
      : -1
    this._beatAnchor = { audioTime, beatDuration, phase: this._playbackPhase, loopBeat: anchorLoop }
  }

  _onBeat(beat, bar) {
    if (this._totalProgBeats === 0) return

    // During intro, signal the hook with loopBeat = -1 (no progression data)
    if (this._playbackPhase === 'intro') {
      this.onBeat?.({ beat, bar, chord: null, loopBeat: -1 })
      return
    }

    const progBeat = bar * this._beatsPerBar + beat
    const effectiveBeat = progBeat - this._introOffsetBeats
    const loopBeat = effectiveBeat % this._totalProgBeats
    const chord    = this._getChordAtBeat(loopBeat)

    // Detect chord change
    if (!sameChord(chord, this._lastChord)) {
      if (this._lastChord !== null) {
        this.onChordChange?.({ from: this._lastChord, to: chord, bar, beat })
      }
      this._lastChord = chord
    }

    this.onBeat?.({ beat, bar, chord, loopBeat })
  }

  // ── Internal — part cycling ────────────────────────────────────────────────

  /** Return ordered list of Main parts actually present in the current style. */
  _getAvailableMainParts() {
    if (!this._style) return ['Main_A']
    return ['Main_A', 'Main_B', 'Main_C', 'Main_D']
      .filter(p => (this._style.parts[p]?.sizeInBeats ?? 0) > 0)
  }

  /**
   * Advance to the next available main part (A→B→C→A…).
   * Inserts a transition fill before the advance if available.
   * Uses cross-fills (Fill_In_AB) when transitioning between different parts.
   */
  _advanceMainPart() {
    const parts = this._getAvailableMainParts()
    if (parts.length <= 1) {
      // Single main part — still insert a fill for variety, then restart
      const fillName = getFillName(this._partName)
      if (fillName && this._style.parts[fillName]?.sizeInBeats > 0) {
        this._partName = fillName
        this._partSize = this._alignPartSize(
          this._style.parts[fillName].sizeInBeats, this._beatsPerBar
        )
        this._playbackPhase = 'fill'
        this._pendingPartAdvance = true
        this._pendingNotes = null  // force new window
        this._emitPhaseChange()
      }
      this._progressionLoopCount = 0
      return
    }

    const nextIdx  = (this._mainPartIdx + 1) % parts.length
    const nextPart = parts[nextIdx]

    // Try to insert a transition fill
    const fillName = getTransitionFillName(this._partName, nextPart, this._style.parts)
    if (fillName) {
      this._partName = fillName
      this._partSize = this._alignPartSize(
        this._style.parts[fillName].sizeInBeats, this._beatsPerBar
      )
      this._playbackPhase = 'fill'
      this._pendingPartAdvance = true
      this._pendingNotes = null
      this._emitPhaseChange()
    } else {
      // No fill available — advance directly
      this._doAdvanceMainPart(parts)
    }

    this._progressionLoopCount = 0
  }

  /** The fill that leads from the current Main part into the next one (or null). */
  _nextFillName() {
    const parts = this._getAvailableMainParts()
    if (parts.length <= 1) {
      const name = getFillName(this._partName)
      return name && this._style.parts[name]?.sizeInBeats > 0 ? name : null
    }
    const nextPart = parts[(this._mainPartIdx + 1) % parts.length]
    return getTransitionFillName(this._partName, nextPart, this._style.parts)
  }

  _doAdvanceMainPart(parts) {
    parts = parts || this._getAvailableMainParts()
    this._mainPartIdx = (this._mainPartIdx + 1) % parts.length
    const newPart = parts[this._mainPartIdx]
    this.setActivePart(newPart)
    this._playbackPhase = 'main'
    this._computeMidProgSegments(newPart)
    this._emitPhaseChange()
  }

  /**
   * Switch to Ending part for soft stop.
   */
  _startEnding() {
    // Find the current main part (might be on a fill or mid-prog segment)
    const currentMain = this._getAvailableMainParts()[this._mainPartIdx] || 'Main_A'
    const endingName = getEndingName(currentMain, this._style.parts)

    if (endingName) {
      this._partName = endingName
      this._partSize = this._alignPartSize(
        this._style.parts[endingName].sizeInBeats, this._beatsPerBar
      )
      this._playbackPhase = 'ending'
      this._pendingNotes = null
      this._emitPhaseChange()
    } else {
      // No ending available — hard stop
      this._hardStop()
    }
  }

  // ── Internal — mid-progression variation ──────────────────────────────────

  /**
   * Compute segments for mid-progression variation.
   * For progressions > 8 bars: split into 8-bar segments, cycling Main parts.
   * For short progressions: no splitting (null).
   *
   * @param {string} startingPart  The main part that starts this progression loop
   */
  _computeMidProgSegments(startingPart) {
    const totalBars = this._totalProgBeats / this._beatsPerBar
    if (totalBars <= 8) {
      this._midProgSegments = null
      return
    }

    const parts = this._getAvailableMainParts()
    const startIdx = parts.indexOf(startingPart)
    const segmentBars = 8
    const segments = []

    for (let bar = 0; bar < totalBars; bar += segmentBars) {
      const segIdx = Math.floor(bar / segmentBars)
      const partIdx = (startIdx + segIdx) % parts.length
      segments.push({
        startBeat: bar * this._beatsPerBar,
        endBeat: Math.min((bar + segmentBars) * this._beatsPerBar, this._totalProgBeats),
        partName: parts[partIdx],
      })
    }

    this._midProgSegments = segments
  }

  /**
   * Return the Main part name for a given loopBeat based on mid-prog segments.
   */
  _getSegmentPartForBeat(loopBeat) {
    if (!this._midProgSegments) return null
    for (const seg of this._midProgSegments) {
      if (loopBeat >= seg.startBeat && loopBeat < seg.endBeat) {
        return seg.partName
      }
    }
    return this._midProgSegments[0]?.partName ?? null
  }

  /** Emit phase change callback. */
  _emitPhaseChange() {
    this.onPhaseChange?.({ phase: this._playbackPhase, partName: this._partName })
  }

  // ── Internal — window generation (ChordEngine + Humanizer) ────────────────

  /**
   * Generate and humanize all notes for one part-window.
   * Positions stay in beats until each beat is dispatched by the clock.
   */
  _generateWindow(loopBeat, loopIdx) {
    const part = this._style?.parts[this._partName]
    if (!part) return null

    const chordsInWindow = this._getChordsInWindow(loopBeat, this._partSize)
    if (chordsInWindow.length === 0) return null

    const tempo = this._tempo
    const style = arrangeForTempo(this._style, this._partName, tempo)
    let phrases

    if (chordsInWindow.length === 1) {
      phrases = generatePhrasesForChord(
        style, this._partName, chordsInWindow[0], loopIdx
      )
    } else {
      phrases = generatePhrasesForChordSequence(
        style, this._partName, chordsInWindow, loopIdx
      )
    }

    // Apply humanizer
    const partSize  = this._partSize
    // Limit the spread between individual strings at slow practice tempos.
    // A fixed fraction of a 3-second beat would turn a chop into an arpeggio.
    const timingScale = Math.min(1, tempo / this._style.tempo)
    const humanConf = style !== this._style && timingScale < 1
      ? {
          ...this._humanConfig,
          timingRandomness: this._humanConfig.timingRandomness * timingScale,
          timingBias: this._humanConfig.timingBias * timingScale,
        }
      : this._humanConfig
    const drumsConf = { ...humanConf, timingRandomness: 0 }

    const humanized = {}
    for (const [accType, notes] of Object.entries(phrases)) {
      const conf = (accType === 'RHYTHM' || accType === 'SUBRHYTHM')
        ? drumsConf
        : humanConf
      humanized[accType] = humanizeNotes(notes, conf, tempo, partSize)
      // A slightly early strum still belongs to its written beat. Rebuilding
      // on a tempo change must never dispatch it twice or skip its attack.
      humanized[accType].forEach((note, i) => { note.beat = Math.floor(notes[i].position) })
    }

    return { phrases: humanized, tempo, startBeat: loopBeat, loopIdx }
  }

  // ── Internal — per-beat note scheduling ───────────────────────────────────

  /**
   * Schedule noteOn/noteOff for notes whose onset is in [partBeat, partBeat+1).
   * Anchor each beat to the clock so live tempo changes cannot accumulate drift.
   */
  _scheduleBeatNotes(partBeat, audioTime, beatDuration) {
    const now = this._io.now()

    for (const n of this._notesForBeat(partBeat, audioTime, beatDuration)) {
      this._emitNote(n.channel, n.note, n.onAt, n.onAt + n.note.duration * beatDuration, now, true)
    }

    // Prevent unbounded timer array growth
    if (this._noteTimers.length > 2000) {
      this._noteTimers = this._noteTimers.slice(-1000)
    }
  }

  /**
   * Notes of the pending window whose onset falls in [partBeat, partBeat + 1), with absolute
   * times on the current beat's clock (audio-context seconds live, timeline seconds offline).
   * offAt is null for drums (GM percussion is self-decaying). `note` is the source note.
   */
  _notesForBeat(partBeat, audioTime, beatDuration) {
    const { phrases } = this._pendingNotes
    const out = []
    for (const [accType, notes] of Object.entries(phrases)) {
      const channel = ACCTYPE_TO_CHANNEL[accType]
      if (channel === undefined) continue
      for (const n of this._playedNotes(channel, notes.filter(n => n.beat === partBeat), beatDuration)) {
        const onAt = audioTime + (n.position - partBeat) * beatDuration
        out.push({
          channel, pitch: n.pitch, velocity: n.velocity, onAt,
          offAt: channel === DRUM_CHANNEL ? null : onAt + n.duration * beatDuration,
          note: n,
        })
      }
    }
    return out
  }

  // ── Internal — partSize alignment ─────────────────────────────────────────

  /**
   * Round partSize to the nearest multiple of beatsPerBar.
   * Prevents window boundaries from landing mid-bar (which would feel like
   * an extra or missing beat at every loop seam).
   */
  _alignPartSize(rawSize, beatsPerBar) {
    if (!rawSize || !beatsPerBar) return beatsPerBar || 4
    const aligned = Math.round(rawSize / beatsPerBar) * beatsPerBar
    return aligned > 0 ? aligned : beatsPerBar
  }

  // ── Internal — chord lookup ────────────────────────────────────────────────

  /**
   * Return the chord object active at loopBeat (0..totalProgBeats-1).
   */
  _getChordAtBeat(loopBeat) {
    for (const item of this._chordItems) {
      if (loopBeat >= item.startBeat && loopBeat < item.endBeat) {
        return item.chord
      }
    }
    return this._chordItems[0]?.chord ?? { rootPitch: 0, typeName: 'Maj' }
  }

  /**
   * Build a chord-sequence array for a style-part window starting at
   * loopBeat, covering windowSize beats.  Handles progression wrapping.
   *
   * Returns: [{ rootPitch, typeName, startBeat }, ...]
   *   startBeat = beats from the start of the window (0-indexed)
   */
  _getChordsInWindow(loopBeat, windowSize) {
    const total  = this._totalProgBeats
    const result = []
    let lastChord = null

    for (let b = 0; b < windowSize; b++) {
      const lb    = (loopBeat + b) % total
      const chord = this._getChordAtBeat(lb)

      if (chord !== lastChord) {
        result.push({ rootPitch: chord.rootPitch, typeName: chord.typeName, startBeat: b })
        lastChord = chord
      }
    }

    return result
  }

  // ── Note dispatch (shared by both style kinds) ─────────────────────────────

  /**
   * Hand one note to the synth at its audio time. Offline renderers override
   * this to record the event instead of using timers.
   * @param {boolean} [guard] A pending noteOff must not cut
   *   a newer attack of the same pitch (long ties, anticipations).
   */
  _emitNote(channel, note, noteOnAt, noteOffAt, now, guard = false) {
    const onDelay  = Math.max(0, (noteOnAt  - now) * 1000)
    const offDelay = Math.max(0, (noteOffAt - now) * 1000)
    const key   = channel * 128 + note.pitch
    let token
    const onId = setTimeout(() => {
      // Claim the pitch on attack, not during lookahead (which would sustain
      // a short chord through the rest before its next strum).
      if (guard && channel !== DRUM_CHANNEL) {
        token = (this._noteTokens.get(key) ?? 0) + 1
        this._noteTokens.set(key, token)
      }
      this._io.noteOn(channel, note.pitch, note.velocity)
    }, onDelay)
    this._noteTimers.push(onId)

    // Drums don't need noteOff (GM percussion is self-decaying)
    if (channel !== DRUM_CHANNEL) {
      const release = {
        start: noteOnAt,
        at: noteOffAt,
        end: () => {
          this._releases.delete(release)
          if (guard && this._noteTokens.get(key) !== token) return
          this._io.noteOff(channel, note.pitch)
        },
      }
      release.timer = setTimeout(release.end, offDelay)
      this._releases.add(release)
      this._noteTimers.push(release.timer)
    }
  }

  // ── Generative styles — playback ───────────────────────────────────────────

  _playGenerative() {
    const tempo = this._tempo
    const rate = this._style.counted ? clockRate(this._style.counted) : 1      // the clock of 7/8 ticks eighths, the tempo is in quarters
    if (hasTrackMix(this._style)) this._applyTrackMix()
    const Session = this._style.counted ? CountSession : { band: BandSession, template: TemplateSession, generative: GenSession }[this._style.kind]
    const session = new Session({
      style:       this._style,
      progression: this._progression,
      beatsPerBar: this._beatsPerBar,
      plan:        this._genPlan,
      seed:        this._genSeed,
      passes:      this._plannedPasses,
      tempo,
    })
    this._gen = {
      session, started: false,
      metas: new Map(), meta: null,
      baseTempo: tempo, rate, scale: rate, uiSection: null,
    }
    this._noteTokens.clear()
    this._partName = 'Count-in'
    this._partSize = this._beatsPerBar
    this._playbackPhase = this._skipIntro ? 'main' : 'intro'
    this._emitPhaseChange()

    this._clock = this._io.createClock()
    this._clock.setTempo(tempo * rate)
    this._clock.setTimeSignature(this._beatsPerBar)
    this._clock.onBeforeBeat = ({ beat, bar, audioTime }) => this._beforeBeat(beat, bar, audioTime)
    this._clock.onScheduleBeat = ({ beat, bar, audioTime, beatDuration }) => {
      this._onScheduleBeatGen(beat, bar, audioTime, beatDuration)
    }
    this._clock.onBeat = ({ beat, bar }) => {
      this._onBeatGen(beat, bar)
    }
    this._clock.start()
  }

  /** The session of the running generative performance (null when stopped / Yamaha style). */
  getGenerativeSession() {
    return this._gen?.session ?? null
  }

  _onScheduleBeatGen(beat, bar, audioTime, beatDuration) {
    const g = this._gen
    if (!g || this._playbackPhase === 'stopped') return

    this._nextBeatAt = audioTime + beatDuration
    if (beat === 0) {
      const res = (!g.started && !this._skipIntro) ? g.session.countIn() : g.session.nextBar()
      g.started = true
      if (!res) { this._hardStop(); return }

      const meta = res.meta
      g.meta = meta
      g.metas.set(bar, meta)
      if (g.metas.size > 8) g.metas.delete(g.metas.keys().next().value)

      this._pendingNotes = { phrases: res.notes, windowAudioTime: audioTime, beatDuration, generative: true }
      this._windowStartProgBeat = bar * this._beatsPerBar
      this._partLoopCount++

      const partName = meta.section ? (meta.section.label ?? meta.section.type) : 'Count-in'
      if (meta.phase !== this._playbackPhase || partName !== this._partName) {
        this._playbackPhase = meta.phase
        this._partName = partName
        this._emitPhaseChange()
      }
    }

    // Transport anchor for the live neck, same contract as _onScheduleBeat: a position on the
    // chart (the form may repeat or reorder its bars), -1 while no chart bar is sounding.
    if (g.meta) {
      const onChart = g.meta.phase !== 'intro' && g.meta.section?.type !== 'ending'
      this._beatAnchor = {
        audioTime, beatDuration, phase: this._playbackPhase,
        loopBeat: onChart ? g.meta.srcBar * this._beatsPerBar + beat : -1,
      }
    }

    if (!this._pendingNotes) return
    this._scheduleBeatNotesGen(beat, audioTime, beatDuration)

    // Ritardando: the clock reads its tempo when it schedules the NEXT beat.
    const scale = (g.meta?.tempoScale?.[Math.min(beat + 1, this._beatsPerBar - 1)] ?? 1) * g.rate
    if (scale !== g.scale) {
      g.scale = scale
      this._clock?.setTempo(g.baseTempo * scale)
    }
  }

  /**
   * Schedule the notes of one beat of a generated bar. Each beat is timed from
   * its own audio time (so tempo changes inside the bar are followed exactly).
   */
  _scheduleBeatNotesGen(beat, audioTime, beatDuration) {
    const { phrases } = this._pendingNotes
    const now = this._io.now()
    const lastBeat = beat === this._beatsPerBar - 1

    for (const [accType, notes] of Object.entries(phrases)) {
      // generative sessions key notes by accType, template sessions by channel ("ch3")
      const channel = ACCTYPE_TO_CHANNEL[accType] ?? (accType.startsWith('ch') ? Number(accType.slice(2)) : undefined)
      if (channel === undefined) continue
      const due = notes.filter(n => n.position >= beat && (lastBeat || n.position < beat + 1))
      for (const note of this._playedNotes(channel, due, beatDuration)) {
        const noteOnAt  = audioTime + (note.position - beat) * beatDuration
        const noteOffAt = noteOnAt + note.duration * beatDuration
        this._emitNote(channel, note, noteOnAt, noteOffAt, now, true)
      }
    }

    if (this._noteTimers.length > 2000) {
      this._noteTimers = this._noteTimers.slice(-1000)
    }
  }

  _onBeatGen(beat, bar) {
    const g = this._gen
    if (!g) return
    const meta = g.metas.get(bar)
    if (!meta) return

    if (meta.phase === 'intro') {
      this.onBeat?.({ beat, bar, chord: null, loopBeat: -1 })
      return
    }

    const ending   = meta.section?.type === 'ending'
    const loopBeat = ending ? -1 : meta.srcBar * this._beatsPerBar + beat
    const chord    = ending ? null : this._getChordAtBeat(loopBeat)

    if (!ending && !sameChord(chord, this._lastChord)) {
      if (this._lastChord !== null) {
        this.onChordChange?.({ from: this._lastChord, to: chord, bar, beat })
      }
      this._lastChord = chord
    }

    const sectionKey = meta.section ? `${meta.pass}:${meta.section.index}` : null
    if (beat === 0 && sectionKey !== g.uiSection) {
      g.uiSection = sectionKey
      this.onSectionChange?.({ section: meta.section, pass: meta.pass, timelineBar: meta.t })
    }

    this.onBeat?.({
      beat, bar, chord, loopBeat,
      generative: true, ending,
      section: meta.section, pass: meta.pass, timelineBar: meta.t,
    })
  }
}
