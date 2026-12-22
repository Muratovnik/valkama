/**
 * A space's rows and sessions of the frame as the side panel lists them: the work to follow
 * now, folds of the rest, and the pinned items apart.
 *
 * The list is there to follow running work at a glance, so only what a session is working on,
 * or waits at for less than four hours, stands in it (`onView`): items and the sessions that
 * are on no item, in one run. A row that asks a person comes first, since it is the wait a
 * person can end now; then the freshest first, an item by when it last changed and a session
 * by when it began what it does now. Two of one second stand items first, by number, and
 * sessions as the frame sent them.
 *
 * When several active items share a session, only its first stands on view. The others
 * open together under the active rows. The rest folds under three rows, each named by what it holds and in the same order: the
 * items held by a session at work on others, what has waited for over four hours, items and
 * sessions, and the items silent for over a day, each freshest first; among the long waits,
 * as in the work on view, a row that asks a person stands first. A pinned item that is not
 * on view stands with the pinned, by number, since a person put it there to find it again.
 * An item that is in the frame only as the parent of others is no row of its own: its title
 * is said with its rows, which is where a goal's name helps. A row that left the frame and
 * fades keeps the place its last state gave it.
 */
import type { LiveSession } from '@/shared/api/liveFrameModel.ts'
import { conversationLabels } from '@/shared/lib/actor.ts'
import { firstInSession, onView } from '@/shared/lib/liveWorkRows.ts'
import type { ShownRow, ShownSpace } from '@/shared/lib/liveWorkRows.ts'
import { holdsTerm } from '@/shared/lib/textFold.ts'

/** An item as the list draws it, with the title of the item it belongs to, if any. */
export interface ItemEntry {
  /** The parent's title, said with the row's own; null for a row with no parent. */
  goal: string | null
  kind: 'item'
  row: ShownRow
}

/** A session on no item, as the list draws it. */
interface SessionEntry {
  kind: 'session'
  session: LiveSession
  /** Distinguishes two names that would otherwise read alike. */
  identity?: string
  /** The folder is the space's main project, which the heading over the row stands for. */
  mainFolder?: boolean
}

export type LiveEntry = ItemEntry | SessionEntry

export interface LiveList {
  /** Held by a session at work on others, and not pinned. */
  held: ItemEntry[]
  /** Working, or waiting for less than four hours: items and sessions, asking first. */
  live: LiveEntry[]
  /** Waiting for over four hours, items not pinned and sessions, asking first. */
  long: LiveEntry[]
  /** Pinned and not on view, by number. */
  pinned: ItemEntry[]
  /** Silent for over a day, and not pinned. */
  quiet: ItemEntry[]
  related: ItemEntry[]
}

/** A row's number as the list prints it under its space's name: the key is already said. */
export function rowNumber(reference: string): string {
  return reference.slice(reference.lastIndexOf('-') + 1)
}

const numberOf = (entry: ItemEntry) => Number(rowNumber(entry.row.reference))

const byNumber = (first: ItemEntry, second: ItemEntry) => numberOf(first) - numberOf(second)

const freshness = (entry: LiveEntry) =>
  entry.kind === 'item' ? entry.row.updated_at : entry.session.since

const asks = (entry: LiveEntry) => (entry.kind === 'item' ? entry.row.asks : entry.session.asks)

/** Freshest first; two of one second items first by number, sessions as they came. */
function byFreshness(first: LiveEntry, second: LiveEntry) {
  const [one, other] = [freshness(first), freshness(second)]
  if (one !== other) return one < other ? 1 : -1
  if (first.kind === 'item' && second.kind === 'item') return byNumber(first, second)
  if (first.kind === second.kind) return 0
  return first.kind === 'item' ? -1 : 1
}

const asking = (first: LiveEntry, second: LiveEntry) =>
  Number(asks(second)) - Number(asks(first)) || byFreshness(first, second)

