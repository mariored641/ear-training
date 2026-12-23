import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { readLastState, writeLastState, useRemember, usePersistentState } from '../../utils/lastState'
import { sanitizeSettings, DEFAULT_SETTINGS } from '../../lib/video-export/exportPlan.js'
import { useTranslation } from 'react-i18next'
import { useBackingTrackEngine, GENRE_CATALOG, GENRE_BPM, templateOriginalPreset, chordDisplayName, prettifyChord } from './useBackingTrackEngine.js'
import { ChordProgressionEditor } from './ChordProgressionEditor.jsx'
import { ChordPickerModal }       from './ChordPickerModal.jsx'
import { Mixer }                  from './Mixer.jsx'
import LiveFretboard              from './LiveFretboard.jsx'
import { PlayerShell }            from './PlayerShells.jsx'
import { NECK_STATE_ID, applyLessonNeck, migrateNeckState, progressionSignature } from './neckMode.js'
import { PresetLibrary }          from './PresetLibrary.jsx'
import { MyProgressions }         from './MyProgressions.jsx'
import { PolyscalePopup }         from './PolyscalePopup.jsx'
import { VideoExportDialog, STORAGE_ID as VIDEO_EXPORT_STORAGE_ID } from './VideoExportDialog.jsx'
import { LessonPresets }          from './LessonPresets.jsx'
import { SongStructure }          from './SongStructure.jsx'
import { resolvePlan, toStoredPlan, toggleBoundary } from '../../lib/gen-engine/planEdit.js'
import { oldChordToSymbol }       from '../../utils/chordSymbol.js'
import { GENRE_ICON_MAP } from '../icons/AppIcons'
import { formatNoteName } from '../../i18n/musicTerms'
import { majorRootOf } from '../../constants/neckShapes.js'

const TRANSPOSE_GRID = ['D','Db','C','F','E','Eb','Ab','G','Gb','B','Bb','A']

/* ═══════════════════════════════════════════════════════
   Popup: Tempo
   ═══════════════════════════════════════════════════════ */
