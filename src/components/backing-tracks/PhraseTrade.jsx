import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MOOD_IDS } from '../../lib/phrase-engine/profiles.js'
import './PhraseTrade.css'

/** Re-renders only when something visible changed: whose turn, which note, which beat. */
export function usePhraseView(trade) {
  const [view, setView] = useState(null)
  useEffect(() => {
    if (!trade?.active) { setView(null); return undefined }
    let raf = 0, sig = ''
    const loop = () => {
      const v = trade.getView()
      const next = v ? `${v.who}:${v.active}:${Math.floor(v.beat)}:${v.phrase?.turn}` : ''
      if (next !== sig) { sig = next; setView(v) }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [trade?.active, trade?.getView])   // eslint-disable-line react-hooks/exhaustive-deps
  return view
}

const NOW = 'var(--patina, #5cbfa4)', REST = 'var(--phrase-rest, #c98a2b)'

/** Cells of the phrase for the neck: the sounding note is bright, the rest of the line is quiet. */
export function phraseCells(view, mode) {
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

export default function PhraseTrade({ trade, view, isPlaying }) {
  const { t } = useTranslation()
  const { enabled, setEnabled, mode, setMode, bars, setBars, level, setLevel, mood, setMood, volume, setVolume, open, setOpen } = trade
  const tr = key => t(`backing.trade.${key}`)
  const seg = (label, value, set, options) => (
    <div className="pt-group">
      <span className="lf-ctrl-label">{label}</span>
      <div className="pt-seg" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" className={value === v ? 'active' : ''} aria-pressed={value === v} onClick={() => set(v)}>{text}</button>
        ))}
      </div>
    </div>
  )
  return (
    <section className={`pt-root${enabled ? ' on' : ''}`} data-testid="phrase-trade">
      <div className="pt-top">
        <button type="button" className={`pt-btn pt-switch${enabled ? ' active' : ''}`} aria-pressed={enabled}
          data-testid="phrase-trade-toggle" onClick={() => setEnabled(v => !v)}>
          {tr('title')} {enabled ? '●' : ''}
        </button>
        {enabled && (
          <span className={`pt-turn ${view?.who ?? 'wait'}`} data-testid="phrase-turn" data-who={view?.who ?? 'wait'} aria-live="polite">
            {!isPlaying ? tr('pressPlay') : !view ? tr('countIn') : view.who === 'app' ? tr('listen') : tr(mode === 'echo' ? 'repeat' : 'yourTurn')}
            {view && <bdi dir="ltr" className="pt-count">{Array.from({ length: view.turnBeats }, (_, i) => <i key={i} className={i <= Math.floor(view.beat) ? 'done' : ''} />)}</bdi>}
          </span>
        )}
        {enabled && isPlaying && (
          <button type="button" className="pt-btn" aria-expanded={open} onClick={() => setOpen(v => !v)}>{tr('settings')} {open ? '▴' : '▾'}</button>
        )}
        {!enabled && <span className="lf-range-hint">{tr('hint')}</span>}
      </div>
      {enabled && (!isPlaying || open) && (
        <div className="pt-settings">
          {seg(tr('mode'), mode, setMode, [['trade', tr('modeTrade')], ['echo', tr('modeEcho')]])}
          {seg(tr('bars'), bars, setBars, [[1, '1'], [2, '2'], [4, '4']])}
          {seg(tr('level'), level, setLevel, [[1, tr('level1')], [2, tr('level2')], [3, tr('level3')]])}
          <label className="pt-group">
            <span className="lf-ctrl-label">{tr('mood')}</span>
            <select className="lf-select" data-testid="phrase-mood" value={mood} onChange={e => setMood(e.target.value)}>
              {['auto', ...MOOD_IDS].map(id => <option key={id} value={id}>{tr(`moods.${id}`)}</option>)}
            </select>
          </label>
          <label className="pt-group">
            <span className="lf-ctrl-label">{tr('volume')}</span>
            <input type="range" min="0" max="1" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))} />
          </label>
        </div>
      )}
    </section>
  )
}
