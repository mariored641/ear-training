import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as model from '../../../utils/rhythm/drumModel';
import { DRUM_PRESETS } from '../../../utils/rhythm/drumPresets';
import { countedPattern, GROOVE_FEELS } from '../../../utils/rhythm/countedPattern';
import DrumPlayer from '../../../utils/rhythm/DrumPlayer';
import { clampTempo } from '../../../utils/rhythm/patterns';
import { deleteLocalPreset, getLocalPresets, saveLocalPreset } from '../../../utils/presetManager';
import { readLastState, useRemember } from '../../../utils/lastState';
import { Segmented, Stepper } from './controls';
import DrumGrid from './DrumGrid';
import DrumMenus from './DrumMenus';
import useDrumPlayback from './useDrumPlayback';
import './DrumMachine.css';

const PRESET_TYPE = 'drum_machine';
const HISTORY_LIMIT = 100;
const TEMPO_UNIT_LABELS = [['half', '1/2'], ['dottedQuarter', '1/4·'], ['quarter', '1/4'], ['eighth', '1/8'], ['sixteenth', '1/16']];

const DEFAULT_SETTINGS = {
  tempoUnit: 'quarter',
  brush: 'normal',
  guide: 'off',
  counting: 'numbers',
  countIn: false,
  gap: { on: false, play: 2, mute: 1, keepClick: false },
  trainer: { on: false, step: 4, every: 4, target: 160 },
};

const bounded = (value, min, max, fallback) =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

function restore() {
  const saved = readLastState('rhythm-drum', 1, { pattern: null, settings: DEFAULT_SETTINGS });
  const s = saved.settings;
  return {
    pattern: model.sanitizePattern(saved.pattern) ?? model.autoGroove([1, 1, 1, 1], 4),
    settings: {
      ...s,
      tempoUnit: oneOf(s.tempoUnit, Object.keys(model.TEMPO_UNITS), 'quarter'),
      brush: oneOf(s.brush, ['normal', 'accent', 'ghost', 'split'], 'normal'),
      guide: oneOf(s.guide, ['off', 'bar', 'beat', 'unit'], 'off'),
      grooveFeel: oneOf(s.grooveFeel, ['off', ...GROOVE_FEELS], 'off'),
      counting: oneOf(s.counting, ['off', 'numbers', 'konnakol'], 'numbers'),
      gap: { ...s.gap, play: bounded(s.gap.play, 1, 16, 2), mute: bounded(s.gap.mute, 1, 16, 1) },
      trainer: {
        ...s.trainer,
        step: bounded(s.trainer.step, 1, 20, 4),
        every: bounded(s.trainer.every, 1, 32, 4),
        target: clampTempo(s.trainer.target),
      },
    },
  };
}

const Panel = ({ title, hint, children }) => (
  <section className="dm-panel">
    <h3>{title}</h3>
    {hint && <p className="dm-note">{hint}</p>}
    {children}
  </section>
);

const Check = ({ checked, onChange, children }) => (
  // A mouse click must not leave the box focused, or Space would untick it.
  <label className="dm-check" onMouseUp={() => setTimeout(() => document.activeElement?.blur())}>
    <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span>{children}</span>
  </label>
);

