/**
 * The labels an item's label is attached from: the ones the space's work carries, the most
 * used first, as the filter menu and the new-task dialog offer them. The page that holds the
 * space provides them, from the board's model or from the space read without its items; a card
 * under it reads them without a read of its own. Without a provider there is nothing to offer, and a label is
 * then typed.
 */
import { computed, inject, provide, toValue } from 'vue'
import type { ComputedRef, InjectionKey, MaybeRefOrGetter } from 'vue'

const KEY: InjectionKey<ComputedRef<readonly string[]>> = Symbol('space-labels')

export function provideSpaceLabels(labels: MaybeRefOrGetter<readonly string[]>): void {
  provide(
    KEY,
    computed(() => toValue(labels)),
  )
}

export function injectSpaceLabels(): ComputedRef<readonly string[]> {
  return inject(
    KEY,
    computed(() => []),
    true,
  )
}
