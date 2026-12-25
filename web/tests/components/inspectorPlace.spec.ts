/**
 * Where a task stands in the plan, on its card's Relations: its goal, and the work beside it in the
 * order it goes, read through the real client against a stubbed server.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'

import { planOfTask } from '../browser/served/planChain.ts'
import { chainResponse } from '../fixtures/chain.ts'
import { showTab, workItemFixture } from '../fixtures/workItem.ts'
import { json, mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { requestUrl, withSecurityBootstrap } from '../support/request.ts'

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const ITEM = {
  ...workItemFixture('Move the weekly report', 1),
  work_item_id: String(planOfTask.chain.root.work_item_id),
  reference: 'MAIN-264',
}
const answer = (chain: unknown) => json(chainResponse(chain as WorkItemChain))

/** Answer the task's own chain, and its goal's contents with `goal`; who was asked for, in order. */
function serve(
  goal: () => Response = () => answer(planOfTask.parent.tree),
  own: unknown = planOfTask.chain,
) {
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(
      withSecurityBootstrap(async (input) => {
        const { pathname, searchParams } = new URL(requestUrl(input), 'http://localhost')
        if (pathname !== '/api/planning/work-item/chain') throw new Error(`unexpected ${pathname}`)
        const id = searchParams.get('id') ?? ''
        asked.push(id === planOfTask.parent.id ? 'goal' : 'task')
        return id === planOfTask.parent.id ? goal() : answer(own)
      }),
    ),
  )
  return asked
}

async function open() {
  vi.mocked(fetchWorkItem).mockResolvedValue(ITEM)
  const wrapper = mountInspector(ITEM)
  await flushPromises()
  return wrapper
}

const place = (wrapper: VueWrapper) => wrapper.find('[data-section="place"]')
const rows = (wrapper: VueWrapper) =>
  place(wrapper)
    .findAll('tbody tr')
    .map((row) => `${row.attributes('aria-level')} ${row.attributes('data-reference')}`)

describe('a card’s place in the plan', () => {
  useInspectorHarness()

  it('names the goal over the task, and its neighbours in the order the work goes', async () => {
    const asked = serve()
    const wrapper = await open()
    // Only a reader of Relations pays for the goal's own read.
    expect(asked).toEqual(['task'])
    await showTab(wrapper, 'Relations')
    await flushPromises()
    expect(asked).toEqual(['task', 'goal'])
    expect(place(wrapper).get('h3').text()).toBe('Place in the plan')
    // Two on each side of the task: what closed before it, and what goes on after it.
    expect(rows(wrapper)).toEqual([
      '1 MAIN-700',
      '2 MAIN-702',
      '2 MAIN-701',
      '2 MAIN-264',
      '2 MAIN-705',
      '2 MAIN-710',
    ])
    const current = place(wrapper).findAll('[aria-current="true"]')
    expect(current.map((row) => row.attributes('data-reference'))).toEqual(['MAIN-264'])

    const more = place(wrapper).get('.place-more')
    expect(more.text()).toBe('Show all 7')
    await more.trigger('click')
    expect(rows(wrapper)).toHaveLength(8)
    expect(more.attributes('aria-expanded')).toBe('true')
  })

  it('opens a neighbour and the goal, and does nothing on the task itself', async () => {
    serve()
    const wrapper = await open()
    await showTab(wrapper, 'Relations')
    await flushPromises()
    for (const reference of ['MAIN-264', 'MAIN-705', 'MAIN-700'])
      await place(wrapper).get(`tr[data-reference="${reference}"]`).trigger('click')
    expect((wrapper.emitted('open') ?? []).map(([to]) => to)).toEqual(['MAIN-705', 'MAIN-700'])
  })

  it('keeps the goal and offers another try where the work beside it could not be read', async () => {
    const answers = [json({ error: { code: 'unavailable', message: 'offline' } }, 503)]
    serve(() => answers.shift() ?? answer(planOfTask.parent.tree))
    const wrapper = await open()
    await showTab(wrapper, 'Relations')
    await flushPromises()
    expect(rows(wrapper)).toEqual(['1 MAIN-700'])
    const alert = place(wrapper).get('[role="alert"]')
    expect(alert.text()).toContain('The work beside it could not be read.')
    await alert.get('button').trigger('click')
    await flushPromises()
    expect(place(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(rows(wrapper)).toHaveLength(6)
  })

  it('is not there for a task under no goal', async () => {
    const { chain } = planOfTask
    const asked = serve(undefined, { ...chain, root: { ...chain.root, above: [] } })
    const wrapper = await open()
    await showTab(wrapper, 'Relations')
    await flushPromises()
    expect(wrapper.find('[data-section="links"]').exists()).toBe(true)
    expect(place(wrapper).exists()).toBe(false)
    expect(asked).toEqual(['task'])
  })
})
