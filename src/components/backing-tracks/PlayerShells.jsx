import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatNoteName } from '../../i18n/musicTerms'
import { persistLanguage } from '../../i18n'
import { setTheme, useTheme } from '../../theme'
import {
  useNeck, NeckStage, NeckModeSwitch, PositionPicker, ScalePicker, NeckOptions,
  ScaleOptions, RootOptions, Segmented, GearIcon,
} from './LiveFretboard.jsx'
import './PlayerShells.css'

/**
 * Three ways to arrange the same player. The engine, the neck and every setting are shared; a shell
 * only decides what is on screen while the student plays, and where the rest waits.
 *
 *   stage  — playing hides everything but the chords, the neck and Stop. A tap brings controls back.
 *   drawer — one tab bar; every setting lives in one drawer. The neck shrinks beside it, never covered.
 *   touch  — no settings screen for the basics: tap the thing itself (style, key, scale, chord).
 *
 * `p` is the bundle BackingPlayer builds; elements in it keep their identity while the neck re-renders.
 */
export function PlayerShell({ layout, p }) {
  const neck = useNeck(p.neckProps)
  const Shell = SHELLS[layout]
  return <Shell p={p} neck={neck} />
}

const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
const I = {
  play: 'M8 5v14l11-7z',
  stop: 'M6 6h12v12H6z',
  neck: 'M2 5h20v14H2V5zm2 2v2h3V7H4zm5 0v2h6V7H9zm8 0v2h3V7h-3zM4 11v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3zM4 15v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3z',
  chart: 'M3 4h8v7H3V4zm10 0h8v7h-8V4zM3 13h8v7H3v-7zm10 0h8v7h-8v-7z',
  mixer: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  practice: 'M5 13.180v4L12 21l7-3.820v-4L12 17l-7-3.820zM12 3L1 9l11 6 9-4.910V17h2V9L12 3z',
  songs: 'M12 3v10.550A4 4 0 1 0 14 17V7h4V3h-6z',
  more: 'M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  track: 'M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z',
  up: 'M7.400 15.400 12 10.800l4.600 4.600L18 14l-6-6-6 6z',
  down: 'M7.400 8.600 12 13.200l4.600-4.600L18 10l-6 6-6-6z',
  prev: 'M15.400 7.400 10.800 12l4.600 4.600L14 18l-6-6 6-6z',
  next: 'M8.600 16.600 13.200 12 8.600 7.400 10 6l6 6-6 6z',
  close: 'M19 6.400 17.600 5 12 10.600 6.400 5 5 6.400 10.600 12 5 17.600 6.400 19 12 13.400 17.600 19 19 17.600 13.400 12z',
}

/** Sheets and popovers sit above the page header, but inside the page, where its colour variables live. */
const pageHost = () => document.querySelector('.backing-tracks-page') ?? document.body

