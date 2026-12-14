import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressionSignature, menuGroups } from '../src/components/backing-tracks/neckMode.js';
import { lessonPreset, LESSONS } from '../src/data/lessonBackingTracks.js';

const ch = (root, quality = 'maj', extensions = [], beats) => ({ root, quality, extensions, ...(beats ? { beats } : {}) });

test('transposing keeps the lesson: same signature in every key', () => {
  const inC = [ch('D', 'min', ['7']), ch('G', 'maj', ['7']), ch('C', 'maj', ['maj7'])];
  const inEb = [ch('F', 'min', ['7']), ch('Bb', 'maj', ['7']), ch('Eb', 'maj', ['maj7'])];
  assert.equal(progressionSignature(inC, { root: 'C', type: 'major' }), progressionSignature(inEb, { root: 'Eb', type: 'major' }));
  // Major → minor moves the chords up a third (Dm-G-C in C major → Fm-Bb-Eb in C minor).
  assert.equal(progressionSignature(inC, { root: 'C', type: 'major' }), progressionSignature(inEb, { root: 'C', type: 'minor' }));
  // Enharmonic spelling does not matter.
  assert.equal(
    progressionSignature([ch('Db')], { root: 'Db', type: 'major' }),
    progressionSignature([ch('C#')], { root: 'C#', type: 'major' }),
  );
});

test('changing the chords leaves the lesson', () => {
  const key = { root: 'A', type: 'minor' };
  const base = [ch('A', 'min'), ch('A', 'min'), ch('G', 'maj', ['7']), ch('G', 'maj', ['7'])];
  const sig = progressionSignature(base, key);
  assert.notEqual(progressionSignature([...base.slice(0, 3), ch('E', 'maj', ['7'])], key), sig);      // another chord
  assert.notEqual(progressionSignature([...base, ch('A', 'min')], key), sig);                          // another bar
  assert.notEqual(progressionSignature([ch('A', 'min', ['7']), ...base.slice(1)], key), sig);          // an extension
  assert.notEqual(progressionSignature([ch('A', 'min', [], 2), ...base.slice(1)], key), sig);          // a half bar
  assert.notEqual(progressionSignature(base, { root: 'A', type: 'major' }), sig);                      // same chords, other mode = not a transposition
});

test('every lesson preset keeps its signature through all 12 keys', () => {
  const NOTES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const up = (n, k) => NOTES[(NOTES.indexOf({ 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' }[n] || n) + k) % 12];
  for (const lesson of LESSONS) {
    for (const item of lesson.items) {
      const p = lessonPreset(lesson.n, item.trackId);
      const sig = progressionSignature(p.chords, p.key);
      for (let k = 1; k < 12; k++) {
        const moved = p.chords.map(c => ({ ...c, root: up(c.root, k), ...(c.bassNote ? { bassNote: up(c.bassNote, k) } : {}) }));
        assert.equal(progressionSignature(moved, { ...p.key, root: up(p.key.root, k) }), sig, `L${lesson.n} ${item.trackId} +${k}`);
      }
    }
  }
});

test('the position menu offers CAGED and 3-per-string; octave only while an octave lesson is on it', () => {
  assert.deepEqual(menuGroups('caged').map(g => g.id), ['caged', 'nps3']);
  assert.deepEqual(menuGroups('nps3').map(g => g.id), ['caged', 'nps3']);
  assert.deepEqual(menuGroups('octave').map(g => g.id), ['caged', 'octave', 'nps3']);
});
