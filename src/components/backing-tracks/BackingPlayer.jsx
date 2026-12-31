import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { readLastState, writeLastState, useRemember, usePersistentState } from '../../utils/lastState'
import { sanitizeSettings, DEFAULT_SETTINGS } from '../../lib/video-export/exportPlan.js'
import { useTranslation } from 'react-i18next'
import { CATALOG_BY_ID } from '../../data/backingStyleCatalog.js'
import { useBackingTrackEngine, GENRE_CATALOG, GENRE_BPM, templateOriginalPreset } from './useBackingTrackEngine.js'
import { ChordProgressionEditor } from './ChordProgressionEditor.jsx'
import { Mixer }                  from './Mixer.jsx'
import { usePhraseTrade } from './usePhraseTrade.js'
import { PlayerDrawer }           from './PlayerDrawer.jsx'
import { NECK_STATE_ID, migrateNeckState, progressionSignature } from './neckMode.js'
import { PresetLibrary }          from './PresetLibrary.jsx'
import { MyProgressions }         from './MyProgressions.jsx'
import { VideoExportDialog, STORAGE_ID as VIDEO_EXPORT_STORAGE_ID } from './VideoExportDialog.jsx'
import { LessonPresets }          from './LessonPresets.jsx'
import { SongStructure }          from './SongStructure.jsx'
import { resolvePlan, toStoredPlan, toggleBoundary } from '../../lib/gen-engine/planEdit.js'
import { oldChordToSymbol }       from '../../utils/chordSymbol.js'
import { GENRE_ICON_MAP } from '../icons/AppIcons'
import { formatNoteName } from '../../i18n/musicTerms'
import { clockRate, groupStarts } from '../../lib/meter.js'
import { majorRootOf } from '../../constants/neckShapes.js'

/* ═══════════════════════════════════════════════════════
   Popup: Genre / Style Selector
   ═══════════════════════════════════════════════════════ */
