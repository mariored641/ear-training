/*
 * Live-neck modes (Mario, 2026-12):
 *   'positions' — one position at a time (CAGED / octave / 3-per-string), placed in the track's key,
 *                 on the key's scale. A lesson opens the neck here.
 *   'free'      — the whole neck: any scale and root, a fret range picked by tapping fret numbers.
 * The student can switch between the two at any time.
 *
 * A lesson stays "loaded" while the progression is still the lesson's progression. Changing the key
 * (transposing) keeps it; changing the chords (editing, loading a standard or a saved progression)
 * leaves the lesson, and the neck goes back to free mode.
 */
import { readLastState, writeLastState } from '../../utils/stateStore.js';
import { majorRootOf, noteToPc, parseShapeIds, isShapeId, SHAPE_GROUPS } from '../../constants/neckShapes.js';

export const NECK_STATE_ID = 'backing-fretboard';
export const DEFAULT_POSITION = 'caged_C';
const NECK_STATE_VERSION = 2;

const field = (name, fallback) => readLastState(`${NECK_STATE_ID}.${name}`, 1, { value: fallback }).value;
const setField = (name, value) => writeLastState(`${NECK_STATE_ID}.${name}`, 1, { value });

/** The position family (caged / octave / nps3) a single shape id belongs to. */
export const positionGroupOf = (id) => SHAPE_GROUPS.find(g => g.shapes.includes(id)) ?? SHAPE_GROUPS[0];

/**
 * Families offered in the live neck's menu (Mario, 2026-12): CAGED and 3-per-string only.
 * An octave-position lesson still opens on its octave buttons; that family is listed only while active.
 */
export const MENU_GROUP_IDS = ['caged', 'nps3'];
export const menuGroups = (activeGroupId) => SHAPE_GROUPS.filter(g => MENU_GROUP_IDS.includes(g.id) || g.id === activeGroupId);

/**
 * Key-independent fingerprint of a progression: every chord as its distance from the key's
 * relative-major tonic, plus quality, extensions, bass and length. Transposing (or switching
 * major/minor, which moves the chords by a third) leaves it unchanged; any chord edit changes it.
 */
export function progressionSignature(chords, key) {
  if (!Array.isArray(chords) || !key?.root) return ''
  const tonic = noteToPc(majorRootOf(key.root, key.type))
  const rel = (note) => (note ? (noteToPc(note) - tonic + 12) % 12 : '')
  return chords.map(c => [
    rel(c.root), c.quality ?? '', (c.extensions || []).join(''), c.bassNote ? rel(c.bassNote) : '', c.beats ?? '',
  ].join(':')).join('|')
}

/** Lesson load: open the neck in positions mode on the lesson's position and highlight. */
export function applyLessonNeck(live) {
  setField('posShapeId', isShapeId(live.shapeId) ? live.shapeId : DEFAULT_POSITION)
  setField('posEmphasis', live.emphasis ?? null)
}

/**
 * One-time move from the old single-state neck. Before v2 a lesson wrote its position, a fixed
 * scale + root and its highlight straight into the free settings, and nothing ever cleared them:
 * after leaving the lesson the neck kept showing a position on the old lesson scale.
 * Returns the mode to start in.
 */
export function migrateNeckState(lessonLoaded) {
  if (field('version', 0) >= NECK_STATE_VERSION) return null
  const oldShape = parseShapeIds(field('shapeId', null))
  const hadPosition = oldShape.length === 1
  if (hadPosition) setField('posShapeId', oldShape[0])
  // A position on the neck means a lesson (or the old shape menu) wrote these: start the free mode clean.
  if (lessonLoaded || oldShape.length) {
    if (lessonLoaded) setField('posEmphasis', field('emphasis', null))
    for (const name of ['shapeId', 'globalScaleId', 'emphasis']) setField(name, null)
    setField('globalRoot', 'auto')
  }
  setField('version', NECK_STATE_VERSION)
  return lessonLoaded && hadPosition ? 'positions' : 'free'
}
