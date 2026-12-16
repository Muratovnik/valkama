import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from 'vitest'

import { customArgv } from '@/features/session-open/openPlan.ts'

interface Samples {
  samples: { argv: string[]; template: string }[]
  values: { cwd: string; session: string; session_cwd: string }
}

/**
 * The owner's own command is split and filled twice: here, to copy it in a browser, and
 * in the desktop app, to run it. `desktop/session_opener.test.js` reads the same samples,
 * so the two give one argv for each template: `{cwd}` the mapped root, `{session_cwd}`
 * the session's folder.
 */
const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('./fixtures/custom-command-samples.json', import.meta.url)),
    'utf8',
  ),
) as Samples

test("the owner's template is split and filled as the app does it", () => {
  assert.ok(fixture.samples.length >= 6)
  assert.notEqual(fixture.values.cwd, fixture.values.session_cwd)
  for (const sample of fixture.samples)
    assert.deepEqual(customArgv(sample.template, fixture.values), sample.argv, sample.template)
})
