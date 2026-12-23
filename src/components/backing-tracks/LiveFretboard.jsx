import { usePersistentState, readLastState, useRemember } from '../../utils/lastState';
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import AllScalesFretboard from '../positions/AllScalesFretboard';
import {
  SCALE_CATEGORIES,
  ALL_SCALES_MAP,
  computeNotes,
} from '../../constants/allScalesData';
import { parseChordSymbol, PITCH_NAMES, getChordData } from '../../lib/style-engine/YamChordMap';
import { chordDisplayName, prettifyChord } from './useBackingTrackEngine';
import { ChordPreviewStrip } from './ChordPreviewStrip';
import PhraseTrade, { usePhraseView, phraseCells } from './PhraseTrade.jsx';
import './LiveFretboard.css';
import { formatNoteName } from '../../i18n/musicTerms';
import { SHAPE_GROUPS, isShapeId, shapeSet, shapeShortLabel, majorRootOf, pentatonicPcs, noteToPc } from '../../constants/neckShapes.js';
import { NECK_STATE_ID, DEFAULT_POSITION, positionGroupOf, menuGroups } from './neckMode.js';
import { keyScaleOf } from '../../lib/video-export/scene.js';
import { spellingForKey, spellNote } from '../../lib/video-export/neckModel.js';
import {
  ARPEGGIO_RING_PAINT,
  lookaheadState,
  previewNoteSet,
  previewPaint,
  quantizePulseOpacity,
} from '../../lib/arpeggioLookahead.js';

// PITCH_NAMES uses flats (Eb, Ab, Bb); CHROMATIC_SCALE uses sharps — normalize
const ENHARMONIC = { 'Eb': 'D#', 'Ab': 'G#', 'Bb': 'A#', 'Db': 'C#', 'Gb': 'F#' };
const toSharp = (n) => ENHARMONIC[n] || n;

const CHROMATIC = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];

function chordToneSet(symbol) {
  if (!symbol) return new Set();
  const { rootPitch, typeName } = parseChordSymbol(symbol);
  const root = toSharp(PITCH_NAMES[rootPitch] ?? 'C');
  const { intervals } = getChordData(typeName);
  return new Set(computeNotes(root, intervals));
}

// polyscaleMap shape: { barIndex: { scaleId: string|null, root: 'auto'|noteName } }
const defaultEntry = () => ({ scaleId: null, root: 'auto' });