function TempoPopup({ tempo, baseTempo, onTempoChange }) {
  const { t } = useTranslation()
  return (
    <div className="bp-popup">
      <div className="bp-popup-title">{t('backing.tempo')}</div>
      <div className="bp-popup-big-value">{tempo}</div>
      <div className="bp-popup-actions">
        <button className="bp-popup-round-btn" onClick={() => onTempoChange(Math.min(300, tempo + 1))}>+</button>
        <span className="bp-popup-center-icon">♩</span>
        <button className="bp-popup-round-btn" onClick={() => onTempoChange(Math.max(20, tempo - 1))}>−</button>
      </div>
      <input
        type="range" min="20" max="300" value={tempo}
        aria-label={t('backing.tempo')}
        onChange={e => onTempoChange(Number(e.target.value))}
        className="bp-popup-slider"
      />
      {baseTempo > 0 && (
        <button type="button" className="bp-base-tempo" disabled={tempo === baseTempo}
          onClick={() => onTempoChange(baseTempo)}>
          {t('backing.baseTempo')} · <bdi dir="ltr">{baseTempo} bpm</bdi>
        </button>
      )}
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   Popup: Repeats
   ═══════════════════════════════════════════════════════ */
function RepeatsPopup({ maxLoops, onMaxLoopsChange }) {
  const { t } = useTranslation()
  return (
    <div className="bp-popup">
      <div className="bp-popup-title">{t('backing.repeats')}</div>
      <div className="bp-popup-big-value">{maxLoops === 0 ? '∞' : maxLoops}</div>
      <div className="bp-popup-actions">
        <button className="bp-popup-round-btn" onClick={() => onMaxLoopsChange(maxLoops + 1)}>+</button>
        <span className="bp-popup-center-icon">↻</span>
        <button className="bp-popup-round-btn" onClick={() => onMaxLoopsChange(Math.max(0, maxLoops - 1))}>−</button>
      </div>
      <input
        type="range" min="0" max="20" value={maxLoops}
        onChange={e => onMaxLoopsChange(Number(e.target.value))}
        className="bp-popup-slider"
      />
    </div>
  )
}

/* ═══════════════════════════════════════════════════════
   Popup: Transposition
   ═══════════════════════════════════════════════════════ */
function TranspositionPopup({ selectedKey, onKeyChange }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="bp-popup bp-popup--transposition">
      <div className="bp-popup-title">{t('backing.transposition')}</div>
      <div className="bp-transpose-grid">
        {TRANSPOSE_GRID.map(k => (
          <button
            key={k}
            className={`bp-transpose-key${selectedKey.root === k ? ' active' : ''}`}
            onClick={() => onKeyChange(k, selectedKey.type)}
          >{formatNoteName(k, i18n.language)}</button>
        ))}
      </div>
    </div>
  )
}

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
          const CatIcon = GENRE_ICON_MAP[cat.category]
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
          <PresetLibrary embedded onLoadPreset={onLoadPreset} />
        )}
        {tab === 'lessons' && (
          <LessonPresets onLoad={onLoadLesson} loadedId={loadedLessonId} />
        )}
        {tab === 'mine' && (
          <MyProgressions
            embedded
            currentState={currentState}
            onLoadProgression={onLoadProgression}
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
/**
 * `headerSlot`: element in the page header that hosts the style selector (otherwise it sits in the dock).
 * `layout`: one of PlayerShells' layouts, or null for the timeline layout.
 */
export function BackingPlayer({ hideFretboard = false, headerSlot = null, layout = null } = {}) {
  const { t, i18n } = useTranslation()
  const {
    genre, barCount, chords, tempo, isPlaying, currentBar,
    maxLoops, volumes, isLoading,
    play, stop, setTempo, setMaxLoops,
    setGenre, setBarCount, loadPreset, loadJazzPreset, loadSavedProgression, loadLessonPreset,
    setChord, replaceChords, previewChord,
    setVolume,
    currentChordSymbol, currentBeat, beatsPerBar, getTransportPosition,
    sfStatus, sfMsg,
    selectedKey, setKey,
    loopCount,
    setPracticeConfig,
    activeStyle, activePartName,
    playbackPhase, prepareForExport,
    isGenerative, isTemplate, arrangement, setArrangement, currentSection,
  } = useBackingTrackEngine()

  // ── Song structure (generative styles) ──
  // The stored arrangement may be null (automatic) or partial; the editor always
  // works on a fully resolved plan that covers every bar of the chart.
  const [markMode, setMarkMode] = useState(false)
  const songPlan = useMemo(() => {
    if (!isGenerative) return null
    const progression = chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? beatsPerBar }))
    return resolvePlan(arrangement, progression, beatsPerBar, activeStyle?.kind === 'generative' ? activeStyle : null)
  }, [isGenerative, arrangement, chords, beatsPerBar, activeStyle])
  const handlePlanChange = useCallback(plan => setArrangement(toStoredPlan(plan)), [setArrangement])
  const handleMarkBar = useCallback(barIdx => {
    if (songPlan) setArrangement(toStoredPlan(toggleBoundary(songPlan, barIdx)))
  }, [songPlan, setArrangement])
  useEffect(() => { if (!isGenerative || isPlaying) setMarkMode(false) }, [isGenerative, isPlaying])

  // UI state — single activePopup controls all overlay panels
  // values: 'tempo' | 'repeats' | 'transposition' | 'genre' | 'mixer' | 'practice' | 'templates' | 'neck-settings'
  const [activePopup,    setActivePopup]    = useState(null)
  // The neck is a view of the page, not a popup: popups open and close over it.
  const [neckView, setNeckView] = usePersistentState('backing-ui', 'neckView', false)
  const neckOpen = neckView && !hideFretboard
  const [modalOpen,      setModalOpen]      = useState(false)
  const [exportOpen,     setExportOpen]     = useState(false) // never persisted: opening the dialog must not start anything
  const [editingBarInfo, setEditingBarInfo] = useState(null) // { barIdx, firstChordIndex, barChords }
  const [showPolyscale, setShowPolyscale] = usePersistentState('backing-ui', 'showPolyscale', false)

  // Polyscale state lives in BackingPlayer so the popup-on-popup can edit it
  // while LiveFretboard reads & applies it.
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
  const dockRef = useRef(null)

  // ── Sync dock height into a CSS var so popup-overlay sits flush above it
  useEffect(() => {
    if (!dockRef.current) { document.documentElement.style.setProperty('--bp-dock-height', '0px'); return }
    const updateDockHeight = () => {
      const h = dockRef.current?.offsetHeight ?? 152
      document.documentElement.style.setProperty('--bp-dock-height', `${h}px`)
    }
    updateDockHeight()
    const ro = new ResizeObserver(updateDockHeight)
    ro.observe(dockRef.current)
    return () => ro.disconnect()
  }, [layout])

  // Restored practice settings reach the engine without starting playback.
  useEffect(() => { setPracticeConfig(practiceConfig) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync practice config to engine
  const handlePracticeChange = useCallback((newConfig) => {
    setPracticeConfigLocal(newConfig)
    setPracticeConfig(newConfig)
  }, [setPracticeConfig])

  // Close all overlays
  const closeAll = useCallback(() => {
    setActivePopup(null)
    setShowPolyscale(false)
  }, [])

  // Toggle popup (tap same = close)
  const togglePopup = (name) => setActivePopup(prev => prev === name ? null : name)

  // Neck tab: a popup covering the neck is closed first, so one tap always ends on what the tab shows.
  const toggleNeck = () => {
    setNeckView(open => !(open && !activePopup))
    closeAll()
  }

  // Chord editing — receives full bar context from ChordProgressionEditor
  const handleChordClick = useCallback((barInfo) => {
    setEditingBarInfo(barInfo)
    setModalOpen(true)
  }, [])

  // Confirm: result is { type:'whole', chord } | { type:'split', chord1, chord2 }
  const handleConfirmChord = useCallback((result) => {
    if (!editingBarInfo) return
    const { firstChordIndex, barChords } = editingBarInfo
    const isCurrentlySplit = barChords.length === 2
    const newChords = [...chords]

    if (result.type === 'whole') {
      if (isCurrentlySplit) {
        // Collapse two chords into one (remove the second)
        newChords.splice(firstChordIndex, 2, { ...result.chord })
      } else {
        newChords[firstChordIndex] = { ...result.chord }
      }
    } else {
      // split
      if (isCurrentlySplit) {
        newChords[firstChordIndex]     = { ...result.chord1, beats: 2 }
        newChords[firstChordIndex + 1] = { ...result.chord2, beats: 2 }
      } else {
        // Insert a second chord after the first
        newChords.splice(firstChordIndex, 1,
          { ...result.chord1, beats: 2 },
          { ...result.chord2, beats: 2 }
        )
      }
    }
    replaceChords(newChords)
    setModalOpen(false)
  }, [editingBarInfo, chords, replaceChords])

  // Add a new bar
  const handleAddBar = useCallback(() => {
    const newFirstChordIndex = chords.length
    setBarCount(newFirstChordIndex + 1)
    setEditingBarInfo({ barIdx: newFirstChordIndex, firstChordIndex: newFirstChordIndex, barChords: [] })
    setModalOpen(true)
  }, [chords.length, setBarCount])

  // Play/Stop toggle — starting closes the popups; the neck view stays
  const handlePlayStop = useCallback(() => {
    if (isPlaying) {
      stop(true)
    } else {
      closeAll()
      play()
    }
  }, [isPlaying, play, stop, closeAll])

  // Style display name + active genre icon
  const styleName = useMemo(() => {
    for (const cat of GENRE_CATALOG) {
      const sub = cat.subtypes.find(s => s.id === genre)
      if (sub) return t(`backing.styles.${sub.id}`, { defaultValue: sub.label })
    }
    return t(`backing.styles.${genre}`, { defaultValue: t('backing.selectStyle') })
  }, [genre, t])

  const ActiveGenreIcon = useMemo(() => {
    const cat = GENRE_CATALOG.find(c => c.subtypes.some(s => s.id === genre))
    return cat ? GENRE_ICON_MAP[cat.category] : null
  }, [genre])

  // Auto-scroll active chord-bar into view while playing
  useEffect(() => {
    if (!isPlaying || !chordLayerRef.current) return
    const playingEl = chordLayerRef.current.querySelector('.chord-bar-btn.playing, .chord-bar-split.playing')
    if (playingEl) {
      playingEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [isPlaying, currentBar])

  // Polyscale handler — passed both to fretboard panel and to the popup
  const handlePolyscaleChange = useCallback((next) => {
    setPolyscaleState(next)
  }, [])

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

  const handleLoadLesson = useCallback((preset) => {
    loadLessonPreset(preset)
    // Live neck: positions mode, one position at a time (the round buttons pick another one).
    // The scale always follows the track key, so transposing keeps the neck right.
    // The multi-neck layouts are only for the 🎬 export below.
    applyLessonNeck(preset.live)
    setNeckMode('positions')
    const saved = sanitizeSettings(readLastState(VIDEO_EXPORT_STORAGE_ID, 1, DEFAULT_SETTINGS))
    writeLastState(VIDEO_EXPORT_STORAGE_ID, 1, sanitizeSettings({ ...saved, ...preset.export }))
    setPolyscaleState(prev => ({ ...prev, enabled: false }))
    setLoadedLessonId(preset.id)
    setLessonSignature(progressionSignature(preset.chords, preset.key))
    setActivePopup(null)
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
  const playStatus = isPlaying && (
    <>
      {(isGenerative || isTemplate) && currentSection && (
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

  const styleButton = (
    <button
      className={`bp-style-name${activePopup === 'genre' ? ' active' : ''}`}
      onClick={e => { e.stopPropagation(); togglePopup('genre') }} // in the header the click would bubble to closeAll
    >
      {ActiveGenreIcon && <ActiveGenreIcon style={{ width: '18px', height: '18px', flexShrink: 0 }} />}
      <span className="bp-style-label">{styleName}</span>
    </button>
  )

  const chart = (
    <div className="bp-chord-layer" ref={chordLayerRef}>
      {isPlaying && (
        <div className="bp-current-strip">
          <div className="bp-beat-dots">
            {Array.from({ length: beatsPerBar }).map((_, i) => (
              <div key={i} className={`bp-beat-dot${currentBeat === i ? ' active' : ''}`} />
            ))}
          </div>
          {playStatus}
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

      {activeStyle?.id === genre && (isTemplate || (activeStyle.kind === 'band' && !loadedLessonId)) && (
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
        isPlaying={isPlaying}
        onChordClick={handleChordClick}
        onAddBar={handleAddBar}
        beatsPerBar={beatsPerBar}
        sections={songPlan?.sections ?? null}
        markMode={markMode}
        onMarkBar={handleMarkBar}
      />
    </div>
  )

  const baseTempo = activeStyle?.parts && activeStyle.id === genre ? activeStyle.tempo : GENRE_BPM[genre]
  const neckProps = {
    neckMode, onNeckModeChange: setNeckMode, chords, currentBar, currentChordSymbol, isPlaying, beatsPerBar,
    getTransportPosition, polyscaleEnabled: polyscaleState.enabled, polyscaleMap: polyscaleState.map, selectedKey,
  }
  const renderGenre = close => <GenrePopup genre={genre} onGenreChange={setGenre} onClose={close} />
  const mixerPanel = <MixerPopup style={activeStyle} activePart={activePartName} volumes={volumes} onVolumeChange={setVolume} />
  const practicePanel = <PracticePopup config={practiceConfig} onConfigChange={handlePracticeChange} />
  const renderSongs = close => (
    <TemplatesPopup
      currentState={{ chords, tempo, genre, selectedKey, barCount }}
      onLoadPreset={(song) => { loadJazzPreset(song); close?.() }}
      onLoadProgression={(prog) => { loadSavedProgression(prog); close?.() }}
      onLoadLesson={(preset) => { handleLoadLesson(preset); if (layout) setNeckView(true); close?.() }}
      loadedLessonId={loadedLessonId}
    />
  )

  return (
    <div className="backing-player" onClick={closeAll}>
      {!layout && headerSlot && createPortal(styleButton, headerSlot)}

      {/* ── SF2 Status (floating overlay at top of chord layer) ── */}
      {sfStatus === 'loading' && (
        <div className="bp-status-bar">⏳ {sfMsg || t('backing.loadingSoundFont')}</div>
      )}
      {sfStatus === 'error' && (
        <div className="bp-status-bar bp-status-bar--error">⚠️ {sfMsg}</div>
      )}

      {layout && (
        <PlayerShell
          layout={layout}
          p={{
            headerSlot, isPlaying, isLoading, playStop: handlePlayStop,
            tempo, setTempo, baseTempo, maxLoops, setMaxLoops, selectedKey, setKey,
            styleName, StyleIcon: ActiveGenreIcon, renderGenre, renderSongs, mixer: mixerPanel, practice: practicePanel, practiceActive,
            neckOpen, setNeckView, chart, status: playStatus, neckProps,
            chordName: i => (chords[i] ? prettifyChord(chordDisplayName(chords[i])) : ''),
            polyscale: polyscaleState, setPolyscale: setPolyscaleState, openPolyscale: () => setShowPolyscale(true),
            openExport: () => setExportOpen(true),
          }}
        />
      )}

      {/* ── Neck view: chord timeline + neck ── */}
      {!layout && neckOpen && (
        <LiveFretboard
          {...neckProps}
          onOpenPolyscale={() => setShowPolyscale(true)}
          settingsOpen={activePopup === 'neck-settings'}
          onToggleSettings={() => togglePopup('neck-settings')}
          status={playStatus}
        />
      )}

      {/* ── Chord layer (scrollable chart) ── */}
      {!layout && !neckOpen && chart}

      {/* ── Popup overlay (slides up between chord layer and dock) ── */}
      {activePopup && activePopup !== 'neck-settings' && (
        <div className="bp-popup-overlay" onClick={e => e.stopPropagation()}>
          {activePopup === 'tempo' && (
            <TempoPopup tempo={tempo} onTempoChange={setTempo} baseTempo={baseTempo} />
          )}
          {activePopup === 'repeats' && (
            <RepeatsPopup maxLoops={maxLoops} onMaxLoopsChange={setMaxLoops} />
          )}
          {activePopup === 'transposition' && (
            <TranspositionPopup selectedKey={selectedKey} onKeyChange={setKey} />
          )}
          {activePopup === 'genre' && renderGenre(() => setActivePopup(null))}
          {activePopup === 'mixer' && mixerPanel}
          {activePopup === 'practice' && practicePanel}
          {activePopup === 'templates' && renderSongs(() => setActivePopup(null))}
        </div>
      )}

      {/* ── Polyscale popup-on-popup (z-30) ── */}
      {showPolyscale && (
        <div className="bp-popup-overlay bp-popup-overlay--polyscale" onClick={e => e.stopPropagation()}>
          <PolyscalePopup
            chords={chords}
            currentBar={currentBar}
            isPlaying={isPlaying}
            polyscaleEnabled={polyscaleState.enabled}
            polyscaleMap={polyscaleState.map}
            onPolyscaleChange={handlePolyscaleChange}
            onClose={() => setShowPolyscale(false)}
          />
        </div>
      )}

      {/* ── Bottom dock ── */}
      {!layout && <div className="bp-bottom-dock" ref={dockRef} onClick={e => e.stopPropagation()}>

        {/* Info Strip */}
        <div className="bp-info-strip">
          <button
            className={`bp-info-btn${activePopup === 'transposition' ? ' active' : ''}`}
            onClick={() => togglePopup('transposition')}
          >
            {formatNoteName(selectedKey.root, i18n.language)}
          </button>
          <button
            className={`bp-info-btn${activePopup === 'repeats' ? ' active' : ''}`}
            onClick={() => togglePopup('repeats')}
          >
            {maxLoops === 0 ? '∞' : `${maxLoops}x`}
          </button>
          <button
            className={`bp-info-btn${activePopup === 'tempo' ? ' active' : ''}`}
            onClick={() => togglePopup('tempo')}
          >
            {tempo} bpm
          </button>
          <button
            className="bp-info-btn"
            onClick={() => { closeAll(); setExportOpen(true) }}
            title={t('backing.videoExport.title')}
            aria-label={t('backing.videoExport.title')}
            data-testid="open-video-export"
          >
            🎬
          </button>
        </div>

        {!headerSlot && styleButton}

        {/* Tab Bar — מימין לשמאל: Templates | Fretboard | Play | Mixer | Practice */}
        <div className="bp-tab-bar">
          <button
            className={`bp-tab${activePopup === 'practice' ? ' active' : ''}${practiceActive ? ' has-indicator' : ''}`}
            onClick={() => togglePopup('practice')}
            title={t('backing.practice')}
          >
            <svg viewBox="0 0 24 24" className="bp-tab-icon">
              <path d="M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z"/>
            </svg>
          </button>
          <button
            className={`bp-tab${activePopup === 'mixer' ? ' active' : ''}`}
            onClick={() => togglePopup('mixer')}
            title={t('backing.mixer')}
          >
            <svg viewBox="0 0 24 24" className="bp-tab-icon">
              <path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"/>
            </svg>
          </button>
          {/* Play/Stop — center */}
          <button
            className={`bp-tab bp-tab--play${isPlaying ? ' playing' : ''}`}
            onClick={handlePlayStop}
            disabled={isLoading}
            title={isPlaying ? t('common.stop') : t('common.play')}
          >
            {isLoading ? (
              <span className="bp-tab-loading">⏳</span>
            ) : isPlaying ? (
              <svg viewBox="0 0 24 24" className="bp-tab-icon">
                <path d="M6 6h12v12H6z"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="bp-tab-icon">
                <path d="M8 5v14l11-7z"/>
              </svg>
            )}
          </button>
          {!hideFretboard && (
            <button
              className={`bp-tab${neckOpen ? ' active' : ''}`}
              onClick={toggleNeck}
              aria-pressed={neckOpen}
              title={t('backing.fretboard')}
            >
              <svg viewBox="0 0 24 24" className="bp-tab-icon">
                <path d="M2 5h20v14H2V5zm2 2v2h3V7H4zm5 0v2h6V7H9zm8 0v2h3V7h-3zM4 11v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3zM4 15v2h3v-2H4zm5 0v2h6v-2H9zm8 0v2h3v-2h-3z"/>
              </svg>
            </button>
          )}
          <button
            className={`bp-tab${activePopup === 'templates' ? ' active' : ''}`}
            onClick={() => togglePopup('templates')}
            title={t('backing.templates')}
          >
            <svg viewBox="0 0 24 24" className="bp-tab-icon">
              <path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 18H6V4h7v5h5v11z"/>
            </svg>
          </button>
        </div>
      </div>}

      {/* Portal: the player is its own stacking context, so a nested dialog could end up under the page header. */}
      {exportOpen && createPortal(
        <VideoExportDialog
          getLive={getLive}
          meta={{ styleName, keyLabel: formatNoteName(selectedKey.root, 'en') + (selectedKey.type === 'minor' ? 'm' : ''), tempo, key: selectedKey }}
          chords={chords}
          beatsPerBar={beatsPerBar}
          genre={genre}
          prepare={prepareForExport}
          play={play}
          stop={stop}
          onClose={() => setExportOpen(false)}
          shapeKey={majorRootOf(selectedKey.root, selectedKey.type)}
        />,
        document.body,
      )}

      {/* ── Chord Picker Modal ── */}
      <ChordPickerModal
        isOpen={modalOpen}
        barInfo={editingBarInfo}
        onConfirm={handleConfirmChord}
        onClose={() => setModalOpen(false)}
        onPreview={previewChord}
        onDeleteBar={editingBarInfo && editingBarInfo.barChords.length > 0 ? () => {
          const { firstChordIndex, barChords } = editingBarInfo
          const newChords = [...chords]
          newChords.splice(firstChordIndex, barChords.length)
          if (newChords.length === 0) newChords.push({ root: 'C', quality: 'major', extensions: [] })
          replaceChords(newChords)
          setModalOpen(false)
        } : null}
      />
    </div>
  )
}
