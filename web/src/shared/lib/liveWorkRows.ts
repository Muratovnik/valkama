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
  /** The rows that stood before it in its space, nearest first. */
  before: readonly string[]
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
    for (const [index, { fading, ...row }] of space.rows.entries()) {
      if (kept.has(row.reference) || fading) continue
      left.push({
        reference: row.reference,
        departed: {
          space: {
            key: space.key,
            name: space.name,
            projects: space.projects,
            default_project: space.default_project,
          },
          row,
          before: order.slice(0, index).reverse(),
        },
      })
    }
  }
  return left
}

function spaceAt(spaces: ShownSpace[], departed: DepartedRow): ShownSpace {
  const found = spaces.find((space) => space.key === departed.space.key)
  if (found) return found
  const space: ShownSpace = { ...departed.space, sessions: [], rows: [] }
  const after = spaces.findIndex((other) => other.key > space.key)
  spaces.splice(after === -1 ? spaces.length : after, 0, space)
  return space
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
  for (const entry of departed) {
    const space = spaceAt(spaces, entry)
    if (space.rows.some((row) => row.reference === entry.row.reference)) continue
    const anchor = entry.before
      .map((reference) => space.rows.findIndex((row) => row.reference === reference))
      .find((index) => index !== -1)
    space.rows.splice(anchor === undefined ? 0 : anchor + 1, 0, { ...entry.row, fading: true })
  }
  return spaces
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
