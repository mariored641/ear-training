/**
 * voices.js — which preset plays the improviser. Only a lookup: when better lead sounds arrive in
 * the sound library, change the program numbers here and nothing else.
 */
const LEAD = {
  jazz: { program: 26, volume: 0.95 },      // jazz guitar
  latin: { program: 24, volume: 0.95 },     // nylon
  blues: { program: 27, volume: 0.95 },     // clean / edge of breakup
  rock: { program: 29, volume: 0.8 },       // overdrive
  country: { program: 27, volume: 0.95 },
  funk: { program: 27, volume: 0.95 },
}

/** @returns {{ bank: 0, program: number, volume: number }} */
export function leadPreset({ family }) {
  return { bank: 0, ...(LEAD[family] ?? LEAD.rock) }
}
