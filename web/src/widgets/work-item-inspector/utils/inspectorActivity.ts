/** System events and attached evidence; human discussion has its own feed. */

import { groupHistory } from '@/widgets/work-item-inspector/utils/historyRecords.ts'

import type { OptionActionEvent } from '@/shared/api/optionActionModel.ts'
import type { DecisionPoint } from '@/shared/api/planningDecisionPoints.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { WatchEvent } from '@/shared/api/watchModel.ts'
import { actorSession } from '@/shared/lib/actor.ts'

type Ref = WorkItem['refs'][number]
type Event = WorkItem['events'][number]

export interface ActivityEntry {
  /** The agent of that conversation; empty for the conversation itself. */
  agent: string
  at: string
  author: string
  detail: string
  key: string
  kind: 'event' | 'ref'
  /** The conversation the write was proved to come from, or its author's words name; else empty. */
  session: string
  /** Message key naming what happened; the entry never spells its own label. */
  titleKey: string
  action?: string
  eventId?: number
  /** The participation point an agent's own decision marked the event with; absent on any other. */
  point?: DecisionPoint
  reference?: Ref
  /** On a watch's event, the words of the watch its line names. */
  watch?: WatchEvent
  /** On an action of a chosen option, what it was and how it ended. */
  option?: OptionActionEvent
}

const REF_TITLE_KEYS: Record<Ref['kind'], string> = {
  memory: 'reference.memory',
  session: 'reference.session',
  url: 'reference.url',
}

/** One recorded event as a line of the history. */
export function eventEntry(event: Event, key: string): ActivityEntry {
  return {
    key,
    kind: 'event',
    agent: event.identity?.agent_id ?? '',
    at: event.at,
    author: event.author,
    session: event.identity?.session_id ?? actorSession(event.author),
    eventId: event.related?.event_id,
    titleKey: `activity.${event.action}`,
    action: event.action,
    detail: event.detail,
    ...(event.point ? { point: event.point } : {}),
    ...(event.watch ? { watch: event.watch } : {}),
    ...(event.option ? { option: event.option } : {}),
  }
}

export function buildActivity(item: WorkItem): ActivityEntry[] {
  const events = item.events.map((event, index) => eventEntry(event, `event-${index}-${event.at}`))
  const refs = item.refs.map((reference, index): ActivityEntry => ({
    key: `ref-${index}-${reference.at}`,
    kind: 'ref',
    agent: '',
    at: reference.at,
    author: reference.author,
    session: actorSession(reference.author),
    titleKey: REF_TITLE_KEYS[reference.kind],
    detail: reference.label,
    reference,
  }))
  return groupHistory([...events, ...refs], (entry) => entry.at).flatMap((group) => group.records)
}

/** Progress over the checklist, which two sections and one tile all ask for. */
export function checklistProgress(item: WorkItem): { done: number; total: number } {
  return {
    done: item.checklist.filter((step) => step.done).length,
    total: item.checklist.length,
  }
}
