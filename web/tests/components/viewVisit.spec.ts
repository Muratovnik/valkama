/**
 * Reading a view card by card: whose turn it is after a decision, what the position counts, and
 * where the reader returns. The view is a double with an order and a filter of its own.
 */
import { effectScope, shallowRef } from 'vue'

import { afterEach, describe, expect, it } from 'vitest'

import { useListVisit } from '@/pages/planning/composables/useListVisit.ts'

import type { ListVisit } from '@/widgets/work-item-views/utils/listVisit.ts'

import type { WorkItemRow } from '@/shared/api/planningModel.ts'

import { boardItem, boardState } from '../fixtures/board.ts'

const frames = async () => {
  for (let frame = 0; frame < 3; frame += 1)
    await new Promise((resolve) => requestAnimationFrame(resolve))
}
let scope = effectScope()
afterEach(() => {
  scope.stop()
  scope = effectScope()
})

/** Cards MAIN-1 to MAIN-`count` in triage, and the visit over them. */
function read(count: number, view: 'board' | 'graph' = 'board') {
  const cards = shallowRef<WorkItemRow[]>(
    Array.from({ length: count }, (_, index) => ({
      ...boardItem(index + 1),
      state: { ...boardState('backlog'), category: 'triage' as const },
    })),
  )
  const returned: ListVisit[] = []
  const place = shallowRef('MAIN')
  const references = () => cards.value.map((card) => card.reference)
  const visit = scope.run(() =>
    useListVisit({
      empty: () => undefined,
      matched: () => cards.value,
      place: () => place.value,
      sorted: references,
      view: () =>
        view === 'graph'
          ? null
          : {
              visitReferences: references(),
              captureVisit: (reference) => ({ reference, references: references() }),
              restoreVisit: (from) => returned.push(from),
            },
      workspace: () => document.body,
    }),
  )
  if (!visit) throw new Error('No scope')
  return {
    cards,
    place,
    returned,
    visit,
    /** The decision takes the card out of the view, as its filter would. */
    drop: (reference: string) => {
      cards.value = cards.value.filter((card) => card.reference !== reference)
    },
    accept: (reference: string) => {
      cards.value = cards.value.map((card) =>
        card.reference === reference ? { ...card, state: boardState('dev') } : card,
      )
    },
  }
}

const place = (space: ReturnType<typeof read>, reference: string) =>
  space.visit.cardPlace(reference, true)

describe('a triage review of a view', () => {
  it('goes on to the next card of the frozen order, whichever way the last one was decided', () => {
    const space = read(4)
    space.visit.remember('MAIN-1')
    // Left in triage: the card stays in the view, and does not come round again.
    expect(space.visit.decide('MAIN-1')).toBe('MAIN-2')
    // Accepted: it stays in the view in another state.
    space.accept('MAIN-2')
    expect(space.visit.decide('MAIN-2')).toBe('MAIN-3')
    // Put off or dropped under a filter: it leaves the view. A new match does not enter.
    space.drop('MAIN-3')
    space.cards.value = [{ ...space.cards.value[0], reference: 'MAIN-9' }, ...space.cards.value]
    expect(space.visit.decide('MAIN-3')).toBe('MAIN-4')
    expect(place(space, 'MAIN-4')).toMatchObject({
      neighbours: { changed: false, next: null, position: 4, previous: 'MAIN-3', total: 4 },
      triageFocus: true,
      triagePlace: { position: 4, total: 4 },
    })
    expect(space.visit.decide('MAIN-4')).toBeNull()
  })

  it('skips a card another writer took meanwhile, and comes back to those passed over', () => {
    const space = read(4)
    space.visit.remember('MAIN-2')
    space.accept('MAIN-3')
    expect(space.visit.decide('MAIN-2')).toBe('MAIN-4')
    expect(space.visit.decide('MAIN-4')).toBe('MAIN-1')
    expect(space.visit.decide('MAIN-1')).toBeNull()
  })

  it('takes up a card opened by its address only where the view is all triage', () => {
    const triage = read(3)
    expect(place(triage, 'MAIN-2')).toMatchObject({
      neighbours: null,
      triagePlace: { position: 2, total: 3 },
    })
    expect(triage.visit.decide('MAIN-2')).toBe('MAIN-3')
    expect(place(read(3, 'graph'), 'MAIN-2').triagePlace).toEqual({ position: 2, total: 3 })

    const mixed = read(3)
    mixed.accept('MAIN-3')
    expect(place(mixed, 'MAIN-2').triagePlace).toBeNull()
    mixed.visit.remember('MAIN-2')
    expect(place(mixed, 'MAIN-2').triagePlace).toEqual({ position: 2, total: 2 })
    expect(mixed.visit.cardPlace('MAIN-2', false).triagePlace).toBeNull()
  })

  it('returns to the card it went on to, once, and to nothing it did not leave', async () => {
    const space = read(3)
    space.visit.remember('MAIN-1')
    space.visit.shown()
    await frames()
    expect(space.returned).toEqual([])
    space.visit.go('MAIN-2')
    space.visit.shown()
    space.visit.shown()
    await frames()
    expect(space.returned.map((visit) => visit.reference)).toEqual(['MAIN-2'])

    space.place.value = 'OTHER'
    await frames()
    expect(place(space, 'MAIN-2').neighbours).toBeNull()
  })
})
