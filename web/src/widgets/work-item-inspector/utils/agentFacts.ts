import type { Executor } from '@/shared/api/executorModel.ts'
import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { agoWords, spanWords } from '@/shared/lib/timeSpan.ts'
import type { SpanWords } from '@/shared/lib/timeSpan.ts'

/** The usual length before comparing the rows in a list. */
const AGENT_ID_START = 8

/** The start of an agent's id, as its row and its run print it; a session prints its own. */
export const agentIdStart = (id: string) => id.slice(0, AGENT_ID_START)

/** The catalog's words and the locale's dates, handed in so this stays pure. */
export interface TimeWords extends SpanWords {
  clock: (date: Date) => string
  day: (date: Date) => string
  year: (date: Date) => string
}

interface AgentMoment {
  /** The stored time, for `<time datetime>`. */
  at: string
  /** With its date whatever the distance, for the tooltip. */
  full: string
  /** Omit the date when it is understood from today or the start of the row. */
  text: string
}

interface AgentFacts {
  /** The last sign of activity after the start, when there is one and no end. */
  activity: AgentMoment | null
  /** How long ago that was. */
  ago: string
  /** From the start to the end or to the last sign: never to now, which nothing shows. */
  elapsed: string
  ended: AgentMoment | null
  /** How long ago it started, when nothing since says more. */
  quiet: string
  started: AgentMoment | null
}

interface AgentGroup {
  agents: WorkItemAgent[]
  /** What a press on the parent reaches; null where nothing opens it. */
  executor: Executor | null
  /** The parent session, as much of it as tells it from its siblings beside its whole id. */
  session: string
}

/**
 * The rows under the parent session each of them opens, in the order the read gives them:
 * the parent of the newest row first, and the rows of one parent as they came. A row with
 * no way to a session still stands with its parent, which it names on its own.
 */
export function agentsByParent(agents: readonly WorkItemAgent[]): AgentGroup[] {
  const groups = new Map<string, AgentGroup>()
  for (const agent of agents) {
    const session = agent.executor?.session || agent.session_id
    const group = groups.get(session) ?? {
      agents: [],
      executor: null,
      session,
    }
    group.agents.push(agent)
    if (agent.executor?.session) group.executor = agent.executor
    groups.set(session, group)
  }
  return [...groups.values()]
}

function moment(at: string, now: number, words: TimeWords, relativeTo = now): AgentMoment {
  const date = new Date(at)
  const full = words.year(date)
  let text = full
  if (date.toDateString() === new Date(relativeTo).toDateString()) text = words.clock(date)
  else if (date.getFullYear() === new Date(now).getFullYear()) text = words.day(date)
  return { at, full, text }
}

/**
 * What one row says about an agent's time, and no more than the record shows.
 *
 * An end is said only when one was recorded. Without one, the last sign of
 * activity is what there is, and an agent that gave none since its start says that
 * instead of a span of no length that would read as having just begun.
 */
export function agentFacts(agent: WorkItemAgent, now: number, words: TimeWords): AgentFacts {
  const started = agent.started_at ? moment(agent.started_at, now, words) : null
  const startAt = started ? Date.parse(started.at) : null
  const ended = agent.ended_at ? moment(agent.ended_at, now, words, startAt ?? now) : null
  const last = agent.last_activity_at
  const activity =
    !ended && last && (startAt === null || Date.parse(last) > startAt)
      ? moment(last, now, words, startAt ?? now)
      : null
  const until = ended ?? activity
  const elapsed = startAt !== null && until ? Date.parse(until.at) - startAt : null
  return {
    started,
    quiet: startAt !== null && !until ? agoWords(startAt, now, words) : '',
    ended,
    activity,
    ago: activity ? agoWords(Date.parse(activity.at), now, words) : '',
    elapsed: elapsed !== null && elapsed >= 0 ? spanWords(elapsed, words) : '',
  }
}
