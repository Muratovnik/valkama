import { shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { useElementVisibility } from '@vueuse/core'

import { targetIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

/**
 * The card a question is about, for a kind whose content is the card itself: a review's outcome,
 * a goal's description and conditions, a task's description. The question carries none of them.
 *
 * It is read when the question first comes into view, and the question's answers wait for it
 * (`RequestKindSubject`). A visible review also reads again with a
 * refreshed queue entry, since other edits can invalidate its runs. A list of a hundred questions
 * reads the cards of those the person reaches and not every one at its opening.
 *
 * `failed` says that no read of this card has brought it: the content says so, and the question can
 * still be answered from its own words. It stands while the card is read again, so what waited for
 * the first read is not taken away by the next, and a card already here outlives a failed one.
 */
export function useQuestionItem(
  entry: () => InputRequestEntry,
  wanted: () => boolean,
  element: Readonly<Ref<HTMLElement | null>>,
  liveReview: () => boolean = () => false,
) {
  const item = shallowRef<WorkItem | null>(null)
  const failed = shallowRef(false)
  const seen = useElementVisibility(element)
  let read = ''
  let started = 0
  /** The latest read whose card stands here: one that began before it brings nothing newer. */
  let landed = 0
  watch(
    [seen, entry, wanted],
    async ([visible, current, want]) => {
      const key = targetIdentity(current.target)
      if (key !== read) {
        landed = started
        item.value = null
        failed.value = false
      }
      if (!visible || !want || (key === read && !liveReview())) return
      read = key
      const token = ++started
      try {
        const found = await fetchWorkItem(current.request.reference, current.target.space_ref)
        if (token <= landed) return
        landed = token
        item.value = found
        failed.value = false
      } catch {
        if (token > landed && !item.value) failed.value = true
      }
    },
    { immediate: true },
  )
  return { failed, item }
}
