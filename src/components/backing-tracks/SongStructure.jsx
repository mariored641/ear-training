import React, { useState, useMemo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { TRANSFORMS } from '../../lib/gen-engine/arranger.js'
import {
  formRows, setSectionType, patchOccurrence, duplicateOccurrence, removeOccurrence, moveOccurrence,
  setIntro, setEnding,
} from '../../lib/gen-engine/planEdit.js'

/** Section types offered in the editor (the letters A/B/C stay available for jazz forms). */
const TYPES = ['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'solo', 'breakdown', 'interlude', 'outro', 'A', 'B', 'C']
const TRANSFORM_ICON = {
  none: '', halftime: '½', doubletime: '×2', stoptime: '▮▯', breakdown: '▽', build: '◢', explode: '✸', pedal: '▁', hits: '▮▮',
}
const BUILD_CHOICES = [0, 2, 4]
const FILL_CHOICES = ['auto', 'none', 'small', 'big']
/** Song-level choices: intro (null = style default) and ending. */
const INTRO_CHOICES = [
  { value: null, key: 'introDefault' },
  { value: 'auto', key: 'introAuto' },
  { value: 'none', key: 'introNone' },
]
const ENDING_CHOICES = ['auto', 'hit', 'rit', 'tag', 'none']

/**
 * Song structure for generative styles: the form as a row of section chips,
 * and an editor for the selected one (type, transformation, energy, the way
 * it leads into the next section).
 *
 * @param {object}   props.plan            resolved plan (planEdit.resolvePlan)
 * @param {string[]} [props.allowed]       transforms the current style supports
 * @param {object}   [props.currentSection] section playing now ({ index, … })
 * @param {boolean}  props.markMode        bars are being marked on the chart
 * @param {Function} props.onMarkMode      (bool) → void
 * @param {Function} props.onChange        (plan) → void
 * @param {Function} props.onReset         back to the automatic structure
 */
export function SongStructure({ plan, allowed, currentSection, isPlaying, markMode, onMarkMode, onChange, onReset }) {
  const { t, i18n } = useTranslation()
  const rows = useMemo(() => formRows(plan), [plan])
  const [selected, setSelected] = useState(null)
  const row = selected != null ? rows[selected] : null

  useEffect(() => { if (selected != null && selected >= rows.length) setSelected(null) }, [rows.length, selected])

  const transforms = useMemo(
    () => ['none', ...TRANSFORMS.filter(x => x !== 'none' && (!allowed || allowed.includes(x)))],
    [allowed],
  )
  const typeName = type => t(`backing.structure.types.${type}`, { defaultValue: type })
  const transformName = x => t(`backing.structure.transforms.${x}`, { defaultValue: x })
  const playingIndex = isPlaying ? currentSection?.index : null

  return (
    <div className="song-structure" dir={i18n.dir()} onClick={e => e.stopPropagation()}>
      <div className="ss-head">
        <span className="ss-title">{t('backing.structure.title')}</span>
        {plan.auto && <span className="ss-auto-note">{t('backing.structure.autoNote')}</span>}
        <span className="ss-spacer" />
        {!plan.auto && (
          <button className="ss-link" onClick={() => { setSelected(null); onReset() }}>
            {t('backing.structure.reset')}
          </button>
        )}
        <button
          className={`ss-mark-btn${markMode ? ' active' : ''}`}
          onClick={() => onMarkMode(!markMode)}
          aria-pressed={markMode}
        >
          {markMode ? t('backing.structure.markDone') : t('backing.structure.mark')}
        </button>
      </div>

      {markMode && <div className="ss-hint">{t('backing.structure.markHint')}</div>}

      <div className="ss-form" role="list">
        {rows.map(r => (
          <button
            key={r.index}
            role="listitem"
            className={`ss-chip${selected === r.index ? ' selected' : ''}${playingIndex === r.index ? ' playing' : ''}`}
            data-tone={r.type}
            onClick={() => setSelected(selected === r.index ? null : r.index)}
            title={t('backing.structure.chipTitle', { bars: r.bars })}
          >
            <span className="ss-chip-name">
              {typeName(r.type)}{r.ordinal ? ` ${r.ordinal}` : ''}
            </span>
            <span className="ss-chip-meta">
              {r.bars}
              {r.transform !== 'none' && <span className="ss-chip-fx"> {TRANSFORM_ICON[r.transform]} {transformName(r.transform)}</span>}
              {r.buildBars > 0 && <span className="ss-chip-fx"> ◢</span>}
            </span>
          </button>
        ))}
      </div>

      <div className="ss-song">
        <span className="ss-label">{t('backing.structure.intro')}</span>
        <div className="ss-options">
          {INTRO_CHOICES.map(({ value, key }) => (
            <button
              key={key}
              className={`ss-opt${(plan.intro ?? null) === value ? ' on' : ''}`}
              onClick={() => onChange(setIntro(plan, value))}
            >
              {t(`backing.structure.${key}`)}
            </button>
          ))}
        </div>
        <span className="ss-label">{t('backing.structure.ending')}</span>
        <div className="ss-options">
          {ENDING_CHOICES.map(x => (
            <button
              key={x}
              className={`ss-opt${(plan.ending ?? 'auto') === x ? ' on' : ''}`}
              onClick={() => onChange(setEnding(plan, x))}
            >
              {t(`backing.structure.endings.${x}`)}
            </button>
          ))}
        </div>
      </div>

      {row && (
        <div className="ss-editor">
          <div className="ss-row">
            <span className="ss-label">{t('backing.structure.type')}</span>
            <div className="ss-options">
              {TYPES.map(type => (
                <button
                  key={type}
                  className={`ss-opt${row.type === type ? ' on' : ''}`}
                  data-tone={type}
                  onClick={() => onChange(setSectionType(plan, row.id, type))}
                >
                  {typeName(type)}
                </button>
              ))}
            </div>
          </div>

          <div className="ss-row">
            <span className="ss-label">{t('backing.structure.transform')}</span>
            <div className="ss-options">
              {transforms.map(x => (
                <button
                  key={x}
                  className={`ss-opt${row.transform === x ? ' on' : ''}`}
                  onClick={() => onChange(patchOccurrence(plan, row.index, { transform: x === 'none' ? null : x }))}
                >
                  {TRANSFORM_ICON[x] && <span className="ss-opt-icon">{TRANSFORM_ICON[x]}</span>}
                  {transformName(x)}
                </button>
              ))}
            </div>
          </div>

          <div className="ss-row">
            <span className="ss-label">{t('backing.structure.energy')}</span>
            <div className="ss-options ss-options--energy">
              <button
                className={`ss-opt${row.energy == null ? ' on' : ''}`}
                onClick={() => onChange(patchOccurrence(plan, row.index, { energy: null }))}
              >
                {t('backing.structure.auto')}
              </button>
              <input
                type="range" min="10" max="100" step="5"
                className="bp-popup-slider ss-energy"
                value={Math.round((row.energy ?? 0.55) * 100)}
                onChange={e => onChange(patchOccurrence(plan, row.index, { energy: Number(e.target.value) / 100 }))}
                aria-label={t('backing.structure.energy')}
              />
              <span className="ss-energy-value">{row.energy == null ? '—' : Math.round(row.energy * 100)}</span>
            </div>
          </div>

          <div className="ss-row">
            <span className="ss-label">{t('backing.structure.leadOut')}</span>
            <div className="ss-options">
              {BUILD_CHOICES.map(n => (
                <button
                  key={n}
                  className={`ss-opt${row.buildBars === n ? ' on' : ''}`}
                  onClick={() => onChange(patchOccurrence(plan, row.index, { buildBars: n || null }))}
                >
                  {n === 0 ? t('backing.structure.noBuild') : t('backing.structure.buildBars', { count: n })}
                </button>
              ))}
              <span className="ss-sep" />
              {FILL_CHOICES.map(f => (
                <button
                  key={f}
                  className={`ss-opt${row.fill === f ? ' on' : ''}`}
                  onClick={() => onChange(patchOccurrence(plan, row.index, { fill: f === 'auto' ? null : f }))}
                >
                  {t(`backing.structure.fills.${f}`)}
                </button>
              ))}
              <span className="ss-sep" />
              <button
                className={`ss-opt${row.drop ? ' on' : ''}`}
                onClick={() => onChange(patchOccurrence(plan, row.index, { drop: row.drop ? null : true, push: null }))}
              >
                {t('backing.structure.drop')}
              </button>
              <button
                className={`ss-opt${row.push ? ' on' : ''}`}
                onClick={() => onChange(patchOccurrence(plan, row.index, { push: row.push ? null : true, drop: null }))}
              >
                {t('backing.structure.push')}
              </button>
            </div>
          </div>

          <div className="ss-row ss-row--actions">
            <button className="ss-action" onClick={() => { onChange(moveOccurrence(plan, row.index, -1)); setSelected(Math.max(0, row.index - 1)) }} disabled={row.index === 0}>
              ◀ {t('backing.structure.earlier')}
            </button>
            <button className="ss-action" onClick={() => { onChange(moveOccurrence(plan, row.index, 1)); setSelected(Math.min(rows.length - 1, row.index + 1)) }} disabled={row.index === rows.length - 1}>
              {t('backing.structure.later')} ▶
            </button>
            <button className="ss-action" onClick={() => onChange(duplicateOccurrence(plan, row.index))}>
              ＋ {t('backing.structure.again')}
            </button>
            <button className="ss-action ss-action--danger" onClick={() => { onChange(removeOccurrence(plan, row.index)); setSelected(null) }} disabled={rows.length <= 1}>
              {t('backing.structure.remove')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
