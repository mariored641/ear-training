import { autoGroove, createBeat, createLane, hit, VEL } from './drumModel.js';

// Build a pattern from strings, one per lane per beat: x hit, X accent, o ghost, . rest.
const MARKS = { x: VEL.normal, X: VEL.accent, o: VEL.ghost };
function fromText(denom, units, lanes) {
  const ids = Object.keys(lanes);
  return {
    denom,
    swing: 50,
    lanes: ids.map(createLane),
    beats: units.map((u, bi) => {
      const hits = Object.fromEntries(ids.map(id => [
        id, [...lanes[id][bi]].map(mark => (MARKS[mark] ? hit(MARKS[mark]) : 0)),
      ]));
      return createBeat(u, hits[ids[0]].length, hits);
    }),
  };
}

const groove = (text, denom) => autoGroove(text.split('+').map(Number), denom);

// `label` is musical notation and reads the same in both languages.
export const DRUM_PRESETS = [
  { id: 'rock', label: '4/4', hint: '1+1+1+1', bpm: 96, build: () => groove('1+1+1+1', 4) },
  { id: '5-8', label: '5/8', hint: '3+2', bpm: 100, build: () => groove('3+2', 8) },
  { id: '7-8', label: '7/8', hint: '2+2+3', bpm: 110, build: () => groove('2+2+3', 8) },
  { id: '9-8', label: '9/8', hint: '2+2+2+3', bpm: 110, build: () => groove('2+2+2+3', 8) },
  { id: '11-8', label: '11/8', hint: '2+2+3+2+2', bpm: 120, build: () => groove('2+2+3+2+2', 8) },
  { id: '13-8', label: '13/8', hint: '3+3+3+2+2', bpm: 115, build: () => groove('3+3+3+2+2', 8) },
  { id: '15-16', label: '15/16', hint: '4+4+4+3', bpm: 84, build: () => groove('4+4+4+3', 16) },
  { id: '27-8', label: '27/8', hint: '3+3+2+2+3+3+3+2+2+2+2', bpm: 120, build: () => groove('3+3+2+2+3+3+3+2+2+2+2', 8) },
  {
    id: 'son-clave', label: 'Son 3-2', hint: 'clave', bpm: 100,
    build: () => fromText(4, [1, 1, 1, 1, 1, 1, 1, 1], {
      clave: ['X...', '..X.', '..X.', '....', '..X.', 'X...', '....', '....'],
      kick: ['....', '..x.', '....', 'x...', '....', '..x.', '....', 'x...'],
    }),
  },
  {
    id: 'bembe', label: 'Bembé', hint: '12/8', bpm: 160,
    build: () => fromText(8, [3, 3, 3, 3], {
      cowbell: ['X.x', '.xx', '.x.', 'x.x'],
      shaker: ['xoo', 'xoo', 'xoo', 'xoo'],
      kick: ['x..', 'x..', 'x..', 'x..'],
    }),
  },
  {
    id: '3-over-4', label: '3 : 4', hint: 'poly', bpm: 80,
    build: () => ({
      denom: 4,
      swing: 50,
      lanes: [createLane('cowbell'), createLane('kick')],
      beats: [createBeat(4, 4, { cowbell: [hit(3), hit(), hit()], kick: [hit(3), hit(), hit(), hit()] })],
    }),
  },
];
