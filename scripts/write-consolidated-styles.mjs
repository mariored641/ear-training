/**
 * Write consolidated native styles and register them in styles-native/index.json.
 * Reggae is an alias of the existing file. Ambient has no style file.
 *
 *   node scripts/write-consolidated-styles.mjs
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { buildConsolidatedStyles } from '../src/lib/style-engine/consolidated/patterns.js'
import { REGGAE_ALIAS } from '../src/lib/style-engine/consolidated/meta.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'public/styles-native/consolidated')
const indexPath = path.join(root, 'public/styles-native/index.json')

fs.mkdirSync(outDir, { recursive: true })

const built = buildConsolidatedStyles()
const writtenIds = new Set()
for (const { meta, style } of built) {
  const file = path.join(outDir, `${meta.id}.json`)
  fs.writeFileSync(file, JSON.stringify(style))
  writtenIds.add(meta.id)
}

const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
index.styles = index.styles.filter(entry => !writtenIds.has(entry.id) && entry.id !== REGGAE_ALIAS.id)

for (const { meta, style } of built) {
  index.styles.push({
    id: meta.id,
    label: meta.label,
    category: meta.category,
    path: `consolidated/${meta.id}.json`,
    name: style.name,
    tempo: style.tempo,
    timeSignature: style.timeSignature,
    sffType: style.sffType,
    division: style.division,
    parts: Object.keys(style.parts),
    source: 'consolidated',
  })
}

index.styles.push({
  id: REGGAE_ALIAS.id,
  label: REGGAE_ALIAS.label,
  category: 'reggae',
  path: REGGAE_ALIAS.path,
  name: 'Reggae',
  tempo: REGGAE_ALIAS.bpm,
  timeSignature: '4/4',
  sffType: 'SFF1',
  division: 'BINARY',
  parts: [
    'Main_A', 'Main_B', 'Main_C', 'Main_D',
    'Fill_In_AA', 'Fill_In_BB', 'Fill_In_CC', 'Fill_In_DD', 'Fill_In_BA',
    'Intro_A', 'Intro_B', 'Intro_C',
    'Ending_A', 'Ending_B', 'Ending_C',
  ],
  source: 'consolidated-alias',
})

index.converted = index.styles.length
index.catalogTotal = index.styles.length
index.generatedAt = new Date().toISOString()
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n')
console.log(`wrote ${built.length} styles + reggae alias → ${outDir}`)
