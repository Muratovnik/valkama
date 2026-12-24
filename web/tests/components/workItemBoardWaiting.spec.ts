/**
 * A column of work under way in two parts: what somebody works on, which its head counts, and
 * under it a folding group of the tasks that wait with nobody on them, each saying what for.
 */
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkItemRow } from '@/shared/api/planningModel.ts'
import type { TaskWork } from '@/shared/api/taskWorkModel.ts'

import { boardGoal, boardId, boardItem } from '../fixtures/board.ts'
import { board, tile } from '../support/workItemBoardHarness.ts'

const goal = boardGoal(1)
const work = (waits: TaskWork['waits'], extra: Partial<TaskWork> = {}): TaskWork => ({
  working: !waits,
  waits,
  ...extra,
})
const task = (number: number, said: TaskWork | undefined, extra: Partial<WorkItemRow> = {}) =>
  boardItem(number, 'dev', { parent_id: goal.work_item_id, work: said, ...extra })

const answered = task(33, work('question'))
const working = [task(30, work(null)), task(31, work(null))]
const waiting = [
  task(32, work('unmerged', { commits: 3 })),
  answered,
  task(34, work('blocked'), { waits_for: ['MAIN-10', 'MAIN-11', 'MAIN-12'] }),
  task(35, work('merged')),
  task(36, work('not_started')),
]
/** The server lists them in the order of work, which mixes the two. */
const items = [waiting[0], working[0], ...waiting.slice(1), working[1], goal]

type Board = ReturnType<typeof board>
const column = (wrapper: Board) => wrapper.get('.work-item-column[data-state="dev"]')
const toggle = (wrapper: Board) => column(wrapper).find('[data-waiting-toggle]')
const tiles = (wrapper: Board, scope = '.work-item-column[data-state="dev"]') =>
  wrapper.findAll(`${scope} [data-board-tile]`).map((one) => one.attributes('data-board-tile'))
const on = (rows: WorkItemRow[], props: Parameters<typeof board>[0] = {}) =>
  board({ items: rows, spaceItems: rows, ...props })

const WORKING = ['MAIN-30', 'MAIN-31']
const WAITING = ['MAIN-32', 'MAIN-33', 'MAIN-34', 'MAIN-35', 'MAIN-36']

beforeEach(() => localStorage.clear())

