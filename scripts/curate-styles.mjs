#!/usr/bin/env node
/**
 * curate-styles.mjs — builds the curated jazz / blues / rock style set from the
 * original Yamaha-derived styles (read from git at SOURCE_REV, so it can be re-run).
 *
 * Decisions come from Mario's listening board (listening/audition/ratings.json,
 * 2026-12-02); the "why" of every recipe is in docs/style-curation.md.
 *
 *   node scripts/curate-styles.mjs          # writes public/styles-native/<cat>/<id>.json
 *   node scripts/curate-styles.mjs --dry    # print what would be written
 *
 * Generic cleanup on every curated style:
 *   - drum notes 20–24 removed (in the shipped kit they are "MC-505 Beep" / metronome samples)
 *   - melodic notes ≥ 96 removed (Yamaha MegaVoice guitar noise/FX keys — beeps on a GM synth)
 * Merges ("לחבר"): a NEW style built from the parts of 2–3 sources: four mains ordered from
 * light to full, each main keeps its own fill, cross-fills lead into the next main, every
 * main has an ending, source loudness is evened out, instrument roles are unified.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const NATIVE = path.join(ROOT, 'public', 'styles-native')
export const SOURCE_REV = 'e960a8c'   // last commit before curation — the untouched originals

const GM = { GRAND: 0, ELGRAND: 2, RHODES: 4, NYLON: 24, STEEL: 25, JAZZGTR: 26, CLEAN: 27, MUTED: 28, OVERDRIVE: 29,
  STRINGS: 48, SYNTHSTR: 50, CHOIR: 52, WARMPAD: 89 }

// ─── source loading ──────────────────────────────────────────────────────────
const srcIndex = JSON.parse(execFileSync('git', ['show', `${SOURCE_REV}:public/styles-native/index.json`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }))
function loadSrc(id) {
  const e = srcIndex.styles.find(s => s.id === id)
  if (!e) throw new Error(`no source style ${id}`)
  const txt = execFileSync('git', ['show', `${SOURCE_REV}:public/styles-native/${e.path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
  return JSON.parse(txt)
}
const clone = o => JSON.parse(JSON.stringify(o))
const isDrum = c => c.ctab.accType === 'RHYTHM' || c.ctab.accType === 'SUBRHYTHM'
const chans = part => Object.values(part.channels)

// ─── generic operations ──────────────────────────────────────────────────────
function cleanup(style) {
  let beeps = 0, noise = 0
  for (const part of Object.values(style.parts)) for (const c of chans(part)) {
    const before = c.notes.length
    if (isDrum(c)) { c.notes = c.notes.filter(n => n.pitch < 20 || n.pitch > 24); beeps += before - c.notes.length }
    else { c.notes = c.notes.filter(n => n.pitch < 96); noise += before - c.notes.length }
  }
  return { beeps, noise }
}

/** Move channels to another accType (→ another output instrument) or drop them (to = null). */
function route(style, rules) {
  for (const part of Object.values(style.parts)) {
    for (const [key, c] of Object.entries(part.channels)) {
      for (const [re, from, to] of rules) {
        if (from !== '*' && c.ctab.accType !== from) continue
        if (!re.test(c.ctab.name.trim())) continue
        if (to === null) delete part.channels[key]
        else c.ctab.accType = to
        break
      }
    }
  }
}

function forParts(style, parts, fn) {
  for (const [pn, part] of Object.entries(style.parts)) {
    if (parts !== '*' && !parts.some(p => p instanceof RegExp ? p.test(pn) : p === pn)) continue
    fn(part, pn)
  }
}
function scaleVel(style, parts, accTypes, factor, nameRe = /./) {
  forParts(style, parts, part => { for (const c of chans(part)) {
    if (!accTypes.includes(c.ctab.accType) || !nameRe.test(c.ctab.name)) continue
    for (const n of c.notes) n.velocity = Math.max(1, Math.min(127, Math.round(n.velocity * factor)))
  } })
}
function dropAcc(style, parts, accType, nameRe = /./) {
  forParts(style, parts, part => { for (const [k, c] of Object.entries(part.channels)) if (c.ctab.accType === accType && nameRe.test(c.ctab.name)) delete part.channels[k] })
}
const meanVel = (part, pred) => { let s = 0, n = 0; for (const c of chans(part)) if (pred(c)) for (const x of c.notes) { s += x.velocity; n++ } return n ? s / n : null }

