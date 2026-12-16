const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }

const HE = {
  '0:0': 'פסנתר כנף', '0:2': 'פסנתר חשמלי CP80', '0:4': 'רודס', '0:5': 'וורליצר', '0:7': 'קלאבינט', '0:11': 'ויברפון', '0:14': 'פעמונים',
  '0:16': 'אורגן האמונד', '0:18': 'אורגן רוק', '0:24': 'גיטרת ניילון', '0:25': 'גיטרת פלדה', '0:26': 'גיטרת ג׳אז', '0:27': 'גיטרה קלין',
  '0:28': 'גיטרה מיוט', '0:29': 'אוברדרייב', '0:30': 'דיסטורשן', '0:32': 'קונטרבס', '0:33': 'בס פינגר', '0:34': 'בס מפרט', '0:35': 'בס פרטלס',
  '0:36': 'בס סלאפ', '0:38': 'בס סינת׳', '0:48': 'מיתרים', '0:50': 'מיתרי סינת׳', '0:52': 'מקהלה', '0:61': 'כלי נשיפה', '0:89': 'פאד חם',
  '0:105': 'בנג׳ו', '128:0': 'ערכה רגילה', '128:16': 'ערכת רוק', '128:24': 'ערכה אלקטרונית', '128:32': 'ערכת ג׳אז', '128:40': 'ערכת מברשות',
}
const FAMILIES = [['drumkits', 'תופים'], ['bass', 'בסים'], ['pianos', 'פסנתרים'], ['keys', 'קלידים'], ['guitars_acoustic', 'גיטרות אקוסטיות'], ['guitars_electric', 'גיטרות חשמליות'], ['ensemble', 'מיתרים, מקהלה ונשיפה']]
const VERDICTS = [['ok', 'מאושר'], ['tune', 'לכוונן'], ['rec', 'להקליט']]
const TAGS = {
  drums: ['קיק', 'סנר', 'היי-האט', 'מצילות', 'טומים', 'כלי הקשה'],
  common: ['בהיר מדי', 'כהה מדי', 'מלאכותי', 'התקפה חדה מדי', 'התקפה רכה מדי', 'דועך מהר מדי', 'דועך לאט מדי', 'חזק מדי', 'חלש מדי', 'דק, חסר גוף', 'מתכתי'],
}
const PADS = [[36, 'קיק'], [35, 'קיק 2'], [38, 'סנר'], [40, 'סנר 2'], [37, 'סייד סטיק'], [42, 'האט סגור'], [44, 'האט רגל'], [46, 'האט פתוח'], [51, 'רייד'], [53, 'פעמון רייד'], [59, 'רייד 2'], [49, 'קראש'], [57, 'קראש 2'], [55, 'ספלאש'], [52, 'צ׳יינה'], [50, 'טום גבוה'], [47, 'טום אמצע'], [41, 'טום רצפה'], [25, 'מברשת טאפ'], [28, 'מברשת סוויפ'], [54, 'טמבורין'], [82, 'שייקר'], [70, 'מרקס'], [69, 'קבסה'], [39, 'מחיאת כף'], [56, 'קאובל'], [63, 'קונגה גבוהה'], [64, 'קונגה נמוכה'], [62, 'קונגה סלאפ'], [60, 'בונגו גבוה'], [61, 'בונגו נמוך'], [65, 'טימבלס'], [67, 'אגוגו'], [73, 'גווירו'], [75, 'קלאבס'], [76, 'ווד בלוק'], [81, 'משולש'], [83, 'פעמונים']]
const VEL = [[-1, 'רך', 52], [0, 'בינוני', 88], [1, 'חזק', 116]]
const COLOR = { ref: '#5cbfa4', ours: '#e0b66c', old: '#c39bd3' }

const S = { items: [], ratings: {}, cur: null, versions: [], shift: 0, prog: null, tracks: [], active: 0, blind: null, loop: false, filter: 'all', dirty: new Map() }
const q = o => new URLSearchParams(o)

