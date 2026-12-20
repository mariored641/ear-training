#!/usr/bin/env node
/**
 * Listening dashboard: hear, compare and rate every instrument of the library.
 *   node tools/dashboard.mjs [port=5198]   → http://localhost:5198
 * Audio is rendered on demand with the app's own FluidSynth (tools/render.mjs) and cached in
 * .cache/dashboard. Ratings are saved to feedback/ratings.json (commit it: tuning rounds read it).
 * Versions: `ref` = live app library, `ours` = packs/ as built now, `<git hash>` = that commit's pack.
 * Project board (/project.html): instrument status (docs/status.json), tasks (docs/tasks.json), history (docs/HISTORY.md),
 * comparison clips (listening/**.mp3). The owner edits status and tasks there; Claude updates the same files after a round.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { renderJob } from './render.mjs'
import { ROLES, roleOf, phraseEvents } from '../dashboard/phrases.mjs'
import { createStyleRoom } from './style-room.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REF = path.resolve(ROOT, '..', 'public', 'soundfonts', 'packs-v1')
const OURS = path.join(ROOT, 'packs')
const CACHE = path.join(ROOT, '.cache', 'dashboard')
const UI = path.join(ROOT, 'dashboard')
const RATINGS = path.join(ROOT, 'feedback', 'ratings.json')
const DOCS = path.join(ROOT, 'docs'), STATUS = path.join(DOCS, 'status.json'), TASKS = path.join(DOCS, 'tasks.json')
const CLIPS = path.join(ROOT, 'listening')
const BUDGET_KB = 10240
const STATES = ['good', 'ok', 'weak', 'bad', 'untested']
const PORT = Number(process.argv[2] ?? 5198)
fs.mkdirSync(path.join(CACHE, 'packs'), { recursive: true })
fs.mkdirSync(path.dirname(RATINGS), { recursive: true })

/** Keep the render cache under 400 MB: drop the least recently written audio (it re-renders on demand). */
function pruneCache(limit = 400e6) {
  const f = fs.readdirSync(CACHE).filter(n => /^[0-9a-f]{12}(-style)?\.wav$/.test(n)).map(n => ({ p: path.join(CACHE, n), ...(({ size, mtimeMs }) => ({ size, mtimeMs }))(fs.statSync(path.join(CACHE, n))) })).sort((a, b) => b.mtimeMs - a.mtimeMs)
  let sum = 0
  for (const x of f) if ((sum += x.size) > limit) try { fs.unlinkSync(x.p) } catch { /* being streamed */ }
}
pruneCache(); setInterval(pruneCache, 10 * 60e3, 400e6).unref()

const readJson = (f, d = {}) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }
const sha = b => crypto.createHash('sha1').update(b).digest('hex').slice(0, 12)
const manifest = dir => readJson(path.join(dir, 'manifest.json'), { packs: {} }).packs ?? {}
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code } }

// Packs are addressed by content hash, so a rebuild is picked up without a restart.
const hashCache = new Map()
function packOf(lib, key) {
  if (lib === 'ref' || lib === 'ours') {
    const dir = lib === 'ref' ? REF : OURS, pack = manifest(dir)[key]
    if (!pack) throw new HttpError(404, `${key} is not in ${lib}`)
    const file = path.join(dir, pack.file), m = fs.statSync(file).mtimeMs, ck = `${file}|${m}`
    if (!hashCache.has(ck)) hashCache.set(ck, store(fs.readFileSync(file)))
    return hashCache.get(ck)
  }
  if (!/^[0-9a-f]{7,40}$/.test(lib)) throw new HttpError(400, 'bad version')
  const ck = `${lib}|${key}`
  if (!hashCache.has(ck)) {
    const pack = manifest(OURS)[key]
    if (!pack) throw new HttpError(404, key)
    hashCache.set(ck, store(execFileSync('git', ['show', `${lib}:./packs/${pack.file}`], { cwd: ROOT, maxBuffer: 1 << 26 })))
  }
  return hashCache.get(ck)
}
function store(buf) {
  const h = sha(buf), f = path.join(CACHE, 'packs', `${h}.sf3`)
  if (!fs.existsSync(f)) fs.writeFileSync(f, buf)
  return { hash: h, file: f }
}