function GenrePopup({ genre, onGenreChange, onClose }) {
  const { t } = useTranslation()
  return (
    <div className="bp-popup bp-popup--genre">
      <div className="bp-popup-title">{t('backing.style')}</div>
      <div className="bp-genre-list">
        {GENRE_CATALOG.map(cat => {
          const CatIcon = GENRE_ICON_MAP[cat.family ?? cat.category]
          return (
          <div key={cat.category} className="bp-genre-category">
            <div className="bp-genre-cat-header">
              {CatIcon
                ? <CatIcon style={{ width: '14px', height: '14px', display: 'inline-block', verticalAlign: 'middle', marginRight: '5px' }} />
                : cat.icon + ' '}
              {t(`backing.genreCategories.${cat.category}`, { defaultValue: cat.label })}
            </div>
            <div className="bp-genre-items">
              {cat.subtypes.map(sub => (
                <button
                  key={sub.id}
                  className={`bp-genre-item${genre === sub.id ? ' active' : ''}`}
                  onClick={() => { onGenreChange(sub.id); onClose() }}
                >
                  <span>{t(`backing.styles.${sub.id}`, { defaultValue: sub.label })}</span>
                  {sub.bpm && <span className="bp-genre-bpm">{sub.bpm}</span>}
                </button>
              ))}
            </div>
          </div>
          )
        })}
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   Popup: Mixer
   ═══════════════════════════════════════════════════════ */
function MixerPopup({ style, activePart, volumes, onVolumeChange }) {
  const { t } = useTranslation()
  return (
    <div className="bp-popup">
      <div className="bp-popup-title">{t('backing.mixer')}</div>
      <Mixer style={style} activePart={activePart} volumes={volumes} onVolumeChange={onVolumeChange} />
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   Popup: Templates (PresetLibrary + MyProgressions with 2 tabs)
   ═══════════════════════════════════════════════════════ */
function TemplatesPopup({ currentState, onLoadPreset, onLoadProgression, onLoadLesson, loadedLessonId }) {
  const { t } = useTranslation()
  const [tab, setTab] = usePersistentState('backing-ui', 'tab', 'standards')
  return (
    <div className="bp-popup bp-templates">
      <div className="bp-templates-tabs">
        <button
          className={`bp-templates-tab${tab === 'standards' ? ' active' : ''}`}
          onClick={() => setTab('standards')}
        >📚 {t('backing.standards')}</button>
        <button
          className={`bp-templates-tab${tab === 'mine' ? ' active' : ''}`}
          onClick={() => setTab('mine')}
        >💾 {t('backing.myProgressions')}</button>
        <button
          className={`bp-templates-tab${tab === 'lessons' ? ' active' : ''}`}
          onClick={() => setTab('lessons')}
          data-testid="templates-tab-lessons"
        >🎓 {t('backing.lessons.tab')}</button>
      </div>
      <div className="bp-templates-body">
        {tab === 'standards' && (
          <PresetLibrary onLoadPreset={onLoadPreset} />
        )}
        {tab === 'lessons' && (
          <LessonPresets onLoad={onLoadLesson} loadedId={loadedLessonId} />
        )}
        {tab === 'mine' && (
          <MyProgressions
            currentState={currentState}
            onLoadProgression={onLoadProgression}
            onLoadSong={onLoadPreset}
          />
        )}
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   Popup: Practice
   ═══════════════════════════════════════════════════════ */
function PracticePopup({ config, onConfigChange }) {
  const { t } = useTranslation()
  const update = (field, value) => onConfigChange({ ...config, [field]: value })

  return (
    <div className="bp-popup bp-popup--practice">
      <div className="bp-popup-title">{t('backing.practice')}</div>

      {/* Tempo practice */}
      <div className="bp-practice-section">
        <div className="bp-practice-header">
          <span className="bp-practice-label">{t('backing.practiceTempo')}</span>
          <span className="bp-practice-status">
            {config.tempoEnabled ? `+${config.tempoAmount} BPM / ${t('backing.loopsCount', { count: config.tempoEvery })}` : t('common.off')}
          </span>
        </div>
        <div className="bp-practice-controls">
          <button
            className={`bp-practice-toggle${config.tempoEnabled ? ' on' : ''}`}
            onClick={() => update('tempoEnabled', !config.tempoEnabled)}
          >
            <span className="bp-toggle-knob" />
          </button>
          {config.tempoEnabled && (
            <div className="bp-practice-settings">
              <div className="bp-stepper-row">
                <span className="bp-stepper-label">{t('backing.every')}</span>
                <div className="bp-stepper">
                  <button onClick={() => update('tempoEvery', Math.max(1, config.tempoEvery - 1))}>−</button>
                  <span>{config.tempoEvery}</span>
                  <button onClick={() => update('tempoEvery', config.tempoEvery + 1)}>+</button>
                </div>
                <span className="bp-stepper-unit">{t('backing.loops')}</span>
              </div>
              <div className="bp-stepper-row">
                <span className="bp-stepper-label">{t('backing.add')}</span>
                <div className="bp-stepper">
                  <button onClick={() => update('tempoAmount', Math.max(1, config.tempoAmount - 1))}>−</button>
                  <span>{config.tempoAmount}</span>
                  <button onClick={() => update('tempoAmount', config.tempoAmount + 1)}>+</button>
                </div>
                <span className="bp-stepper-unit">bpm</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transposition practice */}
      <div className="bp-practice-section">
        <div className="bp-practice-header">
          <span className="bp-practice-label">{t('backing.practiceTransposition')}</span>
          <span className="bp-practice-status">
            {config.transposeEnabled ? `+${config.transposeSemitones} st / ${t('backing.loopsCount', { count: config.transposeEvery })}` : t('common.off')}
          </span>
        </div>
        <div className="bp-practice-controls">
          <button
            className={`bp-practice-toggle${config.transposeEnabled ? ' on' : ''}`}
            onClick={() => update('transposeEnabled', !config.transposeEnabled)}
          >
            <span className="bp-toggle-knob" />
          </button>
          {config.transposeEnabled && (
            <div className="bp-practice-settings">
              <div className="bp-stepper-row">
                <span className="bp-stepper-label">{t('backing.every')}</span>
                <div className="bp-stepper">
                  <button onClick={() => update('transposeEvery', Math.max(1, config.transposeEvery - 1))}>−</button>
                  <span>{config.transposeEvery}</span>
                  <button onClick={() => update('transposeEvery', config.transposeEvery + 1)}>+</button>
                </div>
                <span className="bp-stepper-unit">{t('backing.loops')}</span>
              </div>
              <div className="bp-stepper-row">
                <span className="bp-stepper-label">{t('backing.transpose')}</span>
                <div className="bp-stepper">
                  <button onClick={() => update('transposeSemitones', Math.max(1, config.transposeSemitones - 1))}>−</button>
                  <span>{config.transposeSemitones}</span>
                  <button onClick={() => update('transposeSemitones', config.transposeSemitones + 1)}>+</button>
                </div>
                <span className="bp-stepper-unit">{t('backing.semitones')}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   BackingPlayer — main component
   ═══════════════════════════════════════════════════════ */
/** `headerSlot`: element in the page header that hosts the style button and the neck / chords switch. */
export function BackingPlayer({ hideFretboard = false, headerSlot = null } = {}) {
  const { t } = useTranslation()
  const {
    genre, barCount, chords, tempo, isPlaying, currentBar,
    maxLoops, volumes, isLoading,
    play, stop, setTempo, setMaxLoops,
    setGenre, loadSong, setMeter, loadSavedProgression, loadLessonPreset,
    replaceChords, previewChord,
    setVolume,
    currentChordSymbol, currentBeat, beatsPerBar, meter, meterChoice, getTransportPosition,
    sfStatus, sfMsg,
    selectedKey, setKey, declareKey,
    loopCount,
    setPracticeConfig,
    activeStyle, activePartName,
    playbackPhase, prepareForExport,
    isGenerative, isTemplate, arrangement, setArrangement, currentSection,
  } = useBackingTrackEngine()

  // ── Trade phrases with an improviser (src/lib/phrase-engine) ──
  const genreCategory = useMemo(() => {
    const cat = GENRE_CATALOG.find(c => c.subtypes.some(s => s.id === genre))
    return cat?.family ?? cat?.category
  }, [genre])
  const trade = usePhraseTrade({ genre, category: genreCategory, chords, selectedKey, beatsPerBar, tempo: tempo * clockRate(meter), isPlaying, getTransportPosition })

  // ── Song structure (generative styles) ──
  // The stored arrangement may be null (automatic) or partial; the editor always
  // works on a fully resolved plan that covers every bar of the chart.
  const [markMode, setMarkMode] = useState(false)
  const songPlan = useMemo(() => {
    if (!isGenerative || meterChoice || arrangement?.songTitle) return null           // in another meter the counting session plays, without sections
    const progression = chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? beatsPerBar }))
    return resolvePlan(arrangement, progression, beatsPerBar, activeStyle?.kind === 'generative' ? activeStyle : null)
  }, [isGenerative, meterChoice, arrangement, chords, beatsPerBar, activeStyle])
  const handlePlanChange = useCallback(plan => setArrangement(toStoredPlan(plan)), [setArrangement])
  const handleMarkBar = useCallback(barIdx => {
    if (songPlan) setArrangement(toStoredPlan(toggleBoundary(songPlan, barIdx)))
  }, [songPlan, setArrangement])
  useEffect(() => { if (!isGenerative || isPlaying) setMarkMode(false) }, [isGenerative, isPlaying])

  // The stage shows the neck or the chart.
  const [neckView, setNeckView] = usePersistentState('backing-ui', 'neckView', false)
  const neckOpen = neckView && !hideFretboard
  const [exportOpen,     setExportOpen]     = useState(false) // never persisted: opening the dialog must not start anything

  // A scale per chord: { enabled, map: { chordIndex: { scaleId, root } } }
  const rememberedPoly = readLastState('backing-polyscale', 1, { enabled: false, map: {} })
  const [polyscaleState, setPolyscaleState] = useState({
    enabled: Boolean(rememberedPoly.enabled),
    map: rememberedPoly.map && typeof rememberedPoly.map === 'object' ? rememberedPoly.map : {},
  })
  useRemember('backing-polyscale', 1, polyscaleState)

  const rememberedPractice = readLastState('backing-practice', 1, {
    tempoEnabled: false, tempoAmount: 5, tempoEvery: 1,
    transposeEnabled: false, transposeSemitones: 1, transposeEvery: 1,
  })
  const [practiceConfig, setPracticeConfigLocal] = useState(rememberedPractice)
  useRemember('backing-practice', 1, practiceConfig)

  // Latest playback state for the video exporter, which samples it every frame outside React.
  const liveRef = useRef(null)
  liveRef.current = { isPlaying, currentBar, currentBeat, loopCount, playbackPhase, chords, beatsPerBar }
  const getLive = useCallback(() => liveRef.current, [])

  const chordLayerRef = useRef(null)

  // Restored practice settings reach the engine without starting playback.
  useEffect(() => { setPracticeConfig(practiceConfig) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync practice config to engine
  const handlePracticeChange = useCallback((newConfig) => {
    setPracticeConfigLocal(newConfig)
    setPracticeConfig(newConfig)
  }, [setPracticeConfig])

  const handlePlayStop = useCallback(() => {
    if (isPlaying) stop(true)
    else play()
  }, [isPlaying, play, stop])

  // A chord edit does not stop the band; a bar added or removed does, because the form changes.
  const handleChords = useCallback(next => {
    if (isPlaying && next.length !== chords.length) stop(true)
    replaceChords(next)
  }, [isPlaying, chords.length, stop, replaceChords])

  // Style display name + active genre icon
  const styleName = useMemo(() => {
    for (const cat of GENRE_CATALOG) {
      const sub = cat.subtypes.find(s => s.id === genre)
      if (sub) return t(`backing.styles.${sub.id}`, { defaultValue: sub.label })
    }
    return t(`backing.styles.${genre}`, { defaultValue: t('backing.selectStyle') })
  }, [genre, t])

  const ActiveGenreIcon = GENRE_ICON_MAP[genreCategory]

  // Loading a new chart after scrolling through a long song starts at its first line.
  useEffect(() => { if (arrangement?.songTitle) chordLayerRef.current?.scrollTo(0, 0) }, [arrangement])

  // Auto-scroll active chord-bar into view while playing
  useEffect(() => {
    if (!isPlaying || !chordLayerRef.current) return
    const playingEl = chordLayerRef.current.querySelector('.chord-bar-btn.playing, .chord-bar-split.playing')
    if (playingEl) {
      playingEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [isPlaying, currentBar, neckOpen, playbackPhase])

  const practiceActive = practiceConfig.tempoEnabled || practiceConfig.transposeEnabled

  // Lesson module: fill the track, the live neck view and the 🎬 export settings. No playback.
  const [loadedLessonId, setLoadedLessonId] = usePersistentState('backing-lessons', 'loaded', null)
  // The lesson's progression, independent of key: while it still matches, the lesson stays loaded.
  const [lessonSignature, setLessonSignature] = usePersistentState('backing-lessons', 'signature', null)
  // Live neck mode: 'positions' (one position, key scale) | 'free' (whole neck, any scale).
  const [neckMode, setNeckMode] = useState(() => (
    migrateNeckState(loadedLessonId !== null)
      ?? readLastState(`${NECK_STATE_ID}.neckMode`, 1, { value: 'free' }).value
  ))
  useRemember(`${NECK_STATE_ID}.neckMode`, 1, { value: neckMode })

  const [lessonNeck, setLessonNeck] = useState(null)
  const handleLoadLesson = useCallback((preset) => {
    loadLessonPreset(preset)
    // Live neck: positions mode, one position at a time (the round buttons pick another one).
    // The scale always follows the track key, so transposing keeps the neck right.
    // The multi-neck layouts are only for the 🎬 export below.
    setLessonNeck({ ...preset.live })
    setNeckMode('positions')
    const saved = sanitizeSettings(readLastState(VIDEO_EXPORT_STORAGE_ID, 1, DEFAULT_SETTINGS))
    writeLastState(VIDEO_EXPORT_STORAGE_ID, 1, sanitizeSettings({ ...saved, ...preset.export }))
    setPolyscaleState(prev => ({ ...prev, enabled: false }))
    setLoadedLessonId(preset.id)
    setLessonSignature(progressionSignature(preset.chords, preset.key))
  }, [loadLessonPreset])

  // Leaving the lesson: new chords (edit, standard, saved progression) → the neck goes back to free mode.
  // Changing the key keeps the lesson (the signature is relative to the key).
  const currentSignature = useMemo(() => progressionSignature(chords, selectedKey), [chords, selectedKey])
  useEffect(() => {
    if (loadedLessonId === null) return
    if (lessonSignature === null) { setLessonSignature(currentSignature); return }   // lesson saved before signatures
    if (currentSignature === lessonSignature) return
    setLoadedLessonId(null)
    setLessonSignature(null)
    setNeckMode('free')
  }, [currentSignature, loadedLessonId, lessonSignature]) // eslint-disable-line react-hooks/exhaustive-deps

  // Section, bar and repetition — above the chart, or above the timeline when the neck is open.
  const chart = arrangement?.songTitle ? arrangement : null
  const part = chart?.sections.find(s => currentBar >= s.startBar && currentBar < s.startBar + s.bars)
  const outsideChart = chart && (playbackPhase === 'intro' || playbackPhase === 'ending')
  const playStatus = !isPlaying ? (chart && (
    <bdi className="bp-song-title">{chart.songTitle} · {t('common.bars', { count: barCount })}</bdi>
  )) : outsideChart ? (
    <span className="bp-current-section">{t(playbackPhase === 'intro' ? 'backing.trade.countIn' : 'backing.structure.types.ending')}</span>
  ) : (
    <>
      {part && (
        <span className="bp-current-section" data-tone={part.type}>
          {t(`backing.structure.types.${part.type}`)} <bdi dir="ltr">{currentBar - part.startBar + 1}/{part.bars}</bdi>
        </span>
      )}
      {!part && (isGenerative || isTemplate) && !meterChoice && currentSection && (
        <span className="bp-current-section" data-tone={currentSection.type}>
          {t(`backing.structure.types.${currentSection.type}`, { defaultValue: currentSection.label ?? currentSection.type })}
          {currentSection.transform && currentSection.transform !== 'none' && (
            <span className="bp-current-section-fx">
              {' · '}{t(`backing.structure.transforms.${currentSection.transform}`, { defaultValue: currentSection.transform })}
            </span>
          )}
        </span>
      )}
      <span className="bp-bar-count">
        {t('backing.currentBar', { current: currentBar + 1, total: barCount })}
        {maxLoops > 0 && <> · {t('backing.currentLoop', { current: loopCount, total: maxLoops })}</>}
      </span>
    </>
  )

  const opens = groupStarts(meter)
  const renderChart = (cursor, onCursor) => (
    <div className="bp-chord-layer" ref={chordLayerRef}>
      {isPlaying && (
        <div className="bp-current-strip">
          <div className="bp-beat-dots" aria-hidden="true">
            {Array.from({ length: beatsPerBar }).map((_, i) => (
              <div key={i} className={`bp-beat-dot${currentBeat === i ? ' active' : ''}${i && opens.has(i) ? ' opens' : ''}`} />
            ))}
          </div>
        </div>
      )}

      {songPlan && (
        <SongStructure
          plan={songPlan}
          allowed={activeStyle?.kind === 'generative' ? activeStyle.arrange?.transforms : undefined}
          currentSection={currentSection}
          isPlaying={isPlaying}
          markMode={markMode}
          onMarkMode={setMarkMode}
          onChange={handlePlanChange}
          onReset={() => setArrangement(null)}
        />
      )}

      {!chart && activeStyle?.id === genre && CATALOG_BY_ID[genre]?.showOriginalChords !== false &&
        (isTemplate || (activeStyle.kind === 'band' && !loadedLessonId)) && (
        <div className="bp-template-strip">
          <span className="bp-template-info">
            {activeStyle.kind === 'band'
              ? <bdi dir="ltr">{activeStyle.chart.map(c => c.symbol).join(' · ')}</bdi>
              : t('backing.template.info', { bars: activeStyle.bars, tracks: activeStyle.tracks.length })}
          </span>
          <button
            type="button"
            className="bp-template-original"
            disabled={isPlaying}
            onClick={() => { const p = templateOriginalPreset(genre, activeStyle); if (p) loadLessonPreset(p) }}
          >
            🎼 {t(activeStyle.kind === 'band' ? 'backing.loadBandExample' : 'backing.template.original')}
          </button>
        </div>
      )}

      <ChordProgressionEditor
        chords={chords}
        currentBar={currentBar}
        isPlaying={isPlaying && !outsideChart}
        meter={meter}
        cursor={cursor}
        onCursor={onCursor}
        sections={chart?.sections ?? songPlan?.sections ?? null}
        markMode={markMode && !chart}
        onMarkBar={handleMarkBar}
      />
    </div>
  )

  const baseTempo = chart?.tempo ?? (activeStyle?.parts && activeStyle.id === genre ? activeStyle.tempo : GENRE_BPM[genre])
  const neckProps = {
    neckMode, onNeckModeChange: setNeckMode, chords, currentBar, currentChordSymbol, isPlaying, beatsPerBar,
    getTransportPosition, polyscaleEnabled: polyscaleState.enabled, polyscaleMap: polyscaleState.map, selectedKey, lessonNeck,
  }
  const renderGenre = close => <GenrePopup genre={genre} onGenreChange={setGenre} onClose={close} />
  const mixerPanel = <MixerPopup style={activeStyle} activePart={activePartName} volumes={volumes} onVolumeChange={setVolume} />
  const practicePanel = <PracticePopup config={practiceConfig} onConfigChange={handlePracticeChange} />
  const renderSongs = close => (
    <TemplatesPopup
      currentState={{ chords, tempo, genre, meter: meterChoice, selectedKey, barCount, arrangement: chart }}
      onLoadPreset={(song) => { setMarkMode(false); loadSong(song); close?.() }}
      onLoadProgression={(prog) => { loadSavedProgression(prog); close?.() }}
      onLoadLesson={(preset) => { handleLoadLesson(preset); if (!hideFretboard) setNeckView(true); close?.() }}
      loadedLessonId={loadedLessonId}
    />
  )

  return (
    <div className="backing-player">
      {sfStatus === 'error' && (
        <div className="bp-status-bar bp-status-bar--error">⚠️ {sfMsg}</div>
      )}

      <PlayerDrawer
        p={{
          headerSlot, isPlaying, isLoading, playStop: handlePlayStop, status: playStatus, loading: sfStatus === 'loading' ? sfMsg || t('backing.loadingSoundFont') : null,
          tempo, setTempo, baseTempo, maxLoops, setMaxLoops, selectedKey, setKey, declareKey,
          styleName, StyleIcon: ActiveGenreIcon, renderGenre, renderSongs, mixer: mixerPanel, practice: practicePanel, practiceActive,
          canShowNeck: !hideFretboard, neckOpen, setNeckView, neckProps, polyscale: polyscaleState, setPolyscale: setPolyscaleState,
          chords, meter, setMeter, replaceChords: handleChords, previewChord: chord => { if (!isPlaying) previewChord(chord) }, renderChart,
          openExport: () => setExportOpen(true),
          trade,
        }}
      />

      {/* Portal: the player is its own stacking context, so a nested dialog could end up under the page header. */}
      {exportOpen && createPortal(
        <VideoExportDialog
          getLive={getLive}
          meta={{ styleName, keyLabel: formatNoteName(selectedKey.root, 'en') + (selectedKey.type === 'minor' ? 'm' : ''), tempo, key: selectedKey }}
          chords={chords}
          beatsPerBar={beatsPerBar}
          clockTempo={tempo * clockRate(meter)}
          genre={genre}
          prepare={prepareForExport}
          play={play}
          stop={stop}
          onClose={() => setExportOpen(false)}
          shapeKey={majorRootOf(selectedKey.root, selectedKey.type)}
        />,
        document.body,
      )}

    </div>
  )
}
