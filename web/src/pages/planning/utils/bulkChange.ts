/**
 * What a bulk pass changes in one task: worked out from the task as it was previewed, so the
 * write sends only what differs, and from the task as it stands now, so the return takes back
 * only what the pass itself set.
 */
import type { ReviewedEdit } from '@/shared/api/planningApi.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

export type BulkItem = Pick<
  WorkItemBrief,
  'work_item_id' | 'planning_space_id' | 'title' | 'reference' | 'revision' | 'priority' | 'labels'
>

/** What the person chose for every selected task; no priority leaves each its own. */
export interface BulkChange {
  add: readonly string[]
  priority: string
  remove: readonly string[]
}

/** What that means for one task: only what it does not have already. */
export interface FieldEdit {
  added: string[]
  priority: { from: string; to: string } | null
  removed: string[]
}

type Fields = Pick<BulkItem, 'labels' | 'priority'>

export function editFor(item: Fields, change: BulkChange): FieldEdit {
  return {
    added: change.add.filter((label) => !item.labels.includes(label)),
    removed: change.remove.filter((label) => item.labels.includes(label)),
    priority:
      change.priority && change.priority !== item.priority
        ? { from: item.priority, to: change.priority }
        : null,
  }
}

export const changesNothing = (edit: FieldEdit) =>
  !edit.added.length && !edit.removed.length && !edit.priority

export function labelsAfter(item: Fields, edit: FieldEdit): string[] {
  return [...item.labels.filter((label) => !edit.removed.includes(label)), ...edit.added]
}

/** Whether the task stands as the edit leaves it, whatever else it carries. */
export const holdsEdit = (item: Fields, edit: FieldEdit) =>
  edit.added.every((label) => item.labels.includes(label)) &&
  !edit.removed.some((label) => item.labels.includes(label)) &&
  (!edit.priority || item.priority === edit.priority.to)

export const requestOf = (edit: FieldEdit): ReviewedEdit => ({
  ...(edit.priority ? { priority: edit.priority.to } : {}),
  ...(edit.added.length ? { labels_add: edit.added } : {}),
  ...(edit.removed.length ? { labels_remove: edit.removed } : {}),
})

/**
 * The edit that takes back what `done` set and still stands on the task. A label somebody has
 * put back or taken off since needs nothing; a priority somebody has changed since is theirs,
 * and `later` says so.
 */
export function returnOf(item: Fields, done: FieldEdit): { edit: FieldEdit; later: boolean } {
  const { priority } = done
  const ours = priority !== null && item.priority === priority.to
  return {
    edit: {
      added: done.removed.filter((label) => !item.labels.includes(label)),
      removed: done.added.filter((label) => item.labels.includes(label)),
      priority: ours ? { from: priority.to, to: priority.from } : null,
    },
    later: priority !== null && !ours && item.priority !== priority.from,
  }
}
