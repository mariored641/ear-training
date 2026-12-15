/**
 * templatePresets.js — which SoundFont preset ({ bank, program }) each channel of a template
 * style plays. Pure: shared by the React hook and the Node renderers.
 *
 * tpl_dreamy_d_mixo plays its guitars (sourceProgram 26–30) from the MS Basic packs in bank 1,
 * the exact samples the reference MP3 was rendered with. That brings back the Overdrive (29)
 * vs Distortion (30) difference that playableProgram() flattens to 29 for the JJazzLab packs.
 * Every other channel and every other style keeps track.program from bank 0.
 *
 * All channel / program numbers are zero-based.
 */

export const MSBASIC_BANK = 1
export const MSBASIC_STYLE_ID = 'tpl_dreamy_d_mixo'
const MSBASIC_PROGRAMS = [26, 27, 28, 29, 30]

/** Does this style use the MS Basic guitar packs when they are available? */
export function usesMsBasicGuitars(style) {
  return style?.kind === 'template' && style.id === MSBASIC_STYLE_ID
}

/**
 * @param {object} style  a template style
 * @param {boolean} [useMsBasic=true]  false → the plain bank-0 map (old manifest, load failure, full SF2)
 * @returns {{[channel: number]: {bank: number, program: number}}}  melodic channels only
 */
export function templatePresetsByChannel(style, useMsBasic = true) {
  const out = {}
  for (const t of style?.tracks ?? []) {
    if (t.channel === 9 || t.role === 'drums') continue
    const p = t.sourceProgram
    const guitar = useMsBasic && usesMsBasicGuitars(style)
      && Number.isInteger(p) && MSBASIC_PROGRAMS.includes(p)
    out[t.channel] = guitar ? { bank: MSBASIC_BANK, program: p } : { bank: 0, program: t.program }
  }
  return out
}
