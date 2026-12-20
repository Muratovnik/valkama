import { agentIdStart, agentsByParent } from '@/widgets/work-item-inspector/utils/agentFacts.ts'

import type { WorkItem, WorkItemAgent } from '@/shared/api/planningModel.ts'
import type { UsageAgent } from '@/shared/api/planningUsageApi.ts'
import { actorSession, distinctIdLabels, sessionLabels, sessionStart } from '@/shared/lib/actor.ts'

/**
 * The agents a card's record names and the runs its usage read counts are two lists of the same
 * people. The record names who stood on the item, by a claim as well as by a write; the read
 * counts who spent time on it, and that includes the session's own run, which the record never
 * names. On a goal the read is of the goal's own runs, so its children's runs are not in it. This
 * joins them into one list per parent session.
 */

interface AgentRow {
  /** What the record says of it; null for a run only the read counts. */
  agent: WorkItemAgent | null
  key: string
  /** What the read says it spent; null for an agent that spent nothing here. */
  spent: UsageAgent | null
}

const childId = (row: AgentRow) => row.agent?.agent_id || row.spent?.agent_id || ''

/** A run's key; the session's own run has no agent, and `join` writes nothing for it. */
const rowKey = (session: string, agent: string | null) => [session, agent].join(':')

/** On Agents the session link represents its own run. Analytics needs the run's
 * separate row because the whole session can also include work on other items. */
export function sessionRoster<Row extends AgentRow>(rows: Row[], analytics: boolean) {
  const main = !analytics && rows.some((row) => row.spent?.agent_id === null)
  return {
    heading: main ? 'workItem.usage.role.main' : 'reference.session',
    rows: main ? rows.filter((row) => row.spent?.agent_id !== null) : rows,
  }
}

/** One scope for every tab and the holder that stays above them. Match what can be
 * seen, including names with no executor and runs that only the usage read knows. */
export function cardSessionLabels(item: WorkItem | null, spent: readonly UsageAgent[]) {
  if (!item) return sessionStart
  const ids = new Set([
    actorSession(item.claim_ref ?? item.last_claim_ref ?? ''),
    item.claim?.executor?.session ?? item.last_claim_executor?.session ?? '',
    ...item.checklist.map(
      (step) =>
        step.executor?.session || actorSession((step.done ? step.done_by : step.claimed_by) ?? ''),
    ),
    ...(item.participants ?? []).map((person) => person.session),
    ...(item.subscribers ?? []).map((person) => person.session || actorSession(person.label)),
    ...item.refs.filter((ref) => ref.kind === 'session').map((ref) => ref.value),
    ...(item.agents ?? []).map((agent) => agent.executor?.session || agent.session_id),
    ...spent.map((run) => run.session_id),
  ])
  const label = sessionLabels(ids)
  return (id: string) => (ids.has(id) ? label(id) : sessionStart(id))
}

/** How many agents the tab lists: each once, whichever list names it. */
export function agentCount(agents: readonly WorkItemAgent[], spent: readonly UsageAgent[]): number {
  return new Set([
    ...agents.map((agent) => rowKey(agent.session_id, agent.agent_id)),
    ...spent.map((run) => rowKey(run.session_id, run.agent_id)),
  ]).size
}

/**
 * The rows under their parents. A group's rows that spent something come first, most time first,
 * as the read gives them, and then the rest as the record gives them, newest first: what the tab
 * is opened for stands at its head however many agents only stood by. A parent's own session is
 * the one the usage read knows it by. A session the record names nobody under stands after those
 * it does.
 */
export function agentRowGroups(
  agents: readonly WorkItemAgent[],
  spent: readonly UsageAgent[],
  cardLabel?: ((id: string) => string) | null,
) {
  const named = new Map(agents.map((agent) => [rowKey(agent.session_id, agent.agent_id), agent]))
  const groups = agentsByParent(agents).map((group) => ({
    ...group,
    /** The session as the usage reads name it. */
    usageSession: group.agents[0]?.session_id ?? group.session,
    rows: [] as AgentRow[],
  }))
  const bySession = new Map(groups.map((group) => [group.usageSession, group]))
  const counted = new Set<string>()
  for (const run of spent) {
    const key = rowKey(run.session_id, run.agent_id)
    let group = bySession.get(run.session_id)
    if (!group) {
      group = {
        agents: [],
        executor: null,
        session: run.session_id,
        usageSession: run.session_id,
        rows: [],
      }
      groups.push(group)
      bySession.set(run.session_id, group)
    }
    group.rows.push({ agent: named.get(key) ?? null, key, spent: run })
    counted.add(key)
  }
  for (const group of groups) {
    for (const agent of group.agents) {
      const key = rowKey(agent.session_id, agent.agent_id)
      if (!counted.has(key)) group.rows.push({ agent, key, spent: null })
    }
  }
  // Only after the join do we know every id that will appear in the same list.
  const sessionLabel = cardLabel ?? sessionLabels(groups.map((group) => group.session))
  const agentLabel = distinctIdLabels(
    groups.flatMap((group) => group.rows.map((row) => childId(row))),
    agentIdStart,
    5,
  )
  return groups.map((group) => ({
    ...group,
    shortSession: sessionLabel(group.session),
    rows: group.rows.map((row) => ({
      ...row,
      childId: childId(row),
      shortId: agentLabel(childId(row)),
    })),
  }))
}
