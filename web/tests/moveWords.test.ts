/**
 * What the board says of a move the server refused, or never answered. The oracle is the reader's
 * question: the tile is back in its column by then and the notice stands away from it, so the
 * words name the card and the state it was to go to, and then the reason. A move with no answer
 * may have been written, so nothing says that it was not made.
 */
import { afterEach, expect, it, vi } from 'vitest'

import { moveWords } from '@/pages/planning/utils/moveWords.ts'

import { transitionWorkItem } from '@/shared/api/planningApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { withSecurityBootstrap } from './support/request.ts'

const { t } = createAppI18n('en').global
const words = moveWords(
  (key, values = {}) => t(key, values),
  (key) => ({ dev: 'In progress' })[key] ?? key,
)

/** The words for a move that ends as `answer` does. */
async function said(answer: () => Promise<Response>) {
  vi.stubGlobal('fetch', withSecurityBootstrap(answer))
  const move = { id: 'MAIN-12', state: 'dev', expected_revision: 3 }
  const failure: unknown = await transitionWorkItem(move).catch((error: unknown) => error)
  return words.failure(failure, { reference: 'MAIN-12', state: 'dev' })
}
const refused = (code: string, message: string) => async () =>
  Response.json({ error: { code, message } }, { status: 409 })

afterEach(() => vi.unstubAllGlobals())

it('names the card, where it was to go and what the refusal asks for', async () => {
  const guard = '[executor] MAIN-12 has no executor: claim the item'
  expect(await said(refused('workflow_guard', guard))).toBe(
    'MAIN-12 was not moved to “In progress”. Nobody has taken the work yet: take it yourself, or an agent will take it.',
  )
  expect(await said(refused('revision_conflict', 'stale'))).toMatch(
    /^MAIN-12 was not moved to “In progress”\. The work changed before the move reached it\./u,
  )
})

it('does not say that a move with no answer was not made', async () => {
  const words = await said(() => Promise.reject(new TypeError('Failed to fetch')))
  expect(words).toMatch(/^MAIN-12, the move to “In progress”\. \S/u)
  expect(words).not.toContain('was not moved')
})
