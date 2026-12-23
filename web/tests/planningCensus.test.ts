/**
 * What the counts above the stage count, and which matches of a filter the board has no
 * column for: a goal or a stage no lane is named by, and a card in another space's own state.
 * Another space's cards that name this space's project are counted apart.
 */
import { describe, expect, it } from 'vitest'

import { usePlanningCensus } from '@/pages/planning/composables/usePlanningCensus.ts'

import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

import { boardItem, boardState, boardWorkflow } from './fixtures/board.ts'

const GOAL = boardItem(1, 'dev', { kind: 'goal' })
const SPACE = [
  GOAL,
  boardItem(2, 'todo', { parent_id: GOAL.work_item_id }),
  boardItem(3, 'done', { parent_id: GOAL.work_item_id }),
  boardItem(4, 'todo'),
]

const census = (
  view: 'graph' | 'kanban' | 'list',
  grouping: 'goal' | 'stage' | 'project' | 'none' = 'none',
  filter: WorkFilter = EMPTY_WORK_FILTER,
  space: WorkItemBrief[] = SPACE,
) =>
  usePlanningCensus(() => ({
    chain: null,
    filter,
    grouping,
    space,
    view,
    workflow: boardWorkflow,
  }))

describe('matches with no column of the board', () => {
  it.each(['none', 'goal', 'stage', 'project'] as const)(
    'counts goals with the work and says nothing of them unasked in %s grouping',
    (grouping) => {
      const closed = boardItem(7, 'done', { kind: 'goal' })
      const foreign = boardItem(8, 'done', {
        kind: 'goal',
        other_space: { key: 'SIDE', name: 'Side' },
      })
      const model = census('kanban', grouping, EMPTY_WORK_FILTER, [...SPACE, closed, foreign])
      expect(model.counts.value).toMatchObject({ open: 3, total: 5, elsewhere: 1 })
      expect(model.boardMatches.value).toEqual([])
    },
  )

  it('shows a matching goal above the board only when it has no visible lane heading', () => {
    const grouped = census('kanban', 'goal', { text: 'Item' })
    expect(grouped.boardMatches.value).toEqual([])
    expect(census('kanban', 'goal', { text: 'Item 1' }).boardMatches.value).toEqual([GOAL])
    expect(census('kanban', 'none', { text: 'Item' }).boardMatches.value).toEqual([GOAL])
  })

  it.each(['graph', 'list'] as const)('has none in the %s, which draws goals itself', (view) => {
    expect(census(view, 'none', { text: 'Item 1' }).boardMatches.value).toEqual([])
  })
})

describe('the counts of a tree under a filter', () => {
  it('count what matched, not the goal the list by goal draws as its path', () => {
    // MAIN-2 alone matches; the tree draws its goal above it as a path row.
    const counts = census('list', 'goal', { text: 'Item 2' }).counts.value
    expect(counts).toMatchObject({ matchedOpen: 1, matchedClosed: 0, open: 3, total: 4 })
  })
})

/** Two cards of space ALPHA that name this space's project, one open, one closed. */
const ALPHA = { key: 'ALPHA', name: 'Alpha' }
const ELSEWHERE = [
  boardItem(5, 'todo', { other_space: ALPHA }),
  boardItem(6, 'done', { other_space: ALPHA }),
]

describe("another space's cards in the counts", () => {
  it('keeps only foreign cards with local columns in lane totals, including under a filter', () => {
    const aligned = boardItem(5, 'todo', { other_space: ALPHA })
    const native = boardItem(6, 'todo', {
      other_space: ALPHA,
      state: { ...boardState('todo'), state_id: '71111111-0000-4000-8000-000000000211' },
    })
    const space = [aligned, native]
    for (const grouping of ['goal', 'stage', 'project', 'none'] as const) {
      const board = census('kanban', grouping, { text: 'Item 6' }, space)
      expect(board.scope.value).toEqual([aligned])
      expect(board.visible.value).toEqual([])
      expect(board.matched.value).toEqual([native])
      expect(board.boardMatches.value).toEqual([native])
      expect(board.counts.value.elsewhere).toBe(1)
    }
    for (const view of ['list', 'graph'] as const) {
      expect(census(view, 'none', EMPTY_WORK_FILTER, space).visible.value).toEqual(space)
    }
  })

  it("counts them apart from this space's work, in every view", () => {
    for (const view of ['graph', 'kanban', 'list'] as const) {
      const counts = census(view, 'none', EMPTY_WORK_FILTER, [...SPACE, ...ELSEWHERE]).counts.value
      // The space's own four, three open, as without them; the two of ALPHA apart.
      expect(counts).toMatchObject({ total: 4, open: 3, elsewhere: 2 })
    }
  })

  it('counts none apart where the read holds none', () => {
    expect(census('graph').counts.value.elsewhere).toBe(0)
  })

  it('counts apart only what a filter let through of them', () => {
    const counts = census('graph', 'none', { text: 'Item 5' }, [...SPACE, ...ELSEWHERE]).counts
      .value
    expect(counts).toMatchObject({ matchedOpen: 0, matchedClosed: 0, elsewhere: 1 })
  })

  it("counts none apart under «≠ From another space», and this space's work as before", () => {
    const notElsewhere: WorkFilter = { ...EMPTY_WORK_FILTER, not: { elsewhere: ['other'] } }
    const counts = census('graph', 'none', notElsewhere, [...SPACE, ...ELSEWHERE]).counts.value
    expect(counts).toMatchObject({ matchedOpen: 3, matchedClosed: 1, elsewhere: 0 })
  })
})
