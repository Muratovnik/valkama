/**
 * Agents sign claims and events as "name (session 1baa03d7)", and some of them
 * as "name session 1baa03d7" with no brackets. That habit is useful provenance
 * but wrong typography: the name column must show a name, and the session belongs
 * in the session slot. This is the one parser every surface uses, so the split
 * cannot drift between components.
 */

export interface ActorParts {
  name: string
  /** Session id or prefix carried inside the actor string, '' when none. */
  session: string
}

const ACTOR_SESSION =
  /^(.*?)[\s·—-]*(?:[([]\s*(?:session|сессия)[:#\s]*([0-9a-f][0-9a-f-]{5,})\s*[)\]]|(?:^|\s)(?:session|сессия)[:#\s]+([0-9a-f][0-9a-f-]{5,}))$/i

export function splitActor(raw: string): ActorParts {
  const value = typeof raw === 'string' ? raw.trim() : ''
  const match = ACTOR_SESSION.exec(value)
  if (!match) return { name: value, session: '' }
  const name = match[1].trim()
  const session = match[2] ?? match[3]
  // "(session x)" with no name before it stays as it was written: an empty
  // executor column would claim nobody holds the work.
  return name ? { name, session } : { name: value, session }
}

/** What the service signs the records of its own with. */
const SERVICE = 'valkama'

export function actorName(raw: string): string {
  const { name } = splitActor(raw)
  return name === SERVICE ? 'Valkama' : name
}

export function actorSession(raw: string): string {
  return splitActor(raw).session
}

/** Repeated references to one id count once. Preserve ordinary starts and never
 * let a generated abbreviation impersonate a literal id or another start. */
function distinctIdLabels(
  ids: Iterable<string>,
  start: (id: string) => string,
  headLength?: number,
) {
  const all = new Set(ids)
  const starts = new Map<string, number>()
  for (const id of all) {
    const prefix = start(id)
    starts.set(prefix, (starts.get(prefix) ?? 0) + 1)
  }
  const labels = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const id of all) {
    const prefix = start(id)
    if (starts.get(prefix) === 1) {
      labels.set(id, prefix)
      continue
    }
    labels.set(id, id)
    if (!headLength || id.length <= headLength + 5) continue
    const label = `${id.slice(0, headLength)}…${id.slice(-4)}`
    if (all.has(label) || starts.has(label)) continue
    const previous = owners.get(label)
    if (previous !== undefined) {
      labels.set(previous, previous)
      continue
    }
    owners.set(label, id)
    labels.set(id, label)
  }
  return (id: string) => labels.get(id) ?? id
}

/** Navigation leads with the tail so conversations begun together differ immediately. */
export const conversationLabels = (ids: Iterable<string>) =>
  distinctIdLabels(ids, (value) => value.slice(-8), 6)
