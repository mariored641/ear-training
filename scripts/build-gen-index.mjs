#!/usr/bin/env node
/**
 * build-gen-index.mjs — validate every generative style in
 * public/styles-native/gen/ and (re)write gen/index.json, which the app reads
 * to list them in the style picker.
 *
 *   node scripts/build-gen-index.mjs          # validate + write index
 *   node scripts/build-gen-index.mjs --check  # validate only (exit 1 on errors)
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateGenStyle } from '../src/lib/gen-engine/schema.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIR = path.resolve(__dirname, '..', 'public', 'styles-native', 'gen')
const checkOnly = process.argv.includes('--check')

const files = fs.readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json').sort()
const styles = []
let failed = 0
for (const file of files) {
  const style = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))
  const { valid, errors, warnings } = validateGenStyle(style)
  if (style.id !== path.basename(file, '.json')) { errors.push(`id "${style.id}" does not match file name`) }
  if (!valid || errors.length) {
    failed++
    console.log(`  ✗ ${file}`)
    for (const e of errors) console.log(`      ${e}`)
  } else {
    console.log(`  ✓ ${file}${warnings.length ? `  (${warnings.length} warning${warnings.length > 1 ? 's' : ''})` : ''}`)
    for (const w of warnings) console.log(`      ⚠ ${w}`)
    styles.push({
      id: style.id,
      label: style.name,
      kind: 'generative',
      category: 'generative',
      family: style.category ?? null,
      path: `gen/${file}`,
      tempo: style.tempo,
      timeSignature: style.timeSignature,
      source: style.provenance?.source ?? 'rules',
      instruments: style.instruments ?? {},
      transforms: style.arrange?.transforms ?? [],
      ui: style.ui ?? null,
    })
  }
}

if (failed) {
  console.error(`\n❌ ${failed} generative style(s) failed validation.`)
  process.exit(1)
}
if (!checkOnly) {
  fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify({ version: 1, styles }, null, 2) + '\n')
  console.log(`\n✅ wrote gen/index.json (${styles.length} styles)`)
} else console.log(`\n✅ ${styles.length} generative styles valid`)
