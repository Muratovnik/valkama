/**
 * Where a number on top of the Volumes page opens, with the filter that shows its cards.
 *
 * A space's or a project's open category opens its board in the same scope, narrowed to the
 * category, since a space's read holds the items its board holds. A filter of the page is the
 * board's too, and its rules are the board's (any of the kinds, every label); since the page's
 * filter counts tasks alone, a filter by label alone names the three kinds of a task, so no goal
 * or stage carrying the label comes in.
 *
 * Done and Cancelled count what came to a close in the page's period, so they open the Work list,
 * ungrouped, with the condition «Closed in a period» for that period beside the category
 * (`closedPeriod`): its days are the page's, counted by the one day rule (`periodDays`). The
 * condition's `period` is always written, since where the page reads none as a week, the filter
 * reads none as no condition.
 *
 * Every space has no board of its own, so a category there opens the place of a space: of the one
 * its cards lie in, or of the one chosen from those they lie in (`spaces`), and nothing where
 * there is no card (`none`). «Waiting for me» counts questions rather than
 * cards, two questions on one card being two, so it opens the questions section in either scope.
 * «Commits on no card» and «Closed in 30 days, code not merged» show their lists on the page itself
 * (`commits`, `unlanded`).
 */
import { writeWorkFilter } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { STATE_CATEGORIES } from '@/shared/api/planningModel.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { TASK_KINDS } from '@/shared/api/volumesReadApi.ts'
import type { TaskKind, Volumes } from '@/shared/api/volumesReadApi.ts'
import type { PeriodView } from '@/shared/lib/periodDays.ts'

type Category = (typeof STATE_CATEGORIES)[number]

/** The board or the list of one space, narrowed to what a number counts. */
interface SpacePlace {
  kind: 'board' | 'list'
  route: PlatformRoute
}

/** What a number opens: a space's board or list, one of several spaces', a list, or nothing. */
export type VolumesTarget =
  | SpacePlace
  | { kind: 'spaces'; places: { count: number; name: string; open: SpacePlace }[] }
  | { kind: 'none' }
  | { kind: 'commits' }
  | { kind: 'questions' }
  | { kind: 'unlanded' }

/** The page's filter of tasks, as the read was asked for it, and its period. */
interface PageFilter extends PeriodView {
  kinds: TaskKind[]
  labels: string[]
}

/** The categories that count what came to stand in them in the period, not what stands there now. */
export const CLOSED: readonly Category[] = ['completed', 'cancelled']

/**
 * The Work filter for the page's filter, with the category beside it, and for a closed category
 * the page's period. A filter of the page this size always fits the address whole, so the bound
 * is no bound.
 */
function workState(filter: PageFilter, category: Category) {
  const kinds = filter.kinds.length || !filter.labels.length ? filter.kinds : [...TASK_KINDS]
  const { period, from, to } = filter
  const work: WorkFilter = {
    text: '',
    category: [category],
    ...(CLOSED.includes(category) ? { closed: { period, from, to } } : {}),
    ...(kinds.length ? { kind: kinds } : {}),
    ...(filter.labels.length ? { labels: filter.labels } : {}),
  }
  return writeWorkFilter(undefined, work, Number.MAX_SAFE_INTEGER).state
}

type Counted = Volumes['counts']['categories'][number]

/**
 * What a category's number opens in a scope, under the page's filter and period; every space's
 * number by the `spaces` its cards lie in.
 */
export function categoryTarget(
  scope: OperatingScope,
  category: Category,
  filter: PageFilter,
  spaces: Counted['spaces'] = null,
): VolumesTarget {
  const places = (spaces ?? []).map(({ count, name, space_ref }) => ({
    count,
    name,
    open: spacePlace({ kind: 'space', space_ref }, category, filter),
  }))
  if (scope.kind === 'space') return spacePlace(scope, category, filter)
  if (places.length > 1) return { kind: 'spaces', places }
  return places[0]?.open ?? { kind: 'none' }
}

function spacePlace(scope: OperatingScope, category: Category, filter: PageFilter): SpacePlace {
  const state = workState(filter, category)
  return CLOSED.includes(category)
    ? { kind: 'list', route: { module_id: 'planning', scope, state: { ...state, view: 'list' } } }
    : { kind: 'board', route: { module_id: 'planning', scope, state } }
}

/** What «Waiting for me» opens, in either scope. */
export const WAITING_TARGET: VolumesTarget = { kind: 'questions' }

/** What «Commits on no card» opens: their list, under the numbers. */
export const COMMITS_TARGET: VolumesTarget = { kind: 'commits' }

/** What «Closed in 30 days, code not merged» opens: its cards, over the report. */
export const UNLANDED_TARGET: VolumesTarget = { kind: 'unlanded' }
