import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'

/** A chain an item is in, and why: its own, the work it stands under, or the work it was found in. */
export interface ChainHolder {
  reference: string
  title: string
  why: 'own' | 'parent' | 'source'
}

type Item = Pick<WorkItemBrief, 'parent_id' | 'reference' | 'title' | 'work_item_id'>

/**
 * The chains an item is in, by the space's own answer: its own where something stands under it
 * or was found in it, then the goals and stages over it, nearest first, then each item it was
 * found in. A chain runs down from its root through children and discoveries, so each of these
 * holds the item; a relation or a block continues none. Roots in another space are left out:
 * this space cannot draw their chains.
 */
export function chainHolders(
  id: string,
  items: readonly Item[],
  edges: readonly Pick<PlanningEdge, 'from' | 'kind' | 'to'>[],
): ChainHolder[] {
  const byId = new Map(items.map((item) => [item.work_item_id, item]))
  const item = byId.get(id)
  if (!item) return []
  const found = edges.filter((edge) => edge.kind === 'discovered-from')
  const holders = new Map<string, ChainHolder>()
  const add = (root: Item | undefined, why: ChainHolder['why']) => {
    if (root && !holders.has(root.work_item_id))
      holders.set(root.work_item_id, { reference: root.reference, title: root.title, why })
  }
  const grew =
    items.some((each) => each.parent_id === id) ||
    found.some((edge) => edge.to === id && byId.has(edge.from))
  if (grew) add(item, 'own')
  const seen = new Set([id])
  for (
    let over = item.parent_id;
    over !== null && !seen.has(over);
    over = byId.get(over)?.parent_id ?? null
  ) {
    seen.add(over)
    add(byId.get(over), 'parent')
  }
  for (const edge of found) if (edge.from === id && edge.to !== id) add(byId.get(edge.to), 'source')
  return [...holders.values()]
}

/** A chain asked for from a card on the graph, and what frames the card in it. */
export interface ChainFromCard {
  /** What the card stands under there: a reference, `''` for nothing, null for no frame of its own. */
  branch: string | null
  /** The card's id, which the field shows and gives focus to. */
  card: string
  /** The card is closed, so the chain's closed work is drawn too. */
  closed: boolean
  /** The chain's root, by its reference. */
  root: string
}
