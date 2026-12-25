/** Relations holds the chain when there is one, with separate scopes only for distinct sets. */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { chainResponse, emptyChain, largeGoalChain, largeGoalContents } from '../fixtures/chain.ts'
import {
  chooseScope,
  deferred,
  getButton,
  showChain,
  workItemFixture,
} from '../fixtures/workItem.ts'
import { documentOrder } from '../support/documentOrder.ts'
import { json, mountInspector, useInspectorHarness } from '../support/inspectorHarness.ts'
import { requestUrl, withSecurityBootstrap } from '../support/request.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const NOTED = {
  kind: 'url' as const,
  value: 'https://example.com/check',
  label: 'The check',
  author: 'codex',
  at: '2026-01-02T10:00:00Z',
}
const ROOT = { ...workItemFixture('Planning rethink', 1), kind: 'goal' as const, refs: [NOTED] }

function serveChain(totals: { chain: number; tree: number }, kind: 'goal' | 'task' = 'goal') {
  const chain = largeGoalChain()
  serve(json(chainResponse({ ...chain, root: { ...chain.root, kind, totals } })))
}

/** Answer every chain read with the next answer, the last one again once they run out. */
function serve(...answers: (Response | Promise<Response>)[]) {
  const asked: URLSearchParams[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(
      withSecurityBootstrap(async (input) => {
        const { pathname, searchParams } = new URL(requestUrl(input), 'http://localhost')
        if (pathname !== '/api/planning/work-item/chain') throw new Error(`unexpected ${pathname}`)
        asked.push(searchParams)
        const answer = await (answers.length > 1 ? answers.shift() : answers[0])
        if (!answer) throw new Error('no answer left')
        return answer.clone()
      }),
    ),
  )
  return asked
}

const section = (wrapper: VueWrapper) => wrapper.get('[data-section="chain"]')

/** Whether the chain is offered to the graph, by the words of its button. */
const offersGraph = (wrapper: VueWrapper) =>
  section(wrapper)
    .findAll('button')
    .some((button) => button.text() === 'Show on graph')

const tabNames = (wrapper: VueWrapper) =>
  wrapper.findAll('.inspector-tabs [role="tab"]').map((tab) => tab.text())