/** Even out loudness: per accType, every part's mean velocity is pulled into ±tol of the mains' median. */
function balance(style, tol = 0.1) {
  const accs = new Set(); for (const p of Object.values(style.parts)) for (const c of chans(p)) accs.add(c.ctab.accType)
  for (const acc of accs) {
    const mains = ['Main_A', 'Main_B', 'Main_C', 'Main_D'].map(m => style.parts[m] && meanVel(style.parts[m], c => c.ctab.accType === acc)).filter(v => v != null).sort((a, b) => a - b)
    if (!mains.length) continue
    const med = mains[Math.floor(mains.length / 2)]
    for (const part of Object.values(style.parts)) {
      const m = meanVel(part, c => c.ctab.accType === acc); if (m == null) continue
      const target = Math.min(med * (1 + tol), Math.max(med * (1 - tol), m))
      if (Math.abs(target - m) < 0.5) continue
      for (const c of chans(part)) if (c.ctab.accType === acc) for (const n of c.notes) n.velocity = Math.max(1, Math.min(127, Math.round(n.velocity * target / m)))
    }
  }
}

/** Roll block chords into an arpeggio (lowest note first, `step` beats apart), keeping each chord's end. */
function arpeggiate(style, parts, accType, step = 0.25) {
  forParts(style, parts, part => { for (const c of chans(part)) {
    if (c.ctab.accType !== accType) continue
    const sorted = c.notes.slice().sort((a, b) => a.position - b.position || a.pitch - b.pitch)
    const groups = []
    for (const n of sorted) { const g = groups[groups.length - 1]; if (g && n.position - g[0].position < 0.06) g.push(n); else groups.push([n]) }
    for (const g of groups) {
      if (g.length < 2) continue
      g.sort((a, b) => a.pitch - b.pitch)
      g.forEach((n, i) => { const end = n.position + n.duration; n.position = g[0].position + i * step; n.duration = Math.max(0.1, end - n.position) })
    }
  } })
}

/** Turn a one-note muted-guitar chug into a boogie: root+5th on even beats, root+6th on odd beats. */
function boogie(style, parts, nameRe) {
  forParts(style, parts, part => { for (const c of chans(part)) {
    if (!nameRe.test(c.ctab.name)) continue
    const out = []
    for (const n of c.notes) {
      const root = Math.round(n.pitch / 12) * 12          // nearest C (the source chord is C)
      const upper = Math.floor(n.position) % 2 === 0 ? 7 : 9
      out.push({ ...n, pitch: root }, { ...n, pitch: root + upper, velocity: Math.round(n.velocity * 0.85) })
    }
    c.notes = out
    c.ctab.ctb2Main.ntt = 'MELODY'   // keep the 6th as a 6th instead of snapping it to a chord tone
  } })
}

/** Keep only root and fifth (source chord C) → power chords. */
function powerChords(style, parts, accType, nameRe = /./) {
  forParts(style, parts, part => { for (const c of chans(part)) {
    if (c.ctab.accType !== accType || !nameRe.test(c.ctab.name)) continue
    c.notes = c.notes.filter(n => [0, 7].includes(((n.pitch % 12) + 12) % 12))
  } })
}

/** Scale each source so its mains have the same mean (non-drum and drum) velocity as the group. */
function evenSources(sources) {
  const stat = s => {
    const ms = Object.entries(s.parts).filter(([k]) => /^Main_/.test(k)).map(([, p]) => p)
    const mel = ms.map(p => meanVel(p, c => !isDrum(c))).filter(v => v != null)
    const dr = ms.map(p => meanVel(p, isDrum)).filter(v => v != null)
    return { mel: mel.reduce((a, b) => a + b, 0) / mel.length, dr: dr.reduce((a, b) => a + b, 0) / dr.length }
  }
  const st = Object.fromEntries(Object.entries(sources).map(([k, s]) => [k, stat(s)]))
  const avg = key => Object.values(st).reduce((a, b) => a + b[key], 0) / Object.keys(st).length
  const tMel = avg('mel'), tDr = avg('dr')
  for (const [k, s] of Object.entries(sources)) for (const p of Object.values(s.parts)) for (const c of chans(p)) {
    const f = isDrum(c) ? tDr / st[k].dr : tMel / st[k].mel
    for (const n of c.notes) n.velocity = Math.max(1, Math.min(127, Math.round(n.velocity * f)))
  }
}

