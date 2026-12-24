import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMeter, suggestGroupings, autoGroove, divideBeat, divideLane, mergeBeats, setBeatUnits,
  toggleCell, buildEvents, activeSteps, euclid, euclidLane, rotateLane, sanitizePattern,
  laneCells, totalUnits, meterText, countLabels, hit,
} from '../src/utils/rhythm/drumModel.js';
import { DRUM_PRESETS } from '../src/utils/rhythm/drumPresets.js';
import { countedPattern, GROOVE_FEELS } from '../src/utils/rhythm/countedPattern.js';

const sum = list => list.reduce((a, b) => a + b, 0);
const times = (pattern, lane, unit) => buildEvents(pattern, unit).events
  .filter(event => event.state === lane).map(event => Number(event.beat.toFixed(4)));

test('meter input accepts totals, groupings and a backslash', () => {
  assert.deepEqual(parseMeter('27/8').groups, Array(9).fill(3));
  assert.equal(parseMeter('27\\8').total, 27);
  assert.deepEqual(parseMeter('2+2+3/8').groups, [2, 2, 3]);
  assert.deepEqual(parseMeter(' (3+2) / 16 ').groups, [3, 2]);
  assert.deepEqual(parseMeter('5', 4).groups, [1, 1, 1, 1, 1]);
  for (const bad of ['', 'abc', '7/9', '0/8', '2++3/8', '200/8', '17+1/8']) assert.equal(parseMeter(bad), null, bad);
});

test('every suggested grouping adds up to the total', () => {
  for (let n = 1; n <= 40; n++) {
    for (const denom of [4, 8, 16]) {
      const options = suggestGroupings(n, denom);
      assert.ok(options.length, `${n}/${denom}`);
      for (const groups of options) {
        assert.equal(sum(groups), n, `${n}/${denom}: ${groups}`);
        assert.ok(groups.every(g => g >= 1 && g <= 4), `${n}/${denom}: ${groups}`);
      }
    }
  }
});

test('27/8 plays 27 hats, one per eighth', () => {
  const pattern = autoGroove(parseMeter('27/8').groups, 8);
  assert.equal(totalUnits(pattern), 27);
  assert.deepEqual(times(pattern, 'hat'), Array.from({ length: 27 }, (_, i) => i / 2));
  assert.equal(buildEvents(pattern).length, 13.5);
  // With the BPM counting eighths, one tempo beat is one eighth.
  assert.equal(buildEvents(pattern, 'eighth').length, 27);
});

test('dividing a beat changes only that beat and keeps hits in place', () => {
  const pattern = autoGroove([2, 2, 3], 8);
  const next = divideBeat(pattern, 0, 4);
  assert.equal(laneCells(next.beats[0], 'hat').length, 4);
  assert.deepEqual(laneCells(next.beats[0], 'hat').map(Boolean), [true, false, true, false]);
  assert.equal(laneCells(next.beats[1], 'hat').length, 2);
  assert.deepEqual(times(next, 'hat'), times(pattern, 'hat'));
});

test('one lane can have its own subdivision inside a beat', () => {
  let pattern = autoGroove([1], 4);
  pattern = divideLane(pattern, 0, 'snare', 3);
  pattern = toggleCell(pattern, 0, 'snare', 0, 2);
  pattern = toggleCell(pattern, 0, 'snare', 1, 2);
  assert.deepEqual(times(pattern, 'snare'), [0, 0.3333]);
  assert.deepEqual(times(pattern, 'hat'), [0, 0.5]);
});

test('toggle adds, removes, and changes strength', () => {
  const pattern = autoGroove([1, 1], 4);
  const on = toggleCell(pattern, 0, 'snare', 1, 2);
  assert.deepEqual(laneCells(on.beats[0], 'snare')[1], hit(2));
  assert.deepEqual(laneCells(toggleCell(on, 0, 'snare', 1, 3).beats[0], 'snare')[1], hit(3));
  assert.equal(laneCells(toggleCell(on, 0, 'snare', 1, 2).beats[0], 'snare')[1], 0);
});

test('merging beats keeps the timing of every hit', () => {
  const pattern = divideBeat(autoGroove([2, 3], 8), 0, 4);
  const merged = mergeBeats(pattern, 0);
  assert.equal(merged.beats.length, 1);
  assert.equal(merged.beats[0].u, 5);
  for (const lane of ['hat', 'kick', 'snare']) assert.deepEqual(times(merged, lane), times(pattern, lane), lane);
});

test('lengthening a beat adds empty units at its end', () => {
  const pattern = autoGroove([2, 2], 8);
  const next = setBeatUnits(pattern, 0, 3);
  assert.equal(meterText(next), '3+2/8');
  assert.deepEqual(laneCells(next.beats[0], 'hat').map(Boolean), [true, true, false]);
});

