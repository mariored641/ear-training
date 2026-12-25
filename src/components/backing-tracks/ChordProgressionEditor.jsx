import React, { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { chordDisplayName, prettifyChord } from './useBackingTrackEngine.js'
import { MAX_BARS, START, barEntries, barLevel } from '../../lib/chordEntry.js'
import { asMeter, barGrids, barRows } from '../../lib/meter.js'

const nameOf = chord => prettifyChord(chordDisplayName(chord))
/** Long names get smaller letters instead of being cut off. */
const sizeOf = (name, half) => (half ? (name.length <= 3 ? 19 : name.length <= 5 ? 14 : 11) : name.length <= 5 ? 23 : name.length <= 7 ? 18 : 14)
/** Chords that change inside a half bar: `room` is the part of the bar's width the name has. */
const fineSizeOf = (name, room) => Math.max(9, Math.min(17, Math.floor((room * 118) / Math.max(2, name.length))))

/**
 * The chart: four bars to a line on a phone, eight on a wide screen. Tapping a bar puts the entry
 * cursor there; tapping the right half of the bar under the cursor moves to its second half. A bar
 * with chords inside its halves is written in two rows, one for each half, and every beat has its place.
 */
export function ChordProgressionEditor({
  chords,
  currentBar,
  isPlaying,
  meter = 4,            // beats per bar, or a meter (lib/meter.js)
  cursor = null,        // { bar, beat, level } while chords are being entered
  onCursor,
  sections = null,      // song charts and generative styles: [{ id, type, label, startBar, bars }] covering every bar
  markMode = false,     // tapping a bar starts / removes a section there instead of editing the chord
  onMarkBar,
}) {
  const { t } = useTranslation()
  const bars = useMemo(() => barEntries(chords, meter), [chords, meter])
  const grids = barGrids(meter), rows = barRows(meter)
  const { beats: size } = asMeter(meter)
  const cut = grids[1]?.[1] ?? size          // where the second of two chords starts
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
        const short = sec.type === 'cycle' || sec.type === 'prechorus'
        out[b] = {
          tone: sec.type,
          tag: first ? t(`backing.structure.${short ? 'shortTypes' : 'types'}.${sec.type}`, { defaultValue: sec.label ?? sec.type }) : null,
          className: ` in-section${first ? ' section-start' : ''}${markMode ? ' marking' : ''}`,
        }
      }
    }
    return out
  }, [sections, markMode, t])

  /** 0: one chord, 1: two side by side, 2 and 3: two rows of beats. */
  const levelOf = bar => Math.max(barLevel(bars[bar], meter), cursor?.bar === bar ? cursor.level ?? 0 : 0)

  const onTap = (e, bar) => {
    if (markMode) { onMarkBar?.(bar); return }
    if (!onCursor) return
    const level = levelOf(bar)
    const box = e.currentTarget.getBoundingClientRect()
    // The keyboard "clicks" at 0,0: that is the first beat.
    const x = Math.min(0.999, Math.max(0, (e.clientX - box.left) / box.width))
    if (level < 2) {
      const right = x > cut / size && grids[1] && (level === 1 || cursor?.bar === bar)
      onCursor({ bar, beat: right ? cut : 0, level: right ? 1 : cursor?.bar === bar ? cursor.level : 0 })
      return
    }
    const row = rows[e.clientY > box.top + box.height / 2 ? 1 : 0]
    const beat = row.from + Math.floor(x * (row.to - row.from))
    // On a chord that lasts more than a beat, the chord is meant, unless the beats are being filled in.
    const places = cursor?.bar === bar && cursor.level >= 2 ? grids[cursor.level] : bars[bar].map(c => c.at)
    onCursor({ bar, beat: places.findLast(b => b <= beat) ?? 0, level: cursor?.bar === bar ? cursor.level : 0 })
  }

  return (
    <div className="chord-progression-editor" ref={root} dir="ltr">
      {bars.map((entries, bar) => {
        const split = entries.length > 1
        const here = cursor?.bar === bar
        const level = levelOf(bar)
        const halves = level === 1
        // One size for the whole bar, set by its tightest name.
        const fine = level >= 2 && Math.min(...entries.map(({ i, at, len }) => {
          const row = rows.find(r => at < r.to)
          return fineSizeOf(nameOf(chords[i]), (Math.min(at + len, row.to) - at) / (row.to - row.from))
        }))
        const mark = marks[bar]
        return (
          <button
            key={bar}
            type="button"
            className={`${split ? 'chord-bar-split' : 'chord-bar-btn'}${halves ? ' halves' : level >= 2 ? ' beats' : ''}${isPlaying && currentBar === bar ? ' playing' : ''}${here ? ' at-cursor' : ''}${mark?.className ?? ''}`}
            data-tone={mark?.tone}
            style={halves ? { '--cut': `${(cut / size) * 100}%` } : undefined}
            title={t(markMode ? 'backing.structure.markBar' : 'backing.editBar', { number: bar + 1 })}
            onClick={e => onTap(e, bar)}
          >
            {mark?.tag && <span className="sec-tag">{mark.tag}</span>}
            <span className="bar-number">{bar + 1}</span>
            {here && level < 2 && <span className="cursor" style={halves ? { left: cursor.beat ? 'var(--cut)' : 0, width: cursor.beat ? 'calc(100% - var(--cut))' : 'var(--cut)' } : undefined} />}
            {level < 2 && entries.map(({ i, len }) => {
              const name = nameOf(chords[i])
              // Two chords take the width of their share of the bar; a lone chord waiting for the second takes the first.
              const beats = halves && !split ? cut : len
              // A part under half the bar shrinks with the bar's width (cqw), so a long name stays inside it.
              const fontSize = halves && beats * 2 < size ? `min(${sizeOf(name, true)}px, ${Math.floor((beats / size) * 180 / Math.max(2, name.length))}cqw)` : sizeOf(name, halves)
              // Keep the full slash bass legible on narrow phones, even for a long chord quality.
              const wrapBass = halves && name.length > 6 && name.includes('/')
              return (
                <span key={i} className={split ? 'chord-half-btn' : 'chord-name'} style={{ fontSize, flexGrow: halves ? beats : undefined }}>
                  {wrapBass ? <>{name.slice(0, name.indexOf('/'))}<wbr />{name.slice(name.indexOf('/'))}</> : name}
                </span>
              )
            })}
            {level >= 2 && rows.map(({ from, to }) => (
              <span key={from} className="bar-row" style={{ gridTemplateColumns: `repeat(${to - from}, minmax(0, 1fr))` }}>
                {entries.filter(c => c.at >= from && c.at < to).map(({ i, at, len }) => {
                  const name = nameOf(chords[i])
                  const beats = Math.min(at + len, to) - at
                  return <span key={i} className="chord-half-btn" style={{ gridColumn: `${at - from + 1} / span ${beats}`, fontSize: fine }}>{name}</span>
                })}
                {here && cursor.beat >= from && cursor.beat < to && <span className="cursor" style={{ gridColumn: cursor.beat - from + 1 }} />}
              </span>
            ))}
            {halves && !split && <span className="chord-half-btn" style={{ flexGrow: size - cut }} />}
          </button>
        )
      })}
      {onCursor && !markMode && bars.length < MAX_BARS && (
        <button
          type="button"
          className={`chord-bar-add${cursor?.bar === bars.length ? ' at-cursor' : ''}`}
          onClick={() => onCursor({ ...START, bar: bars.length })}
          title={t('backing.addNewBar')}
          aria-label={t('backing.addNewBar')}
        >
          {cursor?.bar === bars.length && <span className="cursor" />}+
        </button>
      )}
    </div>
  )
}
