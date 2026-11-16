#!/usr/bin/env node
/**
 * gen-metrics.mjs — per-section numbers for a rendered performance, so the
 * arrangement can be judged without listening.
 *
 *   node scripts/render-style.mjs gen_funk --progression docs/generative-styles/songs/funk_song.json --json --out tmp/funk
 *   node scripts/gen-metrics.mjs tmp/funk.events.json [more.events.json …] [--md] [--bars]
 *
 * Per section: bars, transform, energy; notes per bar for every part; kick /
 * snare / hat / ride / crash / tom hits per bar; where the loud snares sit
 * (backbeat check: "2 4" normal, "3" half-time); mean velocity per part; bass
 * and keys register (mean/min/max MIDI); share of off-beat attacks in bass +
 * comping; fills (bar numbers and length in beats).
 *   --md    markdown tables (for the log)
 *   --bars  one line per bar instead of per section
 */

import fs from 'node:fs'

const CH = { keys: 0, bass: 1, guitar: 2, pad: 3, drums: 9 }
const DRUM = {
  kick: [36, 35], snare: [38, 40, 37], hat: [42, 44, 46], ride: [51, 53, 59],
  crash: [49, 57, 55, 52], tom: [41, 43, 45, 47, 48, 50],
}
const r1 = x => (Number.isFinite(x) ? Math.round(x * 10) / 10 : 0)
const r0 = x => (Number.isFinite(x) ? Math.round(x) : 0)
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN)

export function analyse(perf) {
  const bpb = perf.beatsPerBar
  const bars = perf.bars
  const barDur = i => (i + 1 < bars.length ? bars[i + 1].time - bars[i].time : bars[i].time - bars[i - 1].time)
  const locate = sec => {
    let lo = 0, hi = bars.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid].time <= sec + 1e-6) lo = mid; else hi = mid - 1 }
    const beat = ((sec - bars[lo].time) / barDur(lo)) * bpb
    // a note humanised a hair before the bar line belongs to the next bar
    if (beat > bpb - 0.04 && lo + 1 < bars.length) return { bar: lo + 1, beat: 0 }
    return { bar: lo, beat: Math.max(0, beat) }
  }
  const perBar = bars.map(b => ({ bar: b.bar, phase: b.phase, ev: [] }))
  for (const e of perf.events) {
    const { bar, beat } = locate(e.on)
    perBar[bar].ev.push({ ...e, beat, durBeats: ((e.off - e.on) / barDur(bar)) * bpb })
  }

  const stats = (evs, nBars) => {
    const by = ch => evs.filter(e => e.ch === ch)
    const drums = by(CH.drums)
    const d = name => drums.filter(e => DRUM[name].includes(e.pitch))
    const out = { bars: nBars }
    for (const part of Object.keys(CH)) {
      const list = by(CH[part])
      out[part] = { perBar: r1(list.length / nBars), vel: r0(mean(list.map(e => e.vel))) }
    }
    for (const name of Object.keys(DRUM)) out[name] = r1(d(name).length / nBars)
    // attacks (a chord counts once)
    const attacks = part => {
      const list = by(CH[part]).sort((a, b) => a.on - b.on)
      const out2 = []
      for (const e of list) if (!out2.length || e.on - out2[out2.length - 1].on > 0.03) out2.push(e)
      return out2
    }
    for (const part of ['keys', 'guitar']) out[part].attacks = r1(attacks(part).length / nBars)
    // where the loud snares sit
    const loud = d('snare').filter(e => e.vel >= 70 && !e.fill && e.role !== 'build')
    const hist = new Array(bpb).fill(0)
    for (const e of loud) if (Math.abs(e.beat - Math.round(e.beat)) < 0.12) hist[Math.round(e.beat) % bpb]++
    const top = Math.max(1, ...hist)
    out.backbeat = hist.map((n, i) => (n >= top * 0.5 && n >= nBars * 0.2 ? i + 1 : null)).filter(Boolean).join(' ') || '-'
    for (const part of ['bass', 'keys', 'guitar']) {
      const p = by(CH[part]).map(e => e.pitch)
      out[part].reg = p.length ? `${r0(mean(p))} (${Math.min(...p)}–${Math.max(...p)})` : '-'
    }
    out.bass.meanDur = r1(mean(by(CH.bass).map(e => e.durBeats)))
    const att = [...attacks('bass'), ...attacks('keys'), ...attacks('guitar')]
    out.sync = att.length ? r0((att.filter(e => Math.abs(e.beat - Math.round(e.beat)) > 0.12).length / att.length) * 100) : 0
    out.velAll = r0(mean(evs.map(e => e.vel)))
    return out
  }

  const fillsIn = (from, to) => {
    const out = []
    for (let i = from; i < to; i++) {
      const f = perBar[i].ev.filter(e => e.fill)
      const b = perBar[i].ev.filter(e => e.role === 'build')
      if (f.length) out.push(`${bars[i].bar}:${r1(bpb - Math.min(...f.map(e => e.beat)))}b`)
      else if (b.length && i === to - 1) out.push(`${bars[i].bar}:roll`)
    }
    return out
  }

  const secs = (perf.sections ?? []).map((s, i, all) => {
    const from = bars.findIndex(b => b.bar === s.bar)
    let to = i + 1 < all.length ? bars.findIndex(b => b.bar === all[i + 1].bar) : bars.length
    const endAt = bars.findIndex((b, k) => k >= from && (b.phase === 'ending' || b.ending))
    if (i + 1 === all.length && endAt > from) to = endAt
    return { ...s, from, to }
  })
  const rows = secs.map(s => ({
    label: s.label, type: s.type, transform: s.transform, energy: s.energy, bar: s.bar, pass: s.pass,
    ...stats(perBar.slice(s.from, s.to).flatMap(b => b.ev), s.to - s.from),
    fills: fillsIn(s.from, s.to),
  }))
  const last = secs[secs.length - 1]
  if (last && last.to < bars.length) {
    rows.push({ label: 'Ending', type: 'ending', transform: '-', energy: NaN, bar: bars[last.to].bar,
      ...stats(perBar.slice(last.to).flatMap(b => b.ev), bars.length - last.to), fills: [] })
  }
  return { rows, perBar, bpb, stats }
}

