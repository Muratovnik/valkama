/**
 * Moves sent from the board: which write each one is, the revision it names,
 * and what the board draws while they are on their way.
 */
import { shallowRef } from 'vue'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { usePlanningMoves } from '@/pages/planning/composables/usePlanningMoves.ts'

import { claimWorkItem, planningRefusal, transitionWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningReadModel, WorkItem } from '@/shared/api/planningModel.ts'

import { boardId, boardItem, boardState, boardWorkflow, references } from './fixtures/board.ts'
import type { BoardStateKey } from './fixtures/board.ts'
import { deferred, workItemFixture } from './fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', () => ({
  claimWorkItem: vi.fn(),
  planningRefusal: vi.fn(),
  transitionWorkItem: vi.fn(),
}))
const transition = vi.mocked(transitionWorkItem)
const claim = vi.mocked(claimWorkItem)
const refusal = vi.mocked(planningRefusal)
const NOBODY = { code: 'workflow_guard', message: '', guards: ['executor'], status: 409 }

function readModel(): PlanningReadModel {
  return {
    interface_version: 'valkama-planning-read-model',
    planning_spaces: [],
    planning_space: null,
    workflow: boardWorkflow,
    work_items: [boardItem(1), boardItem(2), boardItem(3), boardItem(10, 'todo')],
    links: [],
    stale_claims: [],
  }
}

function answer(revision: number, state: BoardStateKey = 'backlog'): WorkItem {
  return { ...workItemFixture('moved', revision), state: boardState(state) }
}

function setUp(unwritable: string | null = null) {
  const model = shallowRef(readModel())
  const notice = vi.fn<(message: string, take?: () => void) => void>()
  const read = deferred<void>()
  const reload = vi.fn(() => read.promise)
  const space = shallowRef('primary:MAIN')
  const requestMove = vi.fn<(move: { reference: string; state: string }) => void>()
  const moves = usePlanningMoves({
    model,
    failure: String,
    notice,
    reload,
    requestMove,
    space,
    takeFailure: (error, reference) => `${reference}: ${String(error)}`,
    unwritable: () => unwritable,
  })
  return { model, moves, notice, read, reload, requestMove, space }
}

const drawn = (moves: ReturnType<typeof setUp>['moves']) =>
  references(moves.model.value?.work_items ?? [])

afterEach(() => vi.resetAllMocks())

