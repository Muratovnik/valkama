import { ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'

const inTriage = (item: WorkItem | null) => item?.state?.category === 'triage'

/**
 * A card under a triage review: whether it still is, and when a write of its own takes it out of
 * triage, so the review goes on from it whatever the decision was.
 */
export function useTriageFlow(options: {
  item: Readonly<Ref<WorkItem | null>>
  /** A form that decides stands open on the card: a cancel's reason, a date to put work off to. */
  asking: () => boolean
  decided: () => void
  /** Where the card stands among those the review goes through; null for a card it does not. */
  place: () => unknown
  /** A write of the card is under way, its own read of the answer included. */
  writing: () => boolean
}) {
  // The view can drop a decided card before the card itself has read it, so being under review
  // outlasts the place that said so.
  const underReview = ref(false)
  watch(
    options.place,
    (place) => {
      if (place) underReview.value = true
    },
    { immediate: true },
  )

  // News of an agent reads the card again beside a write's own read, and either can land first:
  // the card may leave triage while the write still runs, or only after it is done. What counts
  // is where it stood when the reader began, and that the reader wrote.
  let stood = false
  let wrote = false
  watch(
    [() => options.writing() || options.asking(), options.item, options.writing],
    ([engaged, item, writing], [before]) => {
      if (engaged && !before) {
        stood = underReview.value && inTriage(item)
        wrote = false
      }
      if (writing) wrote = true
      if (engaged) return
      const left = item !== null && !inTriage(item)
      if (stood && wrote && left) options.decided()
      // Still in triage as the write ends: its answer is on the way, and the next one settles it.
      if (!before || !wrote || left) stood = false
    },
  )
  return { underReview }
}
