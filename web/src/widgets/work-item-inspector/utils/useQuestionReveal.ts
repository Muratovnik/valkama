import { watch } from 'vue'
import type { Ref } from 'vue'

import { promiseTimeout } from '@vueuse/core'

import type { InspectorSection } from '@/widgets/work-item-inspector/utils/useInspectorSections.ts'

import { closeOver } from '@/shared/ui/overlayStack.ts'

interface QuestionReveal {
  overview: Ref<{
    readonly $el: Element
    /** Whether the question waits, or null where it could not be read. */
    readQuestions(id?: string): Promise<boolean | null>
    revealQuestion(id?: string): Promise<void>
  } | null>
  section: Ref<InspectorSection>
  /** An address asked this card to go to its waiting question. */
  asked: () => boolean | string
  /** The body is as tall as it will be. */
  settled: () => boolean
  /** The order has reached the card and is spent, whatever it finds. */
  taken: () => void
}

/** A listener starting again refuses reads for some seconds: the order is asked again after these. */
const ASKED_AGAIN_MS = [1000, 3000, 6000]

/**
 * Going to the question that waits on a card: from the mark in its facts, and from an
 * address, which is a click on a notification about that question.
 *
 * An address does not press the mark as soon as it can. A chain arriving above the question
 * would take it off the screen, so it waits for the body. What the card has read may be out
 * of date by the click, so it goes by a read from now, and a question that no longer waits
 * leaves the card as it stands, on whichever section it shows. A dialog over the card would hide
 * the question it goes to, so it closes first.
 */
export function useQuestionReveal(options: QuestionReveal) {
  function revealQuestion(id?: string) {
    options.section.value = 'overview'
    void options.overview.value?.revealQuestion(id)
  }

  let latest = 0
  watch(
    () => options.settled() && options.overview.value !== null && options.asked(),
    async (order) => {
      const overview = options.overview.value
      if (!order || !overview) return
      const id = typeof order === 'string' ? order : undefined
      const ticket = ++latest
      const stands = () => ticket === latest && options.overview.value === overview
      options.taken()
      let waits = await overview.readQuestions(id)
      for (const pause of ASKED_AGAIN_MS) {
        if (waits !== null || !stands()) break
        await promiseTimeout(pause)
        if (stands()) waits = await overview.readQuestions(id)
      }
      if (!waits || !stands()) return
      await closeOver(overview.$el)
      if (stands()) revealQuestion(id)
    },
    { flush: 'post', immediate: true },
  )

  return { revealQuestion }
}