export default function LiveFretboard({
  chords,
  currentBar,
  currentChordSymbol,
  isPlaying,
  isOpen: isOpenProp,
  onToggle,
  embedded = false,
  polyscaleEnabled: polyscaleEnabledProp,
  polyscaleMap: polyscaleMapProp,
  onPolyscaleChange,
  onOpenPolyscale,
  selectedKey = { root: 'C', type: 'major' },
  beatsPerBar = 4,
  getTransportPosition,
  neckMode: neckModeProp,
  onNeckModeChange,
  trade = null,
}) {
  const { t, i18n } = useTranslation();
  const scaleName = (item) => t(`positions.musicItems.${item?.id}`, { defaultValue: item?.name ?? '' });
  const [isOpenInternal, setIsOpenInternal] = usePersistentState('backing-fretboard', 'isOpenInternal', false);
  const isOpen = embedded ? true : (isOpenProp !== undefined ? isOpenProp : isOpenInternal);
  const handleToggle = onToggle || (() => setIsOpenInternal(p => !p));
  const [displayMode, setDisplayMode] = usePersistentState('backing-fretboard', 'displayMode', 'dots');
  const [globalScaleId, setGlobalScaleId] = usePersistentState('backing-fretboard', 'globalScaleId', null);
  const [globalRoot, setGlobalRoot] = usePersistentState('backing-fretboard', 'globalRoot', 'auto'); // 'auto' or note name
  const [polyscaleEnabledInternal, setPolyscaleEnabledInternal] = usePersistentState('backing-fretboard', 'polyscaleEnabledInternal', false);
  const [polyscaleMapInternal, setPolyscaleMapInternal] = usePersistentState('backing-fretboard', 'polyscaleMapInternal', {}); // { barIndex: { scaleId, root } }
  // When embedded, accept polyscale state from parent so a separate popup can edit it.
  const polyscaleEnabled = polyscaleEnabledProp !== undefined ? polyscaleEnabledProp : polyscaleEnabledInternal;
  const polyscaleMap = polyscaleMapProp !== undefined ? polyscaleMapProp : polyscaleMapInternal;
  const setPolyscaleEnabled = (v) => {
    if (polyscaleEnabledProp !== undefined && onPolyscaleChange) {
      onPolyscaleChange({ enabled: typeof v === 'function' ? v(polyscaleEnabled) : v, map: polyscaleMap });
    } else {
      setPolyscaleEnabledInternal(v);
    }
  };
  const setPolyscaleMap = (updater) => {
    const newMap = typeof updater === 'function' ? updater(polyscaleMap) : updater;
    if (polyscaleMapProp !== undefined && onPolyscaleChange) {
      onPolyscaleChange({ enabled: polyscaleEnabled, map: newMap });
    } else {
      setPolyscaleMapInternal(newMap);
    }
  };
  // Neck mode (see neckMode.js): 'positions' = one position in the track's key, on the key scale;
  // 'free' = whole neck, any scale/root, fret range. The parent owns it (a lesson switches it).
  const [neckModeInternal, setNeckModeInternal] = usePersistentState(NECK_STATE_ID, 'neckMode', 'free');
  const neckMode = (neckModeProp ?? neckModeInternal) === 'positions' ? 'positions' : 'free';
  const setNeckMode = onNeckModeChange ?? setNeckModeInternal;
  const positionsMode = neckMode === 'positions';

  // Positions mode: ONE position (CAGED window / octave position / 3-per-string), placed in the key.
  const [savedPosition, setPosition] = usePersistentState(NECK_STATE_ID, 'posShapeId', DEFAULT_POSITION);
  const activePosition = isShapeId(savedPosition) ? savedPosition : DEFAULT_POSITION;
  const positionGroup = positionGroupOf(activePosition);
  const shape = useMemo(
    () => (positionsMode ? shapeSet(activePosition, majorRootOf(selectedKey.root, selectedKey.type)) : null),
    [positionsMode, activePosition, selectedKey.root, selectedKey.type],
  );
  const positionLabel = (id) => (id === 'octave_hybrid' ? t('backing.lessons.variants.hybrid') : shapeShortLabel(id));

  // Highlight on top of the full scale: null (chord tones) | 'arpeggio' | 'pentatonic'. One per mode,
  // so a lesson's highlight never leaks into the free neck.
  const [freeEmphasis, setFreeEmphasis] = usePersistentState(NECK_STATE_ID, 'emphasis', null);
  const [posEmphasis, setPosEmphasis] = usePersistentState(NECK_STATE_ID, 'posEmphasis', null);
  const savedEmphasis = positionsMode ? posEmphasis : freeEmphasis;
  const setEmphasis = positionsMode ? setPosEmphasis : setFreeEmphasis;
  const emphasis = ['arpeggio', 'pentatonic'].includes(savedEmphasis) ? savedEmphasis : null;
  // Next-chord blink. Default on; remembered with the other fretboard prefs.
  const [lookAhead, setLookAhead] = usePersistentState(NECK_STATE_ID, 'lookAhead', true);
  const [transportView, setTransportView] = useState(null);
  // Narrow screens scroll the neck: bring the chosen position into view.
  const neckWrapRef = useRef(null);
  useEffect(() => {
    if (!shape || !isOpen) return undefined;
    const raf = requestAnimationFrame(() => {
      const box = neckWrapRef.current?.querySelector('.asf-container');
      if (!box || box.scrollWidth <= box.clientWidth) return;
      // Only the drawn notes of the position (cells outside the shape render as 'inactive').
      const notes = [...box.querySelectorAll('.asf-note:not(.inactive)')];
      if (!notes.length) return;
      const r = box.getBoundingClientRect();
      const left = Math.min(...notes.map(n => n.getBoundingClientRect().left));
      const right = Math.max(...notes.map(n => n.getBoundingClientRect().right));
      // Relative scroll works in both LTR and RTL scroll coordinates.
      box.scrollBy?.({ left: (left + right) / 2 - (r.left + r.width / 2), behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [shape, isOpen]);

  // Poll the audio transport while playing. Pulse opacity is derived from
  // that clock (not a CSS animation or a wall-clock timer). Opacity is
  // quantized so the board re-renders through the breath without a setState
  // on every float. Stopping or turning look-ahead off drops the preview
  // on the next frame.
  useEffect(() => {
    if (!isPlaying || !lookAhead || !isOpen || typeof getTransportPosition !== 'function') {
      setTransportView(null);
      return undefined;
    }
    let raf = 0;
    let lastSig = '';
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const pos = getTransportPosition();
      let next = null;
      if (pos?.playing && pos.inProgression && pos.loopBeat >= 0) {
        const view = lookaheadState({
          chords,
          beatsPerBar,
          loopBeat: pos.loopBeat,
          secondsPerBeat: pos.secondsPerBeat,
        });
        if (view) {
          const opacity = quantizePulseOpacity(view.opacity);
          next = { index: view.index, nextIndex: view.nextIndex, opacity };
        }
      }
      const sig = next ? `${next.index}:${next.nextIndex}:${next.opacity}` : '';
      if (sig !== lastSig) {
        lastSig = sig;
        setTransportView(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [isPlaying, lookAhead, isOpen, getTransportPosition, chords, beatsPerBar]);

  const [fretRangeStart, setFretRangeStart] = usePersistentState('backing-fretboard', 'fretRangeStart', null);
  const [fretRangeEnd, setFretRangeEnd] = usePersistentState('backing-fretboard', 'fretRangeEnd', null);
  const [activeStrings, setActiveStrings] = useState(() => {
    const saved = readLastState('backing-fretboard-strings', 1, { strings: null });
    return Array.isArray(saved.strings) ? new Set(saved.strings) : null;
  });
  useRemember('backing-fretboard-strings', 1, { strings: activeStrings ? [...activeStrings] : null });

  // Which bar/symbol to display (playing = current, stopped = bar 0).
  // While look-ahead is running, the current chord follows the audio clock
  // so the gold highlight switches on the downbeat, not a beat later.
  const transportSymbol = (isPlaying && lookAhead && transportView && chords?.[transportView.index])
    ? chordDisplayName(chords[transportView.index])
    : null;
  const displayBar = isPlaying ? currentBar : 0;
  const displaySymbol = isPlaying
    ? (transportSymbol ?? currentChordSymbol)
    : (chords && chords.length > 0 ? chordDisplayName(chords[0]) : null);

  // Parse chord symbol → root pitch + type name
  const { rootPitch, typeName } = useMemo(() => {
    if (!displaySymbol) return { rootPitch: 0, typeName: 'Maj' };
    return parseChordSymbol(displaySymbol);
  }, [displaySymbol]);

  // Chord root in sharp notation
  const chordRoot = useMemo(() => toSharp(PITCH_NAMES[rootPitch] ?? 'C'), [rootPitch]);

  // Effective scale root: fixed root if chosen, otherwise follows chord root
  // Positions are built on the key scale, so per-chord scales only apply on the free neck.
  const polyActive = polyscaleEnabled && !positionsMode;
  const activeEntry = polyActive
    ? (polyscaleMap[displayBar] ?? defaultEntry())
    : null;

  // The working scale is always shown (Mario, round 3): with no scale chosen, use the track key's scale.
  const keyScale = keyScaleOf(selectedKey);
  const chosenScaleId = positionsMode ? null : polyActive ? (activeEntry.scaleId ?? null) : globalScaleId;
  const usesKeyScale = !ALL_SCALES_MAP[chosenScaleId];
  const scaleId = usesKeyScale ? keyScale.scaleId : chosenScaleId;
  const selectedRoot = usesKeyScale
    ? keyScale.root
    : polyActive
      ? (activeEntry.root !== 'auto' ? activeEntry.root : chordRoot)
      : (globalRoot !== 'auto' ? globalRoot : chordRoot);

  // Scale notes (background grey dots)
  const scaleNotes = useMemo(() => {
    if (!scaleId) return new Set();
    const item = ALL_SCALES_MAP[scaleId];
    if (!item) return new Set();
    return new Set(computeNotes(selectedRoot, item.intervals));
  }, [scaleId, selectedRoot]);

  // Chord tones (arpeggio) on top of the scale — current chord while playing, first chord when stopped.
  const chordToneNotes = useMemo(() => {
    if (!displaySymbol) return new Set();
    const { intervals } = getChordData(typeName);
    return new Set(computeNotes(chordRoot, intervals));
  }, [displaySymbol, typeName, chordRoot]);

  const chordOverlays = useMemo(() => {
    const overlays = [];
    if (chordToneNotes.size > 0) {
      // Orbiting ring: motion + a cool color, so the current chord stands out from the warm note fills.
      overlays.push({ id: 'chord', notesSet: chordToneNotes, color: ARPEGGIO_RING_PAINT, orbit: true });
    }
    if (isPlaying && lookAhead && transportView?.opacity > 0 && chords?.[transportView.nextIndex]) {
      const nextTones = chordToneSet(chordDisplayName(chords[transportView.nextIndex]));
      const preview = previewNoteSet(chordToneNotes, nextTones);
      if (preview.size > 0) {
        overlays.push({
          id: 'lookahead',
          notesSet: preview,
          color: previewPaint(transportView.opacity),
        });
      }
    }
    return overlays;
  }, [chordToneNotes, isPlaying, lookAhead, transportView, chords]);

  // Spell accidentals like the track key (flat keys and C/Am → flats), same as the exported video.
  const noteDisplayMap = useMemo(() => {
    const spelling = spellingForKey(selectedKey);
    return Object.fromEntries(CHROMATIC.map(n => [n, spellNote(n, spelling)]));
  }, [selectedKey.root, selectedKey.type]);

  // Scale notes pushed to the background by the highlight (still drawn, smaller and fainter).
  const softNotes = useMemo(() => {
    if (!emphasis) return null;
    const item = ALL_SCALES_MAP[scaleId];
    const minor = item?.intervals.includes(3) && !item?.intervals.includes(4);
    const pent = emphasis === 'pentatonic' ? pentatonicPcs(selectedRoot, minor) : null;
    return new Set([...scaleNotes].filter(n => !chordToneNotes.has(n) && (emphasis === 'arpeggio' || !pent.has(noteToPc(n)))));
  }, [emphasis, scaleId, selectedRoot, scaleNotes, chordToneNotes]);

  // Fret range handler
  const handleFretClick = useCallback((fret) => {
    setFretRangeStart(prev => {
      if (prev === null) return fret;
      if (fretRangeEnd !== null) { setFretRangeEnd(null); return fret; }
      if (fret === prev) { setFretRangeEnd(null); return null; }
      setFretRangeEnd(fret);
      return prev;
    });
  }, [fretRangeEnd]);

  const clearRange = useCallback(() => {
    setFretRangeStart(null);
    setFretRangeEnd(null);
  }, []);

  const handleStringClick = useCallback((stringNum) => {
    setActiveStrings(prev => {
      if (!prev) return new Set([stringNum]);
      const next = new Set(prev);
      if (next.has(stringNum)) next.delete(stringNum);
      else next.add(stringNum);
      return next.size === 0 || next.size === 6 ? null : next;
    });
  }, []);

  // Update polyscale entry for a bar
  const setPolyField = useCallback((barIndex, field, value) => {
    setPolyscaleMap(prev => ({
      ...prev,
      [barIndex]: { ...(prev[barIndex] ?? defaultEntry()), [field]: value || (field === 'root' ? 'auto' : null) },
    }));
  }, []);

  const hasRange = fretRangeStart !== null && fretRangeEnd !== null;

  // Trading phrases: the improviser plays exactly where the student practises (position / fret range /
  // strings) and on the scale the student picked. With no scale picked it follows the harmony.
  const setTradeNeck = trade?.setNeck;
  useEffect(() => {
    if (!setTradeNeck) return;
    setTradeNeck({
      area: {
        cells: shape ? [...shape.cells] : null,
        fretFrom: !positionsMode && hasRange ? fretRangeStart : null,
        fretTo: !positionsMode && hasRange ? fretRangeEnd : null,
        strings: activeStrings ? [...activeStrings] : null,
      },
      // 'auto' root: the scale moves with the chords, so it is passed as intervals from the chord root.
      scale: usesKeyScale || polyActive ? null
        : globalRoot === 'auto' ? { follow: ALL_SCALES_MAP[scaleId].intervals } : [...scaleNotes].map(noteToPc),
      pentatonic: emphasis === 'pentatonic',
    });
  }, [setTradeNeck, shape, positionsMode, hasRange, fretRangeStart, fretRangeEnd, activeStrings, usesKeyScale, polyActive, globalRoot, scaleId, scaleNotes, emphasis]);
  const tradeView = usePhraseView(trade);
  const tradeCells = useMemo(() => (trade ? phraseCells(tradeView, trade.mode) : null), [tradeView, trade?.mode]);

  return (
    <div className={`lf-root${embedded ? ' embedded' : ''}`}>

      {/* Toggle button — only when not embedded */}
      {!embedded && (
        <button className="lf-toggle-btn" onClick={handleToggle}>
          <span className="lf-toggle-icon">🎸</span>
          {t('backing.fretboard')}
          <span className="lf-toggle-arrow">{isOpen ? '▲' : '▼'}</span>
        </button>
      )}

      {isOpen && (
        <div className={`lf-panel${trade?.active && !trade.open ? ' lf-trading' : ''}`}>

          {/* Current chord + scale info */}
          <div className="lf-chord-header">
            <span className="lf-chord-now">
              {prettifyChord(displaySymbol ?? (isPlaying ? '…' : '—'))}
            </span>
            {!isPlaying && <span className="lf-stopped-badge">{t('backing.stopped')}</span>}
            {scaleId && (
              <span className="lf-scale-badge">
                {formatNoteName(selectedRoot, i18n.language)} {scaleName(ALL_SCALES_MAP[scaleId])}
              </span>
            )}
          </div>

          {/* Upcoming chords ribbon */}
          <ChordPreviewStrip
            chords={chords}
            currentBar={currentBar}
            isPlaying={isPlaying}
          />

          {trade && <PhraseTrade trade={trade} view={tradeView} isPlaying={isPlaying} beatsPerBar={beatsPerBar} />}

          {/* Neck mode: positions (one position in the key) ↔ the whole neck */}
          <div className="lf-neck-mode" role="group" aria-label={t('backing.neckMode.label')} data-testid="lf-neck-mode">
            {['positions', 'free'].map(m => (
              <button
                key={m}
                type="button"
                className={`lf-neck-mode-btn${neckMode === m ? ' active' : ''}`}
                aria-pressed={neckMode === m}
                data-testid={`lf-mode-${m}`}
                onClick={() => setNeckMode(m)}
              >{t(`backing.neckMode.${m}`)}</button>
            ))}
          </div>

          {/* Position picker — one position at a time, from one family */}
          {positionsMode && (
            <div className="lf-positions" role="group" aria-label={t('backing.lessons.pickPosition')} data-testid="lf-positions">
              <select
                className="lf-select lf-pos-family"
                data-testid="lf-pos-family"
                aria-label={t('positions.shapeLabel')}
                value={positionGroup.id}
                onChange={e => setPosition(SHAPE_GROUPS.find(g => g.id === e.target.value).shapes[0])}
              >
                {menuGroups(positionGroup.id).map(group => (
                  <option key={group.id} value={group.id}>{t(`positions.shapeGroups.${group.id}`)}</option>
                ))}
              </select>
              <span className="lf-positions-label">
                {positionGroup.id === 'caged' ? t('backing.lessons.positionCaged')
                  : positionGroup.id === 'octave' ? t('backing.lessons.positionOctave')
                    : t('backing.lessons.positionNps3')}
              </span>
              <div className="lf-positions-btns">
                {positionGroup.shapes.map(id => (
                  <button
                    key={id}
                    type="button"
                    className={`lf-pos-btn lf-pos-btn--${positionGroup.id}${activePosition === id ? ' active' : ''}`}
                    aria-pressed={activePosition === id}
                    aria-label={t(`positions.shapes.${id}`)}
                    title={t(`positions.shapes.${id}`)}
                    data-testid={`lf-pos-${id}`}
                    onClick={() => setPosition(id)}
                  >{positionLabel(id)}</button>
                ))}
              </div>
            </div>
          )}

          {/* Fretboard */}
          <div ref={neckWrapRef}>
          <AllScalesFretboard
            activeNoteClasses={scaleNotes}
            selectedRoot={selectedRoot}
            highlightColors={{}}
            fretRangeStart={positionsMode ? null : fretRangeStart}
            fretRangeEnd={positionsMode ? null : fretRangeEnd}
            chordOverlays={chordOverlays}
            displayMode={displayMode}
            activeStrings={activeStrings}
            onNoteClick={() => {}}
            onNoteLongPress={() => {}}
            onFretClick={positionsMode ? () => {} : handleFretClick}
            onStringClick={handleStringClick}
            cellMask={shape ? shape.cells : null}
            softNotes={softNotes}
            noteDisplayMap={noteDisplayMap}
            markedCells={tradeCells}
          />
          </div>

          {/* Controls bar */}
          <div className="lf-controls">

            {/* Display mode */}
            <div className="lf-ctrl-group">
              <span className="lf-ctrl-label">{t('common.display')}</span>
              <div className="lf-mode-btns">
                {[['dots', '●'], ['notes', 'A'], ['degrees', '1']].map(([m, lbl]) => (
                  <button
                    key={m}
                    className={`lf-mode-btn${displayMode === m ? ' active' : ''}`}
                    onClick={() => setDisplayMode(m)}
                  >{lbl}</button>
                ))}
              </div>
            </div>

            {/* Free neck: root + scale (when polyscale is off) */}
            {!positionsMode && !polyscaleEnabled && (
              <>
                <div className="lf-ctrl-group">
                  <span className="lf-ctrl-label">{t('common.root')}</span>
                  <select
                    className="lf-select lf-select-root"
                    value={globalRoot}
                    onChange={e => setGlobalRoot(e.target.value)}
                  >
                    <option value="auto">{t('common.auto')}</option>
                    {CHROMATIC.map(n => <option key={n} value={n}>{formatNoteName(n, i18n.language)}</option>)}
                  </select>
                </div>

                <div className="lf-ctrl-group lf-ctrl-scale">
                  <span className="lf-ctrl-label">{t('positions.scale')}</span>
                  <select
                    className="lf-select"
                    data-testid="lf-scale"
                    value={globalScaleId || ''}
                    onChange={e => setGlobalScaleId(e.target.value || null)}
                  >
                    <option value="">{t('backing.videoExport.keyScaleAuto')}</option>
                    {SCALE_CATEGORIES.map(cat => (
                      <optgroup key={cat.id} label={t(`positions.musicCategories.${cat.id}`, { defaultValue: cat.label })}>
                        {cat.items.map(item => (
                          <option key={item.id} value={item.id}>{scaleName(item)}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </>
            )}

            {/* Highlight on top of the full scale */}
            <div className="lf-ctrl-group">
              <span className="lf-ctrl-label">{t('backing.videoExport.highlight')}</span>
              <select className="lf-select" data-testid="lf-emphasis" value={emphasis || ''} onChange={e => setEmphasis(e.target.value || null)}>
                <option value="">{t('backing.videoExport.highlightChordTones')}</option>
                <option value="arpeggio">{t('backing.videoExport.highlightArpeggio')}</option>
                <option value="pentatonic">{t('backing.videoExport.emphasisPentatonic')}</option>
              </select>
            </div>

            <button
              type="button"
              className={`lf-poly-btn lf-lookahead-btn${lookAhead ? ' active' : ''}`}
              aria-pressed={lookAhead}
              data-testid="lf-lookahead"
              title={t('backing.lookAheadHint')}
              onClick={() => setLookAhead(v => !v)}
            >
              {t('backing.lookAhead')} {lookAhead ? '●' : ''}
            </button>

            {/* Polyscale toggle — free neck only; in embedded mode, opens a separate popup-on-popup */}
            {!positionsMode && (
            <button
              className={`lf-poly-btn${polyscaleEnabled ? ' active' : ''}`}
              onClick={() => {
                if (embedded && onOpenPolyscale) {
                  onOpenPolyscale();
                } else {
                  setPolyscaleEnabled(p => !p);
                }
              }}
              title={t('backing.scalePerChord')}
            >
              {t('backing.polyscale')} {polyscaleEnabled ? '●' : ''}
            </button>
            )}

            {/* Free neck: tap fret numbers to pick a range */}
            {!positionsMode && !hasRange && (
              <span className="lf-range-hint">{t('backing.neckMode.rangeHint')}</span>
            )}
            {!positionsMode && hasRange && (
              <button className="lf-action-btn" onClick={clearRange}>
                {t('positions.clearRange')}
              </button>
            )}

          </div>

          {/* Polyscale per-chord settings — hidden in embedded mode (lives in its own popup) */}
          {polyActive && !embedded && (
            <div className="lf-polyscale">
              <div className="lf-polyscale-header">
                <span className="lf-ctrl-label">{t('backing.scalePerChord')}</span>
              </div>
              <div className="lf-polyscale-rows">
                {(chords || []).map((chord, i) => {
                  const entry = polyscaleMap[i] ?? defaultEntry();
                  return (
                    <div
                      key={i}
                      className={`lf-poly-row${isPlaying && currentBar === i ? ' lf-poly-row--active' : ''}`}
                    >
                      <span className="lf-poly-chord-name">{prettifyChord(chordDisplayName(chord))}</span>

                      {/* Root per chord */}
                      <select
                        className="lf-select lf-select-root lf-select-sm"
                        value={entry.root ?? 'auto'}
                        onChange={e => setPolyField(i, 'root', e.target.value)}
                      >
                        <option value="auto">{t('common.auto')}</option>
                        {CHROMATIC.map(n => <option key={n} value={n}>{formatNoteName(n, i18n.language)}</option>)}
                      </select>

                      {/* Scale per chord */}
                      <select
                        className="lf-select lf-select-sm"
                        value={entry.scaleId || ''}
                        onChange={e => setPolyField(i, 'scaleId', e.target.value)}
                      >
                        <option value="">— {t('common.none')} —</option>
                        {SCALE_CATEGORIES.map(cat => (
                          <optgroup key={cat.id} label={t(`positions.musicCategories.${cat.id}`, { defaultValue: cat.label })}>
                            {cat.items.map(item => (
                              <option key={item.id} value={item.id}>{scaleName(item)}</option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}
