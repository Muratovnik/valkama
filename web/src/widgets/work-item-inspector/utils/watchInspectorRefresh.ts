import { watch } from 'vue'
import type { Ref } from 'vue'

import { ancestorsOf, WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { PlanningReadModel, WorkItem, WorkItemRow } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceEntityRef } from '@/shared/types/reference.ts'

interface Card {
  projectId: string
  reference: string
  refreshToken: number
  resourceRef: PlanningSpaceEntityRef
  writable: boolean
  board?: PlanningReadModel | null
  forcedRead?: number
}

/** A link's other end and a container's participants can change without a write to this item. */
function relations(board: PlanningReadModel, row: WorkItemRow) {
  const id = row.work_item_id
  const ends = new Set([row.parent_id])
  const links = board.links.filter((link) => link.from === id || link.to === id)
  for (const link of links) ends.add(link.from === id ? link.to : link.from)
  const byId = WORK_ITEM_TREE.isContainer(row)
    ? new Map(board.work_items.map((item) => [item.work_item_id, item]))
    : null
  const related = board.work_items.filter(
    (item) =>
      ends.has(item.work_item_id) ||
      (byId && ancestorsOf(item, byId).some((parent) => parent.work_item_id === id)),
  )
  return JSON.stringify([
    links,
    related.map((item) => [item, board.live_work?.[item.work_item_id]]),
    board.other_space_ends?.filter((item) => ends.has(item.work_item_id)),
    board.live_work?.[id],
  ])
}

function snapshot(card: Card) {
  const board = card.board
  const row = board?.work_items.find((item) => item.reference === card.reference)
  return board && row ? { board, row, related: relations(board, row) } : null
}

/** A mention quotes the other item's current words. Editing those need not tell this item again. */
function sourcesChanged(before: PlanningReadModel, after: PlanningReadModel, item: WorkItem) {
  const sources = new Set(item.mentions?.map((mention) => mention.from))
  for (const comment of item.comments) for (const told of comment.mentions ?? []) sources.add(told)
  if (item.deferred?.until_item) sources.add(item.deferred.until_item)
  if (!sources.size) return false
  const read = (board: PlanningReadModel) =>
    board.work_items.filter((row) => sources.has(row.reference))
  const current = read(after)
  return current.length !== sources.size || JSON.stringify(read(before)) !== JSON.stringify(current)
}

function sameFields(row: Record<string, unknown>, item: Record<string, unknown>) {
  return Object.entries(row).every(
    ([key, value]) =>
      !Object.hasOwn(item, key) || JSON.stringify(item[key]) === JSON.stringify(value),
  )
}

/** Only the full record names the executor of each step. Compare the fields both reads carry. */
function agrees({ checklist, ...row }: WorkItemRow, item: WorkItem) {
  return (
    sameFields(row, item) &&
    checklist.length === item.checklist.length &&
    checklist.every((step, index) => {
      const shown = item.checklist[index]
      return shown !== undefined && sameFields(step, shown)
    })
  )
}

function covered(
  before: ReturnType<typeof snapshot>,
  after: ReturnType<typeof snapshot>,
  item: WorkItem | null,
) {
  if (!before || !after || !item || before.related !== after.related) return false
  const { row } = after
  // Closed items have no activity time that could reveal a new mention from another item.
  if (!row.open || !agrees(row, item) || sourcesChanged(before.board, after.board, item))
    return false
  if (before.row.revision === row.revision)
    return JSON.stringify(before.row) === JSON.stringify(row)
  // The write already read this revision. A comment or question may have followed it independently.
  const activity = row.timing?.last_activity_at
  return (
    row.comment_count === item.comments.length &&
    (!activity ||
      activity === before.row.timing?.last_activity_at ||
      item.events.some((event) => event.at === activity) ||
      item.comments.some((comment) => comment.at === activity))
  )
}

/** Keep the independent refreshes of questions, history and the chain on the board's clock. */
export function watchInspectorRefresh(
  card: Card,
  busy: Ref<boolean>,
  {
    load,
    ready,
    refreshQuestions,
  }: {
    load: () => Promise<void>
    ready: () => WorkItem | null
    refreshQuestions: () => void
  },
) {
  let previous: ReturnType<typeof snapshot> = null
  let answered: number | undefined
  watch(
    [
      () =>
        JSON.stringify([
          card.projectId,
          card.resourceRef.resource_id,
          card.reference,
          card.writable,
          // The overlay can mount before its space supplies the initial counter.
          card.forcedRead ?? 0,
        ]),
      () => card.refreshToken,
      () => card.board,
      busy,
    ],
    ([key, token, board, writing], [oldKey, , oldBoard]) => {
      const force = key !== oldKey
      // A stream frame can win the race with a write's own read. Compare once that read settles.
      if (!force && writing) return
      if (!force && answered === token && board === oldBoard) return
      const next = snapshot(card)
      if (force) void load()
      else if (answered !== token) {
        if (covered(previous, next, ready())) refreshQuestions()
        else void load()
      }
      previous = next
      answered = token
    },
    { immediate: true },
  )
}
