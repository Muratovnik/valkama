import { computed, shallowRef, watch } from 'vue'

import { useReviewEnd } from '@/pages/planning/composables/useReviewEnd.ts'

import { nextAwaiting, visitNeighbours } from '@/widgets/work-item-views/utils/listVisit.ts'
import type { ListVisit } from '@/widgets/work-item-views/utils/listVisit.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

interface VisitedView {
  visitReferences: readonly string[]
  captureVisit: (reference: string) => ListVisit | null
  restoreVisit: (visit: ListVisit) => void
}

/**
 * The view a card was opened from, the list or the board: its neighbours while the card is open,
 * the next card to triage after each decision, and the way back to the reader's place.
 *
 * The order is the view's as the card was opened. What the reader decides stays counted in it, so
 * the position grows with the work and the card just decided is one press back.
 */
export function useListVisit(options: {
  /** The words the emptied view says instead of its cards, while they are drawn. */
  empty: () => HTMLElement | undefined
  /** The cards the filter lets through, in no particular order. */
  matched: () => readonly WorkItemBrief[]
  place: () => unknown
  /** The same cards in the order of work, for a view that has no order of its own. */
  sorted: () => readonly string[]
  /** The list or the board on the stage; null for the graph. */
  view: () => VisitedView | null
  workspace: () => HTMLElement | null
}) {
  const visit = shallowRef<ListVisit | null>(null)
  const decided = shallowRef<ReadonlySet<string>>(new Set())
  /** The card a decision led to, whose triage command takes the keyboard. */
  const arrived = shallowRef<string | null>(null)
  /** The visit went on from the card it began at, and the view has not taken the reader back yet. */
  let moved = false
  function begin(next: ListVisit | null) {
    visit.value = next
    decided.value = new Set()
    arrived.value = null
    moved = false
  }
  watch(options.place, () => begin(null))

  const awaiting = computed(
    () =>
      new Set(
        options
          .matched()
          .flatMap((item) =>
            item.state?.category === 'triage' && !item.other_space ? [item.reference] : [],
          ),
      ),
  )
  const isIn = (reference: string) => visit.value?.references.includes(reference) ?? false
  /** A card opened by its address has no visit. A view of nothing but triage still takes it up. */
  function orderFor(reference: string): readonly string[] {
    if (visit.value && isIn(reference)) return visit.value.references
    if (!awaiting.value.size || awaiting.value.size !== options.matched().length) return []
    return options.view()?.visitReferences ?? options.sorted()
  }

  function remember(reference: string) {
    const view = options.view()
    begin(view?.visitReferences.includes(reference) ? view.captureVisit(reference) : null)
  }
  function neighbours(reference: string) {
    const view = options.view()
    return visit.value && view
      ? visitNeighbours(visit.value.references, view.visitReferences, reference, decided.value)
      : null
  }
  /** Where the card stands among the cards to triage; null for one no triage goes through. */
  function triagePlace(reference: string) {
    if (!awaiting.value.has(reference)) return null
    const queue = orderFor(reference).filter(
      (entry) => decided.value.has(entry) || awaiting.value.has(entry),
    )
    const at = queue.indexOf(reference)
    return at < 0 ? null : { position: at + 1, total: queue.length }
  }

  /** The visit goes on to another card of it, which is the reader's place from now on. */
  function go(reference: string) {
    arrived.value = null
    if (!visit.value || !isIn(reference)) return
    visit.value = { reference, references: visit.value.references }
    moved = true
  }

  const end = useReviewEnd(
    {
      empty: options.empty,
      workspace: options.workspace,
      returnToView() {
        if (visit.value) options.view()?.restoreVisit(visit.value)
      },
    },
    options.place,
  )
  /** Counts the card as decided and answers the next one to triage; null ends the review. */
  function decide(reference: string): string | null {
    if (!isIn(reference)) begin({ reference, references: orderFor(reference) })
    decided.value = new Set(decided.value).add(reference)
    const next = nextAwaiting(
      visit.value?.references ?? [],
      reference,
      (entry) => !decided.value.has(entry) && awaiting.value.has(entry),
    )
    go(next ?? reference)
    arrived.value = next
    if (next === null) end.endReview()
    return next
  }
  /** The view is in front again: it owes the reader the card the visit went on to, once. */
  function shown() {
    if (!moved) return
    moved = false
    end.returnToView()
  }

  return {
    /** What a card open beside the view is told of its place in it. */
    cardPlace: (reference: string, writable: boolean) => ({
      neighbours: neighbours(reference),
      triagePlace: writable ? triagePlace(reference) : null,
      triageFocus: arrived.value === reference,
    }),
    decide,
    go,
    remember,
    shown,
  }
}

/**
 * What a card read beside the view does there. Each step answers the card to show in its place,
 * and the card's host shows it: the workspace in the same tab. Any window that opens a card over
 * a view of its own can hand its card the same two steps.
 */
export function cardVisit(
  visit: () => Pick<ReturnType<typeof useListVisit>, 'decide' | 'go'> | undefined,
  ended: () => void,
) {
  return {
    /** A neighbour in the view's order. */
    go(reference: string) {
      visit()?.go(reference)
      return reference
    },
    /** The next card to triage once this one is decided; null ends the review, which is said. */
    decide(reference: string): string | null {
      const next = visit()?.decide(reference) ?? null
      if (next === null) ended()
      return next
    },
  }
}
