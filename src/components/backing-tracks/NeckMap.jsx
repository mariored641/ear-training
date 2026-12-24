import React, { useMemo } from 'react'
import { CHROMATIC_SCALE, STRING_TUNING } from '../../constants/positionData'
import { noteToPc, shapeSet } from '../../constants/neckShapes.js'

const ROW = 12
const TOP = 9
const MARKS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24]
const OPEN = STRING_TUNING.map(n => CHROMATIC_SCALE.indexOf(n))

/**
 * The whole neck, small, under the live neck on an upright phone: where the big window sits, and
 * the notes around it. Frets get narrower towards the body like on a guitar. Tap: positions mode
 * jumps to the nearest position; the free neck scrolls there.
 */
export function NeckMap({ neck, width, from, to, onSeek, label }) {
  const { positionsMode, shape, scaleNotes, selectedRoot, chordOverlays, positionGroup, setPosition, positionKey } = neck
  const last = positionsMode ? 15 : 24
  const x = useMemo(() => {
    const decay = positionsMode ? 2 ** (-1 / 12) : 2 ** (-1 / 40)
    const nut = 14, right = width - 1
    const total = 1 - decay ** last
    return f => (f <= 0 ? nut : nut + ((right - nut) * (1 - decay ** Math.min(last, f))) / total)
  }, [positionsMode, last, width])
  const mid = f => (f === 0 ? 7 : (x(f - 1) + x(f)) / 2)

  const chord = chordOverlays.find(o => o.id === 'chord')?.notesSet
  const dots = useMemo(() => {
    const scale = new Set([...scaleNotes].map(noteToPc)), tones = new Set([...(chord ?? [])].map(noteToPc)), root = noteToPc(selectedRoot)
    const out = []
    OPEN.forEach((open, s) => {
      for (let f = 0; f <= last; f++) {
        const pc = noteToPc(CHROMATIC_SCALE[(open + f) % 12])
        if (scale.has(pc) || tones.has(pc)) out.push({ s, f, key: `${s + 1}-${f}`, kind: pc === root ? 'root' : tones.has(pc) ? 'chord' : 'scale' })
      }
    })
    return out
  }, [scaleNotes, chord, selectedRoot, last])

  // Every position of the family, to find the one nearest to a tap.
  const centres = useMemo(() => (positionsMode
    ? positionGroup.shapes.map(id => { const s = shapeSet(id, positionKey); return [id, (s.fretStart + s.fretEnd) / 2] })
    : null), [positionsMode, positionGroup, positionKey])

  if (!width) return null
  const height = TOP * 2 + ROW * 5
  const inWindow = d => (shape ? shape.cells.has(d.key) : d.f >= from && d.f <= to)
  const left = from === 0 ? 1 : x(from - 1), right = x(to)
  const onTap = e => {
    e.stopPropagation()
    const px = ((e.clientX - e.currentTarget.getBoundingClientRect().left) / e.currentTarget.clientWidth) * width
    let fret = 0
    while (fret < last && x(fret) < px) fret++
    if (centres) setPosition(centres.reduce((a, b) => (Math.abs(b[1] - fret) < Math.abs(a[1] - fret) ? b : a))[0])
    else onSeek(fret)
  }

  return (
    <div className="nm" role="img" aria-label={label} onClick={onTap} data-testid="neck-map">
      <svg viewBox={`0 0 ${width} ${height + 16}`} width={width} height={height + 16}>
        <rect className="nm-board" x="0.5" y="0.5" width={width - 1} height={height - 1} rx="4" />
        {Array.from({ length: last }, (_, i) => <line key={i} className={i === 0 ? 'nm-nut' : 'nm-fret'} x1={x(i)} x2={x(i)} y1="1" y2={height - 1} />)}
        {OPEN.map((_, s) => <line key={s} className="nm-string" x1="1" x2={width - 1} y1={TOP + s * ROW} y2={TOP + s * ROW} />)}
        <rect className="nm-window" x={left} y="1.5" width={right - left} height={height - 3} rx="4" />
        {dots.map(d => <circle key={d.key} className={`nm-dot ${d.kind}${inWindow(d) ? '' : ' far'}`} cx={mid(d.f)} cy={TOP + d.s * ROW} r={inWindow(d) ? 4.4 : 3.4} />)}
        {MARKS.filter(f => f <= last).map(f => <text key={f} x={mid(f)} y={height + 13}>{f}</text>)}
      </svg>
    </div>
  )
}
