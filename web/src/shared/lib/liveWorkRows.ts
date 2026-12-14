/**
 * The rows the side panel shows: the live-work frame as it arrived, and the rows a
 * newer frame no longer has, kept where they stood while they fade.
 *
 * The frame is in order and the client does not sort it. A row that left keeps its
 * place by the rows that stood before it when it left: it goes back after the nearest
 * of them still shown, so it neither jumps to an edge nor pushes the list about while
 * it fades. A space that left with its last row comes back at its key, as the frame
 * orders spaces.
 */
import type { LiveFrame, LiveSession } from '@/shared/api/liveFrameModel.ts'

type LiveSpace = LiveFrame['spaces'][number]
type LiveRow = LiveSpace['rows'][number]

/** A row as shown; `fading` when the frame no longer has it and it is let go after a while. */
export type ShownRow = LiveRow & { fading: boolean }

export interface ShownSpace extends Omit<LiveSpace, 'rows'> {
  rows: ShownRow[]
}

/** A row the frame dropped, with what it needs to stand where it stood. */
export interface DepartedRow {
  index: number
  /** The order is shared by all departures from this space in one frame. */
  order: readonly string[]
  row: LiveRow
  space: Pick<LiveSpace, 'key' | 'name' | 'projects' | 'default_project'>
}

/** Every row shown in `spaces`, in order, with its space, as a departure would record it. */
export function departures(
  shown: readonly ShownSpace[],
  next: LiveFrame,
): { departed: DepartedRow; reference: string }[] {
  const kept = new Set(next.spaces.flatMap((space) => space.rows.map((row) => row.reference)))
  const left: { departed: DepartedRow; reference: string }[] = []
  for (const space of shown) {
    const order = space.rows.map((row) => row.reference)
    const { key, name, projects, default_project } = space
    const origin = { key, name, projects, default_project }
    for (const [index, row] of space.rows.entries()) {
      if (kept.has(row.reference) || row.fading) continue
      left.push({
        reference: row.reference,
        departed: { space: origin, row, order, index },
      })
    }
  }
  return left
}

interface Link {
  row: ShownRow
  next?: Link
}

/**
 * Insert in departure order so that a restored predecessor can anchor the next row.
 * Index the links, not array positions: an insertion moves no other row or index.
 */
function restore(rows: ShownRow[], left: readonly DepartedRow[]): void {
  const links = new Map<string, Link>()
  const head: Pick<Link, 'next'> = {}
  let last = head
  for (const row of rows) {
    const link: Link = { row }
    last.next = link
    last = link
    links.set(row.reference, link)
  }
  for (const entry of left) {
    if (links.has(entry.row.reference)) continue
    let predecessor: Link | undefined
    for (let i = entry.index - 1; i >= 0 && !predecessor; i -= 1)
      predecessor = links.get(entry.order[i])
    const anchor = predecessor ?? head
    const link: Link = { row: { ...entry.row, fading: true }, next: anchor.next }
    anchor.next = link
    links.set(entry.row.reference, link)
  }
  rows.length = 0
  for (let link = head.next; link; link = link.next) rows.push(link.row)
}

/**
 * A session's row reports its own turn when known. The server's aggregate can be
 * working solely because of a child, whose presence the row counts separately.
 */
export function shownSessions(frame: LiveFrame | null, sessions: LiveSession[]) {
  const turns = frame?.turns
  if (!turns) return sessions
  return sessions.map((session) => {
    const turn = turns[session.session]
    return turn?.state === 'waiting' && session.state === 'working'
      ? { ...session, ...turn, asks: Boolean(turn.wait_reason) }
      : session
  })
}

/** The frame with the rows that left put back where they stood, muted. */
export function shownSpaces(
  frame: LiveFrame | null,
  departed: readonly DepartedRow[],
): ShownSpace[] {
  const spaces: ShownSpace[] = (frame?.spaces ?? []).map((space) => ({
    ...space,
    sessions: shownSessions(frame, space.sessions),
    rows: space.rows.map((row) => ({ ...row, fading: false })),
  }))
  if (!departed.length) return spaces
  const byKey = new Map(spaces.map((space) => [space.key, space]))
  const groups = new Map<string, DepartedRow[]>()
  for (const entry of departed) {
    const group = groups.get(entry.space.key)
    if (group) group.push(entry)
    else groups.set(entry.space.key, [entry])
  }
  const missing: ShownSpace[] = []
  for (const [key, entries] of groups) {
    let space = byKey.get(key)
    if (!space) {
      space = { ...entries[0].space, sessions: [], rows: [] }
      missing.push(space)
    }
    restore(space.rows, entries)
  }
  if (!missing.length) return spaces
  // Only the spaces no longer in the frame need ordering. Merge them at their keys.
  missing.sort((a, b) => (a.key < b.key ? -1 : 1))
  let cursor = 0
  const result: ShownSpace[] = []
  for (const space of spaces) {
    while (cursor < missing.length && missing[cursor].key < space.key) {
      result.push(missing[cursor])
      cursor += 1
    }
    result.push(space)
  }
  return result.concat(missing.slice(cursor))
}

/**
 * Whether a row or a session is work to follow now: a session at work on it, or one waiting
 * for a person that has not been silent for over four hours. The rest is held by a session at
 * work elsewhere, waits long, or is quiet, and the side panel folds it away.
 */
export function onView(live: { long: boolean; state: string | null }): boolean {
  return live.state === 'working' || (live.state === 'waiting' && !live.long)
}

/* A task without a known session is independent. A departing task must not hide a live one. */
export function firstInSession(seen: Set<string>, row: LiveRow | ShownRow): boolean {
  const id = row.executor?.session
  if (!id || ('fading' in row && row.fading)) return true
  if (seen.has(id)) return false
  seen.add(id)
  return true
}

/** Count the visible work in each space, excluding the tasks behind a session's first row. */
export function liveCount(frame: LiveFrame | null): number {
  if (frame === null) return 0
  let count = frame.elsewhere.filter((session) => onView(session)).length
  for (const space of frame.spaces) {
    const seen = new Set<string>()
    count += space.sessions.filter((session) => onView(session)).length
    count += space.rows.filter((row) => onView(row) && firstInSession(seen, row)).length
  }
  return count
}
