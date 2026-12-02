import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import { validateStyle } from '../src/lib/style-engine/StyleValidator.js'
import { buildConsolidatedStyles } from '../src/lib/style-engine/consolidated/patterns.js'
import {
  CONSOLIDATED_CATALOG,
  RHYTHM_STYLES,
  REGGAE_ALIAS,
  AMBIENT_CONSOLIDATED,
} from '../src/lib/style-engine/consolidated/meta.js'
import { getInstrumentMap, GM } from '../src/constants/genreInstrumentMap.js'
import en from '../src/i18n/locales/en.js'
import he from '../src/i18n/locales/he.js'

const REQUIRED = [
  'Main_A', 'Main_B', 'Main_C', 'Main_D',
  'Fill_In_AA', 'Fill_In_BB', 'Fill_In_CC', 'Fill_In_DD',
  'Fill_In_AB', 'Fill_In_BC', 'Fill_In_CD', 'Fill_In_DA',
  'Intro_A', 'Intro_B', 'Intro_C',
  'Ending_A', 'Ending_B', 'Ending_C',
]

const CHORD_TONES = {
  Maj: new Set([0, 4, 7]),
  Maj7: new Set([0, 4, 7, 11]),
  '7th': new Set([0, 4, 7, 10]),
}

const PITCH_RANGE = { BASS: [28, 60], CHORD1: [52, 84], CHORD2: [48, 84], PAD: [48, 84] }

function drumSignature(style) {
  const beats = Number(style.timeSignature.split('/')[0])
  const drums = Object.values(style.parts.Main_A.channels).find(ch => ch.ctab.accType === 'RHYTHM')
  const names = { 36: 'K', 38: 'S', 37: 'T' }
  const marks = (drums?.notes || [])
    .filter(note => note.pitch in names)
    .map(note => `${names[note.pitch]}@${Math.round((note.position % beats) * 12) / 12}`)
  return `${style.timeSignature}|${[...new Set(marks)].sort().join(' ')}`
}

function channel(part, accType) {
  return Object.values(part.channels).find(ch => ch.ctab.accType === accType)
}

test('every genre has three or four consolidated styles', () => {
  const counts = Object.fromEntries(CONSOLIDATED_CATALOG.map(cat => [cat.category, cat.subtypes.length]))
  assert.deepEqual(counts, { jazz: 4, latin: 4, blues: 4, rock: 4, country: 4, ambient: 3 })
  const ids = CONSOLIDATED_CATALOG.flatMap(cat => cat.subtypes.map(style => style.id))
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.includes('reggae_cx'), true)
  assert.equal(AMBIENT_CONSOLIDATED.length, 3)
  assert.deepEqual(RHYTHM_STYLES.map(style => style.id).sort(), ids.filter(id => id !== 'reggae_cx' && !id.startsWith('ambient_')).sort())
})

test('consolidated ids stay out of the old catalog literal', () => {
  const engine = fs.readFileSync(new URL('../src/components/backing-tracks/useBackingTrackEngine.js', import.meta.url), 'utf8')
  const catalog = engine.slice(engine.indexOf('export const GENRE_CATALOG'), engine.indexOf('const GENRE_STYLES'))
  for (const cat of CONSOLIDATED_CATALOG) {
    for (const style of cat.subtypes) assert.equal(catalog.includes(style.id), false, style.id)
  }
})

test('built styles are valid, distinct, and match the files on disk', () => {
  const built = buildConsolidatedStyles()
  assert.equal(built.length, RHYTHM_STYLES.length)
  const seen = new Map()

  for (const { meta, style } of built) {
    const result = validateStyle(style)
    assert.equal(result.valid, true, `${meta.id}: ${result.errors.join('; ')}`)
    assert.equal(style.tempo, meta.bpm)
    assert.equal(style.timeSignature, meta.meter)
    assert.equal(style.division, meta.division)
    for (const name of REQUIRED) assert.ok(style.parts[name], `${meta.id} missing ${name}`)

    const beats = Number(meta.meter.split('/')[0])
    for (const name of ['Main_A', 'Main_B', 'Main_C', 'Main_D']) {
      assert.equal(style.parts[name].sizeInBeats, beats * 2, `${meta.id} ${name}`)
    }
    assert.equal(style.parts.Fill_In_AA.sizeInBeats, beats)
    assert.equal(style.parts.Intro_A.sizeInBeats, beats)
    assert.equal(style.parts.Intro_C.sizeInBeats, beats * 4)

    const allowed = CHORD_TONES[meta.source]
    for (const [name, part] of Object.entries(style.parts)) {
      for (const ch of Object.values(part.channels)) {
        for (const note of ch.notes) {
          assert.ok(note.position >= 0 && note.position < part.sizeInBeats, `${meta.id} ${name} position`)
          assert.ok(note.position + note.duration <= part.sizeInBeats + 1e-6, `${meta.id} ${name} duration`)
          const range = PITCH_RANGE[ch.ctab.accType]
          if (range) {
            assert.ok(note.pitch >= range[0] && note.pitch <= range[1], `${meta.id} ${name} ${ch.ctab.accType} ${note.pitch}`)
            const pc = ((note.pitch % 12) + 12) % 12
            assert.ok(allowed.has(pc), `${meta.id} ${name} pitch class ${pc}`)
          }
        }
      }
    }

    const signature = drumSignature(style)
    assert.equal(seen.has(meta.category + signature), false, `${seen.get(meta.category + signature)} overlaps ${meta.id}`)
    seen.set(meta.category + signature, meta.id)

    const file = fs.readFileSync(new URL(`../public/styles-native/consolidated/${meta.id}.json`, import.meta.url), 'utf8')
    assert.equal(file, JSON.stringify(style))
  }
})

