/**
 * standIn.js — what plays when a library lacks an instrument. Pure, no imports.
 */

/** Instruments that only the custom library has, and the nearest one in the others. */
const STAND_IN = { '0:3': '0:0', '0:105': '0:25', '0:106': '0:25', '0:107': '0:27' }

/**
 * What to play when a library has no such preset. Only the custom library has several drum kits
 * and an upright piano; the reference libraries play the standard kit and the grand instead.
 * @param {string} key   'bank:program'
 * @param {(key: string) => boolean} has
 */
export function presetOrFallback(key, has) {
  if (has(key)) return key
  const other = key.startsWith('128:') ? '128:0' : STAND_IN[key]
  return other && has(other) ? other : key
}
