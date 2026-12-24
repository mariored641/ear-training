/** From a meter to the count of the drums. */
import { asMeter } from '../meter.js'

const DOUBLED = { 1: [2], 2: [4], 3: [4, 2], 4: [4, 4] }
const CLAVE = { 1: [2], 2: [4], 3: [3, 3], 4: [4, 4] }                     // 5/4 is 3+3+4 of eighths, as Latin players count it
const twice = (groups, table) => groups.flatMap(g => table[g] ?? [...Array(g >> 1).fill(4), ...(g % 2 ? [2] : [])])

/**
 * The drums count in small notes. Which ones depends on the style: jazz, country and shuffle count the beats and rock
 * counts eighths. So 5/4 is five beats for one and ten eighths for the other. `unit` is that note in beats of the clock.
 */
export function countFor(recipe, meter, tempo) {
  const { groups, denom } = asMeter(meter)
  const { feel } = recipe
  if (denom === 4) {
    if (feel === 'slowblues') return { feel, groups: groups.flatMap(g => Array(g).fill(3)), unit: 1 / 3 }
    if (feel === 'waltz') return { feel: groups.includes(3) && !groups.includes(4) ? feel : 'jazz', groups, unit: 1 }
    if (feel === 'jazz' || feel === 'blues' || feel === 'country') return { feel, groups, unit: 1 }
    return { feel, groups: twice(groups, feel === 'rock' ? DOUBLED : CLAVE), unit: 0.5 }
  }
  // Eighths. Threes throughout are compound beats: 6/8, 9/8, 12/8 roll instead of limping.
  if (groups.every(g => g === 3) && feel !== 'bossa' && feel !== 'afro') return feel === 'waltz' && tempo < 150 ? { feel, groups, unit: 1 } : { feel: 'slowblues', groups, unit: 1 }
  // A swung eighth is only possible while there is time for it.
  if ((feel === 'jazz' || feel === 'waltz') && tempo * 2 <= 260) return { feel: 'jazz', groups, unit: 1 }
  if (feel === 'jazz' || feel === 'waltz') return { feel: 'limping', groups, unit: 1, soft: true }
  if (feel === 'blues' || feel === 'country' || feel === 'slowblues') return { feel: 'rock', groups, unit: 1 }
  return { feel, groups, unit: 1 }
}
