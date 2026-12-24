import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { CHORD_DEFINITIONS, EXTENDED_CHORDS, getChordNotes, getChordWithTensions, getInversion } from '../src/constants/harmonicDefaults.js'

const SRC = path.join(import.meta.dirname, '../src')
const FLATS = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' }
const suffixes = Object.keys(EXTENDED_CHORDS).filter(name => /^C(?!#)/.test(name)).map(name => name.slice(1))

test('every chord has its notes under both of its names', () => {
  assert.ok(suffixes.length > 20)
  for (const [flat, sharp] of Object.entries(FLATS)) {
    for (const suffix of suffixes) assert.deepEqual(getChordNotes(flat + suffix), getChordNotes(sharp + suffix), flat + suffix)
    for (const suffix of ['', 'm']) assert.deepEqual(CHORD_DEFINITIONS[flat + suffix], CHORD_DEFINITIONS[sharp + suffix])
  }
  assert.equal(getChordWithTensions('Bb7', ['b9', '#11']).length, 6)
  assert.equal(getInversion('Eb', 1).length, 3)
})

test('no exercise asks for a chord that nobody knows', () => {
  const files = fs.readdirSync(path.join(SRC, 'components'), { recursive: true }).map(String).filter(f => /^(ear-training|exercise\d\w?).*\.jsx$/.test(f)).map(f => path.join(SRC, 'components', f))
  for (const data of ['progressionLibrary', 'voicedProgressions', 'cadenceDefinitions']) files.push(path.join(SRC, 'constants', data + '.js'))
  const asked = new Map()
  for (const file of files) for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/'([A-G][#b]?(?:Maj7|m7b5|dim7|dim|aug|sus[24]|m7|m9|m|7|9)?)'/g)) asked.set(name, path.basename(file))
  assert.ok(asked.size > 30, `${asked.size} names`)
  for (const name of ['Cb', 'Fb']) asked.delete(name)          // only in a table that respells them
  for (const [name, file] of asked) assert.ok(getChordNotes(name)?.length >= 3, `${file} asks for ${name}`)
})
