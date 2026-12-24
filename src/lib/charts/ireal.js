/**
 * iReal Pro charts → songs the player can load. Reads irealb:// and irealbook:// links, alone or inside the HTML file
 * iReal Pro exports, with one song or a whole playlist. Everything happens on the student's device.
 *
 * A chart is a grid: one chord, one blank or one slash is one cell, and the cells of a bar share its beats. That is
 * where the place of a chord inside its bar comes from. The song becomes the chorus one solos over, because the player
 * loops it: repeats and endings are written out, and an introduction, a verse and a coda that only ends the piece stay out.
 */
import { chordsFromBars, keyFromText } from './chordText.js'

const MUSIC = '1r34LbKcu7'

function unscramble(text) {
  let out = ''
  let s = text
  while (s.length > 50) {
    const part = s.slice(0, 50)
    s = s.slice(50)
    if (s.length < 2) { out += part; continue }
    const a = [...part]
    const swap = i => { a[i] = part[49 - i]; a[49 - i] = part[i] }
    for (let i = 0; i < 5; i++) swap(i)
    for (let i = 10; i < 24; i++) swap(i)
    out += a.join('')
  }
  return (out + s).replace(/Kcl/g, '| x').replace(/LZ/g, ' |').replace(/XyQ/g, '   ')
}

