import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatNoteName } from '../../i18n/musicTerms'
import { persistLanguage } from '../../i18n'
import { noteToPc } from '../../constants/neckShapes.js'
import { setTheme, useTheme } from '../../theme'
import { useNeck, NeckStage, NeckModeSwitch, PositionPicker, ScalePicker, NeckOptions, Segmented } from './LiveFretboard.jsx'
import { PolyscalePopup } from './PolyscalePopup.jsx'
import { ChordPad } from './ChordPad.jsx'
import { MeterPicker } from './MeterPicker.jsx'
import { meterName } from '../../lib/meter.js'
import { usePhraseNeck, PhraseChip, PhraseTurn, PhraseSettings } from './PhraseTrade.jsx'
import './PlayerDrawer.css'

/**
 * The player's screen: the neck (or the chart) with a transport under it, and one drawer that holds
 * every setting. The drawer never covers the neck, the neck gives it room, so a change is seen as it
 * is made. On a wide screen, or a phone on its side, the drawer is a panel at the side.
 *
 * `p` is the bundle BackingPlayer builds; elements in it keep their identity while the neck re-renders.
 */
const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
const I = {
  forward: 'M15.400 7.400 10.800 12l4.600 4.600L14 18l-6-6 6-6z',
  back: 'M8.600 16.600 13.200 12 8.600 7.400 10 6l6 6-6 6z',
  play: 'M8 5v14l11-7z',
  stop: 'M6 6h12v12H6z',
  neck: 'M2 5h20v14H2V5zm2 2v2h3V7H4zm5 0v2h6V7H9zm8 0v2h3V7h-3zM4 11v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3zM4 15v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3z',
  chart: 'M3 4h8v7H3V4zm10 0h8v7h-8V4zM3 13h8v7H3v-7zm10 0h8v7h-8v-7z',
  mixer: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  practice: 'M5 13.180v4L12 21l7-3.820v-4L12 17l-7-3.820zM12 3L1 9l11 6 9-4.910V17h2V9L12 3z',
  songs: 'M12 3v10.550A4 4 0 1 0 14 17V7h4V3h-6z',
  more: 'M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  track: 'M7 18h2V6H7v12zm4 4h2V2h-2v20zm-8-8h2v-4H3v4zm12 4h2V6h-2v12zm4-8v4h2v-4h-2z',
  down: 'M7.400 8.600 12 13.200l4.600-4.600L18 10l-6 6-6-6z',
}

/** A phone on its side: height is scarce, so status and pickers leave the column of the neck. */
const SHORT = '(max-height: 500px) and (min-width: 600px)'
const WIDE = '(min-width: 1000px) and (min-height: 501px)'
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

/** What sounds: scale name on one side, section and bar on the other. */
const StatusLine = ({ p, neck }) => (
  <div className="ps-status" dir={neck.i18n.dir()}>
    {p.neckOpen && neck.scaleLabel && <span className="ps-scale">{neck.scaleLabel}</span>}
    {p.neckOpen && <PhraseChip trade={p.trade} />}
    <span className="ps-count">{p.loading ? <span role="status">{p.loading}</span> : p.status}</span>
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
        <button key={k} type="button" className={noteToPc(p.selectedKey.root) === noteToPc(k) ? 'active' : ''} aria-pressed={noteToPc(p.selectedKey.root) === noteToPc(k)} onClick={() => { p.setKey(k, p.selectedKey.type); onPicked?.() }}>
          {formatNoteName(k, i18n.language).split(' — ').at(i18n.language === 'he' ? 0 : -1)}
        </button>
      ))}
    </div>
  )
}

const NeckSettings = ({ neck, openPage }) => (
  <div className="ps-form" dir={neck.i18n.dir()}>
    <div className="ps-picker">
      <NeckModeSwitch neck={neck} />
      {neck.positionsMode ? <PositionPicker neck={neck} /> : <ScalePicker neck={neck} onOpenPolyscale={() => openPage('polyscale')} />}
    </div>
    <NeckOptions neck={neck} onOpenPolyscale={() => openPage('polyscale')} />
  </div>
)