test('swing delays the off steps and ratchets split a step', () => {
  const pattern = { ...autoGroove([1], 4), swing: 66 };
  assert.deepEqual(times(pattern, 'hat'), [0, 0.66]);
  const rolled = autoGroove([1], 4);
  rolled.beats[0].hits.snare = [0, hit(2, 3)];
  assert.deepEqual(times(rolled, 'snare'), [0.5, 0.6667, 0.8333]);
});

test('guide click marks the downbeat, the groups and the units', () => {
  const levels = buildEvents(autoGroove([2, 3], 8)).events.filter(e => e.state === 'guide').map(e => e.level);
  assert.deepEqual(levels, [3, 1, 2, 1, 1]);
});

test('active step follows each lane subdivision', () => {
  const pattern = divideLane(autoGroove([1], 4), 0, 'snare', 3);
  assert.deepEqual(activeSteps(pattern, buildEvents(pattern), 1.6), ['0:hat:1', '0:snare:1', '0:kick:1']);
});

test('euclidean fill and rotation', () => {
  assert.deepEqual(euclid(3, 8).map(Number), [1, 0, 0, 1, 0, 0, 1, 0]);
  const filled = euclidLane(autoGroove([2, 2, 3], 8), 'snare', 3);
  assert.equal(filled.beats.flatMap(b => laneCells(b, 'snare')).filter(Boolean).length, 3);
  const turned = rotateLane(rotateLane(filled, 'snare', 1), 'snare', -1);
  assert.deepEqual(turned.beats.map(b => b.hits.snare), filled.beats.map(b => b.hits.snare));
});

test('konnakol has exactly one syllable per step', () => {
  for (let n = 1; n <= 32; n++) assert.equal(countLabels(n, 'konnakol').length, n);
});

test('every built-in preset survives validation unchanged', () => {
  for (const preset of DRUM_PRESETS) {
    const pattern = preset.build();
    assert.deepEqual(sanitizePattern(JSON.parse(JSON.stringify(pattern))), {
      ...pattern,
      lanes: [...pattern.lanes].sort((a, b) => sanitizePattern(pattern).lanes.findIndex(l => l.id === a.id)
        - sanitizePattern(pattern).lanes.findIndex(l => l.id === b.id)),
    }, preset.id);
  }
  assert.equal(totalUnits(DRUM_PRESETS.find(p => p.id === '27-8').build()), 27);
});

test('damaged stored data is rejected or repaired', () => {
  for (const bad of [null, {}, { beats: [], lanes: [] }, { beats: 'x', lanes: [] }]) assert.equal(sanitizePattern(bad), null);
  const fixed = sanitizePattern({ denom: 7, lanes: [{ id: 'kick', vol: 9 }], beats: [{ u: 99, d: 0, hits: { kick: [{ v: 8 }, 'x'] } }] });
  assert.equal(fixed.denom, 4);
  assert.equal(fixed.lanes[0].vol, 1);
  assert.deepEqual([fixed.beats[0].u, fixed.beats[0].d], [16, 1]);
  assert.deepEqual(fixed.beats[0].hits.kick, [hit(3), 0]);
});

test('a groove by the count: fits the bar in every feel, and keeps the meter as it was typed', () => {
  for (const feel of GROOVE_FEELS) for (const text of ['4/4', '5/4', '3/4', '7/4', '5/8', '7/8', '2+2+3/8', '11/8', '27/8', '15/16']) {
    const { groups, denom } = parseMeter(text);
    const p = countedPattern(groups, denom, feel, { ghosts: 0.4, doubles: 0.3 });
    assert.ok(p, `${feel} ${text}`);
    assert.deepEqual(p.beats.map(b => b.u), groups);
    assert.deepEqual(sanitizePattern(p), p, `${feel} ${text}: the machine takes it as it is`);
    assert.ok(p.beats[0].hits.kick?.[0], `${feel} ${text}: kick on one`);
  }
  const at = (p, id) => p.beats.flatMap((b, i) => (b.hits[id]?.[0]?.v >= 2 ? [i + 1] : []));
  const four = countedPattern([1, 1, 1, 1], 4, 'rock');
  assert.deepEqual([at(four, 'kick'), at(four, 'snare')], [[1, 3], [2, 4]]);
  const five = countedPattern([1, 1, 1, 1, 1], 4, 'rock');
  assert.deepEqual(at(five, 'snare'), [2, 5]);                    // 3+2
  assert.equal(countedPattern([12], 8, 'rock'), null);
});