/**
 * Assemble a merged style. `mains` = { A: 'X:Main_B', ... } (source key : source part).
 * Fills: Fill_In_LL = the source main's own fill; Fill_In_<L><next> = the NEXT main's fill
 * (leads into its groove). Endings: every main ends with its source's matching ending.
 */
function assemble({ name, tempo, timeSignature = '4/4', sources, mains, intro, extraIntros = [] }) {
  const letters = ['A', 'B', 'C', 'D']
  const first = Object.values(sources)[0]
  const out = { name, tempo, timeSignature, ticksPerQuarter: first.ticksPerQuarter, sffType: first.sffType, division: first.division, parts: {} }
  const ref = r => { const [k, p] = r.split(':'); const s = sources[k]; if (!s.parts[p]) throw new Error(`${name}: ${r} missing`); return { k, p, part: s.parts[p], s } }
  const put = (name2, r) => { const { part } = ref(r); const c = clone(part); c.type = name2; out.parts[name2] = c }
  const letterOf = p => p.replace('Main_', '')
  const pick = (s, ...names) => names.find(n => s.parts[n]?.sizeInBeats > 0)
  for (const [i, L] of letters.entries()) {
    const { k, p, s } = ref(mains[L])
    const m = letterOf(p)
    put(`Main_${L}`, mains[L])
    put(`Fill_In_${L}${L}`, `${k}:${pick(s, `Fill_In_${m}${m}`, 'Fill_In_AA')}`)
    put(`Ending_${L}`, `${k}:${pick(s, `Ending_${m}`, 'Ending_A', 'Ending_B', 'Ending_C')}`)
    const N = letters[(i + 1) % 4]
    const nx = ref(mains[N]); const nm = letterOf(nx.p)
    put(`Fill_In_${L}${N}`, `${nx.k}:${pick(nx.s, `Fill_In_${nm}${nm}`, 'Fill_In_AA')}`)
  }
  put('Intro_A', intro)
  extraIntros.forEach((r, i) => put(`Intro_${'BC'[i]}`, r))
  return out
}

// ─── recipes ─────────────────────────────────────────────────────────────────
// Instrument roles per output channel: CHORD1 → "piano" (ch 0), CHORD2 → "guitar" (ch 2),
// PAD → "pad" (ch 3), PHRASE1/2 → "melody" (ch 4). Horn lines use Synth Strings until brass is
// added to the SoundFont packs (no brass/sax/organ preset is shipped yet).
const KEYS = /^(pno|pf|piano|e\.? ?p|ep|e-pia|clavi|elecpno|ballad ?dx)/i
const GTR = /(gt|gtr|guit|tele|strat|solid|steel|histr|nylon|mute|dist|overdr|clean|cln|strum|cg27|mgt)/i