/** A phone on its side: height is scarce, so status and pickers leave the column of the neck. */
const SHORT = '(max-height: 500px) and (min-width: 600px)'
function useShort() {
  const [short, setShort] = useState(() => window.matchMedia(SHORT).matches)
  useEffect(() => {
    const query = window.matchMedia(SHORT)
    const onChange = () => setShort(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return short
}

/* ── Shared pieces ─────────────────────────────────────────── */

function PlayButton({ p }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      className={`ps-play${p.isPlaying ? ' playing' : ''}`}
      onClick={p.playStop}
      disabled={p.isLoading}
      aria-label={p.isPlaying ? t('common.stop') : t('common.play')}
      data-testid="ps-play"
    >
      {p.isLoading ? <span className="ps-spin" /> : <Icon d={p.isPlaying ? I.stop : I.play} />}
    </button>
  )
}

function IconButton({ icon, label, active, dot, className = '', ...rest }) {
  return (
    <button type="button" className={`ps-icon${active ? ' active' : ''}${dot ? ' dot' : ''} ${className}`} aria-label={label} title={label} aria-pressed={active} {...rest}>
      {icon === 'gear' ? <GearIcon /> : <Icon d={I[icon]} />}
    </button>
  )
}

/** Chart (edit the chords) <-> neck. */
function ViewSwitch({ p }) {
  const { t } = useTranslation()
  return (
    <Segmented
      className="ps-view"
      label={t('backing.ps.view')}
      options={[['neck', t('backing.ps.neck'), 'ps-view-neck'], ['chart', t('backing.ps.chords'), 'ps-view-chart']]}
      value={p.neckOpen ? 'neck' : 'chart'}
      onPick={v => p.setNeckView(v === 'neck')}
    />
  )
}

const Main = ({ p, neck, onSegment }) => (p.neckOpen ? <NeckStage neck={neck} fill onSegment={onSegment} /> : p.chart)

/** What sounds: scale name on one side, section and bar on the other. */
const StatusLine = ({ p, neck }) => (
  <div className="ps-status" dir={neck.i18n.dir()}>
    {p.neckOpen && neck.scaleLabel && <span className="ps-scale">{neck.scaleLabel}</span>}
    <span className="ps-count">{p.status}</span>
  </div>
)

function Stepper({ label, value, onDown, onUp, children }) {
  const { t } = useTranslation()
  return (
    <div className="ps-row">
      <span className="ps-label">{label}</span>
      <div className="ps-stepper" dir="ltr">
        <button type="button" onClick={onDown} aria-label={`${label}: ${t('backing.ps.less')}`}>−</button>
        <output>{value}</output>
        <button type="button" onClick={onUp} aria-label={`${label}: ${t('backing.ps.more')}`}>+</button>
      </div>
      {children}
    </div>
  )
}

const TempoControl = ({ p }) => {
  const { t } = useTranslation()
  return (
    <>
      <Stepper label={t('backing.tempo')} value={p.tempo} onDown={() => p.setTempo(Math.max(20, p.tempo - 2))} onUp={() => p.setTempo(Math.min(300, p.tempo + 2))}>
        {p.baseTempo > 0 && p.baseTempo !== p.tempo && (
          <button type="button" className="ps-link" onClick={() => p.setTempo(p.baseTempo)}>{t('backing.baseTempo')} · {p.baseTempo}</button>
        )}
      </Stepper>
      <input type="range" className="ps-slider" dir="ltr" min="40" max="260" value={p.tempo} aria-label={t('backing.tempo')} onChange={e => p.setTempo(Number(e.target.value))} />
    </>
  )
}

const RepeatsControl = ({ p }) => {
  const { t } = useTranslation()
  return <Stepper label={t('backing.repeats')} value={p.maxLoops === 0 ? '∞' : p.maxLoops} onDown={() => p.setMaxLoops(Math.max(0, p.maxLoops - 1))} onUp={() => p.setMaxLoops(p.maxLoops + 1)} />
}

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const KeyControl = ({ p, onPicked }) => {
  const { t, i18n } = useTranslation()
  return (
    <div className="ps-keys" role="group" aria-label={t('backing.transposition')} dir="ltr">
      {KEYS.map(k => (
        <button key={k} type="button" className={p.selectedKey.root === k ? 'active' : ''} aria-pressed={p.selectedKey.root === k} onClick={() => { p.setKey(k, p.selectedKey.type); onPicked?.() }}>
          {formatNoteName(k, i18n.language).split(' — ').at(i18n.language === 'he' ? 0 : -1)}
        </button>
      ))}
    </div>
  )
}

const NeckSettings = ({ p, neck, withPicker = true }) => (
  <div className="ps-form" dir={neck.i18n.dir()}>
    {withPicker && (
      <div className="ps-picker">
        <NeckModeSwitch neck={neck} />
        {neck.positionsMode ? <PositionPicker neck={neck} /> : <ScalePicker neck={neck} onOpenPolyscale={p.openPolyscale} />}
      </div>
    )}
    <NeckOptions neck={neck} onOpenPolyscale={p.openPolyscale} />
  </div>
)

function TrackSettings({ p }) {
  const { t, i18n } = useTranslation()
  const [picking, setPicking] = useState(false)
  if (picking) return p.renderGenre(() => setPicking(false))
  return (
    <div className="ps-form" dir={i18n.dir()}>
      <div className="ps-row">
        <span className="ps-label">{t('backing.style')}</span>
        <button type="button" className="ps-value" onClick={() => setPicking(true)}>{p.StyleIcon && <p.StyleIcon />}<span>{p.styleName}</span><Icon d={I.down} /></button>
      </div>
      <TempoControl p={p} />
      <RepeatsControl p={p} />
      <span className="ps-label">{t('backing.transposition')}</span>
      <KeyControl p={p} />
    </div>
  )
}

/** Export, wood and language: rarely needed, so they sit together at the end. */
function MoreSettings({ p }) {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  return (
    <div className="ps-form" dir={i18n.dir()}>
      <div className="ps-row">
        <span className="ps-label">{t('theme.label')}</span>
        <Segmented label={t('theme.label')} options={[['light', t('theme.light')], ['dark', t('theme.dark')]]} value={theme} onPick={setTheme} />
      </div>
      <div className="ps-row">
        <span className="ps-label">{t('language.label')}</span>
        <Segmented label={t('language.label')} options={[['he', 'עברית'], ['en', 'English']]} value={i18n.language?.startsWith('en') ? 'en' : 'he'} onPick={persistLanguage} />
      </div>
      <button type="button" className="ps-value ps-value--wide" data-testid="open-video-export" onClick={p.openExport}>🎬 <span>{t('backing.videoExport.title')}</span></button>
    </div>
  )
}

const TABS = [['neck', 'neck'], ['track', 'track'], ['practice', 'practice'], ['mixer', 'mixer'], ['songs', 'songs'], ['more', 'more']]

function TabBar({ tab, onTab, p }) {
  const { t } = useTranslation()
  return (
    <div className="ps-tabs" role="tablist">
      {TABS.map(([id, icon]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} className={`${tab === id ? 'active' : ''}${id === 'practice' && p.practiceActive ? ' dot' : ''}`} data-testid={`ps-tab-${id}`} onClick={() => onTab(id)}>
          <Icon d={I[icon]} /><span>{t(`backing.ps.tab.${id}`)}</span>
        </button>
      ))}
    </div>
  )
}

function TabContent({ tab, p, neck, onLoaded }) {
  return (
    <div className="ps-tab-content" role="tabpanel">
      {tab === 'neck' && <NeckSettings p={p} neck={neck} />}
      {tab === 'track' && <TrackSettings p={p} />}
      {tab === 'practice' && p.practice}
      {tab === 'mixer' && p.mixer}
      {tab === 'songs' && p.renderSongs(onLoaded)}
      {tab === 'more' && <MoreSettings p={p} />}
    </div>
  )
}

/**
 * Escape and the phone's Back button close what is open before they leave the page. Opening adds one
 * history entry; closing any other way takes it back, a tick later, so that one panel replacing
 * another (or React's double mount in development) keeps the same entry.
 */
let pendingBack = null
function useDismiss(open, close) {
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    if (!open) return undefined
    if (pendingBack) { clearTimeout(pendingBack); pendingBack = null }
    else window.history.pushState({ ...window.history.state, psOpen: true }, '')
    let popped = false
    const onKey = e => { if (e.key === 'Escape') closeRef.current() }
    const onPop = () => { popped = true; closeRef.current() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('popstate', onPop)
      if (popped) return
      pendingBack = setTimeout(() => { pendingBack = null; if (window.history.state?.psOpen) window.history.back() }, 0)
    }
  }, [open])
}

