import { usePersistentState, readLastState, useRemember } from '../../utils/lastState';
import React, { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import AllScalesFretboard from '../positions/AllScalesFretboard';
import {
  SCALE_CATEGORIES,
  ALL_SCALES_MAP,
  computeNotes,
} from '../../constants/allScalesData';
import { parseChordSymbol, PITCH_NAMES, getChordData } from '../../lib/style-engine/YamChordMap';
import { chordDisplayName } from './useBackingTrackEngine';
import { ChordTimeline } from './ChordTimeline';
import './LiveFretboard.css';
import { formatNoteName } from '../../i18n/musicTerms';
import { SHAPE_GROUPS, isShapeId, shapeSet, shapeShortLabel, majorRootOf, pentatonicPcs, noteToPc } from '../../constants/neckShapes.js';
import { NECK_STATE_ID, DEFAULT_POSITION, positionGroupOf, menuGroups } from './neckMode.js';
import { keyScaleOf } from '../../lib/video-export/scene.js';
import { spellingForKey, spellNote } from '../../lib/video-export/neckModel.js';
import {
  ARPEGGIO_RING_PAINT,
  chordSpans,
  lookaheadState,
  previewNoteSet,
  previewPaint,
  quantizePulseOpacity,
} from '../../lib/arpeggioLookahead.js';
import { positionFretWindow } from '../../lib/chordTimeline.js';

// PITCH_NAMES uses flats (Eb, Ab, Bb); CHROMATIC_SCALE uses sharps — normalize
const ENHARMONIC = { 'Eb': 'D#', 'Ab': 'G#', 'Bb': 'A#', 'Db': 'C#', 'Gb': 'F#' };
const toSharp = (n) => ENHARMONIC[n] || n;

// Timeline rows get lower when the form needs more than `over` rows.
const COMPACT = { over: 2, height: 40 };
const COMPACT_SHORT = { over: 1, height: 32 };
const NO_HIGHLIGHTS = {};
const noop = () => {};

const CHROMATIC = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];

function chordToneSet(symbol) {
  if (!symbol) return new Set();
  const { rootPitch, typeName } = parseChordSymbol(symbol);
  const root = toSharp(PITCH_NAMES[rootPitch] ?? 'C');
  const { intervals } = getChordData(typeName);
  return new Set(computeNotes(root, intervals));
}

