import { provideReferenceLinks, referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'

/**
 * An item of the card's space named in the card's head — the parent, the blocker a reason waits
 * on, what holds a goal's work back — links as the layers above say it does, with its address
 * and its hover card, and opens through the host, which asks about a draft first and keeps the
 * way back. The head stands above the card's body and outside its layer, so each part of it that
 * names items brings this part of the layer with it.
 */
export function provideFactLinks(own: () => string, open: (reference: string) => void) {
  provideReferenceLinks((reference, parent) => {
    const link = parent(reference)
    return link &&
      reference.kind === 'work-item' &&
      referenceSpaceKey(reference.value) === referenceSpaceKey(own())
      ? { ...link, open: () => open(reference.value) }
      : link
  })
}