/** Older committed versions of a pack that differ from the current file (newest first). */
function versionsOf(key) {
  const pack = manifest(OURS)[key]
  if (!pack) return []
  let log = ''
  try { log = execFileSync('git', ['log', '--format=%h|%ad|%s', '--date=format:%d.%m %H:%M', '-8', '--', `packs/${pack.file}`], { cwd: ROOT, encoding: 'utf8' }) } catch { return [] }
  const seen = new Set([packOf('ours', key).hash]), out = []
  for (const line of log.trim().split('\n').filter(Boolean)) {
    const [id, date, ...s] = line.split('|')
    try { const { hash } = packOf(id, key); if (!seen.has(hash)) { seen.add(hash); out.push({ id, date, subject: s.join('|') }) } } catch { /* not in that commit */ }
  }
  return out
}

function instruments() {
  const ours = manifest(OURS), ref = manifest(REF), usage = readJson(path.join(ROOT, 'docs', 'usage.json')), blind = readJson(path.join(ROOT, 'feedback', 'blind.json'))
  return Object.entries(ours).map(([key, p]) => {
    const [bank, program] = key.split(':').map(Number), role = roleOf(key)
    return {
      key, bank, program, name: p.name, family: p.family, role, kb: Math.round(p.bytes / 1024), method: p.method,
      refKb: ref[key] ? Math.round(ref[key].bytes / 1024) : null, hasRef: !!ref[key], added: !!p.added,
      styles: bank === 128 ? Object.values(usage.presets ?? {}).flatMap(x => x.styles).filter((s, i, a) => a.indexOf(s) === i).sort() : (usage.presets?.[key]?.styles ?? []),
      hash: packOf('ours', key).hash, blind: blind[key] ?? null,
      phrases: Object.entries(ROLES[role]).map(([id, [label]]) => ({ id, label })),
    }
  }).sort((a, b) => a.bank - b.bank || a.program - b.program)
}

// ── project board ────────────────────────────────────────────────────────────
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim() } catch { return '' } }
function project() {
  const ours = manifest(OURS), styles = readJson(path.join(DOCS, 'style-check.json'))
  const loud = Object.entries(styles).map(([id, v]) => [id, v.loudness_diff_db]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const status = readJson(STATUS)
  for (const st of Object.values(status)) st.clips = (st.clips ?? []).map(c => ({ path: c, exists: fs.existsSync(path.join(ROOT, c)) }))
  return {
    status, tasks: readJson(TASKS, { tasks: [] }).tasks, ratings: readJson(RATINGS),
    history: fs.existsSync(path.join(DOCS, 'HISTORY.md')) ? fs.readFileSync(path.join(DOCS, 'HISTORY.md'), 'utf8') : '',
    lib: { count: Object.keys(ours).length, kb: Math.round(Object.values(ours).reduce((a, p) => a + p.bytes, 0) / 1024), budgetKb: BUDGET_KB },
    styles: { count: loud.length, worst: loud[0] ?? null, within1: loud.filter(x => Math.abs(x[1]) <= 1).length },
    git: { head: git('log', '-1', '--format=%h %ad %s', '--date=format:%d.%m %H:%M'), ahead: Number(git('rev-list', '--count', 'origin/main..HEAD')) || 0,
      dirty: git('status', '--porcelain', '--', '.').split('\n').filter(Boolean).length },
  }
}
function writeJson(file, data) { fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1) + '\n'); fs.renameSync(`${file}.tmp`, file) }
const clean = (v, n = 4000) => String(v ?? '').slice(0, n)
function editStatus({ key, patch }) {
  if (!manifest(OURS)[key] || typeof patch !== 'object' || !patch) throw new HttpError(400, 'bad status')
  const all = readJson(STATUS), st = all[key] ?? (all[key] = { state: 'untested', summary: '', issues: [] })
  if ('state' in patch) { if (!STATES.includes(patch.state)) throw new HttpError(400, 'bad state'); st.state = patch.state }
  if ('ownerNote' in patch) { const n = clean(patch.ownerNote); if (n) st.ownerNote = n; else delete st.ownerNote }
  st.editedAt = new Date().toISOString()
  writeJson(STATUS, all)
  return st
}
const TASK_FIELDS = { title: v => clean(v, 300), area: v => clean(v, 100), notes: v => clean(v), priority: v => [1, 2, 3].includes(Number(v)) ? Number(v) : 2,
  who: v => ['mario', 'claude', 'agents'].includes(v) ? v : 'claude', status: v => ['open', 'doing', 'blocked', 'done'].includes(v) ? v : 'open' }