describe('a card’s chain', () => {
  useInspectorHarness()

  it('keeps a task’s first failure reachable through repeated failures', async () => {
    const failure = json({ error: { code: 'unavailable', message: 'offline' } }, 503)
    const asked = serve(failure, failure, json(chainResponse(largeGoalChain())))
    const leaf = workItemFixture('Leaf', 1)
    const wrapper = mountInspector(leaf)
    await showChain(wrapper)

    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    await section(wrapper).get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    await section(wrapper).get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(asked.map((query) => query.get('scope'))).toEqual(['chain', 'chain', 'chain'])
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(getButton(wrapper, 'Show on graph').exists()).toBe(true)
  })

  it('retains the scope switch but hides the graph and data from an earlier scope that succeeded', async () => {
    const failure = json({ error: { code: 'unavailable', message: 'offline' } }, 503)
    const asked = serve(
      json(chainResponse(largeGoalContents())),
      failure,
      failure,
      json(chainResponse(largeGoalChain())),
    )
    const wrapper = mountInspector(ROOT)
    await showChain(wrapper)
    expect(offersGraph(wrapper)).toBe(true)
    await chooseScope(wrapper, 'With discoveries')
    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    expect(offersGraph(wrapper)).toBe(false)
    expect(section(wrapper).get('h3').text()).not.toMatch(/\d/u)
    expect(section(wrapper).find('.chain-body').exists()).toBe(false)
    expect(section(wrapper).find('.chain-scope').exists()).toBe(true)
    await section(wrapper).get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(offersGraph(wrapper)).toBe(false)
    await section(wrapper).get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree', 'chain', 'chain', 'chain'])
    expect(offersGraph(wrapper)).toBe(true)
    expect(section(wrapper).find('.chain-body').exists()).toBe(true)
  })

  it('shares Relations with the direct links and evidence', async () => {
    serveChain({ chain: 616, tree: 273 })
    const wrapper = mountInspector(ROOT)
    await flushPromises()
    expect(vi.mocked(fetchWorkItem)).toHaveBeenCalled()
    // Agents stands only where the item has any.
    expect(tabNames(wrapper)).toEqual(['Overview', 'Memory', 'Relations', 'History', 'Analytics'])
    expect(wrapper.find('[data-section="chain"]').exists()).toBe(false)

    await showChain(wrapper)
    expect(wrapper.find('[data-section="chain"] .chain-body').exists()).toBe(true)

    // A goal is read for the work it holds, then for what it is linked with, then the evidence.
    const parts = ['[data-section="chain"]', '[data-section="links"]', '[data-section="refs"]']
    expect(documentOrder(wrapper.get('.relations').element, parts)).toEqual(parts)
  })

  it('lists on a task, after its links, only the work they do not name', async () => {
    const members = largeGoalChain()
      .members.filter((member) => member.state.category === 'triage')
      .slice(0, 3)
      .map((member) => ({ ...member, parent_reference: null, workable: false }))
    const grown = (count: number) => ({
      ...emptyChain(),
      root: { ...emptyChain().root, totals: { chain: count, tree: 0 } },
      total: count,
      open: count,
      workable: 0,
      by_category: { triage: count },
      by_container_state: {},
      origins: [{ parent_reference: null, parent_title: null, count, open: count }],
      members: members.slice(0, count),
    })
    const [linked, ...further] = members
    const leaf: WorkItem = {
      ...workItemFixture('Leaf', 1),
      refs: [NOTED],
      links: [
        {
          kind: 'discovered-from',
          direction: 'incoming',
          work_item_id: linked.work_item_id,
          reference: linked.reference,
          title: linked.title,
          state_name: null,
          state_category: null,
          is_terminal: null,
          state_unavailable: null,
        },
      ],
    }
    vi.mocked(fetchWorkItem).mockResolvedValue(leaf)
    serve(json(chainResponse(grown(3) as never)))
    const wrapper = mountInspector(leaf)
    await showChain(wrapper)
    const parts = ['[data-section="links"]', '[data-section="chain"]', '[data-section="refs"]']
    expect(documentOrder(wrapper.get('.relations').element, parts)).toEqual(parts)
    expect(wrapper.findAll('.link-row')).toHaveLength(1)
    expect(section(wrapper).get('h3').text()).toBe('Further along the chain 2')
    const listed = section(wrapper).findAll('.chain-row-reference')
    expect(listed.map((row) => row.text()).toSorted()).toEqual(
      further.map((member) => member.reference).toSorted(),
    )
    // Nothing to draw, forecast or choose between.
    expect(section(wrapper).find('.chain-scope, .chain-history').exists()).toBe(false)
    wrapper.unmount()

    // With nothing past the links the section is not there at all.
    serve(json(chainResponse(grown(1) as never)))
    const short = mountInspector(leaf)
    await showChain(short)
    expect(short.findAll('.link-row')).toHaveLength(1)
    expect(short.find('[data-section="chain"]').exists()).toBe(false)
  })

  it('keeps Relations open when a refresh removes the last discovery', async () => {
    const leaf = workItemFixture('Leaf', 1)
    vi.mocked(fetchWorkItem).mockResolvedValue(leaf)
    serve(json(chainResponse(emptyChain())))
    const plain = mountInspector(leaf)
    await flushPromises()
    expect(tabNames(plain)).not.toContain('Chain')
    plain.unmount()

    const refreshed = deferred<Response>()
    serve(
      json(chainResponse(largeGoalChain())),
      refreshed.promise,
      json(chainResponse(emptyChain())),
    )
    const grown = mountInspector(leaf)
    await showChain(grown)
    expect(grown.find('[data-section="chain"]').exists()).toBe(true)
    // The last answer stays visible until the refresh completes.
    await grown.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(grown.find('[data-section="chain"]').exists()).toBe(true)
    refreshed.resolve(json(chainResponse(largeGoalChain())))
    await flushPromises()
    await grown.setProps({ refreshToken: 2 })
    await flushPromises()
    expect(grown.find('[data-section="chain"]').exists()).toBe(false)
    expect(grown.get('.inspector-tabs [aria-selected="true"]').text()).toBe('Relations')
  })

  it('offers Goal and Chain only where the two scopes hold different work', async () => {
    const cases = [
      { totals: { chain: 616, tree: 273 }, offered: true },
      // The work grew nothing past the children: both scopes are one list.
      { totals: { chain: 616, tree: 616 }, offered: false },
      // No children: a goal opens on its contents all the same, so the toggle stands to reach
      // the chain; a task opens on its chain, and Contents would be an empty list.
      { totals: { chain: 616, tree: 0 }, offered: true },
      { totals: { chain: 616, tree: 0 }, offered: false, kind: 'task' as const },
    ]
    for (const { totals, offered, kind = 'goal' as const } of cases) {
      serveChain(totals, kind)
      const wrapper = mountInspector({ ...ROOT, kind })
      await flushPromises()
      await showChain(wrapper)
      expect(wrapper.find('[data-section="chain"] .chain-body').exists()).toBe(true)
      expect(
        wrapper.find('[data-section="chain"] .chain-scope').exists(),
        JSON.stringify(totals),
      ).toBe(offered)
      wrapper.unmount()
    }
  })
})
