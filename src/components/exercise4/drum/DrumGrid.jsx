import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { beatQuarters, countLabels, laneCells } from '../../../utils/rhythm/drumModel';
import CellIcon from '../CellIcon';
import { LaneBadge, LANE_ICON_STATE } from './controls';

const BEAT_GAP = 6;
const LONG_PRESS_MS = 450;
const MAX_PX_PER_QUARTER = 260;

/**
 * Wrap beats into lines on one shared time scale, so a longer beat is always
 * drawn longer and a dense beat never gets cells too small to hit.
 */
function layout(pattern, width) {
  const narrow = width < 560;
  const head = narrow ? 38 : 108;
  const minCell = narrow ? 20 : 23;
  const available = Math.max(120, width - head - BEAT_GAP);
  const beats = pattern.beats.map((beat, index) => {
    const steps = Math.max(beat.d, ...pattern.lanes.map(lane => laneCells(beat, lane.id).length));
    return { index, quarters: beatQuarters(beat, pattern.denom), min: Math.max(steps * minCell, narrow ? 44 : 48) };
  });
  const scale = Math.min(
    Math.max(...beats.map(b => b.min / b.quarters)),
    available / Math.max(...beats.map(b => b.quarters))
  );
  const lines = [[]];
  let used = 0;
  beats.forEach(beat => {
    const size = beat.quarters * scale;
    const line = lines[lines.length - 1];
    if (line.length && used + BEAT_GAP + size > available + 0.5) {
      lines.push([beat]);
      used = size;
    } else {
      used += (line.length ? BEAT_GAP : 0) + size;
      line.push(beat);
    }
  });
  const fit = Math.min(...lines.map(line =>
    (available - BEAT_GAP * (line.length - 1)) / line.reduce((sum, b) => sum + b.quarters, 0)));
  const pixels = Math.max(scale, Math.min(fit, MAX_PX_PER_QUARTER));
  return { lines, pixels, head, narrow };
}