describe('a column of work under way', () => {
  it('counts and draws what is worked on, over a folded group that counts what waits', () => {
    const wrapper = on(items)
    expect(column(wrapper).get('[data-column-total]').text()).toBe('2')
    expect(tiles(wrapper)).toEqual(WORKING)
    expect(column(wrapper).get('.column-total').attributes('data-tooltip')).toBe('5 waiting')
    expect(toggle(wrapper).text()).toBe('Waiting · 5for your answer: 1')
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false')
  })

  it('opens the group onto every task that waits, each saying what for', async () => {
    const wrapper = on(items)
    await toggle(wrapper).trigger('click')
    expect(tiles(wrapper)).toEqual([...WORKING, ...WAITING])
    expect(wrapper.findAll('[data-part="wait-reason"]').map((line) => line.text())).toEqual([
      '3 commits not on the main branch',
      'Waiting for your answer',
      'Waiting on MAIN-10, MAIN-11 and 1 more',
      'Code merged, task not closed',
      'Taken, not started',
    ])
  })

  it('says how long nobody has worked, a minute later as well', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-01T12:00:00Z') })
    const idle = task(37, work('idle', { last_work_at: '2026-11-01T08:40:00Z' }))
    const wrapper = on([idle, goal])
    const said = () => wrapper.get('[data-part="wait-reason"]').text().replaceAll('\u{A0}', ' ')
    expect(said()).toBe('No work for 3 h 20 min')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(said()).toBe('No work for 3 h 21 min')
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('keeps the fold for the space across a visit', async () => {
    const wrapper = on(items)
    await toggle(wrapper).trigger('click')
    wrapper.unmount()
    expect(tiles(on(items))).toHaveLength(7)
    expect(tiles(on(items, { spaceId: 'space-b' }))).not.toContain('MAIN-32')
  })

  it('stands open and says so where nobody works, and stays open once somebody does', async () => {
    const wrapper = on([...waiting, goal])
    expect(column(wrapper).get('[data-column-total]').text()).toBe('0')
    expect(column(wrapper).get('[data-nobody-works]').text()).toBe('Nobody is working now')
    expect(tiles(wrapper)).toEqual(WAITING)
    await wrapper.setProps({ items, spaceItems: items })
    expect(column(wrapper).find('[data-nobody-works]').exists()).toBe(false)
    expect(tiles(wrapper)).toEqual([...WORKING, ...WAITING])
  })

  it('draws no group where nothing waits, nor for a server that says nothing of the work', () => {
    expect(toggle(on([...working, goal])).exists()).toBe(false)
    const before = on(items.map(({ work: _work, ...item }) => item) as WorkItemRow[])
    expect(toggle(before).exists()).toBe(false)
    expect(column(before).get('[data-column-total]').text()).toBe('7')
    expect(tiles(before)).toHaveLength(7)
  })

  it('shows what a filter found among the tasks that wait, and folds it for that filter alone', async () => {
    const wrapper = on([answered], { spaceItems: items, filtered: true })
    expect(tiles(wrapper)).toEqual(['MAIN-33'])
    // None worked on among what it found is not nobody at work.
    expect(wrapper.find('[data-nobody-works]').exists()).toBe(false)
    await toggle(wrapper).trigger('click')
    expect(tiles(wrapper)).toEqual([])
    await wrapper.setProps({ items, filtered: false })
    expect(tiles(wrapper)).toEqual(WORKING)
  })

  it('walks from the tasks at work through the group’s head into it and back', async () => {
    const wrapper = on(items)
    await toggle(wrapper).trigger('click')
    const key = (name: string) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      )
    tile(wrapper, 'MAIN-31').element.focus()
    key('ArrowDown')
    expect(document.activeElement).toBe(toggle(wrapper).element)
    key('ArrowDown')
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-32').element)
    key('ArrowUp')
    key('ArrowUp')
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-31').element)
  })

  it('keeps focus on a task whose work stopped: on its tile, or on the head it went under', async () => {
    const stopped = [working[0], task(31, work('idle', { last_work_at: null })), ...waiting, goal]
    const open = on(items)
    await toggle(open).trigger('click')
    tile(open, 'MAIN-31').element.focus()
    await open.setProps({ items: stopped, spaceItems: stopped })
    await flushPromises()
    expect(document.activeElement).toBe(tile(open, 'MAIN-31').element)
    open.unmount()

    localStorage.clear()
    const folded = on(items)
    tile(folded, 'MAIN-31').element.focus()
    await folded.setProps({ items: stopped, spaceItems: stopped })
    await flushPromises()
    expect(document.activeElement).toBe(toggle(folded).element)
  })

  it('names agents on no known task in the first such column, and nothing for none', async () => {
    const wrapper = on(items, { unplacedAgents: 2 })
    const said = () => wrapper.findAll('[data-unplaced-agents]')
    expect(said().map((one) => one.text())).toEqual(['+2 without a task'])
    expect(column(wrapper).get('.column-head').find('[data-unplaced-agents]').exists()).toBe(true)
    await wrapper.setProps({ unplacedAgents: 0 })
    expect(said()).toEqual([])
  })
})

describe('the same column over lanes', () => {
  const cell = '.lane-cell[data-state="dev"]'

  it('counts what is worked on and what waits, and folds what waits in each lane', async () => {
    const wrapper = on(items, { grouping: 'goal' })
    const head = wrapper.get(`.lanes-head [data-column-track="${boardId(902)}"]`)
    expect(head.get('[data-column-total]').text()).toBe('2')
    expect(head.get('[data-column-waiting]').text()).toBe('5 waiting')
    expect(tiles(wrapper, cell)).toEqual(WORKING)
    await wrapper.get(`${cell} [data-waiting-toggle]`).trigger('click')
    expect(tiles(wrapper, cell)).toEqual([...WORKING, ...WAITING.slice(0, 3)])
  })

  it('draws the first few of what waits, the rest on demand, and closes again', async () => {
    const many = [
      working[0],
      ...Array.from({ length: 200 }, (_, at) => task(100 + at, work('merged'))),
      goal,
    ]
    const wrapper = on(many, { grouping: 'goal', spaceItems: many, filtered: true })
    const more = () => wrapper.get<HTMLElement>(`${cell} .lane-more`)
    expect(tiles(wrapper, cell)).toEqual(['MAIN-30', 'MAIN-100', 'MAIN-101', 'MAIN-102'])
    expect(more().text()).toBe('Show all · 201')
    await more().trigger('click')
    await flushPromises()
    expect(tiles(wrapper, cell)).toHaveLength(201)
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-103').element)
    await more().trigger('click')
    await flushPromises()
    expect(tiles(wrapper, cell)).toHaveLength(4)
    expect(document.activeElement).toBe(more().element)
    more().element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
    )
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-102').element)
  })

  it('draws as far as the task that waits a reader comes back to', async () => {
    const wrapper = on(items, { grouping: 'goal' })
    await wrapper.get(`${cell} [data-waiting-toggle]`).trigger('click')
    const views = wrapper.vm as unknown as {
      captureVisit: (reference: string) => object
      restoreVisit: (visit: object) => Promise<void>
    }
    await views.restoreVisit(views.captureVisit('MAIN-36'))
    expect(document.activeElement).toBe(tile(wrapper, 'MAIN-36').element)
  })
})
