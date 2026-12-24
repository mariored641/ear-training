/**
 * drumKits.js — which drum kit each style plays (program number in bank 128 of the custom library).
 *
 * The Yamaha and band styles never say it, and the app used to play every style, brushes included,
 * on one standard kit. A style that is not listed plays the studio kit. Libraries without these kits
 * fall back to their standard kit (soundfont/standIn.js).
 *
 * custom-soundfont-v1/recorded/build.py reads this table too (levels, listening tests), so keep the
 * plain `style_id: KIT.NAME,` lines.
 */

export const KIT = Object.freeze({
  STUDIO: 0,     // pop, blues, country, funk, reggae
  ROCK: 16,      // 24-inch kit hit hard in a room
  JAZZ: 32,      // sticks, open and dry
  BRUSH: 40,     // brushes: taps, slaps and stirs (keys 25-28, 38, 40)
  LATIN: 48,     // light sticks and the whole percussion section, with hand strokes on keys 88-105
})

export const DRUM_KITS = Object.freeze({
  jazz_medium: KIT.JAZZ,
  jazz_brushes: KIT.BRUSH,
  jazz_trio_waltz: KIT.JAZZ,
  jazz_organ: KIT.JAZZ,
  jazz_swing: KIT.BRUSH,
  jazz_waltz: KIT.BRUSH,
  jazz_gypsy: KIT.BRUSH,
  jazz_bebop: KIT.JAZZ,
  jazz_cool: KIT.LATIN,
  gen_jazz_swing: KIT.JAZZ,
  latin_54: KIT.BRUSH,
  latin_bossa: KIT.LATIN,
  latin_samba: KIT.LATIN,
  latin_samba2: KIT.LATIN,
  latin_fastbossa: KIT.LATIN,
  latin_mambo: KIT.LATIN,
  latin_salsa: KIT.LATIN,
  latin_chacha: KIT.LATIN,
  gen_bossa: KIT.LATIN,
  country_freight: KIT.BRUSH,
  country_western: KIT.JAZZ,
  rock_power_ballad: KIT.ROCK,
  rock_strip: KIT.ROCK,
  rock_classic: KIT.ROCK,
  rock_gallop: KIT.ROCK,
  tpl_dreamy_d_mixo: KIT.ROCK,
})

/** Preset ({ bank, program }) of the drum channel for a style. */
export function drumKitFor(styleId) {
  return { bank: 128, program: DRUM_KITS[styleId] ?? KIT.STUDIO }
}