const Header = ({ p, children }) => p.headerSlot && createPortal(<div className="ps-head">{children}</div>, p.headerSlot)

const StyleChip = ({ p, ...rest }) => (
  <button type="button" className="ps-chip ps-chip--style" {...rest}>{p.StyleIcon && <p.StyleIcon />}<span>{p.styleName}</span></button>
)

const keyText = (p, i18n) => {
  const name = formatNoteName(p.selectedKey.root, i18n.language)
  return (i18n.language?.startsWith('he') ? name.split(' — ')[0] : name) + (p.selectedKey.type === 'minor' ? (i18n.language?.startsWith('he') ? ' מינור' : 'm') : '')
}

/* ── 1. Stage ──────────────────────────────────────────────── */

function StageShell({ p, neck }) {
  const { t, i18n } = useTranslation()
  const [controls, setControls] = useState(true)
  const [tab, setTab] = useState(null)
  const short = useShort()
  const focus = p.isPlaying && !controls && !tab
  useDismiss(!!tab, () => setTab(null))

  // The band starts: controls leave the screen. It stops: they are back.
  useEffect(() => {
    if (!p.isPlaying) { setControls(true); return undefined }
    const timer = setTimeout(() => setControls(false), 900)
    return () => clearTimeout(timer)
  }, [p.isPlaying])

  useEffect(() => {
    document.body.classList.toggle('ps-focus', focus)
    return () => document.body.classList.remove('ps-focus')
  }, [focus])

  const { positionsMode, positionGroup, activePosition, setPosition, positionLabel } = neck
  const step = by => {
    const list = positionGroup.shapes
    setPosition(list[(list.indexOf(activePosition) + by + list.length) % list.length])
  }
  const onStageTap = e => {
    if (!p.isPlaying || e.target.closest('button, select, input, a')) return
    setControls(c => !c)
  }

  return (
    <div className={`ps ps--stage${focus ? ' focus' : ''}`}>
      <Header p={p}>
        <StyleChip p={p} onClick={() => setTab('track')} />
        {short && <StatusLine p={p} neck={neck} />}
        <IconButton icon="songs" label={t('backing.templates')} onClick={() => setTab('songs')} data-testid="ps-songs" />
        <IconButton icon="gear" label={t('backing.ps.settings')} onClick={() => setTab('neck')} data-testid="ps-settings" />
      </Header>

      <div className="ps-main" onClick={onStageTap}>
        {!focus && !short && <StatusLine p={p} neck={neck} />}
        <div className="ps-stage"><Main p={p} neck={neck} /></div>
        {!focus && p.neckOpen && (
          <div className="ps-picker" dir={i18n.dir()}>
            <NeckModeSwitch neck={neck} />
            {positionsMode ? <PositionPicker neck={neck} /> : <ScalePicker neck={neck} onOpenPolyscale={p.openPolyscale} />}
          </div>
        )}
      </div>

      <div className="ps-bar">
        {focus ? (
          <>
            {p.neckOpen && positionsMode
              ? (
                <div className="ps-pos-step" dir="ltr">
                  <IconButton icon="prev" label={t('backing.ps.prevPosition')} onClick={() => step(-1)} />
                  <span><small>{t(`backing.ps.family.${positionGroup.id}`)}</small>{positionLabel(activePosition)}</span>
                  <IconButton icon="next" label={t('backing.ps.nextPosition')} onClick={() => step(1)} />
                </div>
              )
              : <span className="ps-scale">{neck.scaleLabel}</span>}
            <PlayButton p={p} />
            <button type="button" className="ps-show" onClick={() => setControls(true)} data-testid="ps-show-controls"><Icon d={I.up} /><span>{t('backing.ps.controls')}</span></button>
          </>
        ) : (
          <>
            <div className="ps-facts">
              <button type="button" className="ps-chip" onClick={() => setTab('track')}>{keyText(p, i18n)}</button>
              <button type="button" className="ps-chip" onClick={() => setTab('track')}>{p.tempo}<span className="ps-unit"> bpm</span></button>
            </div>
            <PlayButton p={p} />
            <ViewSwitch p={p} />
          </>
        )}
      </div>

      {tab && createPortal(
        <div className="ps-scrim" onClick={() => setTab(null)}>
          <div className="ps-sheet" role="dialog" aria-label={t('backing.ps.settings')} onClick={e => e.stopPropagation()}>
            <div className="ps-sheet-head">
              <TabBar tab={tab} onTab={setTab} p={p} />
              <IconButton icon="close" label={t('backing.ps.close')} onClick={() => setTab(null)} data-testid="ps-close" />
            </div>
            <TabContent tab={tab} p={{ ...p, openPolyscale: () => { setTab(null); p.openPolyscale() }, openExport: () => { setTab(null); p.openExport() } }} neck={neck} onLoaded={() => setTab(null)} />
          </div>
        </div>,
        pageHost(),
      )}
    </div>
  )
}