describe('a move from the board', () => {
  it.each(['review', 'blocked', 'deferred', 'cancelled', 'completed'] as const)(
    'hands %s to the card for required input, leaving the board unchanged',
    (category) => {
      const { model, moves, reload, requestMove } = setUp()
      const target = {
        state_id: boardId(905),
        key: 'checks',
        name: 'Checks',
        category,
        position: 4,
        is_terminal: category === 'cancelled' || category === 'completed',
      }
      model.value = {
        ...model.value,
        workflow: { ...boardWorkflow, states: [...boardWorkflow.states, target] },
      }
      const request = { reference: 'MAIN-1', state: target.key }
      moves.place(request)
      expect(requestMove).toHaveBeenCalledExactlyOnceWith(request)
      expect(moves.model.value).toBe(model.value)
      expect(transition).not.toHaveBeenCalled()
      expect(reload).not.toHaveBeenCalled()
    },
  )

  it('is a transition naming only the state, drawn last there until the next read', async () => {
    transition.mockResolvedValue(answer(2, 'todo'))
    const { model, moves, read, reload, space } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    expect(drawn(moves)).toEqual(['MAIN-2', 'MAIN-3', 'MAIN-10', 'MAIN-1'])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(transition).toHaveBeenCalledWith({ id: 'MAIN-1', state: 'todo', expected_revision: 1 })
    expect(transition.mock.calls[0][0]).not.toHaveProperty('rank')
    // Still drawn while the read is in flight, gone once it has landed.
    expect(drawn(moves)).toEqual(['MAIN-2', 'MAIN-3', 'MAIN-10', 'MAIN-1'])
    expect(moves.confirmed.value).toEqual([])
    model.value = {
      ...model.value,
      work_items: [boardItem(1, 'todo', { revision: 2 }), ...model.value.work_items.slice(1)],
    }
    read.resolve()
    await vi.waitFor(() => expect(drawn(moves)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-10']))
    expect(moves.confirmed.value).toEqual([
      { itemId: boardId(1), reference: 'MAIN-1', state: 'todo' },
    ])
    space.value = 'other:MAIN'
    expect(moves.confirmed.value).toEqual([])
  })

  it('sends nothing for a move to the state the item already stands in', async () => {
    const { moves, read, reload } = setUp()
    moves.place({ reference: 'MAIN-3', state: 'backlog' })
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    read.resolve()
    expect(transition).not.toHaveBeenCalled()
  })

  it('does not confirm a write when the next read has not reached its revision', async () => {
    transition.mockResolvedValue(answer(2, 'todo'))
    const { model, moves, read, reload } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    model.value = {
      ...model.value,
      work_items: [boardItem(1, 'todo'), ...model.value.work_items.slice(1)],
    }
    read.resolve()
    await vi.waitFor(() => expect(moves.model.value).toBe(model.value))
    expect(moves.confirmed.value).toEqual([])
  })

  it('sends two moves of one item one after another, the second at the revision the first named', async () => {
    const first = deferred<WorkItem>()
    transition.mockReturnValueOnce(first.promise).mockResolvedValueOnce(answer(3, 'dev'))
    const { model, moves, read, reload } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    moves.place({ reference: 'MAIN-1', state: 'dev' })
    expect(drawn(moves)).toEqual(['MAIN-2', 'MAIN-3', 'MAIN-10', 'MAIN-1'])
    await vi.waitFor(() => expect(transition).toHaveBeenCalledOnce())
    first.resolve(answer(2, 'todo'))
    await vi.waitFor(() => expect(transition).toHaveBeenCalledTimes(2))
    expect(transition.mock.calls[1][0]).toEqual({
      id: 'MAIN-1',
      state: 'dev',
      expected_revision: 2,
    })
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    model.value = {
      ...model.value,
      work_items: [boardItem(1, 'dev', { revision: 3 }), ...model.value.work_items.slice(1)],
    }
    read.resolve()
    await vi.waitFor(() =>
      expect(moves.confirmed.value).toEqual([
        { itemId: boardId(1), reference: 'MAIN-1', state: 'dev' },
      ]),
    )
  })

  it('keeps the revision seen at drop when another writer moves a queued item', async () => {
    const first = deferred<WorkItem>()
    transition.mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('conflict'))
    const { model, moves, notice, reload, read } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    await vi.waitFor(() => expect(transition).toHaveBeenCalledOnce())
    moves.place({ reference: 'MAIN-2', state: 'dev' })
    model.value = { ...readModel(), work_items: [{ ...boardItem(2, 'todo'), revision: 2 }] }
    first.resolve(answer(2, 'todo'))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(transition.mock.calls[1][0]).toEqual({
      id: 'MAIN-2',
      state: 'dev',
      expected_revision: 1,
    })
    expect(notice).toHaveBeenCalledWith('Error: conflict')
    read.resolve()
  })

  it('drops queued moves and ignores late replies across a change of store', async () => {
    const first = deferred<WorkItem>()
    transition.mockReturnValueOnce(first.promise).mockResolvedValue(answer(2, 'dev'))
    const { moves, space, notice, reload, read } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    moves.place({ reference: 'MAIN-2', state: 'todo' })
    await vi.waitFor(() => expect(transition).toHaveBeenCalledOnce())
    space.value = 'other:MAIN'
    expect(drawn(moves)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-10'])
    space.value = 'primary:MAIN'
    moves.place({ reference: 'MAIN-1', state: 'dev' })
    first.reject(new Error('old store'))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(transition.mock.calls.map(([move]) => move.state)).toEqual(['todo', 'dev'])
    expect(notice).not.toHaveBeenCalled()
    read.resolve()
  })

  it('stops the moves still waiting when one is refused, and says why', async () => {
    transition.mockRejectedValueOnce(new Error('work item is at revision 4, not 1'))
    const { moves, notice, read, reload } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    moves.place({ reference: 'MAIN-2', state: 'todo' })
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(notice).toHaveBeenCalledWith('Error: work item is at revision 4, not 1')
    expect(transition).toHaveBeenCalledOnce()
    read.resolve()
    await vi.waitFor(() => expect(drawn(moves)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-10']))
    expect(moves.confirmed.value).toEqual([])
  })

  // Taking the work starts it, so the move it was refused for is made by that, or is sent after it.
  it.each([
    ['the claim makes the move', 'todo', 1],
    ['another state is asked for after it', 'backlog', 2],
  ] as const)(
    'offers to take work nobody holds, and moves it: %s',
    async (_name, claimed, transitions) => {
      const answered = { ...answer(2, claimed) }
      transition.mockRejectedValueOnce(new Error('nobody')).mockResolvedValue(answer(3, 'todo'))
      claim.mockResolvedValue(answered)
      refusal.mockReturnValueOnce(NOBODY)
      const { model, moves, notice, read, reload } = setUp()
      moves.place({ reference: 'MAIN-1', state: 'todo' })
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
      const take = notice.mock.lastCall?.[1]
      expect(claim).not.toHaveBeenCalled()
      model.value = {
        ...model.value,
        work_items: [boardItem(1, claimed, { revision: 2 }), ...model.value.work_items.slice(1)],
      }
      take?.()
      await vi.waitFor(() => expect(claim).toHaveBeenCalledExactlyOnceWith({ id: 'MAIN-1' }))
      read.resolve()
      await vi.waitFor(() => expect(reload.mock.calls.length).toBeGreaterThan(1))
      await vi.waitFor(() => expect(transition).toHaveBeenCalledTimes(transitions))
      expect(notice).toHaveBeenCalledOnce()
    },
  )

  it('says why the work was not taken, and offers no press where nobody is not the reason', async () => {
    transition.mockRejectedValue(new Error('nobody'))
    claim.mockRejectedValue(new Error('taken'))
    refusal.mockReturnValueOnce(NOBODY)
    const { moves, notice, read, reload } = setUp()
    moves.place({ reference: 'MAIN-1', state: 'todo' })
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    read.resolve()
    notice.mock.lastCall?.[1]?.()
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith('MAIN-1: Error: taken'))
    await vi.waitFor(() => expect(drawn(moves)[0]).toBe('MAIN-1'))
    moves.place({ reference: 'MAIN-2', state: 'todo' })
    await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(3))
    expect(notice.mock.lastCall).toEqual(['Error: nobody'])
  })

  it('is neither drawn nor sent where nothing may be written', () => {
    const { moves, notice } = setUp('Only the primary store can be written')
    moves.place({ reference: 'MAIN-3', state: 'todo' })
    expect(notice).toHaveBeenCalledWith('Only the primary store can be written')
    expect(drawn(moves)).toEqual(['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-10'])
    expect(transition).not.toHaveBeenCalled()
  })
})
