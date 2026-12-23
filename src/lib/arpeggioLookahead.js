/**
 * Next-chord arpeggio look-ahead.
 *
 * Pure timing: the live fretboard asks "where is the transport right now?"
 * and these functions answer how brightly the next chord should breathe.
 * Nothing here uses setTimeout, CSS animation, or the wall clock, so a tempo
 * change updates the next frame instead of waiting out a stale schedule.
 * Each pulse is a raised cosine on the transport phase: invisible at the
 * edges, full preview red in the middle, and already gone when the chord
 * changes — so the gold highlight is not snapped in under a lit alarm.
 *
 * Colors:
 *   ARPEGGIO_GOLD is the hex of :root --brass-glow (workshop-theme.css),
 *   the brightest brass token. The video export fills chord tones with it.
 *   ARPEGGIO_RING is :root --patina (verdigris). The live board draws the
 *   current chord as an orbiting ring in that color: gold blended into the
 *   cream/brass note fills, while the cool green-blue stands apart from them
 *   and stays above 4.5:1 on both rosewood stripes (#2d1810 / #5a3525).
 *   ARPEGGIO_PREVIEW is :root --control-danger, drawn at 65% opacity —
 *   still about 3:1 on the lighter rosewood stripe, and a different hue from
 *   the gold and from the video-export root red (#ff5a4d).
 */

/** Solid --brass-glow. Canvas export cannot resolve CSS variables. */
export const ARPEGGIO_GOLD = '#e0b66c'
/** Solid --patina: the current-chord ring on the live fretboard. */
export const ARPEGGIO_RING = '#5cbfa4'
/** Live fretboard ring. Falls back to the same hex if the token is missing. */
export const ARPEGGIO_RING_PAINT = 'var(--ring-now, #5cbfa4)'

/** Solid --control-danger. */
export const ARPEGGIO_PREVIEW = '#ff9b8f'
/** Opacity of the preview ring at the peak of a breath. High enough to read on rosewood, faint against the gold. */
export const ARPEGGIO_PREVIEW_ALPHA = 0.65

/**
 * Steps of opacity the fretboard re-renders for. Fine enough to read as a
 * fade at playback frame rate, coarse enough that React is not updated on
 * every float from the audio clock.
 */
export const PULSE_OPACITY_STEPS = 16

/**
 * Raised-cosine breath over one blink cycle.
 * Phase 0 and 1 are dark, phase 0.5 is fully lit. The curve is the same
 * shape on the way in and the way out (`0.5 - 0.5 * cos(2π * phase)`).
 */
export function pulseEnvelope(phase) {
  const p = Number(phase)
  if (!Number.isFinite(p)) return 0
  const wrapped = p - Math.floor(p)
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * wrapped)
}

/** Snap a 0–1 envelope onto `steps` so the live board can follow it. */
export function quantizePulseOpacity(opacity, steps = PULSE_OPACITY_STEPS) {
  const n = Number(steps)
  const o = Number(opacity)
  if (!(n >= 1) || !(o > 0)) return 0
  const clamped = o >= 1 ? 1 : o
  return Math.round(clamped * n) / n
}

/** Preview ring at `envelope` (0 = invisible, 1 = the full faint red). */
export function previewPaint(envelope = 1) {
  const eased = Math.max(0, Math.min(1, Number(envelope) || 0))
  const alpha = Math.round(ARPEGGIO_PREVIEW_ALPHA * eased * 1000) / 1000
  return `rgb(var(--ring-next, 255 155 143) / ${alpha})` // brighter red on the maple neck
}

export const ARPEGGIO_PREVIEW_PAINT = previewPaint(1)

/**
 * Shortest on+off cycle that still reads as a blink.
 * Fewer cycles are used when the remaining half-chord is shorter than this
 * times 2 or 3 (fast tempo, or a short chord).
 */
export const MIN_BLINK_CYCLE_SEC = 0.4

/** Beat at which the next chord starts previewing: half of this chord. */
export function previewStartBeat(chordBeats) {
  const beats = Number(chordBeats)
  if (!(beats > 0)) return 0
  return beats / 2
}

/**
 * How many blinks fit in `previewSeconds`.
 * Always 1–3 when there is any time left: one blink even if the window is
 * shorter than MIN_BLINK_CYCLE_SEC, three once three clean cycles fit.
 */
export function blinkCountForPreview(previewSeconds, minCycleSec = MIN_BLINK_CYCLE_SEC) {
  if (!(previewSeconds > 0) || !(minCycleSec > 0)) return 0
  const fitted = Math.floor(previewSeconds / minCycleSec)
  return Math.min(3, Math.max(1, fitted))
}

export function nextChordIndex(index, count) {
  const n = Number(count)
  if (!(n > 0)) return 0
  return ((Number(index) + 1) % n + n) % n
}

/**
 * Progression as beat spans. `beats` on a chord wins; otherwise `defaultBeats`
 * (the time signature), so a 2-beat chord and a 6-beat chord each get their
 * own midpoint.
 */
export function chordSpans(chords, defaultBeats = 4) {
  const fallback = Number(defaultBeats) > 0 ? Number(defaultBeats) : 4
  const spans = []
  let cursor = 0
  const list = Array.isArray(chords) ? chords : []
  for (let index = 0; index < list.length; index++) {
    const raw = Number(list[index]?.beats)
    const beats = raw > 0 ? raw : fallback
    const startBeat = cursor
    cursor += beats
    spans.push({ index, beats, startBeat, endBeat: cursor })
  }
  return spans
}

