import React, { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { chordDisplayName, prettifyChord } from './useBackingTrackEngine.js'
import { buildSegments, layoutTimeline, segmentOfChord } from '../../lib/chordTimeline.js'
import './ChordTimeline.css'

const nameOf = chord => prettifyChord(chordDisplayName(chord))

/**
 * The only place chords are shown while the neck is open. Current chord = the colour of the
 * current rings on the neck; the next chord breathes red on the same clock (`nextOpacity`)
 * as its rings. The playhead follows the audio transport directly, outside React.
 */
export function ChordTimeline({
  chords, beatsPerBar, width, rowHeight: fullHeight, compact, // compact: { over, height } — lower rows for long forms
  activeIndex, nextIndex = null, nextOpacity = 0,
  isPlaying, getTransportPosition,
  onSegment,   // optional: tap a chord -> (first chord index, last chord index, element)
}) {
  const { t } = useTranslation()
  const boxRef = useRef(null)
  const headRefs = useRef([])

  const segments = useMemo(() => buildSegments(chords, beatsPerBar, nameOf), [chords, beatsPerBar])
  const { over: compactOver, height: compactHeight } = compact
  const layout = useMemo(() => {
    const at = height => ({ rowHeight: height, ...layoutTimeline({ segments, beatsPerBar, width, maxFont: Math.round(height * 0.48) }) })
    const full = at(fullHeight)
    return full.rows.length > compactOver ? at(compactHeight) : full
  }, [segments, beatsPerBar, width, fullHeight, compactOver, compactHeight])
  const { rowBeats, totalBeats, rows, barsPerRow, rowHeight } = layout

  const active = segmentOfChord(segments, activeIndex)
  const nextSegment = nextIndex == null ? -1 : segmentOfChord(segments, nextIndex)
  // Same chord again (or the loop closing on itself): nothing new to look ahead to, like on the neck.
  const next = nextSegment !== active && segments[nextSegment]?.name !== segments[active]?.name ? nextSegment : -1

  useEffect(() => {
    const heads = headRefs.current
    const hide = () => heads.forEach(h => { if (h) h.style.opacity = '0' })
    if (!isPlaying || !rowBeats || typeof getTransportPosition !== 'function') { hide(); return undefined }
    let raf = 0
    let shownRow = -1
    const tick = () => {
      const pos = getTransportPosition()
      if (pos?.playing && pos.inProgression && pos.loopBeat >= 0) {
        const beat = pos.loopBeat % totalBeats
        const row = Math.floor(beat / rowBeats)
        const head = heads[row]
        if (row !== shownRow) {
          hide()
          shownRow = row
          const box = boxRef.current
          const line = head?.parentElement
          if (box && line && box.scrollHeight > box.clientHeight) {
            // Keep the row after this one in sight too.
            box.scrollTo({ top: line.offsetTop - box.offsetTop, behavior: 'smooth' })
          }
        }
        if (head) {
          head.style.opacity = '1'
          head.style.transform = `translateX(${((beat - row * rowBeats) / rowBeats) * 100}%)`
        }
      } else if (shownRow !== -1) {
        hide()
        shownRow = -1
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); hide() }
  }, [isPlaying, getTransportPosition, rowBeats, totalBeats])

  const Seg = onSegment ? 'button' : 'div'
  return (
    <div className="ctl" ref={boxRef} role="group" aria-label={t('backing.timeline')} data-testid="chord-timeline">
      {rows.map((row, r) => (
        <div
          key={row.startBeat}
          className="ctl-row"
          style={{ height: rowHeight, '--ctl-bar': `${100 / barsPerRow}%` }}
        >
          {row.pieces.map(p => (
            <Seg
              key={p.segment}
              {...(onSegment && { type: 'button', onClick: e => { e.stopPropagation(); onSegment(segments[p.segment].from, segments[p.segment].to, e.currentTarget) } })}
              className={`ctl-seg${p.segment === active ? ' now' : ''}${p.segment === next ? ' next' : ''}`}
              aria-current={isPlaying && p.segment === active ? 'true' : undefined}
              style={{ left: `${p.left * 100}%`, width: `${p.width * 100}%`, fontSize: p.font }}
            >
              {p.segment === next && <span className="ctl-pulse" style={{ opacity: nextOpacity }} />}
              <span className="ctl-name">{p.name}</span>
            </Seg>
          ))}
          <div className="ctl-head" ref={el => { headRefs.current[r] = el }} />
        </div>
      ))}
    </div>
  )
}