function editTasks({ op, task }) {
  const doc = readJson(TASKS, { tasks: [] }), list = doc.tasks
  if (!task || typeof task !== 'object') throw new HttpError(400, 'bad task')
  const pick = t => Object.fromEntries(Object.entries(TASK_FIELDS).filter(([k]) => k in t).map(([k, f]) => [k, f(t[k])]))
  if (op === 'add') {
    const t = { id: list.reduce((m, x) => Math.max(m, x.id), 0) + 1, title: '', area: 'library', priority: 2, who: 'claude', status: 'open', notes: '', ...pick(task), created: new Date().toISOString().slice(0, 10) }
    if (!t.title) throw new HttpError(400, 'title')
    list.push(t)
  } else {
    const i = list.findIndex(x => x.id === Number(task.id))
    if (i < 0) throw new HttpError(404, 'task')
    if (op === 'delete') list.splice(i, 1)
    else if (op === 'update') {
      const t = Object.assign(list[i], pick(task))
      if (t.status === 'done' && !t.done) t.done = new Date().toISOString().slice(0, 10)
      if (t.status !== 'done') delete t.done
    } else throw new HttpError(400, 'op')
  }
  writeJson(TASKS, doc)
  return list
}

// ── audio ────────────────────────────────────────────────────────────────────
function wav32(l, r, rate) {
  const b = Buffer.alloc(44 + l.length * 8)
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(l.length * 8, 40)
  const f = new Float32Array(l.length * 2)
  for (let i = 0; i < l.length; i++) { f[2 * i] = l[i]; f[2 * i + 1] = r[i] }
  Buffer.from(f.buffer).copy(b, 44)
  return b
}
const pool = new Map()
let queue = Promise.resolve()           // one synth job at a time
const serial = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p }

async function phraseAudio(lib, key, events, tail) {
  const { hash, file } = packOf(lib, key)
  const out = path.join(CACHE, `${sha(JSON.stringify([hash, key, events, tail]))}.wav`)
  if (fs.existsSync(out)) return out
  return serial(async () => {
    if (pool.size > 12) { for (const { synth } of pool.values()) synth.close(); pool.clear() }
    const { left, right, sampleRate } = await renderJob({ preset: key, sf3: file, job: { tail, events }, synthPool: pool })
    fs.writeFileSync(out, wav32(left, right, sampleRate))
    return out
  })
}