export const RECIPES = [
  // ── Jazz ──
  {
    id: 'jazz_swing', noteHe: "איחוד של Jazz Vocal ו-Big Band: ‏A ו-C מהווקאלי, B ו-D מהביג בנד. מילויים חוצים בין החלקים.", cat: 'jazz', label: 'Jazz Swing', bpm: 184, human: 'jazz',
    note: 'Jazz Vocal + Big Band Fast merged: vocal-group mains A/C, big-band mains B/D.',
    build() {
      const V = loadSrc('jazz_swing'), B = loadSrc('jazz_bigband')
        route(V, [[/./, 'CHORD2', 'PAD'], [/./, 'PHRASE1', 'PAD'], [/./, 'PHRASE2', 'CHORD2']])   // vocal voicings → strings, piano → piano
      route(B, [[/./, 'PAD', 'PHRASE1']])                                                     // sax pads → horns
      // CHORD1 is the comping guitar in both, CHORD2 the piano → swap so they land on their own instruments
      for (const s of [V, B]) route(s, [[/./, 'CHORD1', 'TMP'], [/./, 'CHORD2', 'CHORD1']]), route(s, [[/./, 'TMP', 'CHORD2']])
      evenSources({ V, B })
      const st = assemble({ name: 'Jazz Swing (curated)', tempo: 184, sources: { V, B },
        mains: { A: 'V:Main_A', B: 'B:Main_A', C: 'V:Main_D', D: 'B:Main_C' }, intro: 'V:Intro_A', extraIntros: ['B:Intro_B', 'V:Intro_C'] })
        st.instruments = { piano: GM.GRAND, guitar: GM.JAZZGTR, pad: GM.STRINGS, melody: GM.SYNTHSTR }
      return st
    },
  },
  {
    id: 'jazz_cool', noteHe: "הוסרו הצפצופים ב-D (תווי תופים 20/23 = סאמפל \"MC-505 Beep\"), אוזנה הדינמיקה בין החלקים, הוסרה שכבת DX שהכפילה את הפסנתר החשמלי.", cat: 'jazz', label: 'LA Cool Swing', bpm: 126, human: 'jazz',
    note: 'Beeps in Main D removed (kit notes 20/23 = "MC-505 Beep"); dynamics evened; DX layer that doubled the e-piano removed.',
    build() {
      const s = loadSrc('jazz_cool')
      dropAcc(s, '*', 'PHRASE2', /ballad ?dx/i)
      balance(s, 0.08)
      s.instruments = { piano: GM.RHODES, guitar: GM.JAZZGTR, pad: GM.STRINGS, melody: GM.SYNTHSTR }
      return s
    },
  },
  {
    id: 'jazz_waltz', noteHe: "טמפו 194 → 86. הכינורות רק ב-B וב-D, חלשים יותר, ונמשכים ברצף על כל האקורדים (תיקון במנוע).", cat: 'jazz', label: 'Jazz Waltz', bpm: 86, human: 'jazz',
    note: 'Default tempo 194 → 86. Strings only in Main B and D (and their fills), softer; they now hold across chord changes (engine fix).',
    build() {
      const s = loadSrc('jazz_waltz')
      dropAcc(s, ['Main_A', 'Main_C', 'Fill_In_AA', 'Fill_In_CC', /^Intro/], 'PAD')
      scaleVel(s, '*', ['PAD'], 0.75)
      s.tempo = 86
      // CHORD1 holds the guitar voicings, CHORD2 the piano
      s.instruments = { piano: GM.JAZZGTR, guitar: GM.GRAND, pad: GM.STRINGS }
      return s
    },
  },
  { id: 'jazz_bebop', noteHe: "ניקוי בלבד; שתי ידי הפסנתר על פסנתר, הכלי נשיפה על ערוץ המלודיה.", cat: 'jazz', label: 'Bebop', bpm: 240, human: 'jazz', note: 'Cleanup only; both piano hands on piano, horns on the melody channel.',
    build() { const s = loadSrc('jazz_bebop'); s.instruments = { piano: GM.GRAND, guitar: GM.GRAND, pad: GM.SYNTHSTR, melody: GM.SYNTHSTR }; return s } },
  { id: 'jazz_gypsy', noteHe: "ניקוי בלבד; גם ערוץ CHORD1 מנוגן עכשיו כגיטרה (לא פסנתר).", cat: 'jazz', label: 'Gypsy Swing', bpm: 232, human: 'jazz', note: 'Cleanup only; CHORD1 is a guitar too.',
    build() { const s = loadSrc('jazz_gypsy'); s.instruments = { piano: GM.JAZZGTR, guitar: GM.NYLON }; return s } },
  { id: 'jazz_gospel', noteHe: "ניקוי בלבד; גיטרה ופסנתר על הכלים הנכונים, מקהלה על ערוץ המלודיה.", cat: 'jazz', label: 'Gospel Swing', bpm: 110, human: 'jazz', note: 'Cleanup only; guitar/piano channels on matching instruments, choir on the melody channel.',
    build() { const s = loadSrc('jazz_gospel'); s.instruments = { piano: GM.CLEAN, guitar: GM.GRAND, pad: GM.WARMPAD, melody: GM.CHOIR }; return s } },

  // ── Blues ──
  {
    id: 'blues_kool', noteHe: "איחוד של Kool Shuffle ו-Soul Shuffle. התו האחד שחזר ב-A הפך לריף בוגי (שורש+קווינטה / שורש+סקסטה) על גיטרה מושתקת.", cat: 'blues', label: 'Soul Shuffle', bpm: 94, human: 'blues',
    note: 'Kool Shuffle + Soul Shuffle merged. The one-note muted-guitar chug in Kool A became a root-5th / root-6th boogie.',
    build() {
      const K = loadSrc('blues_kool'), S = loadSrc('blues_soul')
      route(K, [[/./, 'CHORD1', 'TMP'], [/./, 'CHORD2', 'CHORD1'], [/mute/i, 'PHRASE1', 'CHORD2']]); route(K, [[/./, 'TMP', 'CHORD2']])
      route(S, [[/./, 'PAD', 'CHORD1']])                     // Soul's "pad" is an e-piano
      cleanup(K); boogie(K, ['Main_A', 'Fill_In_AA'], /mute/i)
      evenSources({ K, S })
      const st = assemble({ name: 'Soul Shuffle (curated)', tempo: 94, sources: { K, S },
        mains: { A: 'K:Main_A', B: 'S:Main_A', C: 'K:Main_C', D: 'S:Main_C' }, intro: 'K:Intro_A', extraIntros: ['S:Intro_B', 'K:Intro_C'] })
      st.instruments = { piano: GM.RHODES, guitar: GM.MUTED, pad: GM.STRINGS, melody: GM.SYNTHSTR }
      return st
    },
  },
  {
    id: 'blues_slow', noteHe: "איחוד של Slow Blues, Mr Mac's Blues ו-16 Beat Ferna. פאד רק ב-C וב-D, חלש יותר, ונמשך בין האקורדים.", cat: 'blues', label: 'Slow Blues', bpm: 60, human: 'blues',
    note: "Slow Blues + Mr Mac's Blues + 16 Beat Ferna merged. Pad only in Main C and D, softer, held across chords.",
    build() {
      const L = loadSrc('blues_slow'), M = loadSrc('blues_shuffle'), F = loadSrc('blues_16beat')
      for (const s of [L, M]) { route(s, [[/./, 'CHORD1', 'TMP'], [/./, 'CHORD2', 'CHORD1'], [KEYS, 'PHRASE2', 'CHORD1'], [KEYS, 'PAD', 'CHORD1']]); route(s, [[/./, 'TMP', 'CHORD2']]) }
      route(F, [[KEYS, 'PHRASE1', 'CHORD1']])
      evenSources({ L, M, F })
      const st = assemble({ name: 'Slow Blues (curated)', tempo: 60, sources: { L, M, F },
        mains: { A: 'M:Main_A', B: 'L:Main_B', C: 'F:Main_C', D: 'M:Main_D' }, intro: 'L:Intro_A', extraIntros: ['M:Intro_B', 'F:Intro_C'] })
      dropAcc(st, ['Main_A', 'Main_B', 'Fill_In_AA', 'Fill_In_BB', 'Fill_In_AB', 'Fill_In_DA', /^Intro/], 'PAD')
      scaleVel(st, '*', ['PAD'], 0.6)
      st.instruments = { piano: GM.GRAND, guitar: GM.CLEAN, pad: GM.WARMPAD, melody: GM.CLEAN }
      return st
    },
  },
  { id: 'blues_funk', noteHe: "ניקוי בלבד (הוסרו 690 תווי רעש של גיטרה); גיטרה מושתקת, כלי נשיפה על ערוץ המלודיה.", cat: 'blues', label: 'Jazz Funk', bpm: 120, human: 'blues', note: 'Cleanup only (690 MegaVoice noise notes removed); guitar on muted guitar, horns on the melody channel.',
    build() { const s = loadSrc('blues_funk'); s.instruments = { piano: GM.MUTED, guitar: GM.RHODES, pad: GM.SYNTHSTR, melody: GM.SYNTHSTR }; return s } },
  { id: 'blues_rock60s', noteHe: "ניקוי בלבד; כל ערוץ על הכלי שהוא באמת.", cat: 'blues', label: "60's Rock & Roll", bpm: 132, human: 'blues', note: 'Cleanup only; channels on matching instruments.',
    build() { const s = loadSrc('blues_rock60s'); s.instruments = { piano: GM.CLEAN, guitar: GM.GRAND, pad: GM.WARMPAD, melody: GM.OVERDRIVE }; return s } },

  // ── Rock & Pop ──
  { id: 'rock_standard', noteHe: "טמפו 110 → 135. הוסרו 984 תווי רעש של גיטרה (צפצופים גבוהים). גיטרות אקוסטיות על סטיל, סולואים על אוברדרייב.", cat: 'rock', label: 'Standard Rock', bpm: 135, human: 'rock', note: 'Default tempo 110 → 135. 984 MegaVoice noise notes removed. Acoustic guitars on steel, licks on overdrive.',
    build() { const s = loadSrc('rock_standard'); route(s, [[/./, 'PHRASE2', 'PAD']]); s.tempo = 135
      s.instruments = { piano: GM.STEEL, guitar: GM.STEEL, pad: GM.STRINGS, melody: GM.OVERDRIVE }; return s } },
  { id: 'rock_pop', noteHe: "ניקוי בלבד; כל ערוץ על הכלי שהוא באמת.", cat: 'rock', label: 'Pop Rock', bpm: 94, human: 'rock', note: 'Cleanup only; channels on matching instruments.',
    build() { const s = loadSrc('rock_pop'); s.instruments = { piano: GM.GRAND, guitar: GM.MUTED, pad: GM.CLEAN, melody: GM.OVERDRIVE }; return s } },
  {
    id: 'rock_power', noteHe: "הריף נוגן על פסנתר חשמלי + אוברדרייב. עכשיו: גיטרה נקייה + אוברדרייב באקורדי פאוור (שורש+קווינטה), אוברדרייב חלש יותר, אפקט הסלייד הוסר.", cat: 'rock', label: 'Power Rock', bpm: 112, human: 'rock',
    note: 'The riff was doubled on electric piano + overdrive. Now clean guitar + overdrive playing power chords (root/5th), overdrive softer; slide FX removed.',
    build() {
      const s = loadSrc('rock_power')
      powerChords(s, '*', 'CHORD2')
      scaleVel(s, '*', ['CHORD2'], 0.8)
      dropAcc(s, '*', 'PHRASE2', /slide/i)
      s.instruments = { piano: GM.CLEAN, guitar: GM.OVERDRIVE, pad: GM.WARMPAD, melody: GM.OVERDRIVE }
      return s
    },
  },
  {
    id: 'rock_brit', noteHe: "איחוד של Brit Rock Pop ו-Funk Pop Rock. מילויים חוצים בין החלקים.", cat: 'rock', label: 'Brit Pop Rock', bpm: 104, human: 'rock',
    note: 'Brit Rock Pop + Funk Pop Rock merged.',
    build() {
      const B = loadSrc('rock_brit'), F = loadSrc('rock_funkpop')
      route(B, [[/./, 'PHRASE1', 'PAD']])   // organ → pad
      evenSources({ B, F })
      const st = assemble({ name: 'Brit Pop Rock (curated)', tempo: 104, sources: { B, F },
        mains: { A: 'B:Main_A', B: 'F:Main_A', C: 'B:Main_D', D: 'F:Main_C' }, intro: 'B:Intro_A', extraIntros: ['F:Intro_B', 'B:Intro_C'] })
      st.instruments = { piano: GM.CLEAN, guitar: GM.GRAND, pad: GM.STRINGS, melody: GM.CLEAN }
      return st
    },
  },
  {
    id: 'rock_16beat2', noteHe: "הפסנתר ב-A מתפרק לארפג׳. הרעש הצורם היה צליל האוברדרייב על גיטרה של בלדה → גיטרה נקייה; קו הגיטרה המושתקת כבר לא מנוגן על פסנתר.", cat: 'rock', label: '16 Beat Ballad', bpm: 72, human: 'rock',
    note: 'Main A e-piano rolled into an arpeggio. The harsh background was the overdrive patch on a ballad guitar → clean guitar; muted-guitar line on muted guitar instead of piano.',
    build() {
      const s = loadSrc('rock_16beat2')
      arpeggiate(s, ['Main_A', 'Fill_In_AA'], 'CHORD1', 0.25)
      dropAcc(s, '*', 'PHRASE2', /harm/i)
      s.instruments = { piano: GM.RHODES, guitar: GM.CLEAN, pad: GM.STRINGS, melody: GM.MUTED }
      return s
    },
  },
  {
    id: 'pop_chart', noteHe: "הפסנתר ב-C הוחלש (×0.65). קו גיטרת הסטיל על סטיל, קו החליל הוסר (אין צליל חליל).", cat: 'rock', label: 'Chart Pop', bpm: 92, human: 'rock',
    note: 'Main C e-piano was too loud (×0.65). Steel-guitar line on steel guitar; flute line removed (no flute sound).',
    build() {
      const s = loadSrc('pop_chart')
      scaleVel(s, ['Main_C', 'Fill_In_CC'], ['CHORD1'], 0.65)
      dropAcc(s, '*', 'PHRASE2', /flute/i)
      s.instruments = { piano: GM.RHODES, guitar: GM.CLEAN, pad: GM.STRINGS, melody: GM.STEEL }
      return s
    },
  },
  {
    id: 'pop_uk', noteHe: "איחוד של UK Pop, 80's Dance ו-Hip Hop Pop.", cat: 'rock', label: 'UK Pop', bpm: 116, human: 'rock',
    note: "UK Pop + 80's Dance + Hip Hop Pop merged.",
    build() {
      const U = loadSrc('pop_uk'), E = loadSrc('pop_80s'), H = loadSrc('pop_hiphop')
      route(U, [[/./, 'CHORD1', 'TMP'], [/./, 'CHORD2', 'CHORD1'], [GTR, 'PHRASE2', 'CHORD2']]); route(U, [[/./, 'TMP', 'CHORD2']])
      route(E, [[GTR, 'PHRASE1', 'CHORD2']])
      route(H, [[/./, 'CHORD2', 'CHORD1']])   // clavi → keys
      evenSources({ U, E, H })
      const st = assemble({ name: 'UK Pop (curated)', tempo: 116, sources: { U, E, H },
        mains: { A: 'E:Main_A', B: 'U:Main_A', C: 'H:Main_C', D: 'U:Main_C' }, intro: 'U:Intro_A', extraIntros: ['E:Intro_B', 'H:Intro_C'] })
      st.instruments = { piano: GM.GRAND, guitar: GM.CLEAN, pad: GM.STRINGS, melody: GM.SYNTHSTR }
      return st
    },
  },
]

