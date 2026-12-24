import { inject, provide, ref } from 'vue'
import type { InjectionKey, Ref } from 'vue'

const CARD_WRITE: InjectionKey<Readonly<Ref<boolean>>> = Symbol('card-write')

/**
 * Whether the card's own write, a step ticked or a state set, is under way, told to its sections.
 *
 * What a section offers stands through it: taken away for that moment, a tick lifted the pencil,
 * the reply buttons and the whole comment field off the card and set them back. A write a section
 * is asked for meanwhile goes after it, on the revision it leaves (`useInspectorMutation`).
 */
export const provideCardWrite = (under: Readonly<Ref<boolean>>) => {
  provide(CARD_WRITE, under)
}

/** Whether the card over this section is writing; never outside a card. */
export const useCardWrite = () => inject(CARD_WRITE, () => ref(false), true)
