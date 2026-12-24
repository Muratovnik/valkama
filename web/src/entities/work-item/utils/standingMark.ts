/**
 * Where an item stands, as a mark: the state it stands in, or, for an accepted open goal or
 * stage, which stands in none, what it derives from the work under it — in that state's
 * words and tone. A task at work that nobody works on says that it waits (`waitOf`), in place
 * of a state that would name it as under way. Every surface that marks a state, and every
 * choice of one, draws it here.
 */
import type { FacetForm, FacetMark } from '@/entities/work-item/utils/facets.ts'
import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { standingOf } from '@/shared/lib/standing.ts'

/**
 * Where an item stands, as every surface knows it: open or not, and the state it
 * stands in, or, for an accepted open goal or stage, which stands in none, what it
 * derives from the work under it.
 */
export interface StateSubject {
  open: boolean
  state:
    | (Pick<NonNullable<WorkItemBrief['state']>, 'name' | 'category'> & {
        is_terminal?: boolean
        key?: string
      })
    | null
  container_state?: WorkItemBrief['container_state']
  work?: WorkItemBrief['work']
}

/** `waits` is why the item waits, where a surface has no other line to say it on. */
export function stateMark(
  item: Pick<StateSubject, 'container_state' | 'state' | 'work'>,
  form: FacetForm,
  waits?: string,
): FacetMark {
  const { state } = item
  const waiting = waitOf(item) !== null
  const value = waiting ? 'waiting' : standingOf(item)
  const named = state ? { state } : { key: `workItem.containerState.${value}` }
  const waitText = waits ? { literal: waits } : { key: 'workItem.work.waiting' }
  return {
    facet: 'state',
    value,
    form,
    glyph: value === 'cancelled' ? 'state-cancelled' : null,
    text: waiting ? waitText : named,
    tone: { dimension: 'work-item-state', state: value },
    // The card's state is its transition menu, so a click there moves the
    // item; state filters come from the bar's menu instead.
    filter: null,
    quiet: false,
  }
}