// ── audio: all versions run in sync, so switching is only a gain change ──────
let ctx, master, live = null, loadId = 0
const buffers = new Map()

function audio() {
  if (!ctx) {
    ctx = new AudioContext()
    master = ctx.createDynamicsCompressor()           // safety limiter only
    master.threshold.value = -1; master.ratio.value = 20; master.knee.value = 0; master.attack.value = .001
    master.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') ctx.resume()
  return ctx
}
function load(url) {
  if (!buffers.has(url)) {
    if (buffers.size > 60) buffers.delete(buffers.keys().next().value)
    const p = fetch(url).then(async r => {
      if (!r.ok) throw Error(await r.text())
      return audio().decodeAudioData(await r.arrayBuffer())
    })
    p.catch(() => buffers.delete(url))
    buffers.set(url, p)
  }
  return buffers.get(url)
}
function peak(b) {
  let m = 0
  for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) { const a = v < 0 ? -v : v; if (a > m) m = a }
  return m || 1
}

function trackList() {
  const i = S.cur, p = S.prog
  if (!p) return []
  if (p.kind === 'style') {
    const u = mode => `/audio/style?${q({ style: p.id, preset: i.key, mode, bars: 8, v: i.hash })}`
    const t = [{ c: 'ref', label: 'ההרכב הנוכחי', url: u('ref') }]
    if (i.hasRef && !p.id.startsWith('tpl_')) t.push({ c: 'ours', label: 'הנוכחי + הכלי שלנו', url: u('one') })
    return [...t, { c: t.length > 1 ? 'old' : 'ours', label: 'כל ההרכב שלנו', url: u('ours') }]
  }
  const u = (lib, v) => `/audio/phrase?${q({ lib, preset: i.key, id: p.id, shift: S.shift, v })}`
  const t = []
  if (i.hasRef) t.push({ c: 'ref', label: 'הנוכחי באפליקציה', url: u('ref', '') })
  t.push({ c: 'ours', label: 'שלנו', url: u('ours', i.hash) })
  if (S.versions[0]) t.push({ c: 'old', label: 'הגרסה הקודמת', url: u(S.versions[0].id, '') })
  return t
}
function setTracks() {
  let t = trackList()
  const was = S.tracks[S.active]?.c
  if (S.blind) {
    t = t.filter(x => x.c === 'ref' || x.c === 'ours').slice(0, 2)
    if (S.blind.flip) t.reverse()
  }
  S.tracks = t
  const keep = S.blind ? Math.min(S.active, t.length - 1) : t.findIndex(x => x.c === was)
  S.active = keep >= 0 ? keep : Math.max(0, t.findIndex(x => x.c === 'ours'))
  drawTracks()
}
function stop() {
  loadId++
  if (live) {
    for (const n of live.nodes) if (n) { n.src.onended = null; try { n.src.stop() } catch { /* not started */ } n.gain.disconnect() }
    live = null
  }
  ui()
}
async function play(at = 0) {
  stop()
  if (!S.prog) return
  audio()
  const id = ++loadId, tracks = S.tracks
  status('מרנדר…'); $('play').classList.add('on')
  const results = await Promise.allSettled(tracks.map(t => load(t.url)))
  if (id !== loadId) return
  tracks.forEach((t, i) => { t.buf = results[i].value ?? null; if (t.buf) t.pk ??= peak(t.buf) })
  if (!tracks[S.active]?.buf) {
    $('play').classList.remove('on')
    return status(`לא הצלחתי לנגן: ${results[S.active]?.reason?.message ?? ''}`, true)
  }
  const ok = tracks.filter(t => t.buf)
  const g = Math.min(1.4, .89 / Math.max(...ok.map(t => t.pk)))      // one gain for all: level differences stay audible
  const dur = Math.max(...ok.map(t => t.buf.duration)), t0 = ctx.currentTime + .04
  const mine = live = { t0: t0 - at, dur, g, nodes: [] }
  mine.nodes = tracks.map((t, i) => {
    if (!t.buf) return null
    const src = ctx.createBufferSource(), gain = ctx.createGain()
    src.buffer = t.buf; src.loop = S.loop
    gain.gain.value = i === S.active ? g : 0
    src.connect(gain).connect(master)
    src.start(t0, Math.min(at, t.buf.duration - .01))
    return { src, gain }
  })
  const last = mine.nodes.filter(Boolean).sort((a, b) => b.src.buffer.duration - a.src.buffer.duration)[0]
  last.src.onended = () => { if (live === mine) stop() }
  ui()
  requestAnimationFrame(tick)
}
function select(i) {
  if (!S.tracks[i]) return
  S.active = i
  if (live) live.nodes.forEach((n, k) => n?.gain.gain.setTargetAtTime(k === i ? live.g : 0, ctx.currentTime, .008))
  drawTracks(); ui()
}
const position = () => live ? Math.max(0, S.loop ? (ctx.currentTime - live.t0) % live.dur : ctx.currentTime - live.t0) : 0
function tick() { drawWave(); if (live) requestAnimationFrame(tick) }

