import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as model from '../../../utils/rhythm/drumModel';
import { LaneBadge, Popover, Segmented, Stepper } from './controls';

const BEAT_DIVISIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16];
const LANE_DIVISIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const NumberRow = ({ values, current, onPick, label }) => (
  <div className="dm-numbers" role="group" aria-label={label}>
    {values.map(n => (
      <button type="button" key={n} className={n === current ? 'active' : ''}
        aria-pressed={n === current} onClick={() => onPick(n)}>
        {n}
      </button>
    ))}
  </div>
);

const Section = ({ title, hint, children }) => (
  <section>
    <h4>{title}{hint && <small>{hint}</small>}</h4>
    {children}
  </section>
);

function BeatMenu({ pattern, menu, edit, close }) {
  const { t } = useTranslation();
  const { bi } = menu;
  const beat = pattern.beats[bi];
  const next = pattern.beats[bi + 1];
  const act = change => { edit(change); close(); };
  return (
    <Popover anchor={menu.rect} onClose={close} closeLabel={t('common.close')}
      title={`${t('rhythm.beat', { number: bi + 1 })} · ${beat.u}/${pattern.denom}`}>
      <Section title={t('rhythm.drum.divideBeat')}>
        <NumberRow values={BEAT_DIVISIONS} current={beat.d} label={t('rhythm.drum.divideBeat')}
          onPick={n => act(p => model.divideBeat(p, bi, n))} />
        <div className="dm-row">
          <span>{t('rhythm.drum.anyNumber')}</span>
          <Stepper label={t('rhythm.drum.anyNumber')} value={beat.d} min={1} max={model.MAX_DIVISION}
            decrease={t('rhythm.drum.less')} increase={t('rhythm.drum.more')}
            onChange={n => edit(p => model.divideBeat(p, bi, n), `divide-${bi}`)} />
        </div>
      </Section>
      <Section title={t('rhythm.drum.beatLength', { denom: pattern.denom })}>
        <Stepper label={t('rhythm.drum.beatLength', { denom: pattern.denom })} value={beat.u} min={1} max={model.MAX_BEAT_UNITS}
          decrease={t('rhythm.drum.shorter')} increase={t('rhythm.drum.longer')}
          onChange={n => edit(p => model.setBeatUnits(p, bi, n))} />
      </Section>
      <div className="dm-actions">
        <button type="button" onClick={() => act(p => model.insertBeat(p, bi + 1, p.beats[bi]))}>
          {t('rhythm.drum.duplicate')}
        </button>
        <button type="button" disabled={!next || beat.u + next.u > model.MAX_BEAT_UNITS}
          onClick={() => act(p => model.mergeBeats(p, bi))}>
          {t('rhythm.drum.merge')}
        </button>
        <button type="button" disabled={bi === 0} onClick={() => act(p => model.moveBeat(p, bi, -1))}>
          ← {t('rhythm.drum.moveEarlier')}
        </button>
        <button type="button" disabled={!next} onClick={() => act(p => model.moveBeat(p, bi, 1))}>
          {t('rhythm.drum.moveLater')} →
        </button>
        <button type="button" className="danger" disabled={pattern.beats.length === 1}
          onClick={() => act(p => model.removeBeat(p, bi))}>
          {t('rhythm.drum.deleteBeat')}
        </button>
      </div>
    </Popover>
  );
}

function CellMenu({ pattern, menu, edit, close }) {
  const { t } = useTranslation();
  const { bi, lane, step, split } = menu;
  const beat = pattern.beats[bi];
  const cells = model.laneCells(beat, lane);
  const cell = cells[step];
  const act = change => { edit(change); close(); };
  const put = value => act(p => model.setCell(p, bi, lane, step, value));

  const strength = (
    <Section key="strength" title={t('rhythm.drum.strength')}>
      <Segmented label={t('rhythm.drum.strength')} value={cell ? cell.v : 0}
        options={[
          [0, t('rhythm.drum.off')],
          ...[1, 2, 3].map(v => [v, t(`rhythm.drum.velocity.${v}`)]),
        ]}
        onChange={v => put(v ? model.hit(v, cell ? cell.r : 1) : 0)} />
    </Section>
  );
  const ratchet = (
    <Section key="ratchet" title={t('rhythm.drum.splitStep')} hint={t('rhythm.drum.splitStepHint')}>
      <NumberRow label={t('rhythm.drum.splitStep')} values={LANE_DIVISIONS.slice(0, model.MAX_RATCHET)}
        current={cell ? cell.r : 0}
        onPick={r => put(model.hit(cell ? cell.v : 2, r))} />
    </Section>
  );
  const laneDivision = (
    <Section key="lane" title={t('rhythm.drum.divideLane')} hint={t('rhythm.drum.divideLaneHint')}>
      <NumberRow label={t('rhythm.drum.divideLane')} values={LANE_DIVISIONS} current={cells.length}
        onPick={n => act(p => model.divideLane(p, bi, lane, n))} />
    </Section>
  );
  const beatDivision = (
    <Section key="beat" title={t('rhythm.drum.divideBeat')}>
      <NumberRow label={t('rhythm.drum.divideBeat')} values={BEAT_DIVISIONS} current={beat.d}
        onPick={n => act(p => model.divideBeat(p, bi, n))} />
    </Section>
  );

  return (
    <Popover anchor={menu.rect} onClose={close} closeLabel={t('common.close')}
      title={`${t(`rhythm.drum.lanes.${lane}`)} · ${t('rhythm.beat', { number: bi + 1 })} · ${t('rhythm.drum.step', { number: step + 1 })}`}>
      {split ? [beatDivision, laneDivision, ratchet] : [strength, ratchet, laneDivision, beatDivision]}
    </Popover>
  );
}

