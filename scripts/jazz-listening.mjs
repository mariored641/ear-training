// node scripts/jazz-listening.mjs <output directory>    (requires FFmpeg)
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { renderToFiles } from './render-style.mjs'

const dir = path.resolve(process.argv[2] ?? 'listening/jazz')
const work = path.join(dir, 'renders')
fs.mkdirSync(work, { recursive: true })
const bands = BAND_STYLES.filter(s => s.family === 'jazz')
const common = ['Cmaj7', 'Am7', 'Dm7', 'G7']
const ff = args => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { cwd: work })
const mp3 = ['-c:a', 'libmp3lame', '-q:a', '2']
const times = {}

for (const mode of ['Sessions', 'Same-Chords', 'Play']) {
  const play = mode === 'Play'
  const comparison = mode === 'Same-Chords'
  let time = 0
  const inputs = []
  for (const [index, style] of bands.entries()) {
    const name = String(index + 1).padStart(2, '0') + '-' + style.id
    const base = name + '-' + mode
    const tempo = comparison ? 112 : style.tempo
    const beats = parseInt(style.timeSignature)
    const passes = play ? Math.round((180 * tempo / (60 * beats) - 2) / style.chart.length) : 2
    const { files, perf } = await renderToFiles({
      style, tempo, seed: 113, passes, countIn: play, wav: true,
      progression: comparison ? { chords: common.map(symbol => ({ symbol, beats })) } : undefined, out: path.join(work, base),
    })
    const seconds = Math.ceil(perf.duration + 2.5)
    const output = play ? path.join(dir, name + '.mp3') : base + '-level.wav'
    // Measure once, then use a single constant gain so the band's dynamics survive.
    const stats = spawnSync('ffmpeg', ['-i', files.wav, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'],
      { stdio: ['ignore', 'ignore', 'pipe'] })
    const info = JSON.parse(stats.stderr.toString().match(/\{[^{}]*"input_i"[^{}]*\}/)[0])
    const gain = Math.min(-20 - Number(info.input_i), -1.5 - Number(info.input_tp))
    ff(['-i', files.wav, '-af', 'volume=' + gain + 'dB,apad=whole_dur=' + seconds,
      '-t', String(seconds), ...(play ? mp3 : []), output])
    if (!play) inputs.push("file '" + output + "'")
    const row = times[style.id] ??= { label: style.label, bpm: style.tempo }
    row[mode] = play ? seconds : time
    time += seconds
    console.log(mode, style.id, row[mode], 'seconds')
  }
  if (play) continue
  fs.writeFileSync(path.join(work, mode + '.txt'), inputs.join('\n'))
  ff(['-f', 'concat', '-safe', '1', '-i', mode + '.txt', ...mp3, path.join(dir, 'Jazz-' + mode + '.mp3')])
}
fs.writeFileSync(path.join(dir, 'times.json'), JSON.stringify(times, null, 2) + '\n')
console.table(times)
