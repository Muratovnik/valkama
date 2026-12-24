/**
 * The conversations the left panel lists, over every space at once: one row for a session however
 * many tasks it holds, and one for a task no session is behind, pinned or started and not heard
 * from yet, so nothing the live-work frame says of current work is left out.
 *
 * What asks a person comes first, since a person alone ends that wait. Then the pinned, by their
 * number, so each stands where it stood; then the freshest first: the sessions at work, by when
 * they began, and the rest, by when they last did something. A task's own time counts only where
 * the session behind it gives none, as another session's comment moves it.
 */
import type { Executor } from '@/shared/api/executorModel.ts'
import type { LiveFrame, LiveSession } from '@/shared/api/liveFrameModel.ts'
import type { WaitReason } from '@/shared/api/liveWorkModel.ts'
import type { ShownRow, ShownSpace } from '@/shared/lib/liveWorkRows.ts'
import { holdsTerm } from '@/shared/lib/textFold.ts'

/**
 * What a row says it is doing. `agents` is a session whose own turn is over while its agents work
 * on; `turnComplete` is confirmed by the session's own turn, and `waiting` is no sign of work
 * without that; `idle` is a pinned task nobody works on, and `ended` one the frame dropped.
 */
type ConversationState =
  'agents' | 'asks' | 'ended' | 'idle' | 'quiet' | 'turnComplete' | 'waiting' | 'working'

interface Doing {
  since: string | null
  state: ConversationState
  reason?: WaitReason
}

export interface Conversation extends Doing {
  agents: number
  client: Executor['family']
  folder: string
  fresh: string
  key: string
  /** Its tasks a person pinned, which keep the row near the top. */
  pinned: ShownRow[]
  /** Null for a task no session is behind. */
  session: string | null
  /** Its space's name and key, both empty outside every space. */
  space: string
  spaceKey: string
  /** What it holds now, the one it works on first. */
  tasks: ShownRow[]
  /** The name the frame gives it; the client's own is asked for by its id. */
  title: string | null
}

type Turns = LiveFrame['turns']
type Live = Pick<ShownRow, 'agents' | 'asks' | 'since' | 'state' | 'wait_reason'>

interface Group {
  client: Executor['family']
  entry: LiveSession | null
  key: string
  rows: ShownRow[]
  session: string | null
  space: string
  spaceKey: string
}

const TASK_ORDER = ['working', 'waiting', 'held', 'quiet']
const orderOf = (row: ShownRow) =>
  row.asks ? -1 : TASK_ORDER.indexOf(row.state ?? '') + 1 || TASK_ORDER.length + 1

function latest(times: readonly (string | null)[]): string {
  let last = ''
  for (const time of times) if (time && time > last) last = time
  return last
}

/** What the row's own records say where no turn of the session is known. */
function byRecords(lives: readonly Live[], rows: readonly ShownRow[]): Doing {
  const of = (state: string) => lives.find((live) => live.state === state)
  const working = of('working')
  if (working) return { state: 'working', since: working.since }
  const still = of('waiting') ?? of('held')
  if (still) return { state: 'waiting', since: still.since }
  const quiet = rows.find((row) => row.state === 'quiet')
  return quiet
    ? { state: 'quiet', since: quiet.quiet_since }
    : { state: rows.length ? 'idle' : 'ended', since: null }
}

function doing({ entry, rows, session }: Group, turns: Turns, agents: number): Doing {
  const standing = rows.filter((row) => !row.fading)
  const lives: Live[] = [...(entry ? [entry] : []), ...standing]
  if (!lives.length) return { state: 'ended', since: null }
  const turn = session ? turns?.[session] : undefined
  if (turn?.state === 'working') return { state: 'working', since: turn.since }
  if (turn?.wait_reason) return { state: 'asks', since: turn.since, reason: turn.wait_reason }
  const asking = lives.find((live) => live.asks)
  if (asking) return { state: 'asks', since: asking.since, reason: asking.wait_reason }
  if (!turn) return byRecords(lives, standing)
  return agents
    ? { state: 'agents', since: turn.since }
    : { state: 'turnComplete', since: turn.since }
}

function conversation(group: Group, turns: Turns): Conversation {
  const { client, entry, key, session, space, spaceKey } = group
  const standing = group.rows.filter((row) => !row.fading)
  const agents = [...standing, ...(entry ? [entry] : [])].reduce((sum, one) => sum + one.agents, 0)
  const now = doing(group, turns, agents)
  const tasks = [...(standing.length ? standing : group.rows)].sort(
    (a, b) => orderOf(a) - orderOf(b) || b.updated_at.localeCompare(a.updated_at),
  )
  return {
    ...now,
    agents,
    client,
    folder: entry?.folder ?? '',
    fresh: now.since ?? latest(tasks.map((row) => row.updated_at)),
    key,
    pinned: standing.filter((row) => row.pinned),
    session,
    space,
    spaceKey,
    tasks,
    title: entry?.title ?? null,
  }
}

/** A row that is in the frame only as the parent of others is nobody's work. */
const stands = (row: ShownRow) => row.state !== null || row.pinned

const RANK: Partial<Record<ConversationState, number>> = { working: 2, agents: 2 }
function rank({ pinned, state }: Conversation) {
  if (state === 'asks') return 0
  return pinned.length ? 1 : (RANK[state] ?? 3)
}
const numberOf = (row: ShownRow) => Number(row.reference.slice(row.reference.lastIndexOf('-') + 1))
function byPlace(a: Conversation, b: Conversation) {
  const [place, other] = [rank(a), rank(b)]
  if (place !== other) return place - other
  if (place === 1)
    return a.spaceKey.localeCompare(b.spaceKey) || numberOf(a.pinned[0]) - numberOf(b.pinned[0])
  return b.fresh.localeCompare(a.fresh) || a.key.localeCompare(b.key)
}

export function conversations(
  spaces: readonly ShownSpace[],
  elsewhere: readonly LiveSession[],
  turns: Turns,
): Conversation[] {
  const groups = new Map<string, Group>()
  function groupOf(key: string, group: Omit<Group, 'entry' | 'key' | 'rows'>) {
    const known = groups.get(key)
    if (known) return known
    const next: Group = { ...group, key, entry: null, rows: [] }
    groups.set(key, next)
    return next
  }
  const put = (session: LiveSession, space = '', spaceKey = '') => {
    const { executor, session: id } = session
    groupOf(`session:${id}`, { client: executor.family, session: id, space, spaceKey }).entry =
      session
  }
  for (const { key: spaceKey, name: space, rows, sessions } of spaces) {
    for (const row of rows) {
      if (!stands(row)) continue
      const session = row.executor?.session ?? null
      const key = session === null ? `item:${row.reference}` : `session:${session}`
      const client = row.executor?.family ?? ''
      groupOf(key, { client, session, space, spaceKey }).rows.push(row)
    }
    for (const session of sessions) put(session, space, spaceKey)
  }
  for (const session of elsewhere) put(session)
  return [...groups.values()].map((group) => conversation(group, turns)).sort(byPlace)
}

/** Whether the row answers a search: by its name, its tasks, its folder, its space or its id. */
export function holdsWords(row: Conversation, name: string, query: string): boolean {
  if (!query) return true
  const words = [name, row.folder, row.space, row.session ?? '']
  for (const { reference, title } of row.tasks) words.push(reference, title)
  return words.some((word) => word && holdsTerm(word, query))
}

/** The sessions at work now or asking a person: what the closed list's button counts. */
export const underWay = (rows: readonly Conversation[]) =>
  rows.filter(({ state }) => state === 'asks' || state === 'working' || state === 'agents').length