function noteVersion() {
  const c = S.tracks[S.active]?.c
  if (c === 'ref' && S.cur.hasRef) return 'ref'
  return S.prog?.kind === 'phrase' && c === 'old' ? S.versions[0].id : 'ours'
}
async function note(pitch, btn) {
  const c = audio(), g = c.createGain(), drum = S.cur.bank === 128
  let up = false
  btn.classList.add('on')
  const release = () => {
    if (up) return
    up = true; btn.classList.remove('on')
    if (!drum) g.gain.setTargetAtTime(0, c.currentTime + .05, .09)
  }
  addEventListener('pointerup', release, { once: true }); addEventListener('pointercancel', release, { once: true })
  try {
    const lib = noteVersion()
    const b = await load(`/audio/note?${q({ lib, preset: S.cur.key, pitch, vel: VEL.find(v => v[0] === S.shift)[2], v: lib === 'ours' ? S.cur.hash : '' })}`)
    const src = c.createBufferSource()
    src.buffer = b
    g.gain.cancelScheduledValues(0); g.gain.setValueAtTime(.9, c.currentTime)
    if (up && !drum) g.gain.setTargetAtTime(0, c.currentTime + .3, .1)     // a quick tap still sounds
    src.connect(g).connect(master); src.start()
  } catch (e) { status(`לא הצלחתי לנגן: ${e.message}`, true) }
}

