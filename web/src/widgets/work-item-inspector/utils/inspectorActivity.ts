/** System events and attached evidence; human discussion has its own feed. */

import { groupHistory } from '@/widgets/work-item-inspector/utils/historyRecords.ts'

import type { DecisionPoint } from '@/shared/api/planningDecisionPoints.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { WatchEvent } from '@/shared/api/watchModel.ts'

type Ref = WorkItem['refs'][number]

export interface ActivityEntry {
  at: string
  author: string
  detail: string
  key: string
  kind: 'event' | 'ref'
  /** Message key naming what happened; the entry never spells its own label. */
  titleKey: string
  action?: string
  eventId?: number
  /** The participation point an agent's own decision marked the event with; absent on any other. */
  point?: DecisionPoint
  reference?: Ref
  /** On a watch's event, the words of the watch its line names. */
  watch?: WatchEvent
}

const REF_TITLE_KEYS: Record<Ref['kind'], string> = {
  memory: 'reference.memory',
  session: 'reference.session',
  url: 'reference.url',
}

export function buildActivity(item: WorkItem): ActivityEntry[] {
  const events = item.events.map((event, index): ActivityEntry => ({
    key: `event-${index}-${event.at}`,
    kind: 'event',
    at: event.at,
    author: event.author,
    eventId: event.related?.event_id,
    titleKey: `activity.${event.action}`,
    action: event.action,
    detail: event.detail,
    ...(event.point ? { point: event.point } : {}),
    ...(event.watch ? { watch: event.watch } : {}),
  }))
  const refs = item.refs.map((reference, index): ActivityEntry => ({
    key: `ref-${index}-${reference.at}`,
    kind: 'ref',
    at: reference.at,
    author: reference.author,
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

/** Only repeated label changes are minor edits with an explicit audit record. */
export function labelEditRuns(
  entries: readonly ActivityEntry[],
  filtered: boolean,
): ActivityEntry[][] {
  const runs: ActivityEntry[][] = []
  for (const entry of entries) {
    const run = runs.at(-1)
    const previous = run?.at(-1)
    if (
      run &&
      !filtered &&
      entry.action === 'labels_changed' &&
      !entry.point &&
      entry.author &&
      previous?.action === entry.action &&
      !previous.point &&
      previous.author === entry.author &&
      Date.parse(previous.at) - Date.parse(entry.at) <= 10 * 60_000
    )
      run.push(entry)
    else runs.push([entry])
  }
  return runs
}