/** Where an item stands: on view, with the pinned, or in the fold its state names. */
function placeOf(list: LiveList, row: ShownRow): ItemEntry[] | LiveEntry[] | undefined {
  if (onView(row)) return list.live
  if (row.pinned) return list.pinned
  switch (row.state) {
    case 'held': {
      return list.held
    }
    case 'waiting': {
      return list.long
    }
    case 'quiet': {
      return list.quiet
    }
    default: {
      return undefined
    }
  }
}

/** Names starting alike can look identical after clipping. Use the same short session
 * identity in both lists for any such group, even when their endings differ. */
export function conversationIdentities<T>(
  rows: readonly T[],
  label: (row: T) => string,
  id: (row: T) => string,
) {
  const beginning = (row: T) => label(row).toLowerCase().slice(0, 16)
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const row of rows) {
    const name = beginning(row)
    if (seen.has(name)) repeated.add(name)
    seen.add(name)
  }
  const identity = conversationLabels(rows.map((row) => id(row)))
  return (row: T) => (repeated.has(beginning(row)) ? identity(id(row)) : undefined)
}

const comparable = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replaceAll(/[-_\s]+/gu, ' ')

/**
 * The names of the project a space's work is in unless a row says otherwise: its default one, or
 * the only one it has. The space's own name counts only while it has no other project to mean.
 */
function mainProjectNames(space: ShownSpace | undefined): Set<string> {
  const projects = space?.projects ?? []
  const only = projects.length === 1 ? projects[0] : undefined
  const main = projects.find((each) => each.project_id === space?.default_project) ?? only
  const names = [main?.project_id, main?.display_name, only && space?.name]
  return new Set(names.flatMap((name) => (name ? [comparable(name)] : [])))
}

function appendSessions(list: LiveList, sessions: readonly LiveSession[], space?: ShownSpace) {
  const main = mainProjectNames(space)
  const identity = conversationIdentities(
    sessions,
    (session) => session.title ?? session.folder,
    (session) => session.session,
  )
  for (const session of sessions) {
    const entry: SessionEntry = {
      kind: 'session',
      session,
      identity: identity(session),
      mainFolder: main.has(comparable(session.folder)),
    }
    if (onView(session)) list.live.push(entry)
    else list.long.push(entry)
  }
}

export function liveList(
  rows: readonly ShownRow[],
  sessions: readonly LiveSession[] = [],
  space?: ShownSpace,
): LiveList {
  const titles = new Map(rows.map((row) => [row.reference, row.title]))
  const list: LiveList = { live: [], related: [], held: [], long: [], quiet: [], pinned: [] }
  for (const row of rows) {
    const entry: ItemEntry = {
      kind: 'item',
      row,
      goal: row.parent === null ? null : (titles.get(row.parent) ?? null),
    }
    placeOf(list, row)?.push(entry)
  }
  appendSessions(list, sessions, space)
  const seen = new Set<string>()
  list.live = list.live.sort(asking).filter((entry) => {
    if (entry.kind === 'session' || firstInSession(seen, entry.row)) return true
    list.related.push(entry)
    return false
  })
  list.held.sort(byFreshness)
  list.long.sort(asking)
  list.quiet.sort(byFreshness)
  list.pinned.sort(byNumber)
  return list
}

/** Filter the ordered snapshot. Derive a task’s parent from the full list even if that
 * parent does not match. A match on the space itself shows all of its work. */
export function matchingWork(list: LiveList, query: string, space = ''): LiveList {
  if (!query || holdsTerm(space, query)) return list
  const matches = (entry: LiveEntry) => {
    const words =
      entry.kind === 'item'
        ? [
            entry.row.reference,
            entry.row.title,
            entry.goal,
            entry.row.executor?.family,
            entry.row.executor?.session,
          ]
        : [
            entry.session.title,
            entry.session.folder,
            entry.session.executor.family,
            entry.session.session,
          ]
    return words.some((word) => word && holdsTerm(word, query))
  }
  return {
    live: list.live.filter((entry) => matches(entry)),
    related: list.related.filter((entry) => matches(entry)),
    held: list.held.filter((entry) => matches(entry)),
    long: list.long.filter((entry) => matches(entry)),
    quiet: list.quiet.filter((entry) => matches(entry)),
    pinned: list.pinned.filter((entry) => matches(entry)),
  }
}
