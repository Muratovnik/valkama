import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { placeLocally } from '@/widgets/work-item-views/utils/boardOrder.ts'

import { onItemAnswer } from '@/shared/api/itemAnswers.ts'
import { WORK_ITEM_BRIEF_KEYS } from '@/shared/api/planningModel.ts'
import type { PlanningReadModel, WorkItem, WorkItemRow } from '@/shared/api/planningModel.ts'

interface Mark {
  heardAt: number
  seenAt: string
}

/** A frame built before a mark can still arrive after it; one past this has read the mark. */
const MARK_IN_FLIGHT_MS = 5000

/** The row as its item's newer record says it; what only the space's read knows stays. */
function withRecord(row: WorkItemRow, record: WorkItem): WorkItemRow {
  const said = Object.fromEntries(
    WORK_ITEM_BRIEF_KEYS.filter((key) => key in record).map((key) => [key, record[key]]),
  )
  const next = { ...row, ...said, queue_order: record.workable ? row.queue_order : null }
  if (record.state?.category !== 'triage') delete next.triage_stack
  return next
}

/**
 * The space with what the store has said of its items since it was read.
 *
 * Reading a large space again takes about a second, and until that read came the board held a
 * decided tile where it stood, although the store had confirmed the decision long before. The
 * confirmed answer is drawn at once, and the read that carries its revision, or a later one,
 * replaces it. Nothing the store has not confirmed is drawn, so a refused write leaves the tile
 * where it is and nothing has to be taken back.
 */
export function useAnsweredItems(read: Ref<PlanningReadModel | null>) {
  const records = shallowRef<ReadonlyMap<string, WorkItem>>(new Map())
  const marks = shallowRef<ReadonlyMap<string, Mark>>(new Map())

  onItemAnswer((answer) => {
    if ('record' in answer)
      records.value = new Map(records.value).set(answer.record.work_item_id, answer.record)
    else
      marks.value = new Map(marks.value).set(answer.workItemId, {
        heardAt: Date.now(),
        seenAt: answer.seenAt,
      })
  })

  const rows = computed(
    () => new Map((read.value?.work_items ?? []).map((row) => [row.work_item_id, row])),
  )
  watch(read, () => {
    records.value = new Map(
      [...records.value].filter(
        ([id, record]) => (rows.value.get(id)?.revision ?? Infinity) < record.revision,
      ),
    )
    marks.value = new Map(
      [...marks.value].filter(
        ([id, mark]) =>
          rows.value.get(id)?.triage_stack?.seen_at === null &&
          Date.now() - mark.heardAt < MARK_IN_FLIGHT_MS,
      ),
    )
  })

  return computed(() => {
    const current = read.value
    if (current === null) return current
    let items = current.work_items
    for (const [id, record] of records.value) {
      const row = rows.value.get(id)
      if (!row || row.revision >= record.revision) continue
      if (record.state && record.state.state_id !== row.state?.state_id && current.workflow)
        items = placeLocally(items, current.workflow, {
          reference: row.reference,
          state: record.state.key,
        })
      items = items.map((item) => (item.work_item_id === id ? withRecord(item, record) : item))
    }
    for (const [id, mark] of marks.value)
      items = items.map((item) =>
        item.work_item_id === id && item.triage_stack?.seen_at === null
          ? { ...item, triage_stack: { ...item.triage_stack, seen_at: mark.seenAt } }
          : item,
      )
    return items === current.work_items ? current : { ...current, work_items: items }
  })
}