/** Styles removed (dropped on the board, or folded into a merge) → where saved state / lessons go. */
export const REMOVED_STYLES = {
  jazz_club: 'jazz_cool', jazz_ballad: 'rock_16beat2', jazz_bigband: 'jazz_swing',
  blues_gospel: 'jazz_gospel', blues_simple: 'blues_kool', blues_koolfunk: 'blues_funk',
  blues_soul: 'blues_kool', blues_shuffle: 'blues_slow', blues_16beat: 'blues_slow',
  rock_funkpop: 'rock_brit', pop_retro: 'pop_uk', pop_80s: 'pop_uk', pop_hiphop: 'pop_uk',
}

// ─── main ────────────────────────────────────────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dry = process.argv.includes('--dry')
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
  for (const r of RECIPES) {
    if (only && !only.includes(r.id)) continue
    const st = r.build()
    const { beeps, noise } = cleanup(st)
    st.tempo = r.bpm
    st.curated = { source: SOURCE_REV, note: r.note, script: 'scripts/curate-styles.mjs' }
    const file = path.join(NATIVE, r.cat, `${r.id}.json`)
    const mains = ['A', 'B', 'C', 'D'].map(L => `${L}${st.parts[`Main_${L}`]?.sizeInBeats ?? '-'}`).join(' ')
    console.log(`${r.id.padEnd(14)} ${String(st.tempo).padStart(3)} BPM  parts ${Object.keys(st.parts).length}  mains[${mains}]  removed ${beeps} beep + ${noise} noise notes`)
    if (!dry) fs.writeFileSync(file, JSON.stringify(st, null, 2) + '\n')
  }
}