function TrackSettings({ p, openPage }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="ps-form" dir={i18n.dir()}>
      <div className="ps-row">
        <span className="ps-label">{t('backing.style')}</span>
        <button type="button" className="ps-value" onClick={() => openPage('style')} data-testid="ps-style">{p.StyleIcon && <p.StyleIcon />}<span>{p.styleName}</span><Icon d={I.forward} /></button>
      </div>
      <div className="ps-row">
        <span className="ps-label">{t('backing.meter.label')}</span>
        <button type="button" className="ps-value" onClick={() => openPage('meter')} data-testid="ps-meter"><bdi dir="ltr">{meterName(p.meter)}{p.meter.beats > 4 && ` · ${p.meter.groups.join('+')}`}</bdi><Icon d={I.forward} /></button>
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
        <button key={id} type="button" role="tab" aria-selected={tab === id} className={`${tab === id ? 'active' : ''}${id === 'practice' && (p.practiceActive || p.trade.enabled) ? ' dot' : ''}`} data-testid={`ps-tab-${id}`} onClick={() => onTab(id)}>
          <Icon d={I[icon]} /><span>{t(`backing.ps.tab.${id}`)}</span>
        </button>
      ))}
    </div>
  )
}

/** Screens one step inside a tab. */
const PAGES = { polyscale: 'neck', style: 'track', meter: 'track' }
const PAGE_TITLE = { polyscale: 'backing.polyscale', style: 'backing.style', meter: 'backing.meter.label' }

