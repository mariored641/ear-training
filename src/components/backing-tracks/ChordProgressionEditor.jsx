import React, { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { chordDisplayName, prettifyChord } from './useBackingTrackEngine.js'
import { MAX_BARS, toBars } from '../../lib/chordEntry.js'

const nameOf = chord => prettifyChord(chordDisplayName(chord))
/** Long names get smaller letters instead of being cut off. */
const sizeOf = (name, half) => (half ? (name.length <= 3 ? 19 : name.length <= 5 ? 14 : 11) : name.length <= 5 ? 23 : name.length <= 7 ? 18 : 14)

/**
 * The chart: four bars to a line on a phone, eight on a wide screen. Tapping a bar puts the entry
 * cursor there; tapping the right half of the bar under the cursor moves to its second half.
 */
export function ChordProgressionEditor({
  chords,
  currentBar,
  isPlaying,
  beatsPerBar = 4,
  cursor = null,        // { bar, half } while chords are being entered
  onCursor,
  sections = null,      // generative styles: [{ id, type, label, startBar, bars }] covering every bar
  markMode = false,     // tapping a bar starts / removes a section there instead of editing the chord
  onMarkBar,
}) {
  const { t } = useTranslation()
  const bars = useMemo(() => toBars(chords, beatsPerBar), [chords, beatsPerBar])
  const root = useRef(null)
  useEffect(() => {
    if (cursor) root.current?.querySelector('.at-cursor')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [cursor])

  // Per-bar section marking: colour of the section, and a tag on its first bar.
  const marks = useMemo(() => {
    const out = []
    for (const sec of sections ?? []) {
      for (let b = sec.startBar; b < sec.startBar + sec.bars; b++) {
        const first = b === sec.startBar
        out[b] = {
          tone: sec.type,
          tag: first ? t(`backing.structure.types.${sec.type}`, { defaultValue: sec.label ?? sec.type }) : null,
          className: ` in-section${first ? ' section-start' : ''}${markMode ? ' marking' : ''}`,
        }
      }
    }
    return out
  }, [sections, markMode, t])

  const onTap = (e, bar) => {
    if (markMode) { onMarkBar?.(bar); return }
    if (!onCursor) return
    const split = bars[bar].length > 1
    const box = e.currentTarget.getBoundingClientRect()
    // The keyboard "clicks" at 0,0: that is the first half.
    const right = e.clientX > box.left + box.width / 2
    onCursor({ bar, half: right && (split || cursor?.bar === bar) ? 1 : 0 })
  }

  return (
    <div className="chord-progression-editor" ref={root} dir="ltr">
      {bars.map((indices, bar) => {
        const split = indices.length > 1
        const here = cursor?.bar === bar
        const halves = split || (here && cursor.half > 0)
        const mark = marks[bar]
        return (
          <button
            key={bar}
            type="button"
            className={`${split ? 'chord-bar-split' : 'chord-bar-btn'}${halves ? ' halves' : ''}${isPlaying && currentBar === bar ? ' playing' : ''}${here ? ' at-cursor' : ''}${mark?.className ?? ''}`}
            data-tone={mark?.tone}
            title={t(markMode ? 'backing.structure.markBar' : 'backing.editBar', { number: bar + 1 })}
            onClick={e => onTap(e, bar)}
          >
            {mark?.tag && <span className="sec-tag">{mark.tag}</span>}
            <span className="bar-number">{bar + 1}</span>
            {here && <span className="cursor" style={halves ? { left: cursor.half ? '50%' : 0, width: '50%' } : undefined} />}
            {indices.map(i => {
              const name = nameOf(chords[i])
              return <span key={i} className={split ? 'chord-half-btn' : 'chord-name'} style={{ fontSize: sizeOf(name, halves) }}>{name}</span>
            })}
            {halves && !split && <span className="chord-half-btn" />}
          </button>
        )
      })}
      {onCursor && !markMode && bars.length < MAX_BARS && (
        <button
          type="button"
          className={`chord-bar-add${cursor?.bar === bars.length ? ' at-cursor' : ''}`}
          onClick={() => onCursor({ bar: bars.length, half: 0 })}
          title={t('backing.addNewBar')}
          aria-label={t('backing.addNewBar')}
        >
          {cursor?.bar === bars.length && <span className="cursor" />}+
        </button>
      )}
    </div>
  )
}
