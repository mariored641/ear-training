/**
 * Build a native style JSON object the backing-track engine can play.
 * Notes are written in C. Bass uses MELODY + bassOn so each pitch maps to a
 * chord tone. Keys and guitar use CHORD so a C-major voicing follows the chart.
 * Drums and percussion bypass transposition.
 */

const DRUMS = 9
const PERC = 8
const BASS = 10
const KEYS = 11
const GUITAR = 12
const PAD = 13

function ctab({ src, name, accType, ntr, ntt, bassOn, low, high, sourceChordType }) {
  return {
    srcChannel: src,
    name,
    accType,
    editable: false,
    mutedNotes: [],
    mutedChords: [],
    autoStart: false,
    sourceChordNote: 0,
    sourceChordType,
    ctb2Low: null,
    ctb2Main: {
      ntr,
      ntt,
      bassOn,
      chordRootUpperLimit: 7,
      noteLowLimit: low,
      noteHighLimit: high,
      rtr: accType === 'BASS' ? 'PITCH_SHIFT_TO_ROOT' : 'PITCH_SHIFT',
    },
    ctb2High: null,
  }
}

function clipNotes(notes, size) {
  const out = []
  for (const note of notes || []) {
    const position = Math.round(note.position * 1000) / 1000
    if (position < 0 || position >= size - 0.001) continue
    const room = Math.round((size - position) * 1000) / 1000
    const duration = Math.max(0.02, Math.min(note.duration ?? 0.08, room))
    out.push({
      pitch: note.pitch,
      velocity: Math.max(1, Math.min(127, Math.round(note.velocity))),
      position,
      duration: Math.round(duration * 1000) / 1000,
    })
  }
  return out
}

function channel(ctabObj, notes, size) {
  return { ctab: ctabObj, notes: clipNotes(notes, size) }
}

/**
 * @param {object} spec
 * @param {string} spec.name
 * @param {number} spec.tempo
 * @param {string} spec.timeSignature
 * @param {string} spec.division
 * @param {string} spec.sourceChordType  Yamaha type the comping notes were written for
 * @param {Record<string, { size: number, drums?: object[], perc?: object[], bass?: object[], keys?: object[], guitar?: object[], pad?: object[] }>} spec.parts
 */
export function buildStyle(spec) {
  const source = spec.sourceChordType || 'Maj'
  const parts = {}
  for (const [name, part] of Object.entries(spec.parts)) {
    const size = part.size
    const channels = {}
    const drums = clipNotes(part.drums, size)
    const perc = clipNotes(part.perc, size)
    const bass = clipNotes(part.bass, size)
    const keys = clipNotes(part.keys, size)
    const guitar = clipNotes(part.guitar, size)
    const pad = clipNotes(part.pad, size)
    if (drums.length) {
      channels[String(DRUMS)] = channel(
        ctab({ src: DRUMS, name: 'Drums', accType: 'RHYTHM', ntr: 'ROOT_FIXED', ntt: 'BYPASS', bassOn: false, low: 0, high: 127, sourceChordType: source }),
        drums, size,
      )
    }
    if (perc.length) {
      channels[String(PERC)] = channel(
        ctab({ src: PERC, name: 'Percussion', accType: 'SUBRHYTHM', ntr: 'ROOT_FIXED', ntt: 'BYPASS', bassOn: false, low: 0, high: 127, sourceChordType: source }),
        perc, size,
      )
    }
    if (bass.length) {
      channels[String(BASS)] = channel(
        ctab({ src: BASS, name: 'Bass', accType: 'BASS', ntr: 'ROOT_TRANSPOSITION', ntt: 'MELODY', bassOn: true, low: 28, high: 60, sourceChordType: source }),
        bass, size,
      )
    }
    if (keys.length) {
      channels[String(KEYS)] = channel(
        ctab({ src: KEYS, name: 'Keys', accType: 'CHORD1', ntr: 'ROOT_FIXED', ntt: 'CHORD', bassOn: false, low: 52, high: 84, sourceChordType: source }),
        keys, size,
      )
    }
    if (guitar.length) {
      channels[String(GUITAR)] = channel(
        ctab({ src: GUITAR, name: 'Guitar', accType: 'CHORD2', ntr: 'ROOT_FIXED', ntt: 'CHORD', bassOn: false, low: 48, high: 84, sourceChordType: source }),
        guitar, size,
      )
    }
    if (pad.length) {
      channels[String(PAD)] = channel(
        ctab({ src: PAD, name: 'Pad', accType: 'PAD', ntr: 'ROOT_FIXED', ntt: 'CHORD', bassOn: false, low: 48, high: 76, sourceChordType: source }),
        pad, size,
      )
    }
    parts[name] = { type: name, sizeInBeats: size, channels }
  }
  return {
    name: spec.name,
    tempo: spec.tempo,
    timeSignature: spec.timeSignature,
    ticksPerQuarter: 1920,
    sffType: 'SFF1',
    division: spec.division,
    parts,
  }
}

/** Shift note positions by `origin` beats. Positions in `notes` are bar-local. */
export function at(origin, notes) {
  return (notes || []).map(note => ({ ...note, position: note.position + origin }))
}

export function collect(bpb, bars, barFn) {
  const drums = []
  const perc = []
  const bass = []
  const keys = []
  const guitar = []
  const pad = []
  for (let bar = 0; bar < bars; bar++) {
    const piece = barFn(bar) || {}
    const origin = bar * bpb
    drums.push(...at(origin, piece.drums))
    perc.push(...at(origin, piece.perc))
    bass.push(...at(origin, piece.bass))
    keys.push(...at(origin, piece.keys))
    guitar.push(...at(origin, piece.guitar))
    pad.push(...at(origin, piece.pad))
  }
  return { drums, perc, bass, keys, guitar, pad }
}
