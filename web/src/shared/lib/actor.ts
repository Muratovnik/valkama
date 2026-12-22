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

export function actorName(raw: string): string {
  return splitActor(raw).name
}

export function actorSession(raw: string): string {
  return splitActor(raw).session
}

/**
 * How many characters of a session id tell two holders apart at a glance: its
 * first two groups. Codex ids are UUIDv7, whose first 48 bits are the start
 * time in milliseconds, so the first group alone repeats for sessions started
 * within about a minute of each other.
 */
const SESSION_PREFIX = 13

/** The start of a session id, as every surface prints it; the whole id is for a tooltip or a link. */
export function sessionStart(session: string): string {
  return session.slice(0, SESSION_PREFIX)
}

/** Repeated references to one id count once. Preserve ordinary starts and never
 * let a generated abbreviation impersonate a literal id or another start. */
export function distinctIdLabels(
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

/** Leave room for the last four characters within a session's usual width. */
export const sessionLabels = (ids: Iterable<string>) => distinctIdLabels(ids, sessionStart, 8)

/** Navigation leads with the tail so conversations begun together differ immediately. */
export const conversationLabels = (ids: Iterable<string>) =>
  distinctIdLabels(ids, (value) => value.slice(-8), 6)

/**
 * Who holds a work item or a step, as every surface prints it. The server
 * names a holder whose client proved its session `claude (session 5937…)`,
 * so two sessions of one client read as two holders: the name, then the
 * start of the session id. A holder with no session is its name alone.
 */
export function holderName(raw: string, sessionLabel?: string): string {
  const { name, session } = splitActor(raw)
  return session && name !== raw.trim()
    ? `${name} · ${sessionLabel ?? sessionStart(session)}`
    : name
}

/** What a read says a session goes by; the folder stands in where its client gave it no title. */
export interface NamedSession {
  session: string
  client?: string | null
  folder?: string | null
  title?: string | null
}

/**
 * What a person knows a session by, on every surface that names one: its title in its client. One
 * with no title is its folder, as the live list has it, with the start of its id, since several
 * sessions stand in one folder; its client stands in for a folder nobody knows.
 */
export function conversationName({ client = '', folder, session, title }: NamedSession): string {
  return title || sessionName(folder || (client ?? ''), session)
}

/** A session no holder names, as a holder of it would print: its client, if known, and its start. */
export function sessionName(client: string, session: string): string {
  const start = sessionStart(session)
  return client ? `${client} · ${start}` : start
}