// ── drawing ──────────────────────────────────────────────────────────────────
function status(t, err = false) { $('now').textContent = t; $('now').classList.toggle('err', err) }
function ui() {
  $('play').classList.toggle('on', !!live)
  $('play').setAttribute('aria-label', live ? 'עצור' : 'נגן')
  if (S.prog) status(`${S.prog.label}${S.blind ? '' : ` · ${S.tracks[S.active]?.label ?? ''}`}`)
  drawWave()
}
function drawTracks() {
  $('tracks').replaceChildren(...S.tracks.map((t, i) => {
    const b = el('button', { textContent: S.blind ? ['א׳', 'ב׳'][i] : t.label, onclick: () => select(i) })
    b.dataset.c = S.blind ? 'ours' : t.c
    b.setAttribute('aria-pressed', i === S.active)
    if (t.c === 'old' && !S.blind && S.prog.kind === 'phrase') b.title = `${S.versions[0].date}: ${S.versions[0].subject}`
    return b
  }))
}
function drawWave() {
  const cv = $('wave'), w = cv.clientWidth, h = 110, r = devicePixelRatio || 1
  if (!w) return
  if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = h * r }
  const x = cv.getContext('2d')
  x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h)
  const t = S.tracks[S.active]
  if (!t?.buf) return
  const loaded = S.tracks.filter(k => k.buf), dur = Math.max(...loaded.map(k => k.buf.duration)), top = Math.max(...loaded.map(k => k.pk))
  if (t.wv?.w !== w) {
    const d = t.buf.getChannelData(0), n = Math.floor(w / 3), a = new Float32Array(n), per = dur * t.buf.sampleRate / n
    for (let i = 0; i < n; i++) {
      let m = 0
      for (let k = Math.floor(i * per); k < (i + 1) * per && k < d.length; k += 4) { const v = Math.abs(d[k]); if (v > m) m = v }
      a[i] = m
    }
    t.wv = { w, a }
  }
  const pos = position() / dur, n = t.wv.a.length
  x.fillStyle = S.blind ? COLOR.ours : COLOR[t.c]
  for (let i = 0; i < n; i++) {
    const y = Math.max(1, Math.sqrt(t.wv.a[i] / top) * (h / 2 - 6))
    x.globalAlpha = !live || i / n < pos ? 1 : .42
    x.fillRect(i * 3, h / 2 - y, 2, y * 2)
  }
  x.globalAlpha = 1
  if (live) { x.fillStyle = '#f0e4c9'; x.fillRect(pos * w, 0, 1.5, h) }
}
function drawList() {
  const show = i => {
    const v = S.ratings[i.key]?.verdict
    return S.filter === 'all' || (S.filter === 'todo' ? !v : v && v !== 'ok')
  }
  const nodes = []
  for (const [id, label] of FAMILIES) {
    const its = S.items.filter(i => i.family === id && show(i))
    if (!its.length) continue
    nodes.push(el('h4', { textContent: label }), ...its.map(i => {
      const r = S.ratings[i.key] ?? {}
      const b = el('button', { className: 'item', onclick: () => open(i.key) },
        el('i', { className: `dot ${r.verdict ?? ''}` }), el('span', { className: 'n', textContent: HE[i.key] ?? i.name }), el('span', { className: 'st', textContent: '★'.repeat(r.stars ?? 0) }))
      b.setAttribute('aria-current', i === S.cur)
      b.title = VERDICTS.find(v => v[0] === r.verdict)?.[1] ?? 'עוד לא דורג'
      return b
    }))
  }
  if (!nodes.length) nodes.push(el('p', { className: 'muted', style: 'padding:16px 8px', textContent: S.filter === 'todo' ? 'כל הכלים דורגו.' : 'אין כלים שסומנו לתיקון.' }))
  $('list').replaceChildren(...nodes)
  const done = S.items.filter(i => S.ratings[i.key]?.verdict).length
  $('progress').textContent = `${done} מתוך ${S.items.length} דורגו`
  $('progressBar').style.width = `${done / S.items.length * 100}%`
}
function seg(box, opts, get, set) {
  box.replaceChildren(...opts.map(([v, label]) => {
    const b = el('button', { textContent: label, onclick: () => { set(v); seg(box, opts, get, set) } })
    b.setAttribute('aria-pressed', get() === v)
    return b
  }))
}
const pressed = (box, on) => { for (const b of box.children) b.setAttribute('aria-pressed', on(b)) }

function drawKeys() {
  const i = S.cur
  if (i.bank === 128) {
    $('keys').replaceChildren(el('div', { className: 'pads' }, ...PADS.map(([k, t]) => {
      const b = el('button', { textContent: t })
      b.onpointerdown = () => note(k, b)
      b.onclick = e => { if (!e.detail) { note(k, b); dispatchEvent(new Event('pointerup')) } }   // keyboard activation
      return b
    })))
    return
  }
  const [lo, hi] = i.role === 'bass' ? [24, 60] : i.family.startsWith('guitars') ? [40, 84] : [36, 84]
  const black = k => [1, 3, 6, 8, 10].includes(k % 12), all = Array.from({ length: hi - lo + 1 }, (_, n) => lo + n)
  const whites = all.filter(k => !black(k)), w = 100 / whites.length
  $('keys').replaceChildren(el('div', { className: 'piano' }, ...all.map(k => {
    const b = el('button', { className: black(k) ? 'b' : 'w', tabIndex: -1, textContent: k % 12 ? '' : `C${k / 12 - 1}` })
    const before = whites.filter(x => x < k).length * w
    b.style.left = `${black(k) ? before - w * .31 : before}%`
    b.style.width = `${black(k) ? w * .62 : w}%`
    b.setAttribute('aria-label', `${'C C# D D# E F F# G G# A A# B'.split(' ')[k % 12]}${Math.floor(k / 12) - 1}`)
    b.onpointerdown = () => note(k, b)
    return b
  })))
}

