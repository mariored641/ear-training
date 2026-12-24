import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MOOD_IDS } from '../../lib/phrase-engine/profiles.js'
import { ALL_SCALES_MAP } from '../../constants/allScalesData'
import { noteToPc } from '../../constants/neckShapes.js'
import { Segmented } from './LiveFretboard.jsx'
import './PhraseTrade.css'

/** Re-renders only when something visible changed: whose turn, which note, which beat. */
function usePhraseView(trade) {
  const [view, setView] = useState(null)
  useEffect(() => {
    if (!trade.active) { setView(null); return undefined }
    let raf = 0, sig = ''
    const loop = () => {
      const v = trade.getView()
      const next = v ? `${v.who}:${v.active}:${Math.floor(v.beat)}:${v.phrase?.turn}` : ''
      if (next !== sig) { sig = next; setView(v) }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [trade.active, trade.getView])   // eslint-disable-line react-hooks/exhaustive-deps
  return view
}

const NOW = 'var(--seg-now-bg, #5cbfa4)', REST = 'var(--phrase-rest, #c98a2b)'

/** Cells of the phrase for the neck: the sounding note is bright, the rest of the line is quiet. */
function phraseCells(view, mode) {
  if (!view?.phrase || (view.who === 'you' && mode !== 'echo')) return null
  const map = new Map()
  const put = (s, f, v) => map.set(`${s}-${f}`, v)
  view.phrase.notes.forEach(n => {
    put(n.s, n.f, { label: '', color: REST })
    if (n.x) put(n.x.s, n.x.f, { label: '', color: REST })
  })
  const now = view.who === 'app' ? view.phrase.notes[view.active] : null
  if (now) {
    put(now.s, now.f, { label: now.bend ? '↑' : now.vib ? '~' : '●', color: NOW })
    if (now.x) put(now.x.s, now.x.f, { label: '●', color: NOW })
  }
  return map
}

/**
 * Ties the improviser to the neck: it plays exactly where the student practises (position / fret range /
 * strings) and on the scale the student picked; with no scale picked it follows the harmony.
 * @returns {{ view, cells, turn, fret }} whose turn it is, the phrase as marked cells of the neck, and
 *          the middle of the hand position it is played in
 */
export function usePhraseNeck(trade, neck) {
  const { shape, positionsMode, hasRange, fretRangeStart, fretRangeEnd, activeStrings, globalScaleId, globalRoot, polyscaleEnabled, emphasis } = neck
  const { setNeck } = trade
  useEffect(() => {
    const intervals = positionsMode || polyscaleEnabled ? null : ALL_SCALES_MAP[globalScaleId]?.intervals
    const range = !positionsMode && hasRange
    setNeck({
      area: {
        cells: shape ? [...shape.cells] : null,
        fretFrom: range ? fretRangeStart : null,
        fretTo: range ? fretRangeEnd : null,
        strings: activeStrings ? [...activeStrings] : null,
      },
      // 'auto' root: the scale moves with the chords, so it goes as intervals from the chord root.
      scale: !intervals ? null : globalRoot === 'auto' ? { follow: intervals } : intervals.map(i => (noteToPc(globalRoot) + i) % 12),
      pentatonic: emphasis === 'pentatonic',
    })
  }, [setNeck, shape, positionsMode, hasRange, fretRangeStart, fretRangeEnd, activeStrings, globalScaleId, globalRoot, polyscaleEnabled, emphasis])
  const view = usePhraseView(trade)
  const cells = useMemo(() => phraseCells(view, trade.mode), [view, trade.mode])
  const { hand, turn = null } = view?.phrase ?? {}
  return { view, cells, turn, fret: hand ? (hand.from + hand.to) / 2 : null }
}

/** On/off, small enough to sit in the status line over the neck. */
export function PhraseChip({ trade }) {
  const { t } = useTranslation()
  return (
    <button type="button" className={`pt-chip${trade.enabled ? ' active' : ''}`} aria-pressed={trade.enabled} title={t('backing.trade.hint')}
      data-testid="phrase-trade-toggle" onClick={() => trade.setEnabled(v => !v)}>{t('backing.trade.title')}</button>
  )
}

/** Whose turn it is, readable from behind a guitar. */
export function PhraseTurn({ trade, view, isPlaying }) {
  const { t } = useTranslation()
  const key = !isPlaying ? 'pressPlay' : !view ? 'countIn' : view.who === 'app' ? 'listen' : trade.mode === 'echo' ? 'repeat' : 'yourTurn'
  return (
    <div className={`pt-turn ${view?.who ?? 'wait'}`} data-testid="phrase-turn" data-who={view?.who ?? 'wait'} aria-live="polite">
      <span>{t(`backing.trade.${key}`)}</span>
      {view && <bdi dir="ltr" className="pt-count">{Array.from({ length: view.turnBeats }, (_, i) => <i key={i} className={i <= Math.floor(view.beat) ? 'done' : ''} />)}</bdi>}
    </div>
  )
}

/** The section in the drawer's practice tab. */
export function PhraseSettings({ trade }) {
  const { t, i18n } = useTranslation()
  const { enabled, setEnabled, mode, setMode, bars, setBars, level, setLevel, mood, setMood, volume, setVolume } = trade
  const tr = key => t(`backing.trade.${key}`)
  const row = (label, value, onPick, options) => (
    <div className="lf-settings-row">
      <span className="lf-ctrl-label">{label}</span>
      <Segmented label={label} value={value} onPick={onPick} options={options} />
    </div>
  )
  return (
    <section className="ps-form pt-settings" dir={i18n.dir()} data-testid="phrase-settings">
      <button type="button" className={`lf-toggle${enabled ? ' on' : ''}`} aria-pressed={enabled} onClick={() => setEnabled(v => !v)}>
        <span><b>{tr('title')}</b><small>{tr('hint')}</small></span>
        <span className="lf-toggle-state">{enabled ? t('common.on') : t('common.off')}</span>
      </button>
      {enabled && (
        <>
          {row(tr('mode'), mode, setMode, [['trade', tr('modeTrade')], ['echo', tr('modeEcho')]])}
          {row(tr('bars'), bars, setBars, [[1, '1'], [2, '2'], [4, '4']])}
          {row(tr('level'), level, setLevel, [[1, tr('level1')], [2, tr('level2')], [3, tr('level3')]])}
          <label className="lf-settings-row">
            <span className="lf-ctrl-label">{tr('mood')}</span>
            <select className="lf-select" data-testid="phrase-mood" value={mood} onChange={e => setMood(e.target.value)}>
              {['auto', ...MOOD_IDS].map(id => <option key={id} value={id}>{tr(`moods.${id}`)}</option>)}
            </select>
          </label>
          <label className="lf-settings-row">
            <span className="lf-ctrl-label">{tr('volume')}</span>
            <input type="range" className="pt-volume" dir="ltr" min="0" max="1" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))} />
          </label>
        </>
      )}
    </section>
  )
}
