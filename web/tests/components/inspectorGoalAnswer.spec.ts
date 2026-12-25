/**
 * A goal's card says under its title how much of its work is left and what is in the way, from
 * the read its contents are drawn from. Told apart: an item that waits and an item that holds
 * others back; no obstacle, everything closed and an empty goal; and an answer nobody has yet.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import type { ChainMember, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { chainResponse, largeGoalChain } from '../fixtures/chain.ts'
import { chooseScope, deferred, showTab, workItemFixture } from '../fixtures/workItem.ts'
import { json, mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { requestUrl, withSecurityBootstrap } from '../support/request.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const GOAL = {
  ...workItemFixture('Release the parser', 1),
  kind: 'goal' as const,
  container_state: 'in_progress' as const,
}
const ROOT_ID = largeGoalChain().root.work_item_id
const FAILURE = () => json({ error: { code: 'unavailable', message: 'offline' } }, 503)

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const STATES = {
  ready: { key: 'ready', name: 'Ready', category: 'ready', is_terminal: false },
  active: { key: 'dev', name: 'In progress', category: 'active', is_terminal: false },
  deferred: { key: 'later', name: 'Later', category: 'deferred', is_terminal: false },
  done: { key: 'done', name: 'Done', category: 'completed', is_terminal: true },
} as const

function task(number: number, over: Partial<ChainMember> = {}): ChainMember {
  const open = over.open ?? true
  return {
    work_item_id: id(number),
    reference: `MAIN-${number}`,
    title: `Step ${number}`,
    kind: 'task',
    state: open ? STATES.ready : STATES.done,
    open,
    container_state: null,
    claim_ref: '',
    claim_state: null,
    parent_reference: 'MAIN-384',
    created_at: '2026-10-20T10:00:00Z',
    closed_at: open ? null : '2026-10-29T10:00:00Z',
    workable: open && !over.withheld?.length && !over.state,
    queue_order: null,
    ...over,
  }
}
const waits = (number: number, over: Partial<ChainMember> = {}) =>
  task(number, { withheld: ['waits'], ...over })
const done = (number: number) => task(number, { open: false })

const block = (from: number, to: string | number): WorkItemChain['edges'][number] => ({
  from: id(from),
  to: typeof to === 'number' ? id(to) : to,
  kind: 'blocks',
  reference: `MAIN-${from}`,
  state_name: 'Ready',
  state_category: 'ready',
  is_terminal: false,
  state_unavailable: null,
})

/** A goal's contents of these members, counted as the server counts them. */
function contents(members: ChainMember[], edges: WorkItemChain['edges'] = []) {
  const base = largeGoalChain()
  const open = members.filter((one) => one.open).length
  return {
    ...base,
    root: { ...base.root, totals: { chain: members.length + 3, tree: members.length } },
    scope: 'tree' as const,
    total: members.length,
    open,
    closed: members.length - open,
    workable: members.filter((one) => one.workable).length,
    by_category: {},
    origins: [],
    members,
    edges,
  }
}

/** Answer the contents with the next answer, the last again once they run out; the chain whole. */
function serve(...answers: (Response | Promise<Response>)[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(
      withSecurityBootstrap(async (input) => {
        const { pathname, searchParams } = new URL(requestUrl(input), 'http://localhost')
        if (pathname !== '/api/planning/work-item/chain') throw new Error(`unexpected ${pathname}`)
        if (searchParams.get('scope') === 'chain') return json(chainResponse(largeGoalChain()))
        const answer = await (answers.length > 1 ? answers.shift() : answers[0])
        if (!answer) throw new Error('no answer left')
        return answer.clone()
      }),
    ),
  )
}
const answerWith = (...given: Parameters<typeof contents>) =>
  json(chainResponse(contents(...given)))

const line = (wrapper: VueWrapper) => wrapper.get('[data-goal-answer]')
const standing = (wrapper: VueWrapper) => line(wrapper).attributes('data-goal-answer')
const said = (wrapper: VueWrapper) =>
  line(wrapper)
    .findAll('[data-part]')
    .map((part) => part.text())

async function open(item: Parameters<typeof mountInspector>[0] = GOAL) {
  const wrapper = mountInspector(item)
  await flushPromises()
  return wrapper
}

