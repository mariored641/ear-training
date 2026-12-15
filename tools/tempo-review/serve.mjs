import { createReadStream } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'

const data = new URL('../../listening/tempo-review/', import.meta.url)
const reviewsFile = new URL('reviews.json', data)
const catalogText = await readFile(new URL('catalog.json', data), 'utf8').catch(error => {
  if (error.code === 'ENOENT') throw new Error('Render the clips first with node tools/tempo-review/render.mjs')
  throw error
})
const catalog = JSON.parse(catalogText)
const ids = new Set(catalog.map(style => style.id))
const port = 5188
const host = `127.0.0.1:${port}`
const origin = `http://${host}`
const openRequested = process.argv.includes('--open')
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/dashboard.css': ['dashboard.css', 'text/css; charset=utf-8'],
  '/dashboard.js': ['dashboard.js', 'text/javascript; charset=utf-8'],
}

let reviews
try {
  reviews = JSON.parse(await readFile(reviewsFile, 'utf8'))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  reviews = {}
}
let pendingWrite = Promise.resolve()

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

async function readReview(req) {
  let body = ''
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk
    if (body.length > 40_000) return null
  }
  const value = JSON.parse(body)
  if (!value || typeof value.note !== 'string' || value.note.length > 8000 || typeof value.done !== 'boolean') return null
  return { note: value.note, done: value.done, updatedAt: new Date().toISOString() }
}

async function sendAudio(req, res, url) {
  const size = (await stat(url)).size
  const range = req.headers.range
  const match = range?.match(/^bytes=(\d*)-(\d*)$/)
  const suffix = match && !match[1]
  const start = match ? (suffix ? Math.max(0, size - Number(match[2])) : Number(match[1])) : 0
  const end = match?.[2] && !suffix ? Math.min(size - 1, Number(match[2])) : size - 1
  if ((range && !match) || start > end || start >= size) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
    return
  }
  const headers = {
    'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
  }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  res.writeHead(range ? 206 : 200, headers)
  if (req.method === 'HEAD') return res.end()
  const stream = createReadStream(url, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Tempo-Review', '1')
  try {
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) {
      return json(res, { error: 'Local access only' }, 403)
    }
    const pathname = new URL(req.url, origin).pathname
    const review = pathname.match(/^\/api\/reviews\/([a-z0-9_]+)$/)
    if (review && req.method === 'PUT' && ids.has(review[1])) {
      if (req.headers['content-type'] !== 'application/json') return json(res, { error: 'Expected JSON' }, 415)
      const value = await readReview(req).catch(() => null)
      if (!value) return json(res, { error: 'Invalid review' }, 400)
      const save = pendingWrite.then(async () => {
        const next = { ...reviews, [review[1]]: value }
        if (!value.done && !value.note.trim()) delete next[review[1]]
        await writeFile(new URL('reviews.tmp', data), JSON.stringify(next, null, 2), 'utf8')
        await rename(new URL('reviews.tmp', data), reviewsFile)
        reviews = next
      })
      pendingWrite = save.catch(() => {})
      await save
      return json(res, value)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, { error: 'Method not allowed' }, 405)
    if (pathname === '/api/reviews') return json(res, reviews)
    if (pathname === '/catalog.json') return json(res, catalog)
    const track = pathname.match(/^\/audio\/([a-z0-9_]+)-(original|(?:slow|fast)-(?:plain|adapted))\.mp3$/)
    if (track && ids.has(track[1])) return await sendAudio(req, res, new URL(pathname.slice(1), data))
    const asset = Object.hasOwn(assets, pathname) && assets[pathname]
    if (!asset) return json(res, { error: 'Not found' }, 404)
    const [file, type] = asset
    const content = await readFile(new URL(file, import.meta.url))
    res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'" })
    res.end(content)
  } catch (error) {
    if (res.headersSent) return res.destroy()
    console.error(error.message)
    json(res, { error: 'Local file error' }, error.code === 'ENOENT' ? 404 : 500)
  }
})

function openDashboard() {
  if (!openRequested || process.platform !== 'win32') return
  const processHandle = spawn('cmd.exe', ['/d', '/c', `start "" ${origin}`], {
    windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',
  })
  processHandle.on('error', error => console.error(error.message))
}

server.on('error', async error => {
  if (error.code === 'EADDRINUSE') {
    const active = await fetch(origin, { signal: AbortSignal.timeout(2000) }).catch(() => null)
    if (active?.headers.get('X-Tempo-Review') === '1') return openDashboard()
  }
  console.error(error.message)
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Tempo review: ${origin}\nKeep this window open while reviewing.`)
  openDashboard()
})
