import { computed } from 'vue'

import { standsAsTile } from '@/widgets/work-item-views/utils/boardColumns.ts'
import { boardLanes } from '@/widgets/work-item-views/utils/boardLanes.ts'
import type { BoardGrouping, SpaceProject } from '@/widgets/work-item-views/utils/boardLanes.ts'

import {
  awaitsTriage,
  isWorkFilterEmpty,
  matchesWorkFilter,
} from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'
import { lineageIn } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { PlanningWorkflow, WorkItemBrief } from '@/shared/api/planningModel.ts'

/** What the workspace is showing, read fresh on every change. */
type CensusInput = () => {
  chain: WorkItemChain | null
  /** What the views are narrowed to: text and facet tokens, one model. */
  filter: WorkFilter
  grouping: BoardGrouping
  space: WorkItemBrief[]
  view: 'graph' | 'kanban' | 'list'
  workflow: PlanningWorkflow | null
  projects?: readonly SpaceProject[] | null
}

const isOpen = (item: WorkItemBrief) => item.open
/** A card of another space that names this space's project: the read holds it, the space does not. */
const isElsewhere = (item: WorkItemBrief) => Boolean(item.other_space)

/** Items the view on the stage leaves out of its own counts, and why. */
export type CensusExclusion = { count: number; kind: 'containers'; open: number }

/** The cards of a filter that asks for triage, how many of them are new, and all in triage. */
export type TriageCount = { fresh: number; matched: number; total: number }

/** The filter asks for work in triage and for no other state. */
const asksTriage = ({ category, triage }: WorkFilter) =>
  triage === true || (category?.length === 1 && category[0] === 'triage')

const inTriage = (item: WorkItemBrief) => item.state?.category === 'triage'

function triageCount(matched: WorkItemBrief[], items: WorkItemBrief[]): TriageCount | null {
  if (!matched.length) return null
  return {
    fresh: matched.filter((item) => awaitsTriage(item)).length,
    matched: matched.length,
    total: items.filter((item) => inTriage(item)).length,
  }
}

/**
 * The one population every number above the stage counts, and what each view
 * leaves out of it.
 *
 * The population is the chain's root and its members while a chain is named,
 * otherwise the whole space — every kind of item, whichever view is on the
 * stage. The chain chip, the counts line and the match count used to read three
 * different sets: the chain without its root, the chain with it, and in the graph
 * the whole space under a chip naming one chain, so one screen said 306, 307 and
 * 1081 about the same work. A view that draws fewer items than this says what it
 * leaves out instead of counting a set of its own.
 */
export function usePlanningCensus(input: CensusInput) {
  const counted = computed(() => {
    const { chain, space } = input()
    if (!chain) return space
    const members = new Set([chain.root.work_item_id, ...chain.members.map((m) => m.work_item_id)])
    return space.filter((item) => members.has(item.work_item_id))
  })
  const columns = computed(() => new Set(input().workflow?.states.map((state) => state.state_id)))
  /** Foreign cards with no local column stand above the board, outside every lane's totals. */
  const aboveBoard = (item: WorkItemBrief) =>
    isElsewhere(item) && (!item.state || !columns.value.has(item.state.state_id))
  const scope = computed(() => {
    const { space, view } = input()
    // The graph's frontier and blockers reach outside the chain.
    if (view === 'graph') return space
    return view === 'kanban' ? counted.value.filter((item) => !aboveBoard(item)) : counted.value
  })
  const filtered = computed(() => !isWorkFilterEmpty(input().filter))

  /** «Goal or stage» reads an item's goal and stages over the whole space, a chain's root's too. */
  const lineage = computed(() => lineageIn(input().space))
  const matches = (item: WorkItemBrief) => matchesWorkFilter(item, input().filter, lineage.value)
  /** The counted items the filter lets through. */
  const matched = computed(() => counted.value.filter((item) => matches(item)))
  const visible = computed(() => {
    if (input().view === 'kanban') return matched.value.filter((item) => !aboveBoard(item))
    return scope.value === counted.value
      ? matched.value
      : scope.value.filter((item) => matches(item))
  })

  /**
   * The numbers above the stage. Unfiltered they say how much of the space's own work is
   * open; filtered they answer the filter: how many open items it let through of the open
   * ones, and how many closed ones came with them, since a view draws those too. The held
   * count belongs to its preset. Another space's cards that name this space's project are
   * not this space's work: they are counted apart (`elsewhere`), what the filter let through
   * of them, and the far ends of links never, since the population holds none.
   */
  const counts = computed(() => {
    const all = counted.value
    const items = all.filter((item) => !isElsewhere(item))
    const shown = filtered.value ? matched.value : all
    const own = shown.filter((item) => !isElsewhere(item))
    const shownOpen = own.filter((item) => isOpen(item)).length
    return {
      total: items.length,
      open: items.filter((item) => isOpen(item)).length,
      held: items.filter((item) => item.claim_ref !== '' && isOpen(item)).length,
      matchedOpen: shownOpen,
      matchedClosed: own.length - shownOpen,
      elsewhere: shown.length - own.length,
      triage: asksTriage(input().filter) ? triageCount(own, items) : null,
    }
  })

  /** Lane headings and tile counts both depend on which containers head a visible lane. */
  const lanes = computed(() => {
    const { grouping, projects, space } = input()
    if (grouping === 'none') return []
    return boardLanes({
      filtered: filtered.value,
      grouping,
      projects,
      scope: scope.value,
      space,
      visible: visible.value.filter(standsAsTile),
    })
  })

  /** Matches outside local columns: foreign states and containers not named by a lane. */
  const boardMatches = computed(() => {
    if (input().view !== 'kanban') return []
    if (!filtered.value) return matched.value.filter((item) => aboveBoard(item))
    const heads = new Set(lanes.value.map((lane) => lane.goal?.work_item_id))
    return matched.value.filter(
      (item) => aboveBoard(item) || (!standsAsTile(item) && !heads.has(item.work_item_id)),
    )
  })

  /**
   * Columns omit accepted goals and stages in every grouping. Grouped lanes can
   * also use an unaccepted container as their heading. Name the difference between
   * the population and the actual tiles; under a filter count only its matches.
   * The list and graph draw containers themselves, as rows, nodes or frames.
   */
  const exclusion = computed<CensusExclusion | null>(() => {
    const { grouping, view } = input()
    if (view !== 'kanban') return null
    const items = (filtered.value ? matched.value : counted.value).filter(
      (item) => !isElsewhere(item),
    )
    const tiles =
      grouping === 'none'
        ? items.filter(standsAsTile)
        : lanes.value.flatMap((lane) => lane.items).filter((item) => !isElsewhere(item))
    const shown = new Set(tiles.map((item) => item.work_item_id))
    const heads = items.filter((item) => !shown.has(item.work_item_id))
    return heads.length
      ? {
          kind: 'containers',
          count: heads.length,
          open: heads.filter((item) => isOpen(item)).length,
        }
      : null
  })

  return {
    aboveBoard,
    boardMatches,
    counted,
    counts,
    exclusion,
    filtered,
    matched,
    matches,
    scope,
    visible,
  }
}
