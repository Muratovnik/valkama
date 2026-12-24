import assert from 'node:assert/strict'

import { test } from 'vitest'

import { scanServerWords } from '../scripts/ui-system/server-words.mjs'
import { collectVueSources } from '../scripts/ui-system/sources.mjs'

const script = (source: string, file = 'future/holder.ts') => ({ file, source })
const REGISTERED = new Map([['future/holder.ts', 'why']])
const READ = 'try { go() } catch (oops) { say(oops.message) }'

test('every way a file reads the words of an error is refused', () => {
  const reads = [
    READ,
    'try { go() } catch (oops) { say(oops instanceof Error ? "" : String(oops)) }',
    'try { go() } catch (oops) { say(`not done: ${oops}`) }',
    'go().catch((oops) => { say((oops as Error).message) })',
    'const said = (oops: unknown) => oops?.detail',
    'const { message } = error',
    "const said = planningRefusal(oops)?.message ?? ''",
    'const answer = spaceWindowRefusal(oops)\nsay(answer.message)',
    "const said = participationRefusal(oops) ?? ''",
  ]
  for (const source of reads) {
    const found = scanServerWords([script(source)], new Map())
    assert.equal(found.length, 1, source)
    assert.match(found[0] ?? '', /^future\/holder\.ts: reads the service's own words/u)
  }
  const template = '<template><p>{{ error.message }}</p></template>'
  assert.equal(scanServerWords([script(template, 'future/Holder.vue')], new Map()).length, 1)
})

test('a failure worded by its code, a comment and the boundary itself pass', () => {
  const passes = [
    'try { go() } catch (oops) { say(writeFailure(oops, t)) }',
    "const code = planningRefusal(oops)?.code ?? ''",
    'const error = computed(() => comment.message() || failure.value)',
    'const failure = { message: t(key) }',
    '// say(error.message)',
  ]
  for (const source of passes) assert.deepEqual(scanServerWords([script(source)], new Map()), [])
  assert.deepEqual(scanServerWords([script(READ, 'shared/api/futureApi.ts')], new Map()), [])
  assert.deepEqual(scanServerWords([script(READ)], REGISTERED), [])
})

test('a registered file that reads no such words any more is refused', () => {
  assert.deepEqual(scanServerWords([script('const kept = 1')], REGISTERED), [
    "future/holder.ts: registered as reading the service's words, and gone",
  ])
})

// Read as the file loads, not in a test (`collectVueSources`).
const productFindings = scanServerWords(collectVueSources())

test('the product tree reads the words of a failure only where it is registered', () => {
  assert.deepEqual(productFindings, [])
})
