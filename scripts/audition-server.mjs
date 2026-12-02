#!/usr/bin/env node
/**
 * audition-server.mjs — serves the listening board (listening/audition/) and
 * saves Mario's ratings to listening/audition/ratings.json.
 *
 *   node scripts/audition-server.mjs [port=5199]
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIR = path.resolve(__dirname, '..', 'listening', 'audition')
const PORT = Number(process.argv[2] ?? 5199)
const RATINGS = path.join(DIR, 'ratings.json')
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.js': 'text/javascript', '.css': 'text/css' }

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0])
  if (req.method === 'POST' && url === '/ratings') {
    let body = ''
    req.on('data', c => { body += c; if (body.length > 2e6) req.destroy() })
    req.on('end', () => {
      try {
        const data = JSON.parse(body)
        data.savedAt = new Date().toISOString()
        fs.writeFileSync(RATINGS, JSON.stringify(data, null, 1))
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
      } catch (e) { res.writeHead(400).end(String(e)) }
    })
    return
  }
  if (url === '/ratings.json' && !fs.existsSync(RATINGS)) {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}'); return
  }
  const file = path.join(DIR, url === '/' ? 'index.html' : url)
  if (!file.startsWith(DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end('not found'); return }
  const stat = fs.statSync(file)
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
  const range = req.headers.range
  if (range && type === 'audio/mpeg') {
    const [s, e] = range.replace('bytes=', '').split('-')
    const start = Number(s), end = e ? Number(e) : stat.size - 1
    res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 })
    fs.createReadStream(file, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' })
  fs.createReadStream(file).pipe(res)
}).listen(PORT, () => console.log(`listening board → http://localhost:${PORT}`))