const TOKENS = [
  ['text', /^<([^>]*)>/], ['section', /^\*([A-Za-z])/], ['meter', /^T(\d\d)/], ['ending', /^N(\d)/],
  ['alternate', /^\(([^)]*)\)/],
  ['chord', /^([A-GW](?:[b#](?!\d))?(?:\*[^*]*\*|(?:maj|min|dim|aug|sus|alt|add|lyd|[-+^ohmb#\d])*)(?:\/[A-G][b#]?)?)/],
  ['bar', /^[|[\]{}Z]/], ['blank', /^ /], ['slash', /^p/], ['none', /^n/], ['same', /^x/], ['same2', /^r/],
  ['segno', /^S/], ['coda', /^Q/], ['skip', /^[\s\S]/],                                          // , Y U f l s: spacing, fermata, size
]

function* tokens(music) {
  let s = music
  while (s) {
    for (const [type, re] of TOKENS) {
      const m = s.match(re)
      if (!m) continue
      yield { type, value: m[1] ?? m[0] }
      s = s.slice(m[0].length)
      break
    }
  }
}

const METERS = { 44: '4/4', 34: '3/4', 24: '2/4', 54: '5/4', 64: '6/4', 74: '7/4', 22: '2/2', 32: '3/2', 58: '5/8', 68: '6/8', 78: '7/8', 98: '9/8', 12: '12/8' }

/** The chart as it is written: bars of cells, with the marks that say in which order they are played. */
function readBars(music) {
  const bars = []
  let bar = null, meter = '4/4', marks = {}, lastRoot = null
  const open = () => { bar = { cells: [], meter, ...marks }; marks = {} }
  const close = mark => {
    if (bar && bar.cells.some(c => c !== null)) { bars.push(Object.assign(bar, mark)); bar = null; return }
    // Blank space between two bar lines is a bar in which the chord goes on. After a final line it is only layout.
    // The bar after a 'repeat two bars' belongs to it.
    if (bar?.cells.length >= 2 && bars.length && !bars.at(-1).last && !bars.at(-1).repeatTo && !bars.at(-1).cells.includes('r')) { bars.push(Object.assign(bar, { goesOn: true }, mark)); bar = null; return }
    if (bar) { const { cells: _, meter: __, ...left } = bar; marks = { ...left, ...marks } }
    if (mark && bars.length) Object.assign(bars.at(-1), mark)
    bar = null
  }
  const put = cell => { if (!bar) open(); bar.cells.push(cell) }
  const note = (key, value) => { if (bar && bar.cells.some(c => c !== null)) bar[key] = value; else marks[key] = value }
  for (const { type, value } of tokens(music)) {
    if (type === 'bar') {
      if (value === '{') { close(); marks.repeatFrom = true }
      else if (value === '}') close({ repeatTo: true })
      else if (value === 'Z') close({ last: true, final: true })
      else if (value === ']') close({ last: true })
      else close()
    }
    else if (type === 'meter') { meter = METERS[value] ?? meter; if (bar && !bar.cells.some(c => c !== null)) bar.meter = meter }
    else if (type === 'section') { close(); marks.section = value }
    else if (type === 'ending') { close(); marks.ending = Number(value) }
    else if (type === 'segno') marks.segno = true
    else if (type === 'coda') { if (bar && bar.cells.some(c => c !== null)) bar.codaAfter = true; else marks.codaBefore = true }
    else if (type === 'text') {
      const text = value.replace(/^\*\d\d/, '').trim()
      if (/d\.?\s*[cs]\.?\s*al/i.test(text)) note('jump', text)
      else if (/^fine$/i.test(text)) note('fine', true)
      else if (/^(\d+)\s*x$/i.test(text)) note('times', Number(text.match(/\d+/)[0]))
    }
    else if (type === 'chord') {
      // W is the chord before it over another bass.
      const text = value.startsWith('W') ? (lastRoot ?? '') + value.slice(1) : value
      if (!value.startsWith('W')) lastRoot = value.split('/')[0]
      put(text)
    }
    else if (type === 'none') put('n')
    else if (type === 'slash') put(null)
    else if (type === 'same') put('x')
    else if (type === 'same2') put('r')
    else if (type === 'blank') put(null)
  }
  close()
  return bars
}

/** Order of the bars in one chorus: indices into the written bars. */
function chorus(bars) {
  const order = []
  let jumped = null            // { stop: 'fine' | 'coda' | ending number }
  let from = 0, pass = 1, i = 0
  const segno = Math.max(0, bars.findIndex(b => b.segno))
  // A coda sign in front of a bar is where the coda begins; the first sign, after a bar, is where one leaves for it.
  const codaStart = bars.findIndex((b, k) => b.codaBefore && bars.slice(0, k).some(x => x.codaAfter || x.codaBefore))
  const leave = bars.findIndex(b => b.codaAfter || b.codaBefore)
  const hasJump = bars.some(b => b.jump)
  let guard = bars.length * 12
  while (i < bars.length && guard-- > 0) {
    const b = bars[i]
    // The coda without a D.C. is played once, when the piece ends: the loop does not go there.
    if (i === codaStart && !jumped && !hasJump) break
    if (b.repeatFrom && from !== i) { from = i; pass = 1 }
    if (b.ending && b.ending !== pass && !jumped) {
      // Not this time: on to the ending of this pass.
      let k = i + 1
      while (k < bars.length && bars[k].ending !== pass && !bars[k].repeatFrom && !bars[k].section) k++
      if (bars[k]?.ending === pass) { i = k; continue }
    }
    if (b.ending && jumped) {
      const want = jumped.ending ?? Math.max(...bars.filter(x => x.ending).map(x => x.ending))
      if (b.ending !== want) { const k = bars.findIndex((x, n) => n > i && x.ending === want); if (k > 0) { i = k; continue } }
    }
    order.push(i)
    if (jumped?.fine && b.fine) break
    if (jumped?.coda && codaStart > 0 && ((bars[leave].codaAfter && i === leave) || (bars[leave].codaBefore && i === leave - 1))) { i = codaStart; jumped = { done: true }; continue }
    if (b.repeatTo && !jumped) {
      const more = bars.slice(i + 1).some((x, k) => x.ending === pass + 1 && !bars.slice(i + 1, i + 1 + k).some(y => y.repeatFrom))
      if (more || (pass < (b.times ?? 2) && !b.ending)) { pass++; i = from; continue }
      pass = 1
      from = i + 1
    }
    if (b.jump && !jumped) {
      const text = b.jump.toLowerCase()
      const nth = text.match(/al\s*(\d)/)?.[1]
      jumped = { fine: text.includes('fine'), coda: text.includes('coda'), ending: nth ? Number(nth) : undefined }
      i = /d\.?\s*s/.test(text) ? segno : 0
      continue
    }
    // Back at the coda sign's own end, or simply on.
    if (hasJump && !jumped && i + 1 === codaStart) break
    i++
  }
  // An introduction and a verse are played once.
  const once = new Set()
  let skipping = false
  bars.forEach((b, k) => { if (b.section) skipping = b.section === 'i' || b.section === 'V' || b.section === 'v'; if (skipping) once.add(k) })
  const loop = order.filter(k => !once.has(k))
  return loop.length ? loop : order
}

/** Where the chords of a bar start. */
function placed(bar, size) {
  const spare = bar.cells.length > size && bar.cells.length % size && bar.cells[0] === null ? 1 : 0    // a blank for the looks
  const cells = bar.cells.slice(spare)
  const chords = cells.map((text, cell) => ({ text, cell })).filter(c => c.text !== null)
  if (chords.length <= 1) return chords.map(c => ({ text: c.text, at: cells.length >= size && c.cell ? c.cell * size / cells.length : 0 }))
  // Cells that do not fill the bar say nothing about time: the chords share it evenly.
  const grid = cells.length >= 4 || cells.length === size
  if (!grid || chords.length > size) return chords.map((c, i) => ({ text: c.text, at: i * size / chords.length }))
  const first = chords[0].cell === 1 && chords.length * 2 === cells.length ? 1 : 0
  return chords.map(c => ({ text: c.text, at: (c.cell - first) * size / cells.length }))
}

function songFrom(fields, link) {
  const [title, composerRaw, style] = fields
  let key, music, bpm = 0
  if (link === 'irealb') {
    const at = fields.findIndex(f => f.startsWith(MUSIC))
    if (at < 0) return null
    key = fields.slice(3, at).find(f => /^[A-G][b#]?-?$/.test(f))
    music = unscramble(fields[at].slice(MUSIC.length))
    bpm = Number(fields.slice(at + 1).find(f => /^\d{2,3}$/.test(f))) || 0
  } else {
    key = fields[3]
    music = fields.slice(5).join('=') || fields[4]
    if (!music || music === 'n') return null
  }
  const written = readBars(music)
  const order = chorus(written)
  if (!order.length) return null

  const meters = {}
  for (const i of order) meters[written[i].meter] = (meters[written[i].meter] ?? 0) + 1
  const timeSignature = Object.entries(meters).sort((a, b) => b[1] - a[1])[0][0]
  const size = timeSignature === '2/2' ? 4 : timeSignature === '3/2' ? 6 : Number(timeSignature.split('/')[0])
  const content = i => {
    const bar = written[i]
    if (bar.goesOn) return null
    if (bar.cells.includes('x')) return i ? content(i - 1) : null
    if (bar.cells.includes('r')) return i > 1 ? content(i - 2) : null
    const own = placed(bar, size)
    return own.length && own.every(c => c.text === 'n') ? null : own.filter(c => c.text !== 'n')
  }
  const bars = order.flatMap(i => (written[i].cells.includes('r') ? [content(i), i ? content(i - 1) : null] : [content(i)]))
  const { chords, bad } = chordsFromBars(bars, size)
  if (!chords.length) return null
  // 'Coltrane John' is how iReal Pro files a composer.
  const names = (composerRaw ?? '').trim().split(/\s+/)
  const composer = names.length === 2 && link === 'irealb' ? `${names[1]} ${names[0]}` : (composerRaw ?? '').trim()
  return {
    title: (title ?? '').trim() || '?', composer: /^composer unknown$|^unknown/i.test(composer) ? '' : composer, style: (style ?? '').trim(),
    key: keyFromText(key) ?? { root: chords[0].root, type: chords[0].quality.startsWith('min') ? 'minor' : 'major' },
    timeSignature: timeSignature === '2/2' ? '4/4' : timeSignature === '3/2' ? '6/4' : timeSignature,
    tempo: bpm >= 30 && bpm <= 320 ? bpm : 0, chords,
    // What could not be kept: bars in another meter, chords that could not be read.
    ...(Object.keys(meters).length > 1 ? { mixedMeter: true } : {}), ...(bad.filter(b => b !== 'N.C.').length ? { unread: [...new Set(bad.filter(b => b !== 'N.C.'))] } : {}),
  }
}

const entities = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
const decode = s => { try { return decodeURIComponent(s) } catch { return s.replace(/%([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) } }

/**
 * @param {string} text  a link, several links, or the content of an exported HTML file
 * @returns {{ name: string|null, songs: object[], failed: string[] }}  failed: titles whose chart could not be read
 */
export function parseIReal(text) {
  const songs = [], failed = [], seen = new Set()
  let name = null
  // In a file the link is an attribute and ends with its quote; pasted by itself it ends with the line.
  for (const m of String(text ?? '').matchAll(/(irealb|irealbook):\/\/([^"<>\n\r]+)/gi)) {
    const link = m[1].toLowerCase()
    const body = decode(entities(m[2]).trim())
    const parts = link === 'irealb' ? body.split('===') : [body]
    if (parts.length > 1 && !parts.at(-1).includes(MUSIC)) name ??= parts.pop().trim() || null
    if (link === 'irealbook') {
      // Six fields to a song, and a name after the last one.
      const fields = body.split('=')
      for (let i = 0; i + 5 < fields.length + 1; i += 6) add(fields.slice(i, i + 6), link)
      if (fields.length > 6 && fields.length % 6 === 1) name ??= fields.at(-1).trim() || null
    } else for (const part of parts) add(part.split('=').filter(f => f !== ''), link)
  }
  function add(fields, link) {
    if (fields.length < 4) return
    let song = null
    try { song = songFrom(fields, link) } catch (err) { console.warn(`[ireal] ${fields[0]}:`, err?.message) }
    if (!song) { failed.push(fields[0]); return }
    // An exported file may hold a song twice: by itself, and in a playlist.
    const id = `${song.title}|${song.timeSignature}|${JSON.stringify(song.chords)}`
    if (!seen.has(id)) { seen.add(id); songs.push(song) }
  }
  return { name, songs, failed: [...new Set(failed)] }
}