/** Type "27/8" or "3+3+2/8"; groupings of the same total are one click away. */
function MeterBar({ pattern, onApply, feel, onFeel }) {
  const { t } = useTranslation();
  const current = model.meterText(pattern);
  const [draft, setDraft] = useState(current);
  useEffect(() => setDraft(current), [current]);
  const parsed = model.parseMeter(draft, pattern.denom);
  const dirty = draft !== current;
  const groupings = parsed ? model.suggestGroupings(parsed.total, parsed.denom) : [];

  return (
    <div className="dm-meter">
      <form
        onSubmit={e => {
          e.preventDefault();
          if (parsed) onApply(parsed.groups, parsed.denom);
          e.currentTarget.querySelector('input').blur();
        }}
      >
        <label htmlFor="dm-meter-input">{t('rhythm.drum.meter')}</label>
        <input
          id="dm-meter-input"
          value={draft}
          dir="ltr"
          inputMode="text"
          autoComplete="off"
          spellCheck="false"
          placeholder="27/8"
          aria-invalid={!parsed}
          aria-describedby="dm-meter-help"
          onFocus={e => e.target.select()}
          onChange={e => setDraft(e.target.value)}
        />
        <button type="submit" className="dm-primary" disabled={!parsed || !dirty}>{t('rhythm.drum.build')}</button>
      </form>
      <div className="dm-groupings" id="dm-meter-help">
        {!parsed && <span className="dm-error">{t('rhythm.drum.meterError')}</span>}
        {parsed && <span>{t('rhythm.drum.grouping')}</span>}
        {parsed && groupings.map(groups => {
          const text = groups.join('+');
          const active = current === `${text}/${parsed.denom}`;
          return (
            <button type="button" key={text} className={active ? 'active' : ''} aria-pressed={active}
              onClick={() => onApply(groups, parsed.denom)}>
              {text}
            </button>
          );
        })}
      </div>
      <div className="dm-groupings" role="group" aria-label={t('rhythm.drum.groove')}>
        <span>{t('rhythm.drum.groove')}</span>
        {['off', ...GROOVE_FEELS].map(id => (
          <button type="button" key={id} className={feel === id ? 'active' : ''} aria-pressed={feel === id} data-testid={`dm-feel-${id}`} onClick={() => onFeel(id)}>
            {t(`rhythm.drum.grooves.${id}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

const DrumMachine = forwardRef(({ sharedBpm, setSharedBpm, sharedIsPlaying, setSharedIsPlaying }, ref) => {
  const { t } = useTranslation();
  const [initial] = useState(restore);
  const [history, setHistory] = useState({ past: [], present: initial.pattern, future: [] });
  const [settings, setSettings] = useState(initial.settings);
  const [menu, setMenu] = useState(null);
  const pattern = history.present;
  useRemember('rhythm-drum', 1, { pattern, settings });

  const set = patch => setSettings(s => ({ ...s, ...patch }));

  // Slider drags and stepper runs share a tag so one undo reverts the whole move.
  const lastEdit = useRef({ tag: null, at: 0 });
  const edit = useCallback((change, tag = null) => {
    const now = Date.now();
    const merge = Boolean(tag) && lastEdit.current.tag === tag && now - lastEdit.current.at < 900;
    lastEdit.current = { tag, at: now };
    setHistory(h => {
      const next = change(h.present);
      if (next === h.present) return h;
      const past = merge ? h.past : [...h.past.slice(1 - HISTORY_LIMIT), h.present];
      return { past, present: next, future: [] };
    });
  }, []);

  const undo = useCallback(() => {
    lastEdit.current = { tag: null, at: 0 };
    setHistory(h => (h.past.length
      ? { past: h.past.slice(0, -1), present: h.past.at(-1), future: [h.present, ...h.future] }
      : h));
  }, []);
  const redo = useCallback(() => {
    lastEdit.current = { tag: null, at: 0 };
    setHistory(h => (h.future.length
      ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
      : h));
  }, []);

  // ---- playback
  const bpmRef = useRef(sharedBpm);
  bpmRef.current = sharedBpm;
  const trainerRef = useRef(settings.trainer);
  trainerRef.current = settings.trainer;
  const setBpmRef = useRef(setSharedBpm); // The parent passes a new function every render.
  setBpmRef.current = setSharedBpm;
  const onBar = useCallback(bar => {
    const { on, step, every, target } = trainerRef.current;
    if (on && bar % every === 0 && bpmRef.current < target) {
      setBpmRef.current(Math.min(target, bpmRef.current + step));
    }
  }, []);

  const built = useMemo(() => model.buildEvents(pattern, settings.tempoUnit), [pattern, settings.tempoUnit]);
  const options = useMemo(() => ({
    lanes: pattern.lanes,
    guide: settings.guide,
    countIn: settings.countIn,
    gap: settings.gap,
    onBar,
  }), [pattern.lanes, settings.guide, settings.countIn, settings.gap, onBar]);

  const view = useDrumPlayback({
    pattern, built, bpm: sharedBpm, options,
    isPlaying: sharedIsPlaying, setIsPlaying: setSharedIsPlaying,
  });
  const handlePlayStop = useCallback(() => setSharedIsPlaying(playing => !playing), [setSharedIsPlaying]);
  const handleClear = () => edit(model.clearHits);
  useImperativeHandle(ref, () => ({ handlePlayStop, handleClear }));

  const preview = (lane, volume = 0.8, velocity = 2) => {
    DrumPlayer.init().then(() => DrumPlayer.preview(lane, velocity, volume)).catch(() => {});
  };

  // A clicked button must not keep focus, or Space would press it again instead
  // of playing. Keyboard users who Tab to a button still get native behaviour.
  const releaseFocus = event => {
    if (!event.target.closest('button')) return;
    event.preventDefault();
    if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur();
  };
  // The tab button that opened this screen would otherwise swallow the first Space.
  useEffect(() => { document.activeElement?.blur(); }, []);

  // ---- keyboard: Space play/stop, Ctrl+Z / Ctrl+Y, 1-4 pick a brush
  useEffect(() => {
    const onKey = event => {
      const tag = event.target.tagName;
      const typing = tag === 'TEXTAREA' || tag === 'SELECT'
        || (tag === 'INPUT' && !['range', 'checkbox', 'radio'].includes(event.target.type));
      if (typing) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyZ' || event.code === 'KeyY')) {
        event.preventDefault();
        if (event.code === 'KeyY' || event.shiftKey) redo(); else undo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Buttons and checkboxes use Space themselves; sliders do not.
      if (event.code === 'Space' && tag !== 'BUTTON' && (tag !== 'INPUT' || event.target.type === 'range')) {
        event.preventDefault();
        handlePlayStop();
      }
      const brush = { 1: 'normal', 2: 'accent', 3: 'ghost', 4: 'split' }[key];
      if (brush) setSettings(s => ({ ...s, brush }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePlayStop, undo, redo]);

  // ---- grid events
  const onCellTap = (bi, lane, step, rect, event) => {
    if (settings.brush === 'split') {
      setMenu({ type: 'cell', bi, lane, step, rect, split: true });
      return;
    }
    const velocity = event.shiftKey ? model.VEL.accent : event.altKey ? model.VEL.ghost : model.VEL[settings.brush];
    const current = model.laneCells(pattern.beats[bi], lane)[step];
    edit(p => model.toggleCell(p, bi, lane, step, velocity));
    if (!sharedIsPlaying && !(current && current.v === velocity)) {
      preview(lane, pattern.lanes.find(item => item.id === lane).vol, velocity);
    }
  };
  const closeMenu = useCallback(() => setMenu(null), []);

  /** Build the bar again: a groove that follows the count, or the plain one of hat, kick and snare. */
  const applyMeter = (groups, denom, feel = settings.grooveFeel) => {
    edit(p => {
      const counted = feel !== 'off' && countedPattern(groups, denom, feel, { ghosts: 0.4, doubles: 0.3 });
      if (counted) return { ...counted, lanes: counted.lanes.map(lane => p.lanes.find(old => old.id === lane.id) ?? lane) };
      const ids = model.LANE_ORDER.filter(id => model.DEFAULT_LANES.includes(id) || p.lanes.some(l => l.id === id));
      const next = model.autoGroove(groups, denom, ids);
      return {
        ...next,
        swing: p.swing,
        lanes: next.lanes.map(lane => p.lanes.find(old => old.id === lane.id) ?? lane),
      };
    });
  };

  const applyFeel = feel => {
    set({ grooveFeel: feel });
    applyMeter(pattern.beats.map(b => b.u), pattern.denom, feel);
  };

  const addBeat = () => edit(p => {
    const last = p.beats.at(-1);
    return model.insertBeat(p, p.beats.length, model.createBeat(last.u, last.d));
  });

  // ---- presets
  const [saved, setSaved] = useState(() => getLocalPresets(PRESET_TYPE));
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [saveError, setSaveError] = useState(false);

  const load = (next, bpm, tempoUnit = 'quarter') => {
    edit(() => next);
    set({ tempoUnit });
    setSharedBpm(bpm);
  };
  const save = event => {
    event.preventDefault();
    const title = name.trim() || `${model.meterText(pattern)}`;
    const result = saveLocalPreset(PRESET_TYPE, { name: title, bpm: sharedBpm, tempoUnit: settings.tempoUnit, pattern });
    setSaveError(!result.success);
    if (result.success) {
      setName('');
      setSaved(getLocalPresets(PRESET_TYPE));
    }
  };

  const total = model.totalUnits(pattern);
  const seconds = (built.length * 60) / sharedBpm;
  const tempoLabel = TEMPO_UNIT_LABELS.find(([id]) => id === settings.tempoUnit)[1];
  const perUnit = pattern.beats.every(b => b.d % b.u === 0 && b.d / b.u === pattern.beats[0].d / pattern.beats[0].u)
    ? pattern.beats[0].d / pattern.beats[0].u
    : null;
  const { gap, trainer } = settings;

  return (
    <div className="drum-machine" onMouseDown={releaseFocus}>
      <div className="dm-main">
        <MeterBar pattern={pattern} onApply={applyMeter} feel={settings.grooveFeel} onFeel={applyFeel} />

        <div className="dm-toolbar">
          <Segmented
            className="dm-brushes"
            label={t('rhythm.drum.brush')}
            value={settings.brush}
            onChange={brush => set({ brush })}
            options={[
              ['normal', t('rhythm.drum.velocity.2'), '1'],
              ['accent', `> ${t('rhythm.drum.velocity.3')}`, '2'],
              ['ghost', t('rhythm.drum.velocity.1'), '3'],
              ['split', `✂ ${t('rhythm.drum.split')}`, '4'],
            ]}
          />
          <div className="dm-history">
            <button type="button" disabled={!history.past.length} onClick={undo}
              title="Ctrl+Z" aria-label={t('rhythm.drum.undo')}>↶</button>
            <button type="button" disabled={!history.future.length} onClick={redo}
              title="Ctrl+Y" aria-label={t('rhythm.drum.redo')}>↷</button>
          </div>
        </div>

        <div className="dm-status">
          <strong dir="ltr">{total}/{pattern.denom}</strong>
          <span>{t('rhythm.drum.beatCount', { count: pattern.beats.length })}</span>
          <span dir="ltr">{tempoLabel} = {sharedBpm}</span>
          <span>{t('rhythm.drum.cycleSeconds', { seconds: seconds.toFixed(1) })}</span>
          {sharedIsPlaying && (
            <span className={`dm-live ${view.silent ? 'silent' : ''}`} role="status">
              {view.countIn
                ? t('rhythm.drum.countingIn')
                : view.silent ? t('rhythm.drum.silentBar') : t('rhythm.drum.bar', { number: view.bar + 1 })}
            </span>
          )}
        </div>

        {view.error && <p role="alert" className="dm-error">{t('rhythm.playbackError')}</p>}

        <DrumGrid
          pattern={pattern}
          playingSteps={view.steps}
          counting={settings.counting}
          onCellTap={onCellTap}
          onCellMenu={(bi, lane, step, rect) => setMenu({ type: 'cell', bi, lane, step, rect })}
          onBeatMenu={(bi, rect) => setMenu({ type: 'beat', bi, rect })}
          onLaneMenu={(lane, rect) => setMenu({ type: 'lane', lane, rect })}
        />

        <div className="dm-grid-actions">
          <button type="button" onClick={addBeat}
            disabled={pattern.beats.length >= model.MAX_BEATS || total >= model.MAX_UNITS}>
            + {t('rhythm.addBeat')}
          </button>
          <button type="button" disabled={pattern.lanes.length >= model.LANE_ORDER.length}
            onClick={e => setMenu({ type: 'add', rect: e.currentTarget.getBoundingClientRect() })}>
            + {t('rhythm.drum.addLane')}
          </button>
        </div>
        <p className="dm-note dm-help">{t('rhythm.drum.help')}</p>
      </div>

      <aside className="dm-side">
        <Panel title={t('rhythm.drum.presets')}>
          <div className="dm-preset-grid">
            {DRUM_PRESETS.map(preset => (
              <button type="button" key={preset.id} onClick={() => load(preset.build(), preset.bpm)}>
                <b dir="ltr">{preset.label}</b>
                <small dir="ltr">{preset.hint}</small>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title={t('rhythm.drum.allBeats')} hint={t('rhythm.drum.allBeatsHint', { denom: pattern.denom })}>
          <Segmented
            label={t('rhythm.drum.allBeats')}
            value={perUnit}
            onChange={n => edit(p => model.allSubdivisions(p, n))}
            options={[1, 2, 3, 4].map(n => [n, `×${n}`])}
          />
        </Panel>

        <Panel title={t('rhythm.drum.feel')}>
          <label className="dm-slider">
            <span>{t('rhythm.drum.swing')}</span>
            <input type="range" min="50" max="75" value={pattern.swing}
              onChange={e => { const swing = Number(e.target.value); edit(p => ({ ...p, swing }), 'swing'); }} />
            <output>{pattern.swing === 50 ? t('rhythm.drum.straight') : `${pattern.swing}%`}</output>
          </label>
          <span className="dm-label">{t('rhythm.drum.bpmCounts')}</span>
          <Segmented
            label={t('rhythm.drum.bpmCounts')}
            value={settings.tempoUnit}
            onChange={tempoUnit => set({ tempoUnit })}
            options={TEMPO_UNIT_LABELS}
          />
        </Panel>

        <Panel title={t('rhythm.drum.practice')}>
          <span className="dm-label">{t('rhythm.drum.guide')}</span>
          <Segmented
            label={t('rhythm.drum.guide')}
            value={settings.guide}
            onChange={guide => set({ guide })}
            options={['off', 'bar', 'beat', 'unit'].map(id => [id, t(`rhythm.drum.guides.${id}`)])}
          />
          <Check checked={settings.countIn} onChange={countIn => set({ countIn })}>{t('rhythm.drum.countIn')}</Check>

          <Check checked={gap.on} onChange={on => set({ gap: { ...gap, on } })}>{t('rhythm.drum.gap')}</Check>
          {gap.on && (
            <div className="dm-nested">
              <div className="dm-row">
                <span>{t('rhythm.drum.gapPlay')}</span>
                <Stepper label={t('rhythm.drum.gapPlay')} value={gap.play} min={1} max={16}
                  decrease={t('rhythm.drum.less')} increase={t('rhythm.drum.more')}
                  onChange={play => set({ gap: { ...gap, play } })} />
              </div>
              <div className="dm-row">
                <span>{t('rhythm.drum.gapMute')}</span>
                <Stepper label={t('rhythm.drum.gapMute')} value={gap.mute} min={1} max={16}
                  decrease={t('rhythm.drum.less')} increase={t('rhythm.drum.more')}
                  onChange={mute => set({ gap: { ...gap, mute } })} />
              </div>
              <Check checked={gap.keepClick} onChange={keepClick => set({ gap: { ...gap, keepClick } })}>
                {t('rhythm.drum.gapKeepClick')}
              </Check>
            </div>
          )}

          <Check checked={trainer.on} onChange={on => set({
            trainer: {
              ...trainer,
              on,
              // A target below the current tempo would silently do nothing.
              target: on && trainer.target <= sharedBpm ? clampTempo(sharedBpm + 40) : trainer.target,
            },
          })}>{t('rhythm.drum.trainer')}</Check>
          {trainer.on && (
            <div className="dm-nested">
              {[['step', 1, 20, 1], ['every', 1, 32, 1], ['target', 10, 240, 5]].map(([key, min, max, step]) => (
                <div className="dm-row" key={key}>
                  <span>{t(`rhythm.drum.trainerFields.${key}`)}</span>
                  <Stepper label={t(`rhythm.drum.trainerFields.${key}`)} value={trainer[key]} min={min} max={max} step={step}
                    decrease={t('rhythm.drum.less')} increase={t('rhythm.drum.more')}
                    onChange={value => set({ trainer: { ...trainer, [key]: value } })} />
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={t('rhythm.drum.counting')}>
          <Segmented
            label={t('rhythm.drum.counting')}
            value={settings.counting}
            onChange={counting => set({ counting })}
            options={['off', 'numbers', 'konnakol'].map(id => [id, t(`rhythm.drum.countModes.${id}`)])}
          />
        </Panel>

        <Panel title={t('rhythm.myPresets')}>
          <form className="dm-save" onSubmit={save}>
            <input value={name} onChange={e => setName(e.target.value)} maxLength={60}
              placeholder={t('rhythm.enterPresetName')} aria-label={t('rhythm.presetName')} />
            <button type="submit" className="dm-primary">{t('common.save')}</button>
          </form>
          {saveError && <p role="alert" className="dm-error">{t('rhythm.presetSaveFailed')}</p>}
          <ul className="dm-saved">
            {saved.map(item => (
              <li key={item.id}>
                <button type="button" className="dm-load" onClick={() => {
                  const next = model.sanitizePattern(item.pattern);
                  if (next) load(next, item.bpm, item.tempoUnit in model.TEMPO_UNITS ? item.tempoUnit : 'quarter');
                }}>
                  <b>{item.name}</b>
                  <small dir="ltr">{item.bpm} BPM</small>
                </button>
                <button type="button" className="dm-delete"
                  aria-label={`${t('common.delete')}: ${item.name}`}
                  onBlur={() => setConfirmDelete(null)}
                  onMouseLeave={() => setConfirmDelete(null)}
                  onClick={() => {
                    if (confirmDelete !== item.id) { setConfirmDelete(item.id); return; }
                    deleteLocalPreset(PRESET_TYPE, item.id);
                    setSaved(getLocalPresets(PRESET_TYPE));
                  }}>
                  {confirmDelete === item.id ? t('rhythm.drum.confirmDelete') : '✕'}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>

      <DrumMenus menu={menu} pattern={pattern} edit={edit} close={closeMenu} onPreview={preview} />
    </div>
  );
});

export default DrumMachine;