const styleName = s => s.replace(/^(gen|tpl)_/, '').replace(/_/g, ' ') + (s.startsWith('gen_') ? ' (gen)' : '')
function choose(prog, start = true) {
  S.prog = prog
  if (S.blind) S.blind.flip = Math.random() < .5
  $('reveal').hidden = true
  stop(); setTracks()
  pressed($('phrases'), b => prog.kind === 'phrase' && b.dataset.id === prog.id)
  pressed($('styles'), b => prog.kind === 'style' && b.dataset.id === prog.id)
  start ? play() : ui()
}
async function open(key) {
  const i = S.items.find(x => x.key === key)
  if (!i) return
  if (S.blind) blind(false)
  stop()
  S.cur = i; S.versions = []; S.tracks = []; S.prog = null
  history.replaceState(null, '', `#${key}`)
  $('family').textContent = FAMILIES.find(f => f[0] === i.family)?.[1] ?? ''
  $('title').textContent = HE[key] ?? i.name
  $('meta').textContent = `${i.name} · ${i.kb}KB${i.refKb ? ` (הנוכחי ${i.refKb}KB)` : ' · כלי חדש, אין לו מקבילה באפליקציה'}`
  $('blindScore').textContent = i.blind ? `ריאליזם לפי מודלים שמקשיבים: שלנו ${i.blind.ours}, הנוכחי ${i.blind.ref}` : ''
  $('phrases').replaceChildren(...i.phrases.map(p => {
    const b = el('button', { textContent: p.label, onclick: () => choose({ kind: 'phrase', ...p }) }); b.dataset.id = p.id; return b
  }))
  $('styles').replaceChildren(...i.styles.map(s => {
    const b = el('button', { textContent: styleName(s), dir: 'ltr', onclick: () => choose({ kind: 'style', id: s, label: styleName(s) }) }); b.dataset.id = s; return b
  }))
  $('styleHint').textContent = !i.styles.length ? 'אף סגנון עוד לא משתמש בכלי הזה.'
    : i.bank === 128 && i.program ? 'האפליקציה עוד לא בוחרת בערכה הזו. כאן שומעים איך היא תישמע בכל סגנון.'
      : 'אותו ביצוע בדיוק, עם הכלי שלנו בתוך ההרכב הנוכחי. הרינדור הראשון לוקח כמה שניות.'
  $('blindBtn').disabled = !i.hasRef
  $('blindBtn').title = i.hasRef ? 'השוואה בלי לדעת מה מנגן' : 'אין מקבילה באפליקציה להשוות אליה'
  $('note').value = S.ratings[key]?.note ?? ''
  drawKeys(); drawRating(); drawList()
  choose({ kind: 'phrase', ...i.phrases[0] }, false)
  $('main').scrollTop = 0
  $('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  const v = await fetch(`/api/versions?${q({ preset: key })}`).then(r => r.json()).catch(() => [])
  if (S.cur !== i || !v.length) return
  S.versions = v
  if (!live && !S.blind && S.prog?.kind === 'phrase' && !$('play').classList.contains('on')) { setTracks(); ui() }
}

// ── blind test ───────────────────────────────────────────────────────────────
function blind(on) {
  S.blind = on ? { flip: Math.random() < .5 } : null
  $('vote').hidden = !on; $('blindBtn').hidden = on; $('reveal').hidden = true; $('keys').inert = on
  stop()
  if (on) {
    S.active = 0
    if (S.prog.kind === 'style' && trackList()[1]?.label !== 'הנוכחי + הכלי שלנו') return choose({ kind: 'phrase', ...S.cur.phrases[0] })
  }
  setTracks(); ui()
  if (on) play()
}
function vote(v) {
  const pick = v === 'tie' ? 'tie' : S.tracks[Number(v)].c
  const r = rating(), votes = { ours: 0, ref: 0, tie: 0, ...r.blindVotes }
  votes[pick]++
  save({ ...r, blindVotes: votes })
  const who = c => c === 'ours' ? 'שלנו' : 'הנוכחי', order = `א׳ היה ${who(S.tracks[0].c)} וב׳ היה ${who(S.tracks[1].c)}`
  blind(false)
  $('reveal').textContent = `${pick === 'tie' ? 'לא שמעת הבדל' : `העדפת את ${who(pick)}`}. ${order}.`
  $('reveal').hidden = false
}

// ── rating ───────────────────────────────────────────────────────────────────
const rating = () => S.ratings[S.cur.key] ?? {}
let timer
function save(r) {
  const key = S.cur.key, { name, pack, savedAt, ...body } = r
  S.ratings[key] = { ...r, pack: S.cur.hash }
  S.dirty.set(key, body)
  drawRating(); drawList()
  $('saved').classList.remove('err'); $('saved').textContent = 'שומר…'
  clearTimeout(timer); timer = setTimeout(flush, 350)
}
async function flush() {
  clearTimeout(timer)
  for (const [key, body] of [...S.dirty]) {
    const empty = !body.verdict && !body.stars && !body.tags?.length && !body.note?.trim() && !body.blindVotes
    S.dirty.delete(key)
    try {
      const r = await fetch('/api/ratings', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, rating: empty ? null : body }) })
      if (!r.ok) throw Error(await r.text())
      if (empty && !S.dirty.has(key)) { delete S.ratings[key]; drawList() }
      if (!S.dirty.size) $('saved').textContent = 'נשמר'
    } catch {
      if (!S.dirty.has(key)) S.dirty.set(key, body)
      $('saved').textContent = 'לא נשמר, השרת לא עונה'; $('saved').classList.add('err')
      timer = setTimeout(flush, 4000)
      return
    }
  }
}
function drawRating() {
  const r = rating()
  $('stars').replaceChildren(...[1, 2, 3, 4, 5].map(n => {
    const b = el('button', { textContent: r.stars >= n ? '★' : '☆', className: r.stars >= n ? 'on' : '', onclick: () => save({ ...rating(), stars: r.stars === n ? null : n }) })
    b.setAttribute('aria-label', `${n} מתוך 5`); b.setAttribute('aria-pressed', r.stars === n)
    return b
  }))
  $('verdict').replaceChildren(...VERDICTS.map(([v, t]) => {
    const b = el('button', { textContent: t, onclick: () => save({ ...rating(), verdict: rating().verdict === v ? null : v }) })
    b.dataset.v = v; b.setAttribute('aria-pressed', r.verdict === v)
    return b
  }))
  $('tags').replaceChildren(...[...(S.cur.bank === 128 ? TAGS.drums : []), ...TAGS.common].map(t => {
    const on = !!r.tags?.includes(t)
    const b = el('button', { textContent: t, onclick: () => save({ ...rating(), tags: on ? rating().tags.filter(x => x !== t) : [...(rating().tags ?? []), t] }) })
    b.setAttribute('aria-pressed', on)
    return b
  }))
  $('stale').hidden = !r.pack || r.pack === S.cur.hash
  if (!S.dirty.size) $('saved').textContent = r.savedAt ? 'נשמר' : ''
}
function summary() {
  const out = []
  for (const [v, t] of [['rec', 'להקליט'], ['tune', 'לכוונן'], ['ok', 'מאושר'], [null, 'עוד לא הוחלט']]) {
    const its = S.items.filter(i => (S.ratings[i.key]?.verdict ?? null) === v)
    if (!its.length) continue
    out.push(`${t} (${its.length})`)
    for (const i of its) {
      const r = S.ratings[i.key], b = r?.blindVotes
      if (!r) continue
      out.push(`• ${HE[i.key]} (${i.key})${r.stars ? ` ${r.stars}/5` : ''}${r.tags?.length ? `: ${r.tags.join(', ')}` : ''}${r.note?.trim() ? `. ${r.note.trim()}` : ''}${b ? ` [מבחן עיוור: שלנו ${b.ours}, הנוכחי ${b.ref}, אין הבדל ${b.tie}]` : ''}`)
    }
    if (v === null) out.push(its.filter(i => !S.ratings[i.key]).map(i => HE[i.key]).join(', '))
    out.push('')
  }
  return out.join('\n').trim()
}

