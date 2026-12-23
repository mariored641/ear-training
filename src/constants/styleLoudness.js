/**
 * styleLoudness.js — how many dB each style goes up or down before the master bus, so that all
 * styles play equally loud. Measured, not guessed: custom-soundfont-v1/tools/loudness.py plays every
 * style through the app's engine, synth and master bus and rewrites this table.
 */

export const STYLE_TRIM_DB = Object.freeze({
  blues_british: 5.2,
  blues_chicago: 4.8,
  blues_minor: 5.5,
  blues_texas: 3.2,
  blues_twelve: 6.9,
  country_bluegrass: 3.4,
  country_freight: 4.5,
  country_highway: 4.3,
  country_nashville: 6.1,
  country_western: 4.9,
  gen_bossa: 1.8,
  gen_funk: 1.2,
  gen_jazz_swing: 0.3,
  gen_pop_ballad: 3.2,
  jazz_bebop: 3.2,
  jazz_cool: 4.1,
  jazz_gospel: -4.0,
  jazz_gypsy: 2.1,
  jazz_swing: -3.1,
  jazz_waltz: 9.0,
  latin_54: 4.8,
  latin_bossa: 0.8,
  latin_chacha: 1.7,
  latin_fastbossa: 1.7,
  latin_mambo: -3.5,
  latin_salsa: -5.5,
  latin_samba: -1.0,
  latin_samba2: 2.4,
  reggae: -0.6,
  rock_classic: 4.2,
  rock_gallop: 3.8,
  rock_power_ballad: 4.4,
  rock_southern: 3.8,
  rock_strip: 4.0,
  tpl_dreamy_d_mixo: 2.9,
})

export const trimForStyle = styleId => STYLE_TRIM_DB[styleId] ?? 0
