// A groove for the drum machine that follows the way its bar is counted (lib/count-engine/counting.js).
// Pure logic, like drumModel.js: no React, no audio.
import { countGroove, defaultCount } from '../../lib/count-engine/counting.js';
import { countFor } from '../../lib/count-engine/plan.js';
import { LANE_ORDER, MAX_DIVISION, VEL, createBeat, createLane, hit } from './drumModel.js';

export const GROOVE_FEELS = ['rock', 'jazz', 'blues', 'slowblues', 'bossa', 'afro', 'country', 'waltz', 'limping'];

const LANE = {
  hat: 'hat', ride: 'ride', hatOpen: 'openHat', snare: 'snare', kick: 'kick', shaker: 'shaker', cowbell: 'cowbell', rim: 'rim',
  tomH: 'tom', tomM: 'tom', tomL: 'floorTom', tomF: 'floorTom', congaHi: 'tom', congaSlap: 'tom', congaLo: 'floorTom', timbHi: 'tom', timbLo: 'floorTom',
};
const strength = v => (v >= 0.85 ? VEL.accent : v >= 0.45 ? VEL.normal : VEL.ghost);

/** `groups` and `denom` as the meter field reads them. Null when the meter cannot be counted in this feel. */
export function countedPattern(groups, denom, feel, ornaments = {}) {
  if (groups.some(g => g > 9)) return null;
  const total = groups.reduce((a, b) => a + b, 0);
  // In quarters the machine writes every beat by itself; the count behind it is still 3+2 or 4+3.
  const count = denom <= 4 && groups.every(g => g === 1) ? defaultCount(total, feel) : groups;
  const plan = denom <= 4 ? countFor({ feel }, { beats: total, denom: 4, groups: count }, 120) : { feel, groups: count, unit: 1 };
  const bar = countGroove({ count: plan.groups.join('+'), feel: plan.feel, ...ornaments }).bars[0];
  const perUnit = Math.round(bar.sub / plan.unit);
  if (groups.some(g => g * perUnit > MAX_DIVISION)) return null;

  let start = 0;
  const beats = groups.map(u => {
    const d = u * perUnit;
    const hits = {};
    for (const h of bar.hits) {
      const id = LANE[h.inst];                                   // the pedal hat has no lane of its own
      if (!id || h.slot < start || h.slot >= start + d) continue;
      hits[id] ??= Array(d).fill(0);
      const v = strength(h.v);
      if (!hits[id][h.slot - start] || hits[id][h.slot - start].v < v) hits[id][h.slot - start] = hit(v);
    }
    start += d;
    return createBeat(u, d, hits);
  });
  const lanes = LANE_ORDER.filter(id => beats.some(b => b.hits[id])).map(createLane);
  return { denom, swing: 50, lanes, beats };
}