// ── wiring ───────────────────────────────────────────────────────────────────
$('play').onclick = () => $('play').classList.contains('on') ? stop() : play()
$('loop').onclick = () => { const at = position(); S.loop = !S.loop; $('loop').setAttribute('aria-pressed', S.loop); if (live) play(at) }
$('wave').onclick = e => { const l = S.tracks.filter(k => k.buf); if (l.length) play(e.offsetX / $('wave').clientWidth * Math.max(...l.map(k => k.buf.duration))) }
$('blindBtn').onclick = () => blind(true)
$('blindExit').onclick = () => blind(false)
$('vote').onclick = e => { if (e.target.dataset.vote) vote(e.target.dataset.vote) }
$('note').oninput = () => save({ ...rating(), note: $('note').value })
$('clear').onclick = () => { $('note').value = ''; save({}) }
$('openSummary').onclick = () => { $('summaryText').textContent = summary(); $('copy').textContent = 'העתק'; $('summary').showModal() }
$('closeSummary').onclick = () => $('summary').close()
$('copy').onclick = () => navigator.clipboard.writeText($('summaryText').textContent).then(() => { $('copy').textContent = 'הועתק' }, () => { $('copy').textContent = 'ההעתקה נכשלה, אפשר לסמן ידנית' })
addEventListener('pagehide', flush)
addEventListener('resize', drawWave)
addEventListener('keydown', e => {
  if (!S.cur || e.target.matches('textarea') || $('summary').open || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.code === 'Space') { e.preventDefault(); e.target.blur?.(); if (!e.repeat) $('play').click() }
  else if (e.code === 'KeyX') select((S.active + 1) % S.tracks.length)
  else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
    e.preventDefault()
    const all = FAMILIES.flatMap(f => S.items.filter(i => i.family === f[0])), next = all[all.indexOf(S.cur) + (e.code === 'ArrowDown' ? 1 : -1)]
    if (next) open(next.key)
  }
})

try {
  const get = u => fetch(u).then(r => { if (!r.ok) throw Error(r.status); return r.json() })
  ;[S.items, S.ratings] = await Promise.all([get('/api/instruments'), get('/api/ratings')])
  seg($('filters'), [['all', 'הכול'], ['todo', 'לא דורגו'], ['fix', 'לתיקון']], () => S.filter, v => { S.filter = v; drawList() })
  seg($('vel'), VEL, () => S.shift, v => { const on = !!live; S.shift = v; if (S.prog?.kind === 'phrase') choose(S.prog, on) })
  $('main').hidden = false
  const hash = location.hash.slice(1)
  await open(S.items.some(i => i.key === hash) ? hash : '0:0')
} catch (e) {
  $('fatal').hidden = false
  $('fatal').textContent = `הדשבורד לא נטען (${e.message}). בדוק שהשרת רץ ורענן את הדף.`
}