/** Width of an element and height of the window, kept current while it is mounted. */
function useStageSize(ref) {
  const [size, setSize] = useState({ width: 0, height: window.innerHeight });
  useLayoutEffect(() => {
    const measure = () => {
      const width = ref.current?.clientWidth ?? 0;
      const height = window.innerHeight;
      setSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ref.current);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [ref]);
  return size;
}

// polyscaleMap shape: { barIndex: { scaleId: string|null, root: 'auto'|noteName } }
const defaultEntry = () => ({ scaleId: null, root: 'auto' });

/**
 * Live neck view: a timeline of the chords and, under it, the neck. Chords are shown only on the
 * timeline; its colours are the colours of the rings on the neck (current = patina, next = red breath).
 */
export default function LiveFretboard({
  chords,
  currentBar,
  currentChordSymbol,
  isPlaying,
  polyscaleEnabled = false,
  polyscaleMap = {},
  onOpenPolyscale,
  selectedKey = { root: 'C', type: 'major' },
  beatsPerBar = 4,
  getTransportPosition,
  neckMode: neckModeProp,
  onNeckModeChange: setNeckMode,
  settingsOpen = false,
  onToggleSettings,
  status = null,   // bar / repetition counter while playing
}) {
  const { t, i18n } = useTranslation();
  const scaleName = (item) => t(`positions.musicItems.${item?.id}`, { defaultValue: item?.name ?? '' });
  const [displayMode, setDisplayMode] = usePersistentState('backing-fretboard', 'displayMode', 'dots');
  const [globalScaleId, setGlobalScaleId] = usePersistentState('backing-fretboard', 'globalScaleId', null);
  const [globalRoot, setGlobalRoot] = usePersistentState('backing-fretboard', 'globalRoot', 'auto'); // 'auto' or note name
  // Neck mode (see neckMode.js): 'positions' = one position in the track's key, on the key scale;
  // 'free' = whole neck, any scale/root, fret range. The parent owns it (a lesson switches it).
  const neckMode = neckModeProp === 'positions' ? 'positions' : 'free';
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
  const stage = useStageSize(neckWrapRef);
  useEffect(() => {
    if (!shape) return undefined;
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
  }, [shape, stage.width]);

  // Poll the audio transport while playing. Pulse opacity is derived from
  // that clock (not a CSS animation or a wall-clock timer). Opacity is
  // quantized so the board re-renders through the breath without a setState
  // on every float. Stopping or turning look-ahead off drops the preview
  // on the next frame.
  // The current chord follows the same clock even with look-ahead off.
  useEffect(() => {
    if (!isPlaying || typeof getTransportPosition !== 'function') {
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
          enabled: lookAhead,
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
  }, [isPlaying, lookAhead, getTransportPosition, chords, beatsPerBar]);

  const [fretRangeStart, setFretRangeStart] = usePersistentState('backing-fretboard', 'fretRangeStart', null);
  const [fretRangeEnd, setFretRangeEnd] = usePersistentState('backing-fretboard', 'fretRangeEnd', null);
  const [activeStrings, setActiveStrings] = useState(() => {
    const saved = readLastState('backing-fretboard-strings', 1, { strings: null });
    return Array.isArray(saved.strings) ? new Set(saved.strings) : null;
  });
  useRemember('backing-fretboard-strings', 1, { strings: activeStrings ? [...activeStrings] : null });

  // Which chord to display: the one under the audio clock while playing, so neck and timeline
  // switch together on the downbeat. Before the clock enters the progression (count-in) and
  // when stopped, the chord of the current / first bar.
  const displayBar = isPlaying ? currentBar : 0;
  const barChordIndex = useMemo(() => {
    const spans = chordSpans(chords, beatsPerBar);
    return Math.max(0, spans.findIndex(s => s.endBeat > displayBar * beatsPerBar));
  }, [chords, beatsPerBar, displayBar]);
  const onClock = isPlaying && transportView && chords?.[transportView.index] ? transportView : null;
  const activeIndex = onClock ? onClock.index : barChordIndex;
  const displaySymbol = onClock || !isPlaying || !currentChordSymbol
    ? (chords?.[activeIndex] ? chordDisplayName(chords[activeIndex]) : null)
    : currentChordSymbol;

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

  const hasRange = fretRangeStart !== null && fretRangeEnd !== null;

  // Sizes: a short window (phone on its side) gets a side column of controls and lower rows.
  const short = stage.height < 500;
  const rowHeight = short ? 46 : stage.width < 600 ? 56 : 76;
  const fretWindow = useMemo(() => {
    if (!shape) return [0, 24];
    const cell = stage.width > 900 ? 70 : 52;
    return positionFretWindow({ fretStart: shape.fretStart, fretEnd: shape.fretEnd, fit: Math.floor((stage.width - 58) / cell) });
  }, [shape, stage.width]);
  const scaleLabel = scaleId ? `${formatNoteName(selectedRoot, i18n.language)} ${scaleName(ALL_SCALES_MAP[scaleId])}` : null;
  const positionsLabel = positionGroup.id === 'caged' ? t('backing.lessons.positionCaged')
    : positionGroup.id === 'octave' ? t('backing.lessons.positionOctave')
      : t('backing.lessons.positionNps3');
  const segmented = (options, value, onPick, label) => (
    <div className="lf-seg" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={String(id)}
          type="button"
          className={`lf-seg-btn${value === id ? ' active' : ''}`}
          aria-pressed={value === id}
          onClick={() => onPick(id)}
        >{text}</button>
      ))}
    </div>
  );

  return (
    <>
    <div className="lf-root">
      <div className="lf-panel">

        <div className="lf-toolbar" dir={i18n.dir()}>
          {/* Neck mode: positions (one position in the key) ↔ the whole neck */}
          <div className="lf-seg lf-neck-mode" role="group" aria-label={t('backing.neckMode.label')} data-testid="lf-neck-mode">
            {['positions', 'free'].map(m => (
              <button
                key={m}
                type="button"
                className={`lf-seg-btn${neckMode === m ? ' active' : ''}`}
                aria-pressed={neckMode === m}
                data-testid={`lf-mode-${m}`}
                onClick={() => setNeckMode(m)}
              >{t(`backing.neckMode.${m}`)}</button>
            ))}
          </div>

          {/* Position picker — one position at a time, from one family */}
          {positionsMode && (
            <>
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
              <div className="lf-positions" dir="ltr" role="group" aria-label={positionsLabel} data-testid="lf-positions">
                {positionGroup.shapes.map(id => (
                  <button
                    key={id}
                    type="button"
                    className={`lf-pos-btn${activePosition === id ? ' active' : ''}`}
                    aria-pressed={activePosition === id}
                    aria-label={t(`positions.shapes.${id}`)}
                    title={t(`positions.shapes.${id}`)}
                    data-testid={`lf-pos-${id}`}
                    onClick={() => setPosition(id)}
                  >{positionLabel(id)}</button>
                ))}
              </div>
            </>
          )}

          {/* Free neck: root + scale, or the scale-per-chord table */}
          {!positionsMode && (
            <div className="lf-free">
              {polyscaleEnabled ? (
                <button type="button" className="lf-select lf-poly-open" onClick={e => { e.stopPropagation(); onOpenPolyscale?.(); }}>
                  {t('backing.polyscale')}
                </button>
              ) : (
                <>
                  <select
                    className="lf-select lf-select-root"
                    aria-label={t('common.root')}
                    value={globalRoot}
                    onChange={e => setGlobalRoot(e.target.value)}
                  >
                    <option value="auto">{t('common.root')}: {t('common.auto')}</option>
                    {CHROMATIC.map(n => <option key={n} value={n}>{formatNoteName(n, i18n.language)}</option>)}
                  </select>
                  <select
                    className="lf-select lf-select-scale"
                    data-testid="lf-scale"
                    aria-label={t('positions.scale')}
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
                </>
              )}
            </div>
          )}

          <button
            type="button"
            className={`lf-gear${settingsOpen ? ' active' : ''}`}
            aria-label={t('backing.neckSettings')}
            title={t('backing.neckSettings')}
            aria-expanded={settingsOpen}
            data-testid="lf-settings"
            onClick={e => { e.stopPropagation(); onToggleSettings?.(); }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.600-2-3.500-2.500 1a7.600 7.600 0 0 0-1.700-1L15 3.200h-4l-.4 2.700c-.6.200-1.200.6-1.700 1l-2.500-1-2 3.500L6.500 11a7.500 7.500 0 0 0 0 2l-2.100 1.600 2 3.500 2.500-1c.5.4 1.100.7 1.700 1l.4 2.700h4l.4-2.700c.6-.3 1.200-.6 1.700-1l2.500 1 2-3.500L19.400 13zM13 15.500a3.500 3.500 0 1 1 0-7 3.500 3.500 0 0 1 0 7z" />
            </svg>
          </button>
        </div>

        <div className="lf-status" dir={i18n.dir()}>
          {scaleLabel && <span className="lf-scale-badge">{scaleLabel}</span>}
          {status}
        </div>

        <div className="lf-stage" style={{ '--asf-cell-min': stage.width > 900 ? '40px' : '48px' }}>
          <ChordTimeline
            chords={chords}
            beatsPerBar={beatsPerBar}
            width={stage.width}
            rowHeight={rowHeight}
            compact={short ? COMPACT_SHORT : COMPACT}
            activeIndex={activeIndex}
            nextIndex={onClock && onClock.opacity > 0 ? onClock.nextIndex : null}
            nextOpacity={onClock?.opacity ?? 0}
            isPlaying={isPlaying}
            getTransportPosition={getTransportPosition}
          />
          <div className="lf-neck" ref={neckWrapRef}>
            <AllScalesFretboard
              fluid
              fretFrom={fretWindow[0]}
              fretTo={fretWindow[1]}
              activeNoteClasses={scaleNotes}
              selectedRoot={selectedRoot}
              highlightColors={NO_HIGHLIGHTS}
              fretRangeStart={positionsMode ? null : fretRangeStart}
              fretRangeEnd={positionsMode ? null : fretRangeEnd}
              chordOverlays={chordOverlays}
              displayMode={displayMode}
              activeStrings={activeStrings}
              onNoteClick={noop}
              onNoteLongPress={noop}
              onFretClick={positionsMode ? undefined : handleFretClick}
              onStringClick={handleStringClick}
              cellMask={shape ? shape.cells : null}
              softNotes={softNotes}
              noteDisplayMap={noteDisplayMap}
            />
          </div>
        </div>
      </div>
    </div>

    {settingsOpen && (
      <div className="bp-popup-overlay lf-settings" dir={i18n.dir()} role="dialog" aria-label={t('backing.neckSettings')} onClick={e => e.stopPropagation()}>
        <div className="lf-settings-head">
          <h2>{t('backing.neckSettings')}</h2>
          <button type="button" className="lf-settings-done" onClick={() => onToggleSettings?.()}>{t('common.done')}</button>
        </div>
        <div className="lf-settings-row">
          <span className="lf-ctrl-label">{t('backing.noteLabels')}</span>
          {segmented([['dots', t('backing.noteLabel.dots')], ['notes', t('backing.noteLabel.notes')], ['degrees', t('backing.noteLabel.degrees')]], displayMode, setDisplayMode, t('backing.noteLabels'))}
        </div>
        <label className="lf-settings-row">
          <span className="lf-ctrl-label">{t('backing.videoExport.highlight')}</span>
          <select className="lf-select" data-testid="lf-emphasis" value={emphasis || ''} onChange={e => setEmphasis(e.target.value || null)}>
            <option value="">{t('backing.videoExport.highlightChordTones')}</option>
            <option value="arpeggio">{t('backing.videoExport.highlightArpeggio')}</option>
            <option value="pentatonic">{t('backing.videoExport.emphasisPentatonic')}</option>
          </select>
        </label>
        <button
          type="button"
          className={`lf-toggle${lookAhead ? ' on' : ''}`}
          aria-pressed={lookAhead}
          data-testid="lf-lookahead"
          onClick={() => setLookAhead(v => !v)}
        >
          <span><b>{t('backing.lookAhead')}</b><small>{t('backing.lookAheadHint')}</small></span>
          <span className="lf-toggle-state">{lookAhead ? t('common.on') : t('common.off')}</span>
        </button>
        {!positionsMode && (
          <div className="lf-settings-row">
            <button type="button" className="lf-action-btn" onClick={() => onOpenPolyscale?.()}>{t('backing.polyscale')}</button>
            {hasRange
              ? <button type="button" className="lf-action-btn" onClick={clearRange}>{t('positions.clearRange')}</button>
              : <span className="lf-range-hint">{t('backing.neckMode.rangeHint')}</span>}
          </div>
        )}
      </div>
    )}
    </>
  );
}
