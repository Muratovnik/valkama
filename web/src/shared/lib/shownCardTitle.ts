import { onScopeDispose, shallowReactive, watch } from 'vue'

/** A card on screen and the title its item was read with. */
export interface ShownCard {
  reference: string
  title: string
}

/** What each card on screen, or kept for its trail's Back, has said, by the card. */
const said = shallowReactive(new Map<symbol, ShownCard>())

/**
 * A card says the title of the item it shows, for the window's title: the card reads the item,
 * and the shell, which knows which card is the open one, owns the window's title. Each card's
 * word stands while the card lives, so a card kept behind another for Back still names its item
 * when Back brings it forward, and a card that goes takes back only its own.
 */
export function useShownCardTitle(card: () => ShownCard | null): void {
  const own = Symbol('card')
  watch(
    card,
    (next) => {
      if (next === null || !next.title) said.delete(own)
      else said.set(own, { reference: next.reference, title: next.title })
    },
    { immediate: true },
  )
  onScopeDispose(() => said.delete(own))
}

/** What the window calls an open card: its number, then its title once a card has said it. */
export function cardNaming(card: { reference: string } | null): string | null {
  if (card === null) return null
  for (const shown of said.values())
    if (shown.reference === card.reference) return `${card.reference} · ${shown.title}`
  return card.reference
}
