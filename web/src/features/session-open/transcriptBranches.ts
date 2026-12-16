import type {
  TranscriptChild,
  TranscriptEntry,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'

function latest(previous: string | null, at: string | null) {
  const next = Date.parse(at ?? '')
  if (!Number.isFinite(next)) return previous
  return previous && Date.parse(previous) >= next ? previous : at
}

/** A child id belongs to its parent and path, even if a different branch reuses it. */
export function branchKey({ client, session_id, via, agent_id }: TranscriptTarget) {
  return JSON.stringify([client, session_id, via, agent_id])
}

/**
 * Use the same names in the list, journal and return path. A journal can
 * mention a child with no session record. Keep that route for explicit
 * navigation, without requesting an automatic preview for it.
 */
export function transcriptBranches(
  children: readonly TranscriptChild[],
  entries: readonly TranscriptEntry[],
) {
  const found = new Map(
    children.map((child) => [branchKey(child.target), { ...child, recorded: true }]),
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
    })
  }
  return found
}
