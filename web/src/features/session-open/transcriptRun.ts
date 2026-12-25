import { toolKind, toolServer } from '@/features/session-open/toolWords.ts'
import type { ToolKind } from '@/features/session-open/toolWords.ts'
import type { ConversationRow } from '@/features/session-open/transcriptRows.ts'

import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'
import { MINUTE_MS } from '@/shared/lib/useMinuteClock.ts'

type Translate = (key: string, named: Record<string, unknown>, plural: number) => string

/** What asked the reader comes first, then what changed something, what only looked after. */
const ORDER: readonly ToolKind[] = [
  'ask',
  'edit',
  'command',
  'read',
  'search',
  'web',
  'agent',
  'other',
]
const NAMED = 3

/** The outcome of a call that a reader may have to act on; the ordinary ones say nothing. */
export function callOutcome({ entry, result, waiting }: ConversationRow) {
  if ((entry.status ?? result?.status) === 'error') return 'error'
  if (waiting) return toolKind(entry.name) === 'ask' ? 'asks' : 'waiting'
  return entry.kind === 'tool' && !result && !entry.status ? 'unknown' : undefined
}

/**
 * A run of calls in one phrase: «3 правки, 5 команд, ещё 6». Calls of one server are named by
 * it. At most three parts, so the phrase stays a phrase.
 */
export function runPhrase(members: readonly ConversationRow[], t: Translate) {
  const counts = new Map<ToolKind, number>()
  const servers = new Set<string>()
  for (const { entry } of members) {
    const kind = toolKind(entry.name)
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    if (kind === 'other') servers.add(toolServer(entry.name))
  }
  const server = servers.size === 1 ? [...servers][0] : ''
  const kinds = ORDER.flatMap((kind) => {
    const count = counts.get(kind)
    return count ? [{ kind, count }] : []
  })
  const named = kinds.length > NAMED ? kinds.slice(0, NAMED - 1) : kinds
  const rest = members.length - named.reduce((sum, { count }) => sum + count, 0)
  const words = named.map(({ kind, count }) =>
    kind === 'other' && server
      ? t('transcript.run.server', { count, name: server }, count)
      : t(`transcript.run.${kind}`, { count }, count),
  )
  if (rest) words.push(t('transcript.run.more', { count: rest }, rest))
  return words.join(', ')
}

/**
 * The call a conversation ends with and is still waiting for, as of `now`. The page carries only
 * the tool's description: arguments take a request of their own, even in a live conversation. A
 * question stands until it is answered; any other call is news for a minute.
 */
export function openCall(last: TranscriptEntry | undefined, now: number) {
  if (last?.kind !== 'tool' || last.status || !last.at) return null
  const at = Date.parse(last.at)
  const age = now - at
  return age >= 0 && (age < MINUTE_MS || toolKind(last.name) === 'ask')
    ? { at, description: last.text, name: last.name ?? '' }
    : null
}