test('section changes are audible: ballad blooms, hard rock stops, slow blues breaks', () => {
  const built = Object.fromEntries(buildConsolidatedStyles().map(({ meta, style }) => [meta.id, style]))

  const balladA = channel(built.rock_cx_ballad.parts.Main_A, 'RHYTHM')
  const balladD = channel(built.rock_cx_ballad.parts.Main_D, 'RHYTHM')
  assert.equal(balladA.notes.some(note => note.pitch === 38), false)
  assert.equal(balladA.notes.some(note => note.pitch === 37), true)
  assert.equal(balladD.notes.some(note => note.pitch === 38 && note.position === 2), true)
  assert.equal(balladD.notes.some(note => note.pitch === 49), true)

  const stop = channel(built.rock_cx_hard.parts.Fill_In_CC, 'RHYTHM')
  assert.equal(stop.notes.some(note => note.position >= 2 && note.position < 3), false)
  assert.equal(stop.notes.some(note => note.pitch === 49 && note.position === 3), true)

  const blues = channel(built.blues_cx_slow.parts.Main_C, 'RHYTHM')
  const firstBar = blues.notes.filter(note => note.position < 4)
  assert.ok(firstBar.length > 0)
  assert.equal(firstBar.every(note => note.position === 0), true)
  assert.ok(blues.notes.some(note => note.position >= 4))
})

test('reggae alias and picker copy exist in both languages', () => {
  const index = JSON.parse(fs.readFileSync(new URL('../public/styles-native/index.json', import.meta.url), 'utf8'))
  const alias = index.styles.find(entry => entry.id === 'reggae_cx')
  assert.equal(alias.path, REGGAE_ALIAS.path)
  assert.equal(alias.path, 'reggae/reggae.json')
  assert.equal(fs.existsSync(new URL('../public/styles-native/consolidated/reggae_cx.json', import.meta.url)), false)
  for (const style of [...RHYTHM_STYLES, REGGAE_ALIAS, ...AMBIENT_CONSOLIDATED]) {
    assert.equal(index.styles.some(entry => entry.id === style.id), style.id.startsWith('ambient_') ? false : true)
    assert.ok(en.backing.styles[style.id], `en ${style.id}`)
    assert.ok(he.backing.styles[style.id], `he ${style.id}`)
  }
  assert.equal(en.backing.consolidatedGroup, 'Consolidated')
  assert.equal(he.backing.consolidatedGroup, 'סגנונות מאוחדים')
})

test('consolidated instrument choices differ from the loud rock default', () => {
  assert.equal(getInstrumentMap('rock_cx_hard').guitar.program, GM.DISTORTION_GUITAR)
  assert.equal(getInstrumentMap('rock_cx_ballad').guitar.program, GM.CLEAN_GUITAR)
  assert.equal(getInstrumentMap('rock_cx_ballad').bass.program, GM.ELECTRIC_BASS_FINGER)
  assert.equal(getInstrumentMap('rock_cx_funk').bass.program, GM.SLAP_BASS_1)
  assert.equal(getInstrumentMap('rock_cx_funk').guitar.program, GM.MUTED_GUITAR)
  assert.equal(getInstrumentMap('jazz_cx_gypsy').guitar.program, GM.NYLON_GUITAR)
  assert.equal(getInstrumentMap('blues_cx_slow').piano.program, GM.ACOUSTIC_GRAND)
  assert.equal(getInstrumentMap('reggae_cx').guitar.program, GM.MUTED_GUITAR)
})