function LaneMenu({ pattern, menu, edit, close, onPreview }) {
  const { t } = useTranslation();
  const { lane: id } = menu;
  const lane = pattern.lanes.find(item => item.id === id);
  const steps = model.laneStepCount(pattern, id);
  const [pulses, setPulses] = useState(() =>
    pattern.beats.flatMap(beat => model.laneCells(beat, id)).filter(Boolean).length);
  const update = (patch, tag) => edit(p => model.updateLane(p, id, patch), tag);
  const name = t(`rhythm.drum.lanes.${id}`);

  return (
    <Popover anchor={menu.rect} onClose={close} closeLabel={t('common.close')} title={name}>
      <div className="dm-row">
        <button type="button" className={`dm-toggle ${lane.mute ? 'active' : ''}`} aria-pressed={lane.mute}
          onClick={() => update({ mute: !lane.mute })}>{t('rhythm.drum.mute')}</button>
        <button type="button" className={`dm-toggle ${lane.solo ? 'active' : ''}`} aria-pressed={lane.solo}
          onClick={() => update({ solo: !lane.solo })}>{t('rhythm.drum.solo')}</button>
        <button type="button" className="dm-toggle" onClick={() => onPreview(id, lane.vol)}>▶ {t('rhythm.drum.listen')}</button>
      </div>
      <label className="dm-slider">
        <span>{t('rhythm.drum.volume')}</span>
        <input type="range" min="0" max="1" step="0.05" value={lane.vol}
          onChange={e => update({ vol: Number(e.target.value) }, `vol-${id}`)} />
        <output>{Math.round(lane.vol * 100)}%</output>
      </label>
      <label className="dm-slider">
        <span>{t('rhythm.drum.nudge')}</span>
        <input type="range" min="-40" max="60" step="1" value={lane.nudge}
          onChange={e => update({ nudge: Number(e.target.value) }, `nudge-${id}`)} />
        <output>{lane.nudge > 0 ? '+' : ''}{lane.nudge} ms</output>
      </label>
      <p className="dm-note">{t('rhythm.drum.nudgeHint')}</p>
      <Section title={t('rhythm.drum.fill')}>
        <div className="dm-actions">
          <button type="button" onClick={() => edit(p => model.fillLane(p, id, 'all'))}>{t('rhythm.drum.fillAll')}</button>
          <button type="button" onClick={() => edit(p => model.fillLane(p, id, 'beats'))}>{t('rhythm.drum.fillBeats')}</button>
          <button type="button" onClick={() => edit(p => model.fillLane(p, id, 'clear'))}>{t('rhythm.drum.clearLane')}</button>
        </div>
      </Section>
      <Section title={t('rhythm.drum.euclid')} hint={t('rhythm.drum.euclidHint', { steps })}>
        <div className="dm-row">
          <Stepper label={t('rhythm.drum.euclid')} value={Math.min(pulses, steps)} min={0} max={steps}
            decrease={t('rhythm.drum.less')} increase={t('rhythm.drum.more')}
            onChange={k => { setPulses(k); edit(p => model.euclidLane(p, id, k), `euclid-${id}`); }} />
          <span>{t('rhythm.drum.rotate')}</span>
          <button type="button" className="dm-toggle" aria-label={t('rhythm.drum.rotateEarlier')}
            onClick={() => edit(p => model.rotateLane(p, id, -1))}>←</button>
          <button type="button" className="dm-toggle" aria-label={t('rhythm.drum.rotateLater')}
            onClick={() => edit(p => model.rotateLane(p, id, 1))}>→</button>
        </div>
      </Section>
      <div className="dm-actions">
        <button type="button" className="danger" disabled={pattern.lanes.length === 1}
          onClick={() => { edit(p => model.removeLane(p, id)); close(); }}>
          {t('rhythm.drum.removeLane')}
        </button>
      </div>
    </Popover>
  );
}

function AddLaneMenu({ pattern, menu, edit, close, onPreview }) {
  const { t } = useTranslation();
  const missing = model.LANE_ORDER.filter(id => !pattern.lanes.some(lane => lane.id === id));
  return (
    <Popover anchor={menu.rect} onClose={close} closeLabel={t('common.close')} title={t('rhythm.drum.addLane')}>
      <div className="dm-actions">
        {missing.map(id => (
          <button type="button" key={id}
            onClick={() => { edit(p => model.addLane(p, id)); onPreview(id, 0.8); close(); }}>
            <LaneBadge lane={id} /> {t(`rhythm.drum.lanes.${id}`)}
          </button>
        ))}
      </div>
    </Popover>
  );
}

export default function DrumMenus({ menu, pattern, ...props }) {
  if (!menu) return null;
  // Undo or a preset can remove what the menu points at.
  if (menu.bi !== undefined && !pattern.beats[menu.bi]) return null;
  if (menu.lane !== undefined && !pattern.lanes.some(lane => lane.id === menu.lane)) return null;
  if (menu.type === 'cell' && menu.step >= model.laneCells(pattern.beats[menu.bi], menu.lane).length) return null;
  const Menu = { beat: BeatMenu, cell: CellMenu, lane: LaneMenu, add: AddLaneMenu }[menu.type];
  return <Menu menu={menu} pattern={pattern} {...props} />;
}