/* ── 2. Drawer ─────────────────────────────────────────────── */

function DrawerShell({ p, neck }) {
  const { t, i18n } = useTranslation()
  const [tab, setTab] = useState(() => (window.innerWidth >= 1000 && window.innerHeight > 600 ? 'neck' : null))
  const short = useShort()
  const onTab = id => setTab(prev => (prev === id ? null : id))
  useDismiss(!!tab && window.innerWidth < 1000, () => setTab(null))
  return (
    <div className={`ps ps--drawer${tab ? ' open' : ''}`}>
      <Header p={p}>
        <StyleChip p={p} onClick={() => setTab('track')} />
        {short && <StatusLine p={p} neck={neck} />}
        <ViewSwitch p={p} />
      </Header>
      <div className="ps-main">
        {!short && <StatusLine p={p} neck={neck} />}
        <div className="ps-stage"><Main p={p} neck={neck} /></div>
      </div>
      <div className="ps-transport">
        <button type="button" className="ps-chip" onClick={() => setTab('track')}>{keyText(p, i18n)}</button>
        <PlayButton p={p} />
        <button type="button" className="ps-chip" onClick={() => setTab('track')}>{p.tempo} bpm</button>
      </div>
      <div className="ps-drawer">
        <TabBar tab={tab} onTab={onTab} p={p} />
        {tab && (
          <>
            <button type="button" className="ps-drawer-close" onClick={() => setTab(null)} data-testid="ps-close"><Icon d={I.down} /><span>{t('backing.ps.close')}</span></button>
            <TabContent key={tab} tab={tab} p={p} neck={neck} onLoaded={() => { if (window.innerWidth < 1000) setTab(null) }} />
          </>
        )}
      </div>
    </div>
  )
}