const Cell = React.memo(function Cell({ cell, lane, bi, step, playing, wide, label, onTap, onMenu }) {
  const timer = useRef(null);
  const held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  const rect = element => element.getBoundingClientRect();
  return (
    <button
      type="button"
      className={[
        'dm-cell', `dm-color-${lane}`,
        cell ? `on v${cell.v}` : 'off',
        step === 0 ? 'first' : '',
        playing ? 'playing' : '',
      ].join(' ')}
      aria-label={label}
      aria-pressed={Boolean(cell)}
      onPointerDown={e => {
        held.current = false;
        if (e.pointerType === 'mouse') return;
        const element = e.currentTarget;
        timer.current = setTimeout(() => {
          held.current = true;
          onMenu(bi, lane, step, rect(element));
        }, LONG_PRESS_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onClick={e => {
        if (held.current) { held.current = false; return; }
        onTap(bi, lane, step, rect(e.currentTarget), e);
      }}
      onContextMenu={e => {
        e.preventDefault();
        cancel();
        onMenu(bi, lane, step, rect(e.currentTarget));
      }}
    >
      {cell !== 0 && cell.r > 1 && (
        <span className="dm-ratchet" aria-hidden="true">
          {Array.from({ length: cell.r }, (_, i) => <i key={i} />)}
        </span>
      )}
      {cell !== 0 && cell.r === 1 && wide && LANE_ICON_STATE[lane] && <CellIcon state={LANE_ICON_STATE[lane]} />}
      {cell !== 0 && cell.v === 3 && <span className="dm-accent-mark" aria-hidden="true">&gt;</span>}
    </button>
  );
});

export default function DrumGrid({ pattern, playingSteps, counting, onCellTap, onCellMenu, onBeatMenu, onLaneMenu }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  const { lines, pixels, head, narrow } = useMemo(() => layout(pattern, width || 800), [pattern, width]);
  const playing = new Set(playingSteps);
  const playingBeat = playingSteps.length ? Number(playingSteps[0].split(':')[0]) : -1;
  const anySolo = pattern.lanes.some(lane => lane.solo);

  // Stable callbacks keep React.memo effective while the playhead moves.
  const handlers = useRef({});
  handlers.current = { onCellTap, onCellMenu };
  const tap = useRef((...args) => handlers.current.onCellTap(...args)).current;
  const menu = useRef((...args) => handlers.current.onCellMenu(...args)).current;

  const stateName = cell => (cell ? t(`rhythm.drum.velocity.${cell.v}`) : t('rhythm.drum.off'));

  return (
    <div className={`dm-grid ${narrow ? 'narrow' : ''} ${pattern.lanes.length > 5 ? 'dense' : ''}`} ref={ref}>
      {lines.map((line, lineIndex) => (
        <div className="dm-line" key={lineIndex}>
          <div className="dm-lane-heads" style={{ width: head }}>
            <div className="dm-head-spacer" />
            {counting !== 'off' && <div className="dm-count-spacer" />}
            {pattern.lanes.map(lane => (
              <button
                type="button"
                key={lane.id}
                className={`dm-lane-head ${lane.mute || (anySolo && !lane.solo) ? 'silenced' : ''}`}
                title={t('rhythm.drum.laneOptions', { lane: t(`rhythm.drum.lanes.${lane.id}`) })}
                aria-label={t('rhythm.drum.laneOptions', { lane: t(`rhythm.drum.lanes.${lane.id}`) })}
                onClick={e => onLaneMenu(lane.id, e.currentTarget.getBoundingClientRect())}
              >
                <LaneBadge lane={lane.id} />
                {!narrow && <span className="dm-lane-name">{t(`rhythm.drum.lanes.${lane.id}`)}</span>}
                {(lane.mute || lane.solo) && <span className="dm-lane-flag">{lane.mute ? 'M' : 'S'}</span>}
              </button>
            ))}
          </div>

          {line.map(({ index: bi, quarters }) => {
            const beat = pattern.beats[bi];
            const beatWidth = quarters * pixels;
            const counts = counting === 'off' ? null : countLabels(beat.d, counting);
            if (counts && counting === 'numbers') counts[0] = String(bi + 1);
            return (
              <div
                key={bi}
                className={`dm-beat ${bi === 0 ? 'downbeat' : ''} ${bi === playingBeat ? 'current' : ''}`}
                style={{ width: beatWidth }}
              >
                <button
                  type="button"
                  className="dm-beat-head"
                  title={t('rhythm.drum.beatOptions', { number: bi + 1 })}
                  aria-label={`${t('rhythm.drum.beatOptions', { number: bi + 1 })}: ${beat.u}/${pattern.denom}, ${t('rhythm.drum.dividedInto', { count: beat.d })}`}
                  onClick={e => onBeatMenu(bi, e.currentTarget.getBoundingClientRect())}
                  onContextMenu={e => { e.preventDefault(); onBeatMenu(bi, e.currentTarget.getBoundingClientRect()); }}
                >
                  <b>{beatWidth >= 46 ? `${beat.u}/${pattern.denom}` : beat.u}</b>
                  {beatWidth >= 62 && <span>÷{beat.d}</span>}
                </button>
                {counts && (
                  <div className="dm-count" style={{ gridTemplateColumns: `repeat(${beat.d}, minmax(0, 1fr))` }}>
                    {counts.map((text, i) => <span key={i}>{text}</span>)}
                  </div>
                )}
                {pattern.lanes.map(lane => {
                  const cells = laneCells(beat, lane.id);
                  const own = cells.length !== beat.d;
                  return (
                    <div
                      key={lane.id}
                      className={`dm-segment ${own ? 'own-division' : ''} ${lane.mute || (anySolo && !lane.solo) ? 'silenced' : ''}`}
                      style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}
                    >
                      {cells.map((cell, step) => (
                        <Cell
                          key={step}
                          cell={cell}
                          lane={lane.id}
                          bi={bi}
                          step={step}
                          wide={beatWidth / cells.length >= 34}
                          playing={playing.has(`${bi}:${lane.id}:${step}`)}
                          label={`${t(`rhythm.drum.lanes.${lane.id}`)}, ${t('rhythm.beat', { number: bi + 1 })}, ${t('rhythm.drum.step', { number: step + 1 })}: ${stateName(cell)}`}
                          onTap={tap}
                          onMenu={menu}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
