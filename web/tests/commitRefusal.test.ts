/**
 * What a reader is told when the server refuses to show a commit: the words of its answer, which
 * names them in `error`, and a plain answer as it is.
 */
import { afterEach, expect, it, vi } from 'vitest'

import { fetchCommit } from '@/shared/api/api.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'

vi.mock('@/shared/api/secureFetch.ts', () => ({ secureFetch: vi.fn() }))

afterEach(() => vi.clearAllMocks())

it.each([
  ['{"error":"git did not answer in 6 seconds; ask again"}', 503],
  ['git did not answer in 6 seconds; ask again', 503],
])('says %s in the words of the refusal', async (body, status) => {
  vi.mocked(secureFetch).mockResolvedValue(new Response(body, { status }))
  await expect(fetchCommit('alpha', 'abc1234')).rejects.toThrow(
    '503 git did not answer in 6 seconds; ask again',
  )
})