/* ── 3. Touch ──────────────────────────────────────────────── */

/** A card that opens next to what was tapped, and stays inside the screen. */
function Popover({ anchor, title, onClose, wide, children }) {
  const { t, i18n } = useTranslation()
  const ref = useRef(null)
  const [pos, setPos] = useState(null)
  useDismiss(true, onClose)
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect()
      const vw = window.innerWidth, vh = window.innerHeight
      const width = Math.min(vw - 16, wide ? 460 : 360)
      const below = vh - a.bottom - 16, above = a.top - 16
      const height = ref.current.scrollHeight + 2
      const down = below >= Math.min(height, 260) || below >= above
      setPos({
        width,
        left: Math.max(8, Math.min(vw - width - 8, a.left + a.width / 2 - width / 2)),
        maxHeight: Math.max(160, down ? below : above),
        ...(down ? { top: a.bottom + 8 } : { bottom: vh - a.top + 8 }),
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor, wide])
  return createPortal(
    <div className="ps-pop-layer" onClick={onClose}>
      <div className="ps-pop" ref={ref} role="dialog" aria-label={title} dir={i18n.dir()} style={pos ?? { visibility: 'hidden' }} onClick={e => e.stopPropagation()}>
        <div className="ps-pop-head"><h2>{title}</h2><IconButton icon="close" label={t('backing.ps.close')} onClick={onClose} data-testid="ps-close" /></div>
        {children}
      </div>
    </div>,
    pageHost(),
  )
}

/** The scale over one chord: the per-chord table, one chord at a time, where the chord is. */
function ChordScale({ p, neck, from, to, onDone }) {
  const { t, scaleName, i18n } = neck
  const entry = (p.polyscale.enabled && p.polyscale.map[from]) || { scaleId: null, root: 'auto' }
  const set = patch => {
    const map = p.polyscale.enabled ? { ...p.polyscale.map } : {}
    for (let i = from; i <= to; i++) map[i] = { ...entry, ...patch }
    p.setPolyscale({ enabled: Object.values(map).some(e => e.scaleId), map })
    neck.setNeckMode('free')
  }
  return (
    <div className="ps-form">
      <label className="lf-settings-row">
        <span className="lf-ctrl-label">{t('backing.ps.scaleOverChord')}</span>
        <select className="lf-select" value={entry.scaleId || ''} onChange={e => set({ scaleId: e.target.value || null })} data-testid="ps-chord-scale">
          <option value="">{t('backing.videoExport.keyScaleAuto')}</option>
          <ScaleOptions t={t} scaleName={scaleName} />
        </select>
      </label>
      {entry.scaleId && (
        <label className="lf-settings-row">
          <span className="lf-ctrl-label">{t('common.root')}</span>
          <select className="lf-select" value={entry.root} onChange={e => set({ root: e.target.value })}>
            <option value="auto">{t('backing.ps.chordRoot')}</option>
            <RootOptions i18n={i18n} />
          </select>
        </label>
      )}
      <button type="button" className="lf-action-btn" onClick={() => { onDone(); p.setNeckView(false) }}>{t('backing.ps.editChords')}</button>
    </div>
  )
}

