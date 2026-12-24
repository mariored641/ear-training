/**
 * styleLoudness.js — the mastering notes of every style: how many dB it goes up or down before the
 * limiter, so that all styles play equally loud, and how warm the band should be.
 * The levels are measured, not guessed: custom-soundfont-v1/tools/loudness.py plays every style
 * through the app's engine, synth and master bus and rewrites the table.
 */

export const STYLE_TRIM_DB = Object.freeze({
  ambient_choir: -1.0,
  ambient_pad: 3.4,
  ambient_strings: 1.4,
  ambient_synthstr: 2.4,
  blues_british: 4.8,
  blues_chicago: 4.8,
  blues_minor: 5.5,
  blues_texas: 3.3,
  blues_twelve: 6.7,
  country_bluegrass: 3.6,
  country_freight: 4.6,
  country_highway: 4.4,
  country_nashville: 5.9,
  country_western: 4.7,
  gen_bossa: 1.4,
  gen_funk: 0.8,
  gen_jazz_swing: 0.4,
  gen_pop_ballad: 2.9,
  jazz_bebop: 3.2,
  jazz_brushes: 9.0,
  jazz_cool: 4.1,
  jazz_funk: 6.6,
  jazz_gospel: -4.0,
  jazz_gypsy: 1.9,
  jazz_hot_club: 4.4,
  jazz_medium: 5.8,
  jazz_organ: 7.3,
  jazz_swing: -3.0,
  jazz_trio_waltz: 7.8,
  jazz_waltz: 9.0,
  latin_54: 4.9,
  latin_bossa: 0.8,
  latin_chacha: 1.1,
  latin_fastbossa: 1.4,
  latin_mambo: -3.8,
  latin_salsa: -5.5,
  latin_samba: -1.1,
  latin_samba2: 1.5,
  reggae: 0.3,
  rock_classic: 4.0,
  rock_gallop: 3.3,
  rock_power_ballad: 4.2,
  rock_southern: 3.7,
  rock_strip: 3.8,
  tpl_dreamy_d_mixo: 2.9,
})

/**
 * Guitar bands (strummed, clean, driven and bass together) crowd the 1-4 kHz range: alone each instrument is
 * better bright, together they are better a little warmer. A taste setting, chosen by ear, not a measured one.
 */
export const WARM_STYLES = /^(rock|blues|country|tpl|reggae|gen_pop|gen_funk)/
export const WARM_DB = 2.5

/** What the master bus needs to know about a style: { trimDb, warmDb }. */
export const masterForStyle = styleId => ({
  trimDb: STYLE_TRIM_DB[styleId] ?? 0,
  warmDb: WARM_STYLES.test(styleId ?? '') ? WARM_DB : 0,
})