const HEAD = ['bar', 'section', 'tr', 'E', 'n', 'dr/b', 'K', 'S', 'hat', 'ride', 'cr', 'tom', 'bb', 'bs/b', 'bsDur', 'ky att', 'gt att', 'pad/b', 'vDr', 'vBs', 'vKy', 'vGt', 'bass reg', 'keys reg', 'sync%', 'fills']
const cells = r => [
  r.bar, r.label.length > 34 ? r.label.slice(0, 33) + '…' : r.label, r.transform === 'none' ? '' : r.transform,
  Number.isFinite(r.energy) ? r.energy.toFixed(2) : '', r.bars,
  r.drums.perBar, r.kick, r.snare, r.hat, r.ride, r.crash, r.tom, r.backbeat,
  r.bass.perBar, r.bass.meanDur, r.keys.attacks, r.guitar.attacks, r.pad.perBar,
  r.drums.vel, r.bass.vel, r.keys.vel, r.guitar.vel, r.bass.reg, r.keys.reg, r.sync, r.fills.join(' '),
]

export function formatTable(rows, md = false) {
  const data = [HEAD, ...rows.map(r => cells(r).map(String))]
  if (md) return [`| ${HEAD.join(' | ')} |`, `|${HEAD.map(() => '---').join('|')}|`, ...data.slice(1).map(r => `| ${r.join(' | ')} |`)].join('\n')
  const w = HEAD.map((_, i) => Math.max(...data.map(r => r[i].length)))
  return data.map(r => r.map((c, i) => c.padEnd(w[i])).join('  ')).join('\n')
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/gen-metrics.mjs')) {
  const args = process.argv.slice(2)
  const files = args.filter(a => !a.startsWith('--'))
  if (!files.length) { console.log('usage: node scripts/gen-metrics.mjs <render.events.json> … [--md] [--bars]'); process.exit(1) }
  for (const f of files) {
    const perf = JSON.parse(fs.readFileSync(f, 'utf8'))
    const a = analyse(perf)
    console.log(`\n### ${f.replace(/\\/g, '/').split('/').pop()} — ${perf.bars.length} bars, tempo ${perf.tempo}\n`)
    if (args.includes('--bars')) {
      for (const b of a.perBar) {
        const s = a.stats(b.ev, 1)
        console.log(`bar ${String(b.bar).padStart(3)} ${b.phase.padEnd(6)} K${s.kick} S${s.snare} h${s.hat} rd${s.ride} cr${s.crash} tom${s.tom} bb[${s.backbeat}] bass ${s.bass.perBar} keys ${s.keys.attacks} gtr ${s.guitar.attacks} pad ${s.pad.perBar} vel ${s.velAll}`)
      }
    } else console.log(formatTable(a.rows, args.includes('--md')))
  }
}