/** A real backing track. mode: ref | ours (whole band ours) | one (current band, only this instrument ours). */
async function styleAudio(style, key, mode, bars) {
  if (!/^[a-z0-9_]+$/i.test(style)) throw new HttpError(400, 'bad style')
  const kit = key.startsWith('128:') ? Number(key.split(':')[1]) : 0
  if (mode === 'one' && (style.startsWith('tpl_') || kit)) mode = 'ours'
  let lib = mode, stamp = sha(fs.readFileSync(path.join((mode === 'ours' ? OURS : REF), 'manifest.json')))
  if (mode === 'ours') stamp = sha(Object.keys(manifest(OURS)).map(k => packOf('ours', k).hash).join())
  if (mode === 'one') {
    const mine = packOf('ours', key); stamp += mine.hash
    lib = path.join(CACHE, `band-${key.replace(':', '-')}-${mine.hash}`)
    if (!fs.existsSync(path.join(lib, 'manifest.json'))) {
      fs.mkdirSync(lib, { recursive: true })
      const packs = {}
      for (const [k, p] of Object.entries(manifest(REF))) packs[k] = { ...p, file: path.relative(lib, k === key ? mine.file : path.join(REF, p.file)) }
      fs.writeFileSync(path.join(lib, 'manifest.json'), JSON.stringify({ packs }))
    }
  }
  const out = path.join(CACHE, `${sha([style, mode, stamp, mode === 'ours' ? kit : 0, bars].join())}-style.wav`)
  if (!fs.existsSync(out)) {
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`
    await new Promise((ok, bad) => execFile(process.execPath, ['tools/render.mjs', '--lib', lib, '--style', style, '--bars', String(bars), '--kit', String(mode === 'ours' ? kit : 0), '--raw', '--out', tmp],
      { cwd: ROOT, maxBuffer: 1 << 24 }, (e, _o, err) => fs.existsSync(tmp) ? ok() : bad(new HttpError(500, String(err || e).slice(-400)))))
    fs.renameSync(tmp, out)
  }
  return out
}

// ── http ─────────────────────────────────────────────────────────────────────
const TYPES = { '.mp3': 'audio/mpeg', '.mjs': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }
const LOCAL = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`])
const json = (res, data) => res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(data))
const sendWav = (res, file) => { res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': fs.statSync(file).size, 'cache-control': 'no-store' }); fs.createReadStream(file).pipe(res) }

const room = createStyleRoom({
  root: ROOT, cache: CACHE, sha, HttpError, writeJson,
  packStamp: () => sha(Object.keys(manifest(OURS)).map(k => packOf('ours', k).hash).join()),
})

async function handle(req, res) {
  if (!LOCAL.has(req.headers.host)) throw new HttpError(403, 'local only')
  const u = new URL(req.url, `http://${req.headers.host}`), q = u.searchParams
  if (req.method === 'POST') {
    if (!LOCAL.has(String(req.headers.origin ?? '').replace('http://', ''))) throw new HttpError(403, 'bad origin')
    let body = ''
    for await (const c of req) { body += c; if (body.length > 1e6) throw new HttpError(413, 'too big') }
    const data = JSON.parse(body)
    if (u.pathname === '/api/style-notes') return json(res, room.annotate(data))
    if (u.pathname === '/api/status') return json(res, editStatus(data))
    if (u.pathname === '/api/tasks') return json(res, editTasks(data))
    if (u.pathname !== '/api/ratings') throw new HttpError(404, 'not found')
    const { key, rating } = data
    if (!manifest(OURS)[key] || typeof rating !== 'object') throw new HttpError(400, 'bad rating')
    const all = readJson(RATINGS)                       // per-instrument merge: two open tabs never erase each other
    if (rating) all[key] = { name: manifest(OURS)[key].name, ...rating, pack: packOf('ours', key).hash, savedAt: new Date().toISOString() }
    else delete all[key]
    writeJson(RATINGS, all)
    return json(res, all[key] ?? null)
  }
  if (req.method !== 'GET') throw new HttpError(405, 'method')
  switch (u.pathname) {
    case '/api/styles': return json(res, room.list())
    case '/audio/band': {
      const { file, version } = await room.audio(q.get('style'))
      res.setHeader('X-Pack-Version', version)
      return sendWav(res, file)
    }
    case '/api/instruments': return json(res, instruments())
    case '/api/ratings': return json(res, readJson(RATINGS))
    case '/api/project': return json(res, project())
    case '/api/versions': return json(res, versionsOf(q.get('preset')))
    case '/audio/phrase': {
      const key = q.get('preset'), ev = phraseEvents(roleOf(key), q.get('id'), Number(q.get('shift') ?? 0))
      if (!ev) throw new HttpError(404, 'phrase')
      return sendWav(res, await phraseAudio(q.get('lib'), key, ev, 1.6))
    }
    case '/audio/note': {
      const pitch = Math.max(0, Math.min(127, Number(q.get('pitch')) || 60)), vel = Math.max(1, Math.min(127, Number(q.get('vel')) || 90))
      return sendWav(res, await phraseAudio(q.get('lib'), q.get('preset'), [{ on: 0, off: 2.5, pitch, vel }], 1.2))
    }
    case '/audio/style': return sendWav(res, await styleAudio(q.get('style') ?? '', q.get('preset') ?? '', ['ref', 'ours', 'one'].includes(q.get('mode')) ? q.get('mode') : 'ref', Math.min(24, Number(q.get('bars')) || 8)))
  }
  if (u.pathname.startsWith('/clips/')) {
    const clip = path.join(CLIPS, path.normalize(decodeURIComponent(u.pathname.slice(7))))
    if (!clip.startsWith(CLIPS + path.sep) || path.extname(clip) !== '.mp3' || !fs.existsSync(clip)) throw new HttpError(404, 'no clip')
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': fs.statSync(clip).size }); return fs.createReadStream(clip).pipe(res)
  }
  const file = path.join(UI, u.pathname === '/' ? 'styles.html' : path.normalize(u.pathname))
  if (!file.startsWith(UI + path.sep) || !TYPES[path.extname(file)] || !fs.existsSync(file)) throw new HttpError(404, 'not found')
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' }).end(fs.readFileSync(file))
}
http.createServer((req, res) => handle(req, res).catch(e => {
  if (!e.code || e.code >= 500 || typeof e.code !== 'number') console.error(e)
  if (!res.headersSent) res.writeHead(typeof e.code === 'number' ? e.code : 500, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(String(e.message))
})).listen(PORT, '127.0.0.1', () => console.log(`Listening dashboard → http://localhost:${PORT}`))
