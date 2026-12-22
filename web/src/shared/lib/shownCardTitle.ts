import { onScopeDispose, shallowReactive, watch } from 'vue'

import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { WorkItemRef } from '@/shared/api/platformPlanningRefs.ts'

/** A card on screen, by the item's address, and the title its item was read with. */
export interface ShownCard extends WorkItemRef {
  title: string
}

/** What each card on screen, or kept for its trail's Back, has said, by the card. */
const said = shallowReactive(new Map<symbol, ShownCard>())

/**
 * A card says the title of the item it shows, for the window's title: the card reads the item,
 * and the shell, which knows which card is the open one, owns the window's title. Each card's
 * word stands while the card lives, so a card kept behind another for Back still names its item
 * when Back brings it forward, and a card that goes takes back only its own. An item is named by
 * its space as well as its number, since an attached store may hold a space of the same key.
 */
export function useShownCardTitle(card: () => ShownCard | null): void {
  const own = Symbol('card')
  watch(
    card,
    (next) => {
      if (next === null || !next.title) said.delete(own)
      else
        said.set(own, { reference: next.reference, space_ref: next.space_ref, title: next.title })
    },
    { immediate: true },
  )
  onScopeDispose(() => said.delete(own))
}

/** The title a card on screen, or kept behind another, has said for this item. */
export function shownCardTitle(card: WorkItemRef): string | undefined {
  for (const shown of said.values())
    if (shown.reference === card.reference && sameSpace(shown.space_ref, card.space_ref))
      return shown.title
  return undefined
}

/** What the window calls an open card: its number, then its title once its card has said it. */
export function cardNaming(card: WorkItemRef | null | undefined): string | null {
  if (!card) return null
  const title = shownCardTitle(card)
  return title ? `${card.reference} · ${title}` : card.reference
}
