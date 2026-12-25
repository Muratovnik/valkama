import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'

type Link = WorkItem['links'][number]

/**
 * The items that still stop this one: incoming `blocks` links whose other end
 * is not finished. A closed item is neither blocked nor waiting, so it has none.
 *
 * The link names the other end's state. Only a known terminal state takes a
 * blocker off the list: a link whose state the server could not read, or a
 * server too old to say, keeps it, because a blocker hidden by a guess is worse
 * than one shown that has already closed.
 */
export function openBlockers(item: WorkItem): Link[] {
  return item.open
    ? item.links.filter(
        (link) =>
          link.kind === 'blocks' && link.direction === 'incoming' && link.is_terminal !== true,
      )
    : []
}

function waitsOnWork(item: WorkItem): boolean {
  return item.open && (item.withheld.includes('ancestor_waits') || openBlockers(item).length > 0)
}

export function canClaim(item: WorkItem): boolean {
  return item.open && !WORK_ITEM_TREE.isContainer(item) && !item.claim_ref && !waitsOnWork(item)
}

/**
 * Work that would go on but for something else. Put-off work is not waiting to go on, whatever
 * still stands in its way: its card keeps the order of every other.
 */
export function isBlocked(item: WorkItem): boolean {
  const category = item.state?.category
  return item.open && category !== 'deferred' && (category === 'blocked' || waitsOnWork(item))
}
