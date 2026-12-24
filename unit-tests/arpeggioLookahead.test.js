import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  ARPEGGIO_GOLD,
  ARPEGGIO_RING,
  ARPEGGIO_RING_PAINT,
  ARPEGGIO_PREVIEW,
  ARPEGGIO_PREVIEW_ALPHA,
  ARPEGGIO_PREVIEW_PAINT,
  MIN_BLINK_CYCLE_SEC,
  PULSE_OPACITY_STEPS,
  previewStartBeat,
  blinkCountForPreview,
  pulseEnvelope,
  quantizePulseOpacity,
  previewPaint,
  nextChordIndex,
  chordSpans,
  chordAtLoopBeat,
  lookaheadAt,
  lookaheadState,
  previewNoteSet,
  noteHighlight,
  resolveTransportBeat,
} from '../src/lib/arpeggioLookahead.js'

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
  const lin = rgb.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722
}
function contrast(a, b) {
  const A = luminance(a)
  const B = luminance(b)
  return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05)
}
function blend(fg, bg, alpha) {
  const F = fg.slice(1).match(/../g).map(x => parseInt(x, 16))
  const B = bg.slice(1).match(/../g).map(x => parseInt(x, 16))
  return F.map((c, i) => Math.round(c * alpha + B[i] * (1 - alpha)))
}
function contrastRgb(rgb, bg) {
  const hex = '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('')
  return contrast(hex, bg)
}

const css = fs.readFileSync(new URL('../src/styles/workshop-theme.css', import.meta.url), 'utf8')
const token = (name) => {
  const m = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
  assert.ok(m, `missing ${name}`)
  return m[1].toLowerCase()
}

