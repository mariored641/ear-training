import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { tabItems } from '../../lib/phrase-engine/notation.js'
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

const NOW = 'var(--phrase-now, #0b8f72)', REST = 'var(--phrase-rest, #c98a2b)'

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

const ROW = 13, TOP = 20, PAD = 16

const NARROW = '(max-width: 600px)'

function Tab({ phrase, view, bpb }) {
  const items = useMemo(() => tabItems(phrase.notes), [phrase])
  const narrow = typeof window !== 'undefined' && window.matchMedia(NARROW).matches
  const barsPerRow = narrow ? 1 : 2
  const rows = Math.ceil(phrase.beats / (bpb * barsPerRow))
  const rowBeats = Math.min(phrase.beats, bpb * barsPerRow)
  const W = rowBeats <= bpb ? 340 : 640, H = TOP + ROW * 5 + 8
  const x = beat => PAD + (beat / rowBeats) * (W - PAD - 8) + 8
  return Array.from({ length: rows }, (_, r) => {
    const own = items.filter(n => Math.floor(n.beat / rowBeats) === r)
    const head = view?.who === 'app' && Math.floor(view.beat / rowBeats) === r ? view.beat - r * rowBeats : null
    return (
      <svg key={r} className="pt-tab" viewBox={`0 0 ${W} ${H}`} direction="ltr" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map(s => <line key={s} x1={PAD} x2={W - 4} y1={TOP + s * ROW} y2={TOP + s * ROW} className="pt-string" />)}
        {Array.from({ length: Math.floor(rowBeats / bpb) + 1 }, (_, b) => (
          <line key={b} x1={b ? x(b * bpb) - 8 : PAD} x2={b ? x(b * bpb) - 8 : PAD} y1={TOP} y2={TOP + ROW * 5} className="pt-bar" />
        ))}
        {head !== null && <rect x={x(Math.floor(head)) - 9} y={TOP - 4} width={(W - PAD - 8) / rowBeats} height={ROW * 5 + 8} className="pt-head" />}
        {own.map(n => {
          const cx = x(n.beat - r * rowBeats), y = TOP + (n.s - 1) * ROW
          const prev = items[n.i - 1]
          const px = prev && Math.floor(prev.beat / rowBeats) === r ? x(prev.beat - r * rowBeats) : cx - 16
          const on = view?.who === 'app' && view.active === n.i
          const label = n.link === 'r' ? `(${n.f})` : String(n.f)
          return (
            <g key={n.i} className={on ? 'pt-note on' : 'pt-note'}>
              {(n.link === 'h' || n.link === 'p' || n.link === 'r') && <path d={`M${px + 3} ${y - 7} Q${(px + cx) / 2} ${y - 13} ${cx - 3} ${y - 7}`} className="pt-slur" />}
              {n.link === 's' && <line x1={px + 7} x2={cx - 7} y1={y + 3} y2={y - 3} className="pt-slur" />}
              {n.grace > 0 && <line x1={cx - 15} x2={cx - 7} y1={y + 4} y2={y - 3} className="pt-slur" />}
              {n.bend && (
                <>
                  <path d={`M${cx + 6} ${y - 1} Q${cx + 13} ${y - 1} ${cx + 13} ${y - 11} m-3 3 l3 -4 l3 4`} className="pt-slur" />
                  <text x={cx + 17} y={y - 7} className="pt-mark">{n.bend === 'full' ? '1' : n.bend}</text>
                </>
              )}
              {n.vib && <text x={cx + (n.bend ? 18 : 8)} y={y + 4} className="pt-mark">∿</text>}
              {n.x && <><rect x={cx - 7} y={TOP + (n.x.s - 1) * ROW - 6} width="14" height="12" className="pt-back" /><text x={cx} y={TOP + (n.x.s - 1) * ROW + 4.5} className="pt-fret">{n.x.f}</text></>}
              <rect x={cx - label.length * 4 - 2} y={y - 6} width={label.length * 8 + 4} height="12" rx="3" className="pt-back" />
              <text x={cx} y={y + 4.5} className="pt-fret">{label}</text>
            </g>
          )
        })}
      </svg>
    )
  })
}

export default function PhraseTrade({ trade, view, isPlaying, beatsPerBar }) {
  const { t } = useTranslation()
  const { enabled, setEnabled, mode, setMode, bars, setBars, level, setLevel, mood, setMood, volume, setVolume, phrase, open, setOpen } = trade
  const tr = key => t(`backing.trade.${key}`)
  const seg = (label, value, set, options) => (
    <div className="lf-ctrl-group">
      <span className="lf-ctrl-label">{label}</span>
      <div className="pt-seg" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" className={value === v ? 'active' : ''} aria-pressed={value === v} onClick={() => set(v)}>{text}</button>
        ))}
      </div>
    </div>
  )
  const showTab = enabled && phrase
  return (
    <section className={`pt-root${enabled ? ' on' : ''}`} data-testid="phrase-trade">
      <div className="pt-top">
        <button type="button" className={`lf-poly-btn pt-switch${enabled ? ' active' : ''}`} aria-pressed={enabled}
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
          <button type="button" className="lf-poly-btn" aria-expanded={open} onClick={() => setOpen(v => !v)}>{tr('settings')} {open ? '▴' : '▾'}</button>
        )}
        {!enabled && <span className="lf-range-hint">{tr('hint')}</span>}
      </div>
      {showTab && <div className="pt-paper" dir="ltr" style={{ maxWidth: phrase.beats <= beatsPerBar ? 420 : 720 }} data-testid="phrase-tab"><Tab phrase={phrase} view={view} bpb={beatsPerBar} /></div>}
      {enabled && (!isPlaying || open) && (
        <div className="pt-settings">
          {seg(tr('mode'), mode, setMode, [['trade', tr('modeTrade')], ['echo', tr('modeEcho')]])}
          {seg(tr('bars'), bars, setBars, [[1, '1'], [2, '2'], [4, '4']])}
          {seg(tr('level'), level, setLevel, [[1, tr('level1')], [2, tr('level2')], [3, tr('level3')]])}
          <label className="lf-ctrl-group">
            <span className="lf-ctrl-label">{tr('mood')}</span>
            <select className="lf-select" data-testid="phrase-mood" value={mood} onChange={e => setMood(e.target.value)}>
              {['auto', ...MOOD_IDS].map(id => <option key={id} value={id}>{tr(`moods.${id}`)}</option>)}
            </select>
          </label>
          <label className="lf-ctrl-group">
            <span className="lf-ctrl-label">{tr('volume')}</span>
            <input type="range" min="0" max="1" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))} />
          </label>
        </div>
      )}
    </section>
  )
}