/**
 * Chord under a progression position in beats (fractional).
 * Negative positions (the scheduler has published the next beat slightly
 * early, before any beat has sounded) return null — callers keep the
 * current chord instead of wrapping onto the last one.
 * A position exactly at the end of the loop wraps to the first chord.
 */
export function chordAtLoopBeat(spans, loopBeat) {
  if (!spans?.length || !Number.isFinite(loopBeat) || loopBeat < 0) return null
  const total = spans[spans.length - 1].endBeat
  if (!(total > 0)) return null
  const pos = loopBeat % total
  const span = spans.find(s => pos >= s.startBeat && pos < s.endBeat) ?? spans[0]
  return {
    index: span.index,
    beats: span.beats,
    startBeat: span.startBeat,
    beatWithinChord: pos - span.startBeat,
    nextIndex: nextChordIndex(span.index, spans.length),
    loopBeat: pos,
    totalBeats: total,
  }
}

function idleLookahead(startBeat) {
  return { preview: false, opacity: 0, blinkCount: 0, startBeat }
}

/**
 * Preview phase inside one chord.
 * `beatWithinChord` is musical position. `secondsPerBeat` is the *current*
 * tempo (60/bpm), so blink count follows a tempo change immediately.
 * The preview window is split into 1–3 equal cycles. `opacity` is the
 * raised-cosine breath of the cycle under the playhead (0 at each edge,
 * 1 at the middle), so the last pulse is dark again at the chord change.
 */
export function lookaheadAt(beatWithinChord, chordBeats, secondsPerBeat) {
  const start = previewStartBeat(chordBeats)
  const beats = Number(chordBeats)
  const within = Number(beatWithinChord)
  if (!(beats > 0) || !(within >= start)) return idleLookahead(start)
  const previewBeats = beats - start
  const elapsed = within - start
  if (!(previewBeats > 0) || elapsed >= previewBeats) return idleLookahead(start)
  const previewSeconds = previewBeats * (Number(secondsPerBeat) > 0 ? Number(secondsPerBeat) : 0)
  const blinkCount = blinkCountForPreview(previewSeconds)
  if (!blinkCount) return idleLookahead(start)
  const cycle = previewBeats / blinkCount
  // elapsed % cycle is one ulp short of 0 at exact cycle boundaries
  // (2/3 - 2/3). Both edges of the breath are dark, so snap to the start.
  let pos = elapsed % cycle
  if (cycle - pos < 1e-6) pos = 0
  const opacity = pulseEnvelope(cycle > 0 ? pos / cycle : 0)
  return { preview: true, opacity, blinkCount, startBeat: start }
}

/**
 * Full answer for one transport sample: which chord is current, which is
 * next, and how bright the preview ring is on this frame (0–1).
 */
export function lookaheadState({ chords, beatsPerBar = 4, loopBeat, secondsPerBeat, enabled = true }) {
  const at = chordAtLoopBeat(chordSpans(chords, beatsPerBar), loopBeat)
  if (!at) return null
  const phase = enabled
    ? lookaheadAt(at.beatWithinChord, at.beats, secondsPerBeat)
    : idleLookahead(previewStartBeat(at.beats))
  return {
    index: at.index,
    nextIndex: at.nextIndex,
    beatWithinChord: at.beatWithinChord,
    chordBeats: at.beats,
    preview: phase.preview,
    opacity: phase.preview ? phase.opacity : 0,
    blinkCount: phase.blinkCount,
    startBeat: phase.startBeat,
  }
}

/** Next-chord tones that are not already sounding. Current gold wins. */
export function previewNoteSet(currentNotes, nextNotes) {
  const preview = new Set()
  if (!nextNotes) return preview
  for (const note of nextNotes) {
    if (!currentNotes?.has(note)) preview.add(note)
  }
  return preview
}

/**
 * 'gold' if the pitch is in the current chord (even when it is also in the
 * next one), 'preview' when the breath is visible and the pitch belongs
 * only to the next chord, otherwise null. Gold does not fade with the pulse.
 */
export function noteHighlight(note, currentNotes, nextNotes, opacity) {
  if (currentNotes?.has(note)) return 'gold'
  if (opacity > 0 && nextNotes?.has(note)) return 'preview'
  return null
}

/**
 * The style-engine scheduler publishes the next beat a little before it
 * sounds. Until that audio time, stay on the beat that is already sounding
 * so the fretboard does not wrap to the next chord early.
 */
export function resolveTransportBeat({ scheduled, sounding, now }) {
  if (!scheduled || !Number.isFinite(now)) return null
  const anchor = sounding && now < scheduled.audioTime ? sounding : scheduled
  const beatDuration = anchor.beatDuration > 0 ? anchor.beatDuration : 0
  const elapsedBeats = beatDuration > 0 ? (now - anchor.audioTime) / beatDuration : 0
  const loopBeat = anchor.loopBeat + elapsedBeats
  const inProgression = anchor.phase !== 'intro'
    && anchor.phase !== 'stopped'
    && anchor.loopBeat >= 0
    && loopBeat >= 0
  return { loopBeat, inProgression, phase: anchor.phase }
}
