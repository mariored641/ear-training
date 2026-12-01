import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  ARPEGGIO_GOLD,
  ARPEGGIO_PREVIEW,
  ARPEGGIO_PREVIEW_ALPHA,
  MIN_BLINK_CYCLE_SEC,
  previewStartBeat,
  blinkCountForPreview,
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
  assert.equal(at.blinkOn, true)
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

test('blinks are even slices of the preview window on the transport clock', () => {
  // 60 bpm, 4-beat chord: preview is 2 beats, 3 blinks, each cycle 2/3 beat.
  // On for the first half of every cycle, off for the second.
  const cycle = 2 / 3
  const onStart = lookaheadAt(2, 4, 1)
  const stillOn = lookaheadAt(2 + cycle * 0.49, 4, 1)
  const off = lookaheadAt(2 + cycle * 0.5, 4, 1)
  const second = lookaheadAt(2 + cycle, 4, 1)
  assert.equal(onStart.blinkCount, 3)
  assert.equal(onStart.blinkOn, true)
  assert.equal(stillOn.blinkOn, true)
  assert.equal(off.blinkOn, false)
  assert.equal(second.blinkOn, true)
  // The instant the chord ends, the preview is gone (the next chord is gold).
  assert.equal(lookaheadAt(4, 4, 1).preview, false)
  // Just before the midpoint there is no preview, at any tempo.
  assert.equal(lookaheadAt(1.99, 4, 1).preview, false)
})

test('the last chord looks ahead to the first chord of the loop', () => {
  const chords = [{ beats: 4 }, { beats: 4 }, { beats: 2 }]
  assert.equal(nextChordIndex(2, 3), 0)
  assert.equal(nextChordIndex(0, 3), 1)
  const spans = chordSpans(chords, 4)
  assert.equal(spans[2].startBeat, 8)
  assert.equal(spans[2].endBeat, 10)
  const end = lookaheadState({ chords, beatsPerBar: 4, loopBeat: 9, secondsPerBeat: 0.5 })
  assert.equal(end.index, 2)
  assert.equal(end.nextIndex, 0)
  assert.equal(end.preview, true)
  // Exactly at the loop point the first chord is current again, not blinking.
  const wrapped = chordAtLoopBeat(spans, 10)
  assert.equal(wrapped.index, 0)
  assert.equal(wrapped.beatWithinChord, 0)
  assert.equal(lookaheadState({ chords, beatsPerBar: 4, loopBeat: 10, secondsPerBeat: 0.5 }).preview, false)
  // A position a little past the end is the same place in the next lap.
  assert.equal(chordAtLoopBeat(spans, 14.5).index, 1)
  assert.equal(chordAtLoopBeat(spans, 14.5).beatWithinChord, 0.5)
})

test('a note in both chords stays gold; only new notes blink', () => {
  const current = new Set(['C', 'E', 'G'])
  const next = new Set(['A', 'C', 'E'])
  const preview = previewNoteSet(current, next)
  assert.deepEqual([...preview], ['A'])
  assert.equal(noteHighlight('C', current, next, true), 'gold')
  assert.equal(noteHighlight('E', current, next, true), 'gold')
  assert.equal(noteHighlight('G', current, next, true), 'gold')
  assert.equal(noteHighlight('A', current, next, true), 'preview')
  assert.equal(noteHighlight('A', current, next, false), null)
  assert.equal(noteHighlight('B', current, next, true), null)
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
