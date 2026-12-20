/** Full-band listening room. Only styles from the local app indexes are playable. */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { getChordData, parseChordSymbol } from '../../src/lib/style-engine/YamChordMap.js'

const run = promisify(execFile)
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))

// GENRE_DEFAULTS in useBackingTrackEngine (one symbol per bar). The template
// uses its complete original chart. Generative styles inherit a family chart.
const swing = 'Dm7 G7 Cmaj7 Am7 Dm7 G7 Cmaj7 Cmaj7'
const bossa = 'Cmaj7 Am7 Dm7 G7 Cmaj7 Am7 Dm7 G7'
const samba = 'C G7 C F C G7 F C'
const blues = 'C7 F7 C7 C7 F7 F7 C7 C7 G7 F7 C7 G7'
const pop = 'C Am F G'
const ballad = pop + ' ' + pop
const charts = {
  jazz_swing: swing, jazz_cool: swing, jazz_waltz: 'Cmaj7 Em7 Am7 Dm7 G7 Cmaj7',
  jazz_bebop: 'Dm7 G7 Cmaj7 A7 Dm7 G7 Cmaj7 Cmaj7', jazz_gypsy: 'Dm Dm A7 A7 Dm Dm A7 Dm',
  jazz_gospel: 'C F C C7 F Fm C G7',
  latin_bossa: bossa, latin_samba: samba, latin_54: 'Dm7 Dm7 A7 Dm7', latin_fastbossa: bossa,
  latin_mambo: 'Cm Cm Fm G7 Cm Cm Fm G7', latin_samba2: samba,
  latin_salsa: 'Cm Cm G7 G7 Cm Cm G7 Cm', latin_chacha: 'Cm G7 Cm G7', reggae: 'C G Am F',
  rock_standard: 'C C F F G F C G', rock_pop: ballad, rock_power: 'C Bb F C C Bb F G',
  rock_brit: 'C Bb F C C Bb F C', rock_16beat2: ballad, pop_chart: pop, pop_uk: pop,
  country_train: 'C C F F C C G C', country_finger: 'C F C G C F G C', country_modern: ballad,
  country_brothers: 'C C F F C G7 C C', country_shuffle: 'C C F F C C G7 C',
  country_modpop: pop, country_waltz: 'C Em Am Dm G7 C', country_ballad: pop,
  country_90sgpop: 'C G Am F C G Am F', country_folkball: ballad,
}
const fallback = { jazz: swing, latin: bossa, blues, rock: ballad, country: charts.country_train }
const ambient = [
  ['ambient_strings', 'Strings', 75, 48, 3], ['ambient_pad', 'Warm Pad', 70, 89, 7],
  ['ambient_choir', 'Choir', 65, 52, 5], ['ambient_synthstr', 'Synth Strings', 72, 50, 6],
]

function catalog(native) {
  const index = dir => read(path.join(native, dir, 'index.json')).styles
  const list = [
    ...index(''),
    ...index('gen').map(s => ({ ...s, category: 'generative' })),
    ...index('tpl').map(s => ({ ...s, category: 'template' })),
    ...ambient.map(([id, label, tempo, gm, ch]) => ({ id, label, tempo, gm, ch, category: 'ambient' })),
  ]
  return list.map(s => {
    const { id, label, tempo, gm, ch, timeSignature = '4/4' } = s
    const genre = id === 'reggae' ? 'latin' : s.category
    const chart = gm != null ? 'Cmaj7 Am7 Fmaj7 G7' : charts[id] ?? fallback[s.family ?? genre] ?? pop
    const chords = chart.split(' ')
    const bars = s.bars || (gm != null ? 8 : Math.ceil(16 / chords.length) * chords.length)
    return { id, label, tempo, genre, timeSignature, bars, chords, gm, ch, file: s.path }
  })
}

function padJob({ tempo, gm, ch, bars, chords }) {
  const dur = 240 / tempo
  const events = []
  for (let i = 0; i < bars; i++) {
    const { rootPitch, typeName } = parseChordSymbol(chords[i % chords.length])
    for (const interval of getChordData(typeName).intervals) {
      events.push({ on: i * dur, off: (i + 1) * dur, pitch: 60 + rootPitch + interval, ch, vel: 80 })
    }
  }
  return { preset: '0:' + gm, job: { events, tail: 2.5 } }
}

export function createStyleRoom({ root, cache, packStamp, sha, HttpError, writeJson }) {
  const native = path.resolve(root, '../public/styles-native')
  const notesFile = path.join(root, 'feedback/style-notes.json')
  const notes = () => fs.existsSync(notesFile) ? read(notesFile) : []
  const inFlight = new Map()
  const renderer = sha(Buffer.concat(['style-room.mjs', 'render.mjs'].map(f => fs.readFileSync(path.join(root, 'tools', f)))))
  const find = id => {
    const style = catalog(native).find(s => s.id === id)
    if (!style) throw new HttpError(404, 'Unknown style')
    return style
  }

  async function render(style, out) {
    const tmp = out + '.' + randomUUID()
    const spec = tmp + '.json'
    try {
      const args = ['tools/render.mjs', '--lib', 'ours', '--out', tmp]
      if (style.gm != null) {
        const { preset, job } = padJob(style)
        writeJson(spec, job)
        args.push('--preset', preset, '--job', spec)
      } else {
        args.push('--style', style.id, '--bars', String(style.bars), '--tempo', String(style.tempo), '--no-countin')
        if (style.genre !== 'template') {
          writeJson(spec, { chords: style.chords })
          args.push('--progression', spec)
        }
      }
      // The renderer attenuates the entire take if needed before writing PCM16.
      await run(process.execPath, args, { cwd: root, windowsHide: true, timeout: 90000, maxBuffer: 1 << 24 })
      fs.renameSync(tmp, out)
    } finally {
      for (const file of [tmp, spec]) if (fs.existsSync(file)) fs.unlinkSync(file)
    }
  }

  return {
    list() {
      const styles = catalog(native).map(({ id, label, genre, tempo, timeSignature, bars }) =>
        ({ id, label, genre, tempo, timeSignature, bars }))
      return { styles, version: packStamp(), notes: notes() }
    },
    async audio(id) {
      const style = find(id)
      const source = style.file ? sha(fs.readFileSync(path.join(native, style.file))) : ''
      const version = packStamp()
      const key = sha(JSON.stringify([renderer, style, source, version]))
      const file = path.join(cache, key + '-style.wav')
      if (!fs.existsSync(file)) {
        if (!inFlight.has(key)) inFlight.set(key, render(style, file).finally(() => inFlight.delete(key)))
        await inFlight.get(key)
      }
      return { file, version }
    },
    annotate(data) {
      const all = notes()
      if (data.remove) {
        const i = all.findIndex(n => n.id === data.remove)
        if (i < 0) throw new HttpError(404, 'Unknown note')
        all.splice(i, 1)
      } else {
        const { style, time, version, text } = data
        find(style)
        if (!Number.isFinite(time) || time < 0 || time > 3600 || typeof text !== 'string' ||
            text.length > 500 || !/^[a-f0-9]{12}$/.test(version)) throw new HttpError(400, 'Invalid note')
        all.push({ id: randomUUID(), style, time, version, text: text.trim(), date: new Date().toISOString() })
      }
      writeJson(notesFile, all)
      return all
    },
  }
}
