import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanSessionIds } from '../scripts/ui-system/session-ids.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const component = (script: string) => ({
  file: 'future/Holder.vue',
  source: `<script setup lang="ts">\n${script}\n</script>\n<template><b /></template>\n`,
})
const COPY = "import SessionCopy from '@/shared/ui/SessionCopy.vue'"
const CUT = "import {\n  conversationLabels,\n  sessionStart,\n} from '@/shared/lib/actor.ts'"
const LINK = "import SessionLink from '@/shared/ui/SessionLink.vue'"
const REGISTERED = new Map([['future/Holder.vue', 'why']])

test('a component that copies or cuts a session id on its own is refused', () => {
  for (const script of [COPY, CUT, `${LINK}\n${COPY}`]) {
    const found = scanSessionIds([component(script)], new Map())
    assert.equal(found.length, 1, script)
    assert.match(found[0] ?? '', /^future\/Holder\.vue: shows or copies/u)
  }
})

test('a session drawn by its name, or a file registered with its reason, passes', () => {
  assert.deepEqual(scanSessionIds([component(LINK)], new Map()), [])
  assert.deepEqual(scanSessionIds([component(COPY)], REGISTERED), [])
})

test('a registered file that shows no id any more is refused', () => {
  const found = scanSessionIds([component(LINK)], REGISTERED)
  assert.deepEqual(found, ["future/Holder.vue: registered as showing a session's id, and gone"])
})

// Read as the file loads, not in a test (`collectVueSources`).
const productFindings = scanSessionIds(collectVueSources())

test('the product tree shows a session id only where it is registered', () => {
  assert.deepEqual(productFindings, [])
})
