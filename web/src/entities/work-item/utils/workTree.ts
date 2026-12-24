/**
 * How the tree of work reads a work item: by its id, under its parent, as a
 * container when it is a goal or a stage, and as open until work on it is over.
 *
 * Whether an item holds others and whether it is open are each read here and
 * nowhere else — by the tree of rows (`treeRows`), the board's lanes and the
 * graph's frames — so a read model that comes to say either another way changes
 * these two functions and nothing that stands on them.
 */
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { TreeSource } from '@/shared/lib/treeRows.ts'

/**
 * Whether the item holds other work: a goal, or a stage under a parent. It reads the
 * kind alone, so a card that knows only the kind its host named asks it too.
 */
const holdsWork = (item: { readonly kind: string }): boolean =>
  item.kind === 'goal' || item.kind === 'stage'

/**
 * Whether work on the item is still to finish. The record says so itself: an
 * accepted open goal or stage stands in no state, so its state cannot.
 */
const isOpenWork = (item: Pick<WorkItemBrief, 'open'>): boolean => item.open

export const WORK_ITEM_TREE = {
  id: (item: Pick<WorkItemBrief, 'work_item_id'>) => item.work_item_id,
  isContainer: holdsWork,
  isOpen: isOpenWork,
  parentId: (item: Pick<WorkItemBrief, 'parent_id'>) => item.parent_id,
} satisfies TreeSource<WorkItemBrief>

/**
 * The goal and stages an item stands under, the goal first, by title: the containers
 * over it as `byId` holds them, «Goal › Stage». Empty for work under none.
 */
export function goalPath(item: WorkItemBrief, byId: ReadonlyMap<string, WorkItemBrief>): string[] {
  return ancestorsOf(item, byId)
    .filter((parent) => holdsWork(parent))
    .reverse()
    .map((parent) => parent.title)
}

/**
 * The work over an item, nearest first, as `byId` holds it: a parent the map does not
 * hold ends the walk, and so does a loop, which a store edited by hand can carry.
 */
export function ancestorsOf<Item extends Pick<WorkItemBrief, 'parent_id' | 'work_item_id'>>(
  item: Item,
  byId: ReadonlyMap<string, Item>,
): Item[] {
  const found: Item[] = []
  const seen = new Set([item.work_item_id])
  let parent = item.parent_id === null ? undefined : byId.get(item.parent_id)
  while (parent !== undefined && !seen.has(parent.work_item_id)) {
    found.push(parent)
    seen.add(parent.work_item_id)
    parent = parent.parent_id === null ? undefined : byId.get(parent.parent_id)
  }
  return found
}

/**
 * The references of an item and of every goal or stage over it, which «Goal or stage»
 * matches against; the item's own alone where nothing reads the tree.
 */
export type Lineage = (item: WorkItemBrief) => readonly string[]

/** The lineage of every item of a space, read over the whole of it. */
export function lineageIn(space: readonly WorkItemBrief[]): Lineage {
  const byId = new Map(space.map((item) => [item.work_item_id, item]))
  return (item) => [item.reference, ...ancestorsOf(item, byId).map((parent) => parent.reference)]
}
