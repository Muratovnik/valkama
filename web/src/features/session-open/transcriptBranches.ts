import type {
  TranscriptChild,
  TranscriptEntry,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { HOUR } from '@/shared/lib/timeSpan.ts'

function latest(previous: string | null, at: string | null) {
  const next = Date.parse(at ?? '')
  if (!Number.isFinite(next)) return previous
  return previous && Date.parse(previous) >= next ? previous : at
}

/** A child id belongs to its parent and path, even if a different branch reuses it. */
export function branchKey({ client, session_id, via, agent_id }: TranscriptTarget) {
  return JSON.stringify([client, session_id, via, agent_id])
}

/** An agent of a conversation, as every place that names it draws it. */
export interface TranscriptBranch extends TranscriptChild {
  recorded: boolean
  /** At work now: not ended, not long silent, and launched by a conversation that is live itself. */
  running: boolean
}

/**
 * How long an agent may give no sign before it no longer runs, as the service counts one
 * (`SUBAGENT_SILENT`): an agent that was cut off leaves no end of its own.
 */
const SILENT_MS = 2 * HOUR
export const longSilent = (last: string | null = '') =>
  last !== null && Date.now() - Date.parse(last) > SILENT_MS

/**
 * Use the same names in the list, journal and return path. A journal can
 * mention a child with no session record. Keep that route for explicit
 * navigation, without requesting an automatic preview for it.
 */
export function transcriptBranches(
  children: readonly TranscriptChild[],
  entries: readonly TranscriptEntry[],
  live: boolean,
) {
  const found = new Map<string, TranscriptBranch>(
    children.map((child) => [
      branchKey(child.target),
      {
        ...child,
        recorded: true,
        running: live && !child.ended_at && !longSilent(child.last_activity_at),
      },
    ]),
  )
  for (const { child, name = '', at = null } of entries) {
    if (!child?.agent_id) continue
    const key = branchKey(child)
    const known = found.get(key)
    if (known) {
      if (!known.label) known.label = name
      if (!known.recorded) known.last_activity_at = latest(known.last_activity_at, at)
      continue
    }
    found.set(key, {
      target: { ...child, agent_id: child.agent_id },
      label: name,
      last_activity_at: latest(null, at),
      ended_at: null,
      recorded: false,
      running: false,
    })
  }
  return found
}
