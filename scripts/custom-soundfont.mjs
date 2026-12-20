import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// One source of truth for the listening room, dev server and production build.
// Publish only manifest entries, never the dashboard, notes or generator.
export function customSoundfontPlugin() {
  const root = 'custom-soundfont-v1/packs'
  const { version, source, packs } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
  const files = new Map()
  const entries = {}
  for (const [key, { file, name, bytes }] of Object.entries(packs)) {
    const match = /^(\d{3})-(\d{3})\.sf3$/.exec(file)
    if (!match || key !== `${+match[1]}:${+match[2]}`) throw new Error(`Invalid pack ${key}: ${file}`)
    const data = readFileSync(join(root, file))
    if (data.length !== bytes || data.toString('ascii', 0, 4) !== 'RIFF' ||
        data.toString('ascii', 8, 12) !== 'sfbk') throw new Error(`Invalid SoundFont: ${file}`)
    entries[key] = { file, name, bytes }
    files.set(file, data)
  }
  files.set('manifest.json', Buffer.from(JSON.stringify({ version, source, packs: entries })))
  const hash = createHash('sha256')
  for (const data of files.values()) hash.update(data)
  const revision = hash.digest('hex').slice(0, 16)
  const base = `soundfonts/custom-v1/${revision}/`

  return {
    name: 'custom-soundfont',
    config: () => ({ define: { 'import.meta.env.VITE_CUSTOM_SF_REVISION': JSON.stringify(revision) } }),
    configureServer(server) {
      server.middlewares.use('/' + base, (req, res, next) => {
        const file = req.url.split('?')[0].slice(1)
        const data = files.get(file)
        if (!data) return next()
        res.setHeader('Content-Type', file === 'manifest.json' ? 'application/json' : 'application/octet-stream')
        res.setHeader('Content-Length', data.length)
        res.end(data)
      })
    },
    generateBundle() {
      for (const [file, source] of files) this.emitFile({ type: 'asset', fileName: base + file, source })
    },
  }
}