test('gold and preview red reuse the workshop tokens and stay readable on rosewood', () => {
  assert.equal(ARPEGGIO_GOLD.toLowerCase(), token('--brass-glow'))
  assert.equal(ARPEGGIO_PREVIEW.toLowerCase(), token('--control-danger'))
  // Rosewood stops from drawRosewoodBackground in src/utils/woodGrain.js.
  const wood = fs.readFileSync(new URL('../src/utils/woodGrain.js', import.meta.url), 'utf8')
  assert.match(wood, /#2d1810/)
  assert.match(wood, /#5a3525/)
  for (const bg of ['#2d1810', '#5a3525']) {
    assert.ok(contrast(ARPEGGIO_GOLD, bg) >= 4.5, `gold on ${bg}`)
    const faded = blend(ARPEGGIO_PREVIEW, bg, ARPEGGIO_PREVIEW_ALPHA)
    assert.ok(contrastRgb(faded, bg) >= 3, `preview on ${bg}`)
  }
  assert.notEqual(ARPEGGIO_GOLD.toLowerCase(), ARPEGGIO_PREVIEW.toLowerCase())
  assert.notEqual(ARPEGGIO_PREVIEW.toLowerCase(), '#ff5a4d')
})

test('live current-chord ring is the patina token, readable on rosewood and apart from the note fills', () => {
  assert.equal(ARPEGGIO_RING.toLowerCase(), token('--patina'))
  assert.match(ARPEGGIO_RING_PAINT, /var\(--ring-now, #5cbfa4\)/)
  for (const bg of ['#2d1810', '#5a3525']) {
    assert.ok(contrast(ARPEGGIO_RING, bg) >= 4.5, `ring on ${bg}`)
  }
  // Not the warm family the note dots are filled with.
  for (const warm of ['--brass-glow', '--brass', '--paper-cream', '--paper-aged']) {
    assert.notEqual(ARPEGGIO_RING.toLowerCase(), token(warm))
  }
  const live = fs.readFileSync(new URL('../src/components/backing-tracks/LiveFretboard.jsx', import.meta.url), 'utf8')
  assert.match(live, /color:\s*ARPEGGIO_RING_PAINT,\s*orbit:\s*true/)
})

test('preview starts at half the current chord, including chords that are not 4 beats', () => {
  // 4 beats → halfway is beat index 2, the downbeat of beat 3 (1-based).
  assert.equal(previewStartBeat(4), 2)
  assert.equal(previewStartBeat(2), 1)
  assert.equal(previewStartBeat(8), 4)
  // Not a fixed "beat 3": a 3-beat chord opens the preview at 1.5, a 5-beat at 2.5.
  assert.equal(previewStartBeat(3), 1.5)
  assert.equal(previewStartBeat(5), 2.5)

  const mixed = [{ beats: 2 }, { beats: 6 }, { beats: 4 }]
  const before = lookaheadState({ chords: mixed, beatsPerBar: 4, loopBeat: 4.9, secondsPerBeat: 0.5 })
  const at = lookaheadState({ chords: mixed, beatsPerBar: 4, loopBeat: 5, secondsPerBeat: 0.5 })
  assert.equal(before.index, 1)
  assert.equal(before.chordBeats, 6)
  assert.equal(before.preview, false)
  assert.equal(at.index, 1)
  assert.equal(at.startBeat, 3)
  assert.equal(at.beatWithinChord, 3)
  assert.equal(at.preview, true)
  // The breath starts dark, so the entrance is not a hard lamp switching on.
  assert.ok(at.opacity < 0.02)
})

test('blink count is 1–3 and drops when the tempo leaves less time', () => {
  const halfOfFour = 2 // beats
  // 60 bpm → 2.0s, three clean cycles. 120 → 1.0s, two. 200 → 0.6s, one.
  assert.equal(blinkCountForPreview(2.0), 3)
  assert.equal(blinkCountForPreview(1.0), 2)
  assert.equal(blinkCountForPreview(0.6), 1)
  assert.equal(blinkCountForPreview(0.1), 1)
  assert.equal(blinkCountForPreview(0), 0)
  assert.ok(MIN_BLINK_CYCLE_SEC >= 0.3)

  const slow = lookaheadAt(2, 4, 60 / 60)
  const medium = lookaheadAt(2, 4, 60 / 120)
  const fast = lookaheadAt(2, 4, 60 / 200)
  assert.equal(slow.blinkCount, 3)
  assert.equal(medium.blinkCount, 2)
  assert.equal(fast.blinkCount, 1)
  assert.equal(slow.startBeat, halfOfFour)
  assert.equal(fast.startBeat, halfOfFour)

  // Same tempo, longer remaining half fits more blinks. A 2-beat chord at
  // 120 bpm has half a second left (one blink); an 8-beat chord has two seconds (three).
  assert.equal(lookaheadAt(1, 2, 60 / 120).blinkCount, 1)
  assert.equal(lookaheadAt(4, 8, 60 / 120).blinkCount, 3)
})

test('each pulse breathes in and out on equal slices of the transport clock', () => {
  // 60 bpm, 4-beat chord: preview is 2 beats, 3 pulses, each cycle 2/3 beat.
  // Raised cosine: dark at the edges, brightest at mid-cycle, symmetric.
  const cycle = 2 / 3
  const start = lookaheadAt(2, 4, 1)
  assert.equal(start.blinkCount, 3)
  assert.equal(pulseEnvelope(0), 0)
  assert.ok(Math.abs(pulseEnvelope(0.5) - 1) < 1e-9)
  assert.equal(pulseEnvelope(1), 0)

  for (let i = 0; i < 3; i++) {
    const edge = lookaheadAt(2 + cycle * i, 4, 1)
    const quarter = lookaheadAt(2 + cycle * (i + 0.25), 4, 1)
    const mid = lookaheadAt(2 + cycle * (i + 0.5), 4, 1)
    const threeQuarter = lookaheadAt(2 + cycle * (i + 0.75), 4, 1)
    assert.equal(edge.preview, true)
    assert.ok(edge.opacity < 0.02, `pulse ${i} edge ${edge.opacity}`)
    assert.ok(mid.opacity > 0.98, `pulse ${i} mid ${mid.opacity}`)
    assert.ok(mid.opacity > quarter.opacity)
    assert.ok(quarter.opacity > edge.opacity)
    assert.ok(Math.abs(quarter.opacity - threeQuarter.opacity) < 0.02)
    assert.ok(Math.abs(quarter.opacity - 0.5) < 0.02)
  }

  // The instant the chord ends, the preview is gone (the next chord is gold).
  const ended = lookaheadAt(4, 4, 1)
  assert.equal(ended.preview, false)
  assert.equal(ended.opacity, 0)
  // Just before the midpoint there is no preview, at any tempo.
  assert.equal(lookaheadAt(1.99, 4, 1).preview, false)
  assert.equal(lookaheadAt(1.99, 4, 1).opacity, 0)
})

test('the last pulse fades out at the chord boundary', () => {
  // One, two, and three pulses all finish dark, including a short last chord.
  for (const [beats, spb] of [[4, 1], [4, 0.5], [2, 0.5], [8, 0.5]]) {
    const open = lookaheadAt(beats / 2, beats, spb)
    const nearEnd = lookaheadAt(beats - 1e-3, beats, spb)
    const atEnd = lookaheadAt(beats, beats, spb)
    assert.equal(open.preview, true)
    assert.ok(open.blinkCount >= 1 && open.blinkCount <= 3)
    assert.ok(open.opacity < 0.02, `entrance ${beats}/${spb} ${open.opacity}`)
    assert.equal(nearEnd.preview, true)
    assert.equal(nearEnd.blinkCount, open.blinkCount)
    assert.ok(nearEnd.opacity < 0.05, `exit ${beats}/${spb} ${nearEnd.opacity}`)
    assert.equal(atEnd.preview, false)
    assert.equal(atEnd.opacity, 0)
    // The peak of the last cycle is still the full preview red, then it leaves.
    const cycle = (beats / 2) / open.blinkCount
    const lastPeak = lookaheadAt(beats - cycle / 2, beats, spb)
    assert.ok(lastPeak.opacity > 0.98)
    assert.ok(lastPeak.opacity > nearEnd.opacity)
  }
})

test('quantized opacity tracks the breath in visible steps', () => {
  assert.equal(PULSE_OPACITY_STEPS, 16)
  assert.equal(quantizePulseOpacity(0), 0)
  assert.equal(quantizePulseOpacity(0.01), 0)
  assert.equal(quantizePulseOpacity(1), 1)
  assert.equal(quantizePulseOpacity(0.5), 0.5)
  const steps = new Set()
  for (let i = 0; i <= 100; i++) steps.add(quantizePulseOpacity(i / 100))
  assert.ok(steps.size >= 12 && steps.size <= 24)
  // Peak paint is the same faint red as before; a half breath is dimmer.
  assert.equal(previewPaint(1), ARPEGGIO_PREVIEW_PAINT)
  assert.equal(previewPaint(1), 'rgb(var(--ring-next, 255 155 143) / 0.65)')
  assert.equal(previewPaint(0), 'rgb(var(--ring-next, 255 155 143) / 0)')
  const peak = previewPaint(1)
  const half = previewPaint(0.5)
  assert.notEqual(peak, half)
  assert.match(half, /0\.325\)/)
})

test('the live fretboard follows quantized transport opacity, not a timer', () => {
  const src = fs.readFileSync(new URL('../src/components/backing-tracks/LiveFretboard.jsx', import.meta.url), 'utf8')
  assert.match(src, /quantizePulseOpacity/)
  assert.match(src, /previewPaint\(transportView\.opacity\)/)
  assert.doesNotMatch(src, /blinkOn/)
  assert.doesNotMatch(src, /setInterval|setTimeout/)
  assert.doesNotMatch(src, /@keyframes|animation:/)
})

test('the last chord looks ahead to the first chord of the loop', () => {
  const chords = [{ beats: 4 }, { beats: 4 }, { beats: 2 }, { beats: 2 }]
  assert.equal(nextChordIndex(3, 4), 0)
  assert.equal(nextChordIndex(0, 4), 1)
  const spans = chordSpans(chords, 4)
  assert.equal(spans[3].startBeat, 10)
  assert.equal(spans[3].endBeat, 12)
  const end = lookaheadState({ chords, beatsPerBar: 4, loopBeat: 11, secondsPerBeat: 0.5 })
  assert.equal(end.index, 3)
  assert.equal(end.nextIndex, 0)
  assert.equal(end.preview, true)
  assert.ok(end.opacity < 0.02)
  // Halfway through that one-beat preview the breath is fully lit, then gone
  // again before the loop wraps and the first chord turns gold.
  const lit = lookaheadState({ chords, beatsPerBar: 4, loopBeat: 11.5, secondsPerBeat: 0.5 })
  assert.ok(lit.opacity > 0.95)
  const leaving = lookaheadState({ chords, beatsPerBar: 4, loopBeat: 11.99, secondsPerBeat: 0.5 })
  assert.equal(leaving.nextIndex, 0)
  assert.ok(leaving.opacity < 0.05)
  // Exactly at the loop point the first chord is current again, not breathing.
  const wrapped = chordAtLoopBeat(spans, 12)
  assert.equal(wrapped.index, 0)
  assert.equal(wrapped.beatWithinChord, 0)
  assert.equal(lookaheadState({ chords, beatsPerBar: 4, loopBeat: 12, secondsPerBeat: 0.5 }).preview, false)
  // A position a little past the end is the same place in the next lap.
  assert.equal(chordAtLoopBeat(spans, 16.5).index, 1)
  assert.equal(chordAtLoopBeat(spans, 16.5).beatWithinChord, 0.5)
})

test('a note in both chords stays gold; only new notes take the breath', () => {
  const current = new Set(['C', 'E', 'G'])
  const next = new Set(['A', 'C', 'E'])
  const preview = previewNoteSet(current, next)
  assert.deepEqual([...preview], ['A'])
  assert.equal(noteHighlight('C', current, next, 1), 'gold')
  assert.equal(noteHighlight('E', current, next, 0.4), 'gold')
  assert.equal(noteHighlight('G', current, next, 1), 'gold')
  assert.equal(noteHighlight('A', current, next, 1), 'preview')
  assert.equal(noteHighlight('A', current, next, 0.25), 'preview')
  assert.equal(noteHighlight('A', current, next, 0), null)
  assert.equal(noteHighlight('B', current, next, 1), null)
})

test('a beat scheduled early does not wrap the loop or leave the count-in', () => {
  // 150ms before the downbeat of a new lap, the previous beat is still sounding.
  const held = resolveTransportBeat({
    scheduled: { audioTime: 10, beatDuration: 0.5, phase: 'main', loopBeat: 0 },
    sounding: { audioTime: 9.5, beatDuration: 0.5, phase: 'main', loopBeat: 15 },
    now: 9.85,
  })
  assert.ok(held.loopBeat > 15 && held.loopBeat < 16)
  assert.equal(held.inProgression, true)
  const downbeat = resolveTransportBeat({
    scheduled: { audioTime: 10, beatDuration: 0.5, phase: 'main', loopBeat: 0 },
    sounding: { audioTime: 9.5, beatDuration: 0.5, phase: 'main', loopBeat: 15 },
    now: 10,
  })
  assert.equal(downbeat.loopBeat, 0)
  assert.equal(downbeat.inProgression, true)

  // Before the first beat has ever sounded, a negative position must not wrap.
  const early = resolveTransportBeat({
    scheduled: { audioTime: 1, beatDuration: 0.5, phase: 'main', loopBeat: 0 },
    sounding: null,
    now: 0.9,
  })
  assert.ok(early.loopBeat < 0)
  assert.equal(early.inProgression, false)
  assert.equal(chordAtLoopBeat(chordSpans([{ beats: 4 }], 4), early.loopBeat), null)

  const intro = resolveTransportBeat({
    scheduled: { audioTime: 0, beatDuration: 0.5, phase: 'intro', loopBeat: -1 },
    sounding: null,
    now: 2,
  })
  assert.equal(intro.inProgression, false)
  assert.equal(intro.phase, 'intro')
})

test('video export paints chord tones with the same gold', () => {
  const src = fs.readFileSync(new URL('../src/lib/video-export/renderFrame.js', import.meta.url), 'utf8')
  assert.match(src, /ARPEGGIO_GOLD/)
  assert.match(src, /chord:\s*ARPEGGIO_GOLD/)
  assert.doesNotMatch(src, /#4fc3f7/)
})
