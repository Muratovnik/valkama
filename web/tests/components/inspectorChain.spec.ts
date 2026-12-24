/**
 * The card's chain section, read through the real client against a stubbed
 * server: what the owner reads off a chain shaped like MAIN-384, what it asks the
 * server and when, and the ways in and out of it.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { chainResponse, emptyChain, largeGoalChain, largeGoalContents } from '../fixtures/chain.ts'
import {
  chooseScope,
  deferred,
  findTab,
  getButton,
  showChain,
  workItemFixture,
} from '../fixtures/workItem.ts'
import { documentOrder } from '../support/documentOrder.ts'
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

const ROOT = { ...workItemFixture('Planning rethink', 1), kind: 'goal' as const }
const TASK = workItemFixture('Planning rethink', 1)
/** The standard queued state, read in the interface's words, heads its fourteen items. */
const QUEUED = 'Ready · 14'

/** Answer every chain read with the next response, and record what was asked. */
function serveChain(...answers: Response[]) {
  const asked: URLSearchParams[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(
      withSecurityBootstrap(async (input) => {
        const url = new URL(requestUrl(input), 'http://localhost')
        if (url.pathname !== '/api/planning/work-item/chain') throw new Error(`unexpected ${url}`)
        asked.push(url.searchParams)
        const answer = answers.length > 1 ? answers.shift() : answers[0]
        if (!answer) throw new Error('no answer left')
        return answer.clone()
      }),
    ),
  )
  return asked
}

async function open(item: WorkItem = ROOT, overrides: { writable?: boolean } = {}) {
  const wrapper = mountInspector(item, overrides)
  await flushPromises()
  await showChain(wrapper)
  return wrapper
}

/** Open the goal, which reads its contents first, and turn to what its work grew into. */
async function openChain(item = ROOT) {
  const wrapper = await open(item)
  await chooseScope(wrapper, 'With discoveries')
  return wrapper
}

function section(wrapper: VueWrapper) {
  return wrapper.find('section.chain')
}

/** What the section is headed with: its name and how much it lists. */
const heading = (wrapper: VueWrapper) => section(wrapper).get('h3').text()

/** The group of members headed by this label. */
function group(wrapper: VueWrapper, label: string) {
  return section(wrapper)
    .findAll('section.chain-group')
    .find((found) => found.attributes('aria-label') === label)
}

/** What each shown row of a group says at its end, or null where it says nothing. */
function details(wrapper: VueWrapper, label: string) {
  return group(wrapper, label)
    ?.findAll('.chain-row')
    .map((row) => row.find('.chain-row-detail'))
    .map((detail) => (detail.exists() ? detail.text() : null))
}

const eight = <T>(value: T) => Array.from({ length: 8 }, () => value)

