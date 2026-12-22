import { shallowRef, watch } from 'vue'

import { visitNeighbours } from '@/widgets/work-item-views/utils/listVisit.ts'
import type { ListVisit } from '@/widgets/work-item-views/utils/listVisit.ts'

interface ListView {
  visitReferences: readonly string[]
  captureVisit: (reference: string) => ListVisit | null
  restoreVisit: (visit: ListVisit) => void
}

/** The row a card was opened from: its neighbours while the card is open, and the way back to it. */
export function useListVisit(options: {
  focusField: () => void
  list: () => ListView | null
  place: () => unknown
}) {
  const visit = shallowRef<ListVisit | null>(null)
  watch(options.place, () => {
    visit.value = null
  })
  function remember(reference: string) {
    visit.value = options.list()?.captureVisit(reference) ?? null
  }
  function neighbours(reference: string) {
    const list = options.list()
    return visit.value && list
      ? visitNeighbours(visit.value.references, list.visitReferences, reference)
      : null
  }
  function returnToList() {
    const from = visit.value
    visit.value = null
    const list = options.list()
    if (!from || !list) return
    if (list.visitReferences.length) list.restoreVisit(from)
    else options.focusField()
  }
  return { neighbours, remember, returnToList }
}
