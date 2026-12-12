import { afterEach, expect, it, vi } from 'vitest'

import { fetchSkillProfile } from '@/shared/api/skillProfileApi.ts'

import { profileAnswer } from './fixtures/skillProfile.ts'
import { requestUrl } from './support/request.ts'

afterEach(() => vi.unstubAllGlobals())

function request(body: unknown, status = 200) {
  const reading = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }))
  vi.stubGlobal('fetch', reading)
  return reading
}

const read = () => fetchSkillProfile('journal', new AbortController().signal)

it('reads one project without any usage filters and keeps same-name installations apart', async () => {
  const answer = profileAnswer('journal')
  const reading = request(answer)
  await expect(read()).resolves.toEqual(answer.profile)
  const url = new URL(requestUrl(reading.mock.calls[0]?.[0] ?? ''), 'https://example.test')
  expect(url.pathname).toBe('/api/analytics/skill-profile')
  expect([...url.searchParams]).toEqual([['project', 'journal']])
})

it('rejects a stale response or a duplicate source and distinguishes missing from failed', async () => {
  request(profileAnswer('other'))
  await expect(read()).rejects.toThrow('unexpected project')
  const answer = profileAnswer('journal')
  const client = answer.profile.clients[1]
  if (!client) throw new Error('Expected the Codex installations')
  client.entries.push(...client.entries.slice(0, 1))
  request(answer)
  await expect(read()).rejects.toThrow('duplicate installation')
  request({}, 404)
  await expect(read()).resolves.toBeNull()
  request({}, 500)
  await expect(read()).rejects.toThrow('HTTP 500')
})
