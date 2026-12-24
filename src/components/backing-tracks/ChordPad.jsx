import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { prettifyChord } from './useBackingTrackEngine.js'
import { chordDisplayName } from '../../utils/chordName.js'
import { formatNoteName } from '../../i18n/musicTerms'
import { noteToPc } from '../../constants/neckShapes.js'
import { spellingForKey, spellNote } from '../../lib/video-export/neckModel.js'
import {
  CHORD_FAMILIES, START, typeOf, barEntries, barLevel, chordAt, isPending, nextCursor, prevCursor, putChord, coarsenBar, deleteBar, withRoot, withType, withBass,
} from '../../lib/chordEntry.js'
import { barGrids } from '../../lib/meter.js'
import './ChordPad.css'

const WHITE = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const KEYS = [
  ['major', ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']],
  ['minor', ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']],
]
const BLACK = [['C#', 1], ['D#', 2], ['F#', 4], ['G#', 5], ['A#', 6]] // sharp name, white keys to its left

/**
 * Chord entry: the chart stays in view, this pad stays under it, and a cursor walks from bar to
 * bar. Every tap is already in the chart (Undo takes it back), so there is nothing to confirm:
 * root, type, next, root, type, next. The key on top decides which type a root suggests; changing it
 * here leaves the chords that are already in the chart alone.
 */
export function ChordPad({ chords, meter, selectedKey, onKey, cursor, onCursor, onChange, onPreview, onDone }) {
  const { t, i18n } = useTranslation()
  const [bassMode, setBassMode] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const history = useRef([])
  const bars = useMemo(() => barEntries(chords, meter), [chords, meter])
  const grids = barGrids(meter)
  const chord = chordAt(chords, meter, cursor)
  const pending = isPending(chords, meter, cursor)
  const level = bars[cursor.bar] ? Math.max(barLevel(bars[cursor.bar], meter), cursor.level ?? 0) : 0
  const spelling = spellingForKey(selectedKey)
  const activeType = typeOf(chord)?.id
  const activePc = chord ? noteToPc(bassMode ? (chord.bassNote ?? chord.root) : chord.root) : null

  const remember = () => { history.current = [...history.current.slice(-49), { chords, cursor, key: selectedKey }] }
  const commit = (next, at = cursor) => {
    if (next === chords) return
    remember()
    onChange(next)
    onCursor(at)
  }
  const put = next => { commit(putChord(chords, meter, cursor, next)); onPreview(next) }
  const move = to => { setBassMode(false); onCursor(to) }
  const next = () => move(nextCursor(chords, meter, cursor))
  const prev = () => move(prevCursor(chords, meter, cursor))
  const undo = () => { const last = history.current.pop(); if (last) { onChange(last.chords); onKey(last.key.root, last.key.type); onCursor(last.cursor) } }
  const isKey = (root, type) => type === selectedKey.type && noteToPc(root) === noteToPc(selectedKey.root)
  const pickKey = (root, type) => {
    if (!isKey(root, type)) { remember(); onKey(root, type) }
    setKeyOpen(false)
  }
  const pickNote = sharp => {
    const note = spellNote(sharp, spelling)
    if (bassMode && chord) { put(withBass(chord, note)); setBassMode(false) }
    else put(withRoot(chords, meter, cursor, note, selectedKey))
  }
  const remove = () => {
    const left = deleteBar(chords, meter, cursor.bar)
    commit(left, { ...START, bar: Math.min(cursor.bar, barEntries(left, meter).length - 1) })
  }
  // More chords in the bar: on to its next empty place. Fewer: the chords in between go.
  const divide = to => {
    const at = grids[to].findLast(b => b <= cursor.beat) ?? 0
    if (to < level) {
      const left = coarsenBar(chords, meter, cursor.bar, to)
      const cursorAfter = { bar: cursor.bar, beat: to ? at : 0, level: to }
      if (left === chords) move(cursorAfter)
      else commit(left, cursorAfter)
    } else if (to > level) {
      const taken = bars[cursor.bar].map(c => c.at)
      move({ bar: cursor.bar, beat: grids[to].find(b => b > cursor.beat && !taken.includes(b)) ?? grids[to].find(b => !taken.includes(b)) ?? at, level: to })
    }
  }

  // A computer keyboard works too: letters are roots, arrows walk, Enter is next.
  const keys = useRef(null)
  keys.current = e => {
    if (keyOpen || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, select, textarea')) return
    const k = e.key
    if (/^[a-g]$/i.test(k)) pickNote(k.toUpperCase())
    else if (k === 'ArrowRight' || (k === 'Enter' && !e.target.closest?.('button'))) next()
    else if (k === 'ArrowLeft') prev()
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const on = e => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const hebrew = i18n.language?.startsWith('he')
  const solfege = n => (hebrew ? formatNoteName(n, 'he').split(' — ').find(x => !/^[A-G]/.test(x)) : null)
  const noteKey = (sharp, className, style) => {
    const name = spellNote(sharp, spelling)
    return (
      <button key={sharp} type="button" className={`${className}${activePc === noteToPc(sharp) ? ' active' : ''}`} style={style} aria-label={formatNoteName(name, i18n.language)} aria-pressed={activePc === noteToPc(sharp)} data-testid={`cp-note-${sharp}`} onClick={() => pickNote(sharp)}>
        <b>{prettifyChord(name)}</b>{className === 'cp-white' && solfege(name) && <small>{solfege(name)}</small>}
      </button>
    )
  }

  const where = cursor.bar >= bars.length ? t('backing.newBar') : t('backing.ps.barN', { n: cursor.bar + 1 }) + (level ? ` · ${t('backing.ps.beatN', { n: cursor.beat + 1 })}` : '')

  return (
    <div className="cp" data-testid="chord-pad">
      <div className="cp-head" dir={i18n.dir()}>
        <button type="button" className={`cp-key${keyOpen ? ' active' : ''}`} aria-expanded={keyOpen} onClick={() => setKeyOpen(o => !o)} data-testid="cp-key">
          <span>{t('backing.ps.inKey')} <b><bdi dir="ltr">{prettifyChord(selectedKey.root)}</bdi> {t(`common.${selectedKey.type === 'minor' ? 'minor' : 'major'}`)}</b></span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={keyOpen ? 'M7.400 15.400 12 10.800l4.600 4.600L18 14l-6-6-6 6z' : 'M7.400 8.600 12 13.200l4.600-4.600L18 10l-6 6-6-6z'} /></svg>
        </button>
        <span className="cp-where">{where}</span>
      </div>
      <div className="cp-top">
        <button type="button" className="cp-tool" onClick={undo} disabled={!history.current.length} aria-label={t('backing.ps.undo')} title={t('backing.ps.undo')} data-testid="cp-undo">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.500 8c-2.700 0-5.100 1-6.900 2.600L2 7v9h9l-3.600-3.600A7.900 7.900 0 0 1 20.100 16l2.400-.8A10.500 10.500 0 0 0 12.500 8z" /></svg>
        </button>
        <button type="button" className="cp-tool" onClick={remove} disabled={cursor.bar >= bars.length || bars.length < 2} aria-label={t('backing.deleteBar')} title={t('backing.deleteBar')} data-testid="cp-delete">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.500l-1-1h-5l-1 1H5v2h14V4z" /></svg>
        </button>
        <div className="cp-now" aria-live="polite"><b dir="ltr">{chord ? prettifyChord(chordDisplayName(chord)) : '—'}</b></div>
        <button type="button" className="cp-done" onClick={onDone} data-testid="cp-done">{t('common.done')}</button>
      </div>

      <div className="cp-body">
      {keyOpen && (
        <div className="cp-keys" data-testid="cp-keys">
          {KEYS.map(([type, roots]) => (
            <React.Fragment key={type}>
              <h3>{t(`common.${type}`)}</h3>
              <div dir="ltr">
                {roots.map(r => (
                  <button key={r} type="button" className={isKey(r, type) ? 'active' : ''} aria-pressed={isKey(r, type)} data-testid={`cp-key-${r}-${type}`} onClick={() => pickKey(r, type)}>
                    {prettifyChord(r)}{type === 'minor' ? 'm' : ''}
                  </button>
                ))}
              </div>
            </React.Fragment>
          ))}
          <p>{t('backing.ps.keyHint')}</p>
        </div>
      )}
      <div className={`cp-piano${bassMode ? ' bass' : ''}`} dir="ltr" role="group" aria-label={bassMode ? t('backing.bassNote') : t('common.root')}>
        {WHITE.map(n => noteKey(n, 'cp-white'))}
        {BLACK.map(([n, at]) => noteKey(n, 'cp-black', { left: `${(at / 7) * 100}%` }))}
      </div>

      <div className="cp-types" dir="ltr" role="group" aria-label={t('positions.quality')}>
        {CHORD_FAMILIES.map(f => f.types.map(ty => (
          <button key={ty.id} type="button" data-family={f.id} className={activeType === ty.id ? 'active' : ''} aria-pressed={activeType === ty.id} data-testid={`cp-type-${ty.id}`} onClick={() => put(withType(chords, meter, cursor, ty.id))}>
            {prettifyChord(ty.label)}
          </button>
        )))}
      </div>

      <div className="cp-nav" dir="ltr">
        <button type="button" className="cp-tool" onClick={prev} disabled={cursor.bar === 0 && cursor.beat === 0} aria-label={t('backing.ps.prevBar')} data-testid="cp-prev">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.400 7.400 10.800 12l4.600 4.600L14 18l-6-6 6-6z" /></svg>
        </button>
        <div className="cp-div" role="group" aria-label={t('backing.ps.chordsPerBar')} title={t('backing.ps.chordsPerBar')}>
          {grids.map((grid, i) => (
            <button key={grid.length} type="button" className={i === level ? 'active' : ''} aria-pressed={i === level} aria-label={t('backing.ps.chordsInBar', { count: grid.length })} onClick={() => divide(i)} disabled={cursor.bar >= bars.length} data-testid={`cp-div-${grid.length}`}>{grid.length}</button>
          ))}
        </div>
        <button type="button" className={`cp-opt${bassMode ? ' active' : ''}`} aria-pressed={bassMode} onClick={() => setBassMode(b => !b)} disabled={pending} data-testid="cp-bass">/ {t('backing.ps.bass')}</button>
        <button type="button" className="cp-next" onClick={next} data-testid="cp-next">{t('backing.ps.next')}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.600 16.600 13.200 12 8.600 7.400 10 6l6 6-6 6z" /></svg>
        </button>
      </div>
      </div>
    </div>
  )
}
