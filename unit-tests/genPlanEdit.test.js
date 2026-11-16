/**
 * Song-level plan fields that the structure UI edits (src/lib/gen-engine/planEdit.js):
 * intro / ending must survive resolve → store → resolve.
 * Run: node --test unit-tests/genPlanEdit.test.js
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolvePlan, toStoredPlan, setIntro, setEnding } from '../src/lib/gen-engine/planEdit.js'

const bpb = 4
const progression = [
  { symbol: 'C', beats: 4 }, { symbol: 'A', beats: 4 }, { symbol: 'D', beats: 4 }, { symbol: 'G', beats: 4 },
  { symbol: 'C', beats: 4 }, { symbol: 'A', beats: 4 }, { symbol: 'D', beats: 4 }, { symbol: 'G', beats: 4 },
]
const style = null
const plan = resolvePlan(null, progression, bpb, style)

test('resolvePlan keeps intro:"auto" from the stored arrangement', () => {
  const resolved = resolvePlan({ intro: 'auto' }, progression, bpb, style)
  assert.equal(resolved.intro, 'auto')
  assert.equal(toStoredPlan(resolved).intro, 'auto')
})

test('toStoredPlan writes intro only when it is not null', () => {
  assert.equal(toStoredPlan(setIntro(plan, 'auto')).intro, 'auto')
  assert.equal('intro' in toStoredPlan(setIntro(plan, null)), false)
})

test('setEnding("tag") round-trips through toStoredPlan', () => {
  const stored = toStoredPlan(setEnding(plan, 'tag'))
  assert.equal(stored.ending, 'tag')
  assert.equal(resolvePlan(stored, progression, bpb, style).ending, 'tag')
})