function TouchShell({ p, neck }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(null) // { id, anchor, from?, to? }
  const short = useShort()
  const close = useCallback(() => setOpen(null), [])
  const opener = id => ({
    onClick: e => { e.stopPropagation(); const anchor = e.currentTarget; setOpen(prev => (prev?.id === id ? null : { id, anchor })) },
    'aria-expanded': open?.id === id,
    'data-testid': `ps-open-${id}`,
  })
  const onSegment = useCallback((from, to, anchor) => setOpen({ id: 'chord', anchor, from, to }), [])
  const { positionsMode, positionLabel, activePosition, positionGroup, scaleLabel } = neck
  const on = id => (open?.id === id ? ' active' : '')
  const titles = {
    style: t('backing.style'), key: t('backing.transposition'), tempo: t('backing.tempo'), scale: t('positions.scale'), position: t('backing.neckMode.label'),
    labels: t('backing.neckSettings'), songs: t('backing.templates'), mixer: t('backing.mixer'), practice: t('backing.practice'), more: t('backing.ps.tab.more'),
    chord: open?.id === 'chord' ? p.chordName(open.from) : '',
  }
  const says = p.neckOpen && (
    <div className="ps-says" dir={i18n.dir()}>
      <button type="button" className={`ps-say${on('scale')}`} {...opener('scale')}><span>{scaleLabel}</span><Icon d={I.down} /></button>
      <button type="button" className={`ps-say${on('position')}`} {...opener('position')}>
        {positionsMode ? <>{t(`backing.ps.family.${positionGroup.id}`)} <b dir="ltr">{positionLabel(activePosition)}</b></> : t('backing.neckMode.free')}<Icon d={I.down} />
      </button>
      <IconButton icon="gear" label={t('backing.neckSettings')} active={open?.id === 'labels'} {...opener('labels')} />
    </div>
  )
  return (
    <div className={`ps ps--touch${p.isPlaying ? ' playing' : ''}`}>
      <Header p={p}>
        <StyleChip p={p} {...opener('style')} />
        {short && says}
        <button type="button" className={`ps-chip${on('key')}`} {...opener('key')}>{keyText(p, i18n)}</button>
        <button type="button" className={`ps-chip${on('tempo')}`} {...opener('tempo')}>{p.tempo}</button>
      </Header>
      <div className="ps-main">
        {!short && says}
        <div className="ps-stage"><Main p={p} neck={neck} onSegment={onSegment} /></div>
      </div>
      <div className="ps-bar">
        <IconButton icon="songs" label={t('backing.templates')} active={open?.id === 'songs'} {...opener('songs')} />
        <IconButton icon="mixer" label={t('backing.mixer')} active={open?.id === 'mixer'} {...opener('mixer')} />
        <PlayButton p={p} />
        <IconButton icon="practice" label={t('backing.practice')} active={open?.id === 'practice'} dot={p.practiceActive} {...opener('practice')} />
        <IconButton icon={p.neckOpen ? 'chart' : 'neck'} label={p.neckOpen ? t('backing.ps.chords') : t('backing.ps.neck')} onClick={() => p.setNeckView(!p.neckOpen)} data-testid="ps-view-toggle" />
        <IconButton icon="more" label={t('backing.ps.tab.more')} active={open?.id === 'more'} {...opener('more')} />
      </div>
      {open && (
        <Popover key={open.id} anchor={open.anchor} title={titles[open.id]} onClose={close} wide={open.id === 'songs' || open.id === 'style'}>
          {open.id === 'style' && p.renderGenre(close)}
          {open.id === 'key' && <KeyControl p={p} onPicked={close} />}
          {open.id === 'tempo' && <div className="ps-form"><TempoControl p={p} /><RepeatsControl p={p} /></div>}
          {open.id === 'scale' && (positionsMode
            ? <div className="ps-form"><p className="ps-note">{t('backing.ps.positionScale')}</p><button type="button" className="lf-action-btn" onClick={() => neck.setNeckMode('free')}>{t('backing.ps.goFree')}</button></div>
            : <div className="ps-form"><ScalePicker neck={neck} onOpenPolyscale={() => { close(); p.openPolyscale() }} /></div>)}
          {open.id === 'position' && <div className="ps-form ps-picker"><NeckModeSwitch neck={neck} />{positionsMode ? <PositionPicker neck={neck} /> : <span className="lf-range-hint">{t('backing.neckMode.rangeHint')}</span>}</div>}
          {open.id === 'labels' && <div className="ps-form"><NeckOptions neck={neck} onOpenPolyscale={() => { close(); p.openPolyscale() }} /></div>}
          {open.id === 'chord' && <ChordScale p={p} neck={neck} from={open.from} to={open.to} onDone={close} />}
          {open.id === 'songs' && <div dir="ltr">{p.renderSongs(close)}</div>}
          {open.id === 'mixer' && p.mixer}
          {open.id === 'practice' && p.practice}
          {open.id === 'more' && <MoreSettings p={{ ...p, openExport: () => { close(); p.openExport() } }} />}
        </Popover>
      )}
    </div>
  )
}

const SHELLS = { stage: StageShell, drawer: DrawerShell, touch: TouchShell }
export const SHELL_IDS = Object.keys(SHELLS)