describe('the chain section of a card', () => {
  useInspectorHarness()

  it('reads a goal’s chain as its count, its work as one tree, and only then its pace', async () => {
    const asked = serveChain(
      json(chainResponse(largeGoalContents())),
      json(chainResponse(largeGoalChain())),
    )
    // A goal is read first as its contents.
    const wrapper = await open()
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree'])
    expect(asked[0].get('id')).toBe(ROOT.work_item_id)
    expect(section(wrapper).findAll('tbody tr')).toHaveLength(273)
    await chooseScope(wrapper, 'With discoveries')
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree', 'chain'])
    const chain = section(wrapper)

    // The heading counts the work under the root, the scopes stand under it, and where the
    // chain is heading and how it got here stand after the work itself.
    const order = [
      'h3',
      '.chain-scope',
      '.contents-counts',
      '[role="treegrid"]',
      '.chain-forecast',
      '.chain-details',
    ]
    expect(documentOrder(chain.element, order)).toEqual(order)
    expect(heading(wrapper)).toBe('Chain 616')
    expect(chain.get('.chain-scope').text()).toBe('ContentsWith discoveries')
    expect(getButton(wrapper, 'Show on graph').isVisible()).toBe(true)
    // 53 added against 42 done: the open part grows unless more than
    // 53 ÷ 7 ≈ 7.57 close a day, said to a tenth and rounded up.
    expect(chain.get('.chain-forecast').text().replaceAll('\u{A0}', ' ')).toBe(
      'New work arrives faster than it closes: to converge, more than 7.6 a day must close',
    )
    // The pace behind that verdict and the chart wait behind one action.
    expect(chain.find('.chain-chart').exists()).toBe(false)
    await getButton(wrapper, 'Chart and pace').trigger('click')
    expect(chain.get('.chain-pace').text().replaceAll('\u{A0}', ' ')).toBe(
      'Last 7 days: +53 added, −42 done',
    )
    expect(chain.get('.chain-chart').attributes('aria-label')).toContain('483 done and 133 open')
  })

  it('lists a task’s chain by where the work stands, the finished work folded', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open(TASK)
    const chain = section(wrapper)
    const headings = chain.findAll('.chain-group-title').map((heading) => heading.text())
    expect(headings).toEqual(['Development · 11', 'Code review · 1', QUEUED, 'Triage · 107'])
    // Finished work is one folded group, closed until asked.
    expect(getButton(wrapper, 'Done · 483').attributes('aria-expanded')).toBe('false')
    expect(chain.findAll('.chain-row.is-done')).toHaveLength(0)
    // The holder, not the state, names who has the work in progress.
    expect(chain.findAll('.chain-row')[0].text()).toContain('codex')
    // Workable is the norm of an open group, so no row prints it.
    expect(chain.get('.chain-members').text()).not.toContain('Workable')
  })

  it('names a row state only where its group heading does not', async () => {
    const mixed = largeGoalChain()
    // The three open items under MAIN-900 wait in a second backlog state, and
    // the first two closed ones were cancelled rather than done.
    for (const member of mixed.members.filter(
      (item) => item.parent_reference === 'MAIN-900' && !item.state.is_terminal,
    ))
      Object.assign(member.state, { key: 'icebox', name: 'Icebox' })
    for (const member of mixed.members.slice(0, 2))
      Object.assign(member.state, { key: 'cancelled', name: 'Cancelled', category: 'cancelled' })
    Object.assign(mixed.by_category, { completed: 481, cancelled: 2 })
    serveChain(json(chainResponse(largeGoalChain())), json(chainResponse(mixed)))
    // One state per group: the heading names it, and the rows do not repeat it.
    const single = await open(TASK)
    expect(details(single, 'Ready')).toEqual(eight(null))
    await getButton(single, 'Done · 483').trigger('click')
    expect(details(single, 'Done')).toEqual(eight(null))
    single.unmount()

    // A group that mixes states is headed by its category, and each row names its own.
    const several = await open(TASK)
    expect(group(several, 'Triage')?.get('.chain-group-title').text()).toBe('Triage · 107')
    await getButton(several, 'Show all · 107').trigger('click')
    const backlog = details(several, 'Triage') ?? []
    expect(new Set(backlog)).toEqual(new Set(['Triage', 'Icebox']))
    expect(backlog.filter((name) => name === 'Icebox')).toHaveLength(3)
    await getButton(several, 'Done · 483').trigger('click')
    expect(new Set(details(several, 'Done'))).toEqual(new Set(['Done', 'Cancelled']))
    // A holder still stands where the state would.
    expect(details(several, 'Development')).toEqual(eight('codex'))
  })

  it('stops a long group after eight rows and shows the rest on request', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open(TASK)
    const backlog = () =>
      section(wrapper)
        .findAll('section.chain-group')
        .find((group) => group.attributes('aria-label') === 'Triage')
    expect(backlog()?.findAll('.chain-row')).toHaveLength(8)
    await getButton(wrapper, 'Show all · 107').trigger('click')
    expect(backlog()?.findAll('.chain-row')).toHaveLength(107)

    await getButton(wrapper, 'Done · 483').trigger('click')
    expect(section(wrapper).findAll('.chain-row.is-done')).toHaveLength(8)
  })

  it('opens a long group and closes it again, and focus never falls out of the list', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open(TASK)
    const backlog = () => group(wrapper, 'Triage')
    const toggle = () => backlog()?.get('.chain-more')
    const list = backlog()?.get('ul')
    // Closed: it says how many the group holds, and which list it opens.
    expect(toggle()?.text()).toBe('Show all · 107')
    expect(toggle()?.attributes('aria-expanded')).toBe('false')
    expect(toggle()?.attributes('aria-controls')).toBe(list?.attributes('id'))
    expect(list?.attributes('id')).toBeTruthy()

    // Opened: the rest is shown, focus is on the first row it revealed, and the
    // toggle stays at the end of the list to close it again.
    await toggle()?.trigger('click')
    await flushPromises()
    const rows = backlog()?.findAll('.chain-row') ?? []
    expect(rows).toHaveLength(107)
    expect(document.activeElement).toBe(rows[8].element)
    expect(toggle()?.text()).toBe('Show fewer')
    expect(toggle()?.attributes('aria-expanded')).toBe('true')
    const last = rows.at(-1)?.element.compareDocumentPosition(toggle()?.element as Node) ?? 0
    expect(last & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Closed again: the short list, and focus back on the toggle.
    await toggle()?.trigger('click')
    await flushPromises()
    expect(backlog()?.findAll('.chain-row')).toHaveLength(8)
    expect(document.activeElement).toBe(toggle()?.element)
    expect(toggle()?.text()).toBe('Show all · 107')
    expect(toggle()?.attributes('aria-expanded')).toBe('false')
  })

  it('asks the server again each time the scope toggle turns to the other reading', async () => {
    const asked = serveChain(
      json(chainResponse(largeGoalContents())),
      json(chainResponse(largeGoalChain())),
      json(chainResponse(largeGoalContents())),
    )
    const wrapper = await openChain()
    await chooseScope(wrapper, 'Contents')
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree', 'chain', 'tree'])
    await getButton(wrapper, 'Chart and pace').trigger('click')
    expect(section(wrapper).get('.chain-pace').text()).toContain('+53 added, −42 done')
  })

  it('holds the place with a loading line only for an item known to have children', async () => {
    const answer = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockImplementation(
          withSecurityBootstrap(async (input) =>
            requestUrl(input).includes('/usage') ? Response.error() : answer.promise,
          ),
        ),
    )
    const wrapper = await open()
    expect(section(wrapper).attributes('aria-busy')).toBe('true')
    // The outline holds its place from the start of the read; its word waits for the delay, which a
    // read answered at once never reaches. A section announces nothing of its own: the
    // card has one status region for its waits.
    expect(section(wrapper).get('.wait-block').text()).toBe('')
    expect(section(wrapper).find('[role="status"]').exists()).toBe(false)
    answer.resolve(json(chainResponse(largeGoalChain())))
    await flushPromises()
    expect(section(wrapper).attributes('aria-busy')).toBeUndefined()
    expect(section(wrapper).find('.wait-block').exists()).toBe(false)
  })

  it('offers no tab for an item with no chain, and shows nothing while it loads', async () => {
    serveChain(json(chainResponse(emptyChain())))
    const leaf = workItemFixture('Leaf', 1)
    const wrapper = mountInspector(leaf)
    expect(wrapper.text()).not.toContain('Chain')
    await flushPromises()
    expect(findTab(wrapper, 'Chain')).toBeUndefined()
    expect(section(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Chain')
  })

  it('says a failed read failed, and a retry that succeeds shows the chain', async () => {
    const asked = serveChain(
      json({ error: { code: 'invalid_request', message: 'no work item' } }, 400),
      json(chainResponse(largeGoalChain())),
    )
    // A goal's first read is its contents, and the failure says so.
    const wrapper = await open()
    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The contents could not be read.',
    )
    await section(wrapper).get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(asked).toHaveLength(2)
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(heading(wrapper)).toBe('Chain 616')
    expect(section(wrapper).find('.chain-body').exists()).toBe(true)
  })

  it('refuses a payload whose counts disagree with its members', async () => {
    serveChain(json(chainResponse({ ...largeGoalChain(), total: 617, open: 134 })))
    const wrapper = await open()
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(true)
    expect(heading(wrapper)).not.toMatch(/\d/u)
    expect(section(wrapper).find('.chain-body').exists()).toBe(false)
  })

  it('opens a member through the card navigation', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open(TASK)
    const row = section(wrapper).findAll('.chain-row')[0]
    const reference = row.get('.chain-row-reference').text()
    await row.trigger('click')
    await flushPromises()
    expect(wrapper.emitted('open')).toEqual([
      [reference, expect.objectContaining({ opened: reference, reference: TASK.reference })],
    ])
  })

  it('hands the chain it shows to the graph', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
    await getButton(wrapper, 'Show on graph').trigger('click')
    const [[shown]] = wrapper.emitted('chain') as [{ root: { reference: string }; total: number }][]
    expect(shown.root.reference).toBe('MAIN-384')
    expect(shown.total).toBe(616)
  })

  it('reads once per open and once per refresh, and never for an attached store', async () => {
    const asked = serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open()
    expect(asked).toHaveLength(1)
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(asked).toHaveLength(2)
    // A refresh keeps the last answer on screen while it runs and after it.
    expect(heading(wrapper)).toBe('Chain 616')
    expect(section(wrapper).find('.chain-body').exists()).toBe(true)

    vi.mocked(fetchWorkItem).mockResolvedValue(ROOT)
    const attached = await open(ROOT, { writable: false })
    expect(asked).toHaveLength(2)
    // The section stays, and says where a chain can be read instead.
    expect(section(attached).get('.data-empty').text()).toBe(
      'The chain is available only for work items of the primary store.',
    )
    expect(section(attached).find('.chain-body').exists()).toBe(false)
    expect(section(attached).find('[role="alert"]').exists()).toBe(false)
  })

  it('offers no tab for an attached item with no children, whose chain it cannot read', async () => {
    const asked = serveChain(json(chainResponse(emptyChain())))
    const leaf = workItemFixture('Leaf', 1)
    vi.mocked(fetchWorkItem).mockResolvedValue(leaf)
    const wrapper = mountInspector(leaf, { writable: false })
    await flushPromises()
    expect(asked).toHaveLength(0)
    expect(findTab(wrapper, 'Chain')).toBeUndefined()
    expect(section(wrapper).exists()).toBe(false)
  })
})