function DrawerContent({ panel, p, neck, openPage, onLoaded, onStyle }) {
  const { t, i18n } = useTranslation()
  const { tab, page } = panel
  const setPolyscale = next => {
    p.setPolyscale(next)
    if (next.enabled) neck.setNeckMode('free') // a position shows the key scale only
  }
  return (
    <div className="ps-content" role="tabpanel">
      {page && (
        <button type="button" className="ps-back" dir={i18n.dir()} onClick={() => openPage(null)} data-testid="ps-page-back">
          <Icon d={i18n.dir() === 'rtl' ? I.back : I.forward} /><span>{t(PAGE_TITLE[page])}</span>
        </button>
      )}
      {page === 'polyscale' && (
        <PolyscalePopup chords={p.chords} currentIndex={neck.activeIndex} isPlaying={p.isPlaying} polyscaleEnabled={p.polyscale.enabled && !neck.positionsMode} polyscaleMap={p.polyscale.map} onPolyscaleChange={setPolyscale} />
      )}
      {page === 'style' && p.renderGenre(onStyle)}
      {page === 'meter' && <MeterPicker meter={p.meter} onMeter={p.setMeter} />}
      {!page && (
        <>
          {tab === 'neck' && <NeckSettings neck={neck} openPage={openPage} />}
          {tab === 'track' && <TrackSettings p={p} openPage={openPage} />}
          {tab === 'practice' && <><PhraseSettings trade={p.trade} />{p.practice}</>}
          {tab === 'mixer' && p.mixer}
          {tab === 'songs' && p.renderSongs(onLoaded)}
          {tab === 'more' && <MoreSettings p={p} />}
        </>
      )}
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

const keyText = (p, i18n) => {
  const name = formatNoteName(p.selectedKey.root, i18n.language)
  return (i18n.language?.startsWith('he') ? name.split(' — ')[0] : name) + (p.selectedKey.type === 'minor' ? (i18n.language?.startsWith('he') ? ' מינור' : 'm') : '')
}

export function PlayerDrawer({ p }) {
  const { t, i18n } = useTranslation()
  const neck = useNeck(p.neckProps)
  const phrase = usePhraseNeck(p.trade, neck)
  Object.assign(neck, { markedCells: phrase.cells, followFret: phrase.fret, followKey: phrase.turn })
  const short = useShort()
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches)
  useEffect(() => {
    const query = window.matchMedia(WIDE)
    const onChange = () => setWide(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // What is open: { tab, page, by }. `by` is the button that opened it: the same button closes it,
  // another one that leads to the same tab does not.
  const [panel, setPanel] = useState(() => (wide ? { tab: 'neck', page: null, by: 'neck' } : null))
  const [cursor, setCursor] = useState(null) // chord entry: { bar, beat, level }
  const close = () => setPanel(null)
  const toggle = (by, tab, page = null) => { setCursor(null); setPanel(now => (now?.by === by ? null : { tab, page, by })) }
  const openPage = page => setPanel(now => ({ tab: page ? PAGES[page] : now.tab, page, by: now.tab }))
  const onTab = tab => { setCursor(null); setPanel(now => (now?.tab === tab ? null : { tab, page: null, by: tab })) }
  const on = by => (panel?.by === by ? ' active' : '')
  useDismiss(Boolean(cursor) || (Boolean(panel) && !wide), () => { if (cursor) setCursor(null); else close() })
  const setView = v => { setCursor(null); p.setNeckView(v) }
  const editing = cursor && !p.neckOpen

  return (
    <div className={`ps${editing ? ' editing' : ''}${panel && !editing ? ' open' : ''}`}>
      {p.headerSlot && createPortal(
        <div className="ps-head">
          <button type="button" className={`ps-chip ps-chip--style${on('style-chip')}`} aria-expanded={panel?.by === 'style-chip'} data-testid="ps-style-chip" onClick={() => toggle('style-chip', 'track', 'style')}>{p.StyleIcon && <p.StyleIcon />}<span>{p.styleName}</span></button>
          {short && <StatusLine p={p} neck={neck} />}
          {p.canShowNeck && <ViewSwitch p={{ ...p, setNeckView: setView }} />}
        </div>,
        p.headerSlot,
      )}
      <div className="ps-main">
        {!short && !editing && <StatusLine p={p} neck={neck} />}
        {p.neckOpen && p.trade.enabled && <PhraseTurn trade={p.trade} view={phrase.view} isPlaying={p.isPlaying} />}
        <div className="ps-stage">{p.neckOpen ? <NeckStage neck={neck} /> : p.renderChart(cursor, setCursor)}</div>
      </div>
      {editing ? (
        <div className="ps-drawer ps-drawer--pad">
          <ChordPad
            chords={p.chords}
            meter={p.meter}
            selectedKey={p.selectedKey}
            onKey={p.declareKey}
            cursor={cursor}
            onCursor={setCursor}
            onChange={p.replaceChords}
            onPreview={p.previewChord}
            onDone={() => setCursor(null)}
          />
        </div>
      ) : (
        <>
          <div className="ps-transport">
            <button type="button" className={`ps-chip${on('key-chip')}`} aria-expanded={panel?.by === 'key-chip'} data-testid="ps-key-chip" onClick={() => toggle('key-chip', 'track')}>{keyText(p, i18n)}</button>
            <PlayButton p={p} />
            <button type="button" className={`ps-chip${on('tempo-chip')}`} aria-expanded={panel?.by === 'tempo-chip'} data-testid="ps-tempo-chip" onClick={() => toggle('tempo-chip', 'track')}>{p.tempo} bpm</button>
          </div>
          <div className="ps-drawer">
            <TabBar tab={panel?.tab} onTab={onTab} p={p} />
            {panel && (
              <>
                <button type="button" className="ps-drawer-close" onClick={close} data-testid="ps-close"><Icon d={I.down} /><span>{t('backing.ps.close')}</span></button>
                <DrawerContent key={`${panel.tab}/${panel.page}`} panel={panel} p={p} neck={neck} openPage={openPage} onLoaded={() => { if (!wide) close() }} onStyle={() => (panel.by === 'style-chip' && !wide ? close() : openPage(null))} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
