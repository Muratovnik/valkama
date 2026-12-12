/** Installation addresses are labels relative to a client, a user or the selected project. */
import { boundedText, parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { invalid } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const installation = strictObject({
  name: boundedText(/^[\p{L}\p{N}_.+:-]+$/u, 384),
  location: boundedText(/^(?:[\w.+-]+\/)+SKILL\.md$/u, 768),
  source: z.enum(['agents', 'bundled', 'plugin', 'project', 'user']),
  plugin: boundedText(/^[\w.+-]+@[\w.+-]+$/u, 257).nullable(),
  state: z.enum([
    'off',
    'on',
    'unknown',
    'name-only',
    'user-invocable-only',
    'model-only',
    'shadowed',
  ]),
  rule: z.enum([
    'default',
    'user',
    'local',
    'project',
    'path',
    'name',
    'metadata',
    'unknown',
    'personal',
  ]),
})

const client = strictObject({
  client: z.enum(['claude', 'codex']),
  status: z.enum(['ready', 'absent', 'partial', 'unavailable']),
  entries: z.array(installation).max(512),
})

const answer = strictObject({
  interface_version: z.literal('valkama-analytics-api'),
  profile: strictObject({
    project: z.string(),
    clients: z.array(client).length(2),
  }),
})

export type SkillInstallation = z.infer<typeof installation>
export type SkillClient = z.infer<typeof client>

export async function fetchSkillProfile(project: string, signal: AbortSignal) {
  const path = '/api/analytics/skill-profile'
  const query = new URLSearchParams({ project })
  const { response, payload } = await readJsonResponse(`${path}?${query}`, { signal })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  const { profile } = parseContract(answer, payload, 'analytics.profile', invalid)
  if (profile.project !== project || profile.clients[0]?.client === profile.clients[1]?.client)
    return invalid('analytics.profile', 'unexpected project or clients')
  for (const { entries } of profile.clients) {
    const keys = new Set(entries.map(({ source, location }) => `${source}:${location}`))
    if (keys.size !== entries.length) return invalid('analytics.profile', 'duplicate installation')
  }
  return profile
}