describe('what a goal answers under its title', () => {
  useInspectorHarness()

  it('names the item that holds the most as the obstacle, and one that waits as waiting', async () => {
    // 1 holds 3 and 4, 2 holds 5 alone; nothing waits on 3, 4 or 5.
    serve(
      answerWith(
        [task(2), task(1), waits(3), waits(4), waits(5), done(6)],
        [block(2, 5), block(1, 3), block(1, 4)],
      ),
      answerWith([task(1), waits(3), done(6)], [block(1, 3)]),
    )
    const wrapper = await open()
    expect(said(wrapper)).toEqual([
      '5 of 6 tasks open',
      '2 ready to start',
      '3 tasks are waiting',
      'MAIN-1 is in the way, holding 2 tasks',
      '1 more obstacle',
    ])

    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(said(wrapper)).toEqual([
      '2 of 3 tasks open',
      '1 ready to start',
      'MAIN-3 is waiting',
      'MAIN-1 is in the way, holding 1 task',
    ])
  })

  it('names, of a run of blockers, the one that waits for nothing itself', async () => {
    serve(answerWith([waits(3), waits(2), task(1)], [block(2, 3), block(1, 2)]))
    expect(said(await open()).slice(2)).toEqual([
      '2 tasks are waiting',
      'MAIN-1 is in the way, holding 1 task',
      '1 more obstacle',
    ])
  })

  it('counts what a block on the goal itself or on a stage keeps back', async () => {
    const under = { parent_reference: 'MAIN-10', withheld: ['ancestor_waits' as const] }
    const stage = task(10, {
      kind: 'stage',
      state: null,
      container_state: 'not_started',
      withheld: ['goal_or_stage'],
    })
    serve(
      answerWith([stage, task(11, under), task(12, under)], [block(90, 10)]),
      answerWith([task(1, { withheld: ['ancestor_waits'] })], [block(91, ROOT_ID)]),
    )
    const wrapper = await open()
    expect(said(wrapper).slice(1)).toEqual([
      'nothing to start',
      '2 tasks are waiting',
      'MAIN-90 is in the way, holding 2 tasks',
    ])
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(said(wrapper).at(-1)).toBe('MAIN-91 is in the way, holding 1 task')
  })

  it('calls nothing an obstacle where work waits without another item holding it', async () => {
    const stage = task(3, {
      kind: 'stage',
      state: null,
      container_state: 'awaiting_confirmation',
      withheld: ['goal_or_stage'],
    })
    for (const { waiting, left } of [
      { waiting: task(1, { withheld: ['question'] }), left: '2 of 2 tasks open' },
      {
        waiting: task(2, { state: STATES.deferred, withheld: ['not_ready'] }),
        left: '2 of 2 tasks open',
      },
      { waiting: stage, left: '1 of 1 task open' },
      // At work with nobody on it: the board, the list and the contents call it waiting.
      {
        waiting: task(4, {
          state: STATES.active,
          withheld: ['held'],
          claim_ref: 'codex',
          claim_state: 'live',
          work: { working: false, waits: 'idle' },
        }),
        left: '2 of 2 tasks open',
      },
    ]) {
      serve(answerWith([waiting, task(8)]))
      const wrapper = await open()
      expect(said(wrapper)).toEqual([left, '1 ready to start', `${waiting.reference} is waiting`])
      wrapper.unmount()
    }
  })

  it('has a line of its own for a clear goal and an empty one', async () => {
    const held = task(2, { withheld: ['held'], claim_ref: 'codex', claim_state: 'live' })
    serve(answerWith([task(1), held, done(3)]))
    const clear = await open()
    expect(said(clear)).toEqual(['2 of 3 tasks open', '1 ready to start', 'nothing in the way'])
    clear.unmount()

    // A stage with no task under it is no work left, as its goal's row in Volumes counts it.
    const stage = task(4, { kind: 'stage', state: null, container_state: 'not_started' })
    for (const members of [[], [stage]]) {
      serve(answerWith(members))
      const empty = await open()
      expect(said(empty)).toEqual(['Nothing under it yet.'])
      expect(line(empty).find('button').exists()).toBe(false)
      empty.unmount()
    }
  })

  it('counts the tasks alone, not a stage finished beside them', async () => {
    serve(answerWith([task(1), done(2), { ...done(3), kind: 'stage' }]))
    const wrapper = await open()
    expect(said(wrapper)[0]).toBe('1 of 2 tasks open')
    await showTab(wrapper, 'Relations')
    const counts = (line: string) =>
      wrapper
        .get(`[data-counts="${line}"]`)
        .findAll('[data-count]')
        .map((count) => count.text())
    expect(counts('category')).toEqual(['Ready1', 'Done1'])
    expect(counts('container')).toEqual(['Done1'])
  })

  it.each([
    [{}, 'agents confirm it, within a day you are asked'],
    [{ asked: id(90) }, 'awaiting your confirmation'],
    [
      { asked: id(90), left_for_next_session: '2026-10-30T10:00:00Z' },
      'the next session confirms it',
    ],
  ])('says whose word a finished goal waits for (%o)', async (over, words) => {
    serve(answerWith([done(1), done(2)]))
    const confirmation = {
      since: '2026-10-29T10:00:00Z',
      steps: 0,
      cancelled: [],
      moved_out: [],
      asked: null,
      left_for_next_session: null,
      ...over,
    }
    const closed = await open({ ...GOAL, container_state: 'awaiting_confirmation', confirmation })
    expect(said(closed)).toEqual(['2 of 2 tasks closed', words])
  })

  it('says no figure until the first answer, and says a failed read with a way to ask again', async () => {
    const first = deferred<Response>()
    serve(first.promise, answerWith([task(1)]), FAILURE())
    const wrapper = await open()
    expect(standing(wrapper)).toBe('waiting')
    expect(line(wrapper).text()).not.toMatch(/\d/u)

    first.resolve(FAILURE())
    await flushPromises()
    expect(standing(wrapper)).toBe('failed')
    expect(line(wrapper).text()).toContain('The contents could not be read.')
    expect(line(wrapper).text()).not.toMatch(/\d/u)

    await line(wrapper).get('button').trigger('click')
    await flushPromises()
    expect(standing(wrapper)).toBe('answered')
    expect(said(wrapper)[0]).toBe('1 of 1 task open')
    expect(line(wrapper).text()).not.toContain('could not be')

    // A failed refresh keeps the last answer and says it is the last.
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(said(wrapper)[0]).toBe('1 of 1 task open')
    expect(line(wrapper).text()).toContain('this is the last answer')
  })

  it('leads to the contents, and speaks of them whichever scope Relations shows', async () => {
    serve(answerWith([task(1), done(2)]))
    const wrapper = await open()
    await showTab(wrapper, 'Relations')
    await chooseScope(wrapper, 'With discoveries')
    const scope = () =>
      wrapper.get('[data-section="chain"] .chain-scope [aria-checked="true"]').text()
    expect(scope()).toBe('With discoveries')
    expect(said(wrapper)[0]).toBe('1 of 2 tasks open')

    await showTab(wrapper, 'Overview')
    await line(wrapper).get('[data-part="left"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.inspector-tabs [aria-selected="true"]').text()).toBe('Relations')
    expect(scope()).toBe('Contents')
    expect(wrapper.get('[data-section="chain"] [role="treegrid"]').text()).toContain('Step 1')
  })

  it('stands on no task, which holds no work', async () => {
    serve(answerWith([task(1)]))
    const wrapper = await open(workItemFixture('Leaf', 1))
    expect(wrapper.find('[data-goal-answer]').exists()).toBe(false)
  })
})

describe('the answer’s words by number', () => {
  it.each([
    [1, 'ждёт 1 задача', 'мешает MAIN-7: держит 1 задачу', 'ещё 1 препятствие'],
    [3, 'ждут 3 задачи', 'мешает MAIN-7: держит 3 задачи', 'ещё 3 препятствия'],
    [11, 'ждут 11 задач', 'мешает MAIN-7: держит 11 задач', 'ещё 11 препятствий'],
    [21, 'ждёт 21 задача', 'мешает MAIN-7: держит 21 задачу', 'ещё 21 препятствие'],
  ])('writes %i in Russian', (count, waiting, obstacle, others) => {
    const { t } = createAppI18n('ru').global
    expect(t('workItem.chain.answer.waits', count)).toBe(waiting)
    expect(t('workItem.chain.answer.obstacle', { reference: 'MAIN-7' }, count)).toBe(obstacle)
    expect(t('workItem.chain.answer.others', count)).toBe(others)
  })
})
