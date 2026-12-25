/**
 * Read what a goal's or stage's cancellation would close, and submit the writes that close
 * work or put it off from a card.
 *
 * The writes answer with nothing a card reads: the card reads its item again after any of them, and
 * their answers carry fields of a write (`cancelled`, `released` as a list, `brought_back`)
 * that the record's own read does not. A refusal comes as the planning boundary throws it, a
 * cancel whose list is not confirmed as `CancelListError` with that list.
 */

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import { cancelListSchema } from '@/shared/api/inputRequestAction.ts'
import { request } from '@/shared/api/planningApi.ts'
import type { PutOffThen } from '@/shared/api/planningRecordRules.ts'
import { writeAcknowledged } from '@/shared/api/planningWriteAcknowledged.ts'

/** What would close or be unblocked, even when the goal or stage has nothing open under it. */
export async function fetchCancelPreview(id: string): Promise<CancelList> {
  const query = new URLSearchParams({ id })
  const payload = await request(`/api/planning/work-item/cancel-preview?${query}`, {
    cache: 'no-store',
  })
  const parsed = cancelListSchema.safeParse(payload)
  if (!parsed.success)
    throw Object.assign(new Error('Invalid cancel preview'), { code: 'contract_invalid' })
  return parsed.data
}

/**
 * Put work off until `until`, a day such as `2026-12-01` or the reference of the open card whose
 * close it waits on, saying why: the server takes neither without the other. `then` is what is
 * done once that comes. `force` says the person knows somebody else holds it.
 */
export async function deferWorkItem(input: {
  id: string
  reason: string
  then: PutOffThen
  until: string
  force?: true
}): Promise<void> {
  await writeAcknowledged('/api/planning/work-item/defer', { ...input })
}

/**
 * Put work off again until what it already waits for, `until`, which takes the condition beside
 * it away; its reason and what is done once it comes back stay.
 */
export async function dropWaitCondition(id: string, until: string): Promise<void> {
  await writeAcknowledged('/api/planning/work-item/apply', { id, defer: { until } })
}

/** What a person's closing write leaves as the item's report: what was done, and why. */
export interface ClosingSummary {
  done: string
  why?: string
}

/**
 * Move work to a cancelled state, `state` the workflow's key, with the summary a close needs and
 * the reason the move records, in one write. A goal or stage with open work under it is refused
 * with its list until `cancels` names that list's token; the refused write keeps nothing.
 */
export async function cancelWorkItem(input: {
  id: string
  state: string
  summary: ClosingSummary
  cancels?: string
  expectedRevision?: number
  reason?: string
}): Promise<void> {
  const { id, summary, expectedRevision, ...transition } = input
  await writeAcknowledged('/api/planning/work-item/apply', {
    id,
    summary,
    expected_revision: expectedRevision,
    transition,
  })
}

/**
 * Leave the start of the work under an accepted goal or stage to the person's word, or say it:
 * `word` holds it from the agents, `now` lets them take it.
 */
export async function startWorkItem(id: string, when: 'now' | 'word'): Promise<void> {
  await writeAcknowledged('/api/planning/work-item/apply', { id, start: { when } })
}

/**
 * Confirm the close of a goal or stage that awaits confirmation: tick the steps still open as
 * the person's, write the summary when it has none, and complete it, in one write.
 */
export async function confirmWorkItemClose(input: {
  expectedRevision: number
  id: string
  /** The workflow's key of the completed state it closes into. */
  state: string
  /** The steps to tick now, by id. */
  ticks: readonly string[]
  summary?: ClosingSummary
}): Promise<void> {
  await writeAcknowledged('/api/planning/work-item/apply', {
    id: input.id,
    expected_revision: input.expectedRevision,
    ...(input.ticks.length
      ? { checklist_ticks: input.ticks.map((item_id) => ({ item_id, done: true })) }
      : {}),
    ...(input.summary ? { summary: input.summary } : {}),
    transition: { state: input.state },
  })
}
