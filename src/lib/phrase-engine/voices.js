/**
 * voices.js — which preset plays the improviser. Only a lookup: when better lead sounds arrive in
 * the sound library, change the numbers here and nothing else.
 *   volume: channel volume 0..1 · punch: picking strength, so the lead sits level with the band
 *   (measured in the app: lead within about 2 dB of the whole band).
 */
const LEAD = {
  jazz: { program: 26, volume: 0.98, punch: 1 },      // jazz guitar
  latin: { program: 24, volume: 1.1, punch: 1.2 },     // nylon
  blues: { program: 27, volume: 1.1, punch: 1.2 },     // clean / edge of breakup
  rock: { program: 29, volume: 0.95, punch: 1.1 },       // overdrive
  country: { program: 27, volume: 1.1, punch: 1.32 },
  funk: { program: 27, volume: 1.1, punch: 1.36 },
}

/** @returns {{ bank: 0, program: number, volume: number, punch: number }} */
export function leadPreset({ family }) {
  return { bank: 0, ...(LEAD[family] ?? LEAD.rock) }
}
