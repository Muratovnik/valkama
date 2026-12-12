/**
 * The card's chain section, read through the real client against a stubbed
 * server: what the owner reads off a chain shaped like MAIN-384, what it asks the
 * server and when, and the ways in and out of it.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'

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

async function open(item = ROOT, overrides: { writable?: boolean } = {}) {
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

/** The figures of the line under the map. */
function stats(wrapper: VueWrapper) {
  return section(wrapper)
    .findAll('.chain-stat-value')
    .map((value) => value.text())
}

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

  it('reads a MAIN-384-shaped chain as a map first, then one line, its verdict and the groups', async () => {
    const asked = serveChain(
      json(chainResponse(largeGoalContents())),
      json(chainResponse(largeGoalChain())),
    )
    // A goal is read first as its contents, which draw no map.
    const wrapper = await open()
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree'])
    expect(asked[0].get('id')).toBe(ROOT.work_item_id)
    expect(section(wrapper).find('.contents').exists()).toBe(true)
    expect(section(wrapper).find('.branch-map').exists()).toBe(false)
    await chooseScope(wrapper, 'With discoveries')
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree', 'chain'])
    const chain = section(wrapper)
    expect(chain.find('.contents').exists()).toBe(false)

    // The section leads with its map; the totals follow it in one line, and the
    // chain's history is one action away.
    // The tab names the section, so it opens on its actions and no heading says «Chain» again;
    // nor does a bare count: the totals line is the section's one number for the chain, and it
    // says what it counts. The action wears its short word under its whole name.
    const order = [
      '.chain-actions',
      '.branch-map',
      '.chain-summary',
      '.chain-details',
      '.chain-members',
    ]
    expect(documentOrder(chain.element, order)).toEqual(order)
    expect(chain.text().indexOf(chain.get('.chain-actions').text())).toBe(0)
    expect(chain.get('.chain-actions').text()).toBe('ContentsWith discoveriesOn graph')
    expect(chain.find('h3, .section-header').exists()).toBe(false)
    expect(getButton(wrapper, 'On graph').attributes('aria-label')).toBe('Show on graph')
    // The map's key says what stands where, in the board's own state names —
    // never lowercased keys — each with its figure.
    expect(
      chain.findAll('.branch-key-entry').map((entry) => entry.get('.branch-key-count').text()),
    ).toEqual(['483', '1', '11', '14', '107'])
    // The line under the map says the rest and names no group a second time. The
    // total says what it counts: the work under the root, the root itself not
    // included, which the board's chain chip does include. Workable counts the
    // backlog too, so it outnumbers the 14 to do, and it says so.
    const line = chain.get('.chain-summary-line').text()
    for (const word of [
      'Child and discovered work items',
      'Open',
      'Workable',
      'untriaged work included',
    ])
      expect(line).toContain(word)
    expect(stats(wrapper)).toEqual(['616', '133', '115'])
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

    // Each origin is a lane of the map, its counts at its end.
    expect(chain.findAll('.branch-map-label').map((label) => label.text())).toEqual([
      'MAIN-384',
      'MAIN-779',
      'no parent',
      'MAIN-900',
    ])
    expect(chain.findAll('.branch-map-count').map((count) => count.text())).toEqual([
      '273 of 273 done',
      '142 of 242 done',
      '58 of 88 done',
      '10 of 13 done',
    ])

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

  it('calls each group one thing in the key and the headings, and says each figure once', async () => {
    const mixed = largeGoalChain()
    // The open items under MAIN-900 wait in a second backlog state, so the
    // backlog spans two states and is named by the group's own word everywhere.
    for (const member of mixed.members.filter(
      (item) => item.parent_reference === 'MAIN-900' && !item.state.is_terminal,
    ))
      Object.assign(member.state, { key: 'icebox', name: 'Icebox' })
    serveChain(json(chainResponse(mixed)))
    const wrapper = await openChain()
    const chain = section(wrapper)
    const legend = chain.findAll('.branch-key .state-label').map((label) => label.text())
    const headings = chain
      .findAll('.chain-group-title, .chain-done-toggle')
      .map((heading) => heading.text().replace(/ · \d+$/u, ''))
    const line = chain.get('.chain-summary-line').text().replaceAll('\u{A0}', ' ')
    expect(legend).toEqual(['Done', 'Code review', 'Development', 'Ready', 'Triage'])
    expect(new Set(headings)).toEqual(new Set(legend))
    // The line under the map is what the key does not say.
    for (const word of legend) expect(line).not.toContain(word)
    // Narrowing the list to a lane in one backlog state keeps the chain's word.
    await getButton(wrapper, 'MAIN-779').trigger('click')
    expect(group(wrapper, 'Triage')?.get('.chain-group-title').text()).toBe('Triage · 74')
    expect(new Set(details(wrapper, 'Triage'))).toEqual(new Set(['Triage']))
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
    const plain = json(chainResponse(largeGoalChain()))
    serveChain(plain, plain, json(chainResponse(mixed)))
    // One state per group: the heading names it, and the rows do not repeat it.
    const single = await openChain()
    expect(details(single, 'Ready')).toEqual(eight(null))
    await getButton(single, 'Done · 483').trigger('click')
    expect(details(single, 'Done')).toEqual(eight(null))
    single.unmount()

    // A group that mixes states is headed by its category, and each row names its own.
    const several = await openChain()
    expect(group(several, 'Triage')?.get('.chain-group-title').text()).toBe('Triage · 107')
    await getButton(several, 'Show all · 107').trigger('click')
    const backlog = details(several, 'Triage') ?? []
    expect(new Set(backlog)).toEqual(new Set(['Triage', 'Icebox']))
    expect(backlog.filter((name) => name === 'Icebox')).toHaveLength(3)
    await getButton(several, 'Done · 483').trigger('click')
    expect(new Set(details(several, 'Done'))).toEqual(new Set(['Done', 'Cancelled']))
    // A holder still stands where the state would, with the start of its session.
    expect(details(several, 'Development')).toEqual(eight('codex · 1baa03d7'))
  })

  it('stops a long group after eight rows and shows the rest on request', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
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
    const wrapper = await openChain()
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
    // The line stands from the start of the read; its word waits for the delay, which a
    // read answered at once never reaches. A section announces nothing of its own: the
    // card has one status region for its waits.
    expect(section(wrapper).get('.chain-quiet').text()).toBe('')
    expect(section(wrapper).find('[role="status"]').exists()).toBe(false)
    answer.resolve(json(chainResponse(largeGoalChain())))
    await flushPromises()
    expect(section(wrapper).attributes('aria-busy')).toBeUndefined()
    expect(section(wrapper).find('.chain-quiet').exists()).toBe(false)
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
    await getButton(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(asked).toHaveLength(2)
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(stats(wrapper)).toEqual(['616', '133', '115'])
  })

  it('keeps a task’s first failure reachable through repeated failures', async () => {
    const failure = json({ error: { code: 'unavailable', message: 'offline' } }, 503)
    const asked = serveChain(failure, failure, json(chainResponse(largeGoalChain())))
    const leaf = workItemFixture('Leaf', 1)
    const wrapper = mountInspector(leaf)
    await showChain(wrapper)

    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    await getButton(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    await getButton(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(asked.map((query) => query.get('scope'))).toEqual(['chain', 'chain', 'chain'])
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(false)
    expect(getButton(wrapper, 'Show on graph').exists()).toBe(true)
  })

  it('retains the scope switch but hides the graph and data from an earlier scope that succeeded', async () => {
    const failure = json({ error: { code: 'unavailable', message: 'offline' } }, 503)
    const asked = serveChain(
      json(chainResponse(largeGoalContents())),
      failure,
      failure,
      json(chainResponse(largeGoalChain())),
    )
    const wrapper = await open()
    expect(getButton(wrapper, 'Show on graph').exists()).toBe(true)
    await chooseScope(wrapper, 'With discoveries')
    expect(section(wrapper).get('[role="alert"]').text()).toContain(
      'The chain could not be loaded.',
    )
    expect(section(wrapper).find('[aria-label="Show on graph"]').exists()).toBe(false)
    expect(section(wrapper).find('.chain-summary-line').exists()).toBe(false)
    expect(section(wrapper).find('.chain-scope').exists()).toBe(true)
    await getButton(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(section(wrapper).find('[aria-label="Show on graph"]').exists()).toBe(false)
    await getButton(wrapper, 'Retry').trigger('click')
    await flushPromises()
    expect(asked.map((query) => query.get('scope'))).toEqual(['tree', 'chain', 'chain', 'chain'])
    expect(getButton(wrapper, 'Show on graph').exists()).toBe(true)
  })

  it('refuses a payload whose counts disagree with its members', async () => {
    serveChain(json(chainResponse({ ...largeGoalChain(), total: 617, open: 134 })))
    const wrapper = await open()
    expect(section(wrapper).find('[role="alert"]').exists()).toBe(true)
    expect(section(wrapper).find('.chain-summary-line').exists()).toBe(false)
  })

  it('opens a member, or a lane’s goal, through the card navigation', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
    const row = section(wrapper).findAll('.chain-row')[0]
    const reference = row.get('.chain-row-reference').text()
    await row.trigger('click')
    await flushPromises()
    await getButton(wrapper, 'MAIN-779').trigger('click')
    await getButton(wrapper, 'Open MAIN-779').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('open')).toEqual([
      [reference, expect.objectContaining({ opened: reference, reference: ROOT.reference })],
      ['MAIN-779', expect.objectContaining({ opened: 'MAIN-779', section: 'chain' })],
    ])
  })

  it('narrows the member list to the lane chosen on the map, and widens it back', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
    const headings = () =>
      section(wrapper)
        .findAll('.chain-group-title')
        .map((heading) => heading.text())
    const chip = () => section(wrapper).find('.chain-lane-chip')
    expect(chip().exists()).toBe(false)

    await getButton(wrapper, 'MAIN-779').trigger('click')
    expect(chip().text()).toBe('Lane MAIN-779')
    expect(chip().attributes('aria-label')).toBe('Lane MAIN-779: show every lane')
    expect(headings()).toEqual(['Development · 11', 'Code review · 1', QUEUED, 'Triage · 74'])
    expect(getButton(wrapper, 'Done · 142').exists()).toBe(true)
    // The narrowed list follows the map and its line directly; the whole
    // chain's history moves below it, so the rows the choice narrowed are not
    // a chart's height away from the label that narrowed them. Opened before the
    // choice, it stays open down there.
    const order = [
      '.branch-map',
      '.chain-summary',
      '.chain-lane-filter',
      '.chain-members',
      '.chain-details',
    ]
    expect(documentOrder(section(wrapper).element, order)).toEqual(order)
    expect(section(wrapper).find('.chain-chart').exists()).toBe(false)
    await getButton(wrapper, 'Chart and pace').trigger('click')
    expect(section(wrapper).find('.chain-chart').exists()).toBe(true)

    // Another lane takes its place; the lane of no parent has no parent to open.
    await getButton(wrapper, 'no parent').trigger('click')
    expect(chip().text()).toBe('Lane no parent')
    expect(headings()).toEqual(['Triage · 30'])
    expect(wrapper.findAll('button').some((button) => button.text().startsWith('Open '))).toBe(
      false,
    )

    // The chip widens the list back, and so does the same label again.
    await chip().trigger('click')
    expect(chip().exists()).toBe(false)
    expect(headings()).toEqual(['Development · 11', 'Code review · 1', QUEUED, 'Triage · 107'])
    await getButton(wrapper, 'MAIN-900').trigger('click')
    await getButton(wrapper, 'MAIN-900').trigger('click')
    expect(chip().exists()).toBe(false)
  })

  it('drops a chosen lane on Contents, which draws no map to choose one on', async () => {
    // The contents are the root's own children: one lane, and no MAIN-900 in it.
    const contents = json(chainResponse(largeGoalContents()))
    serveChain(contents, json(chainResponse(largeGoalChain())), contents)
    const wrapper = await openChain()
    await getButton(wrapper, 'MAIN-900').trigger('click')
    expect(section(wrapper).find('.chain-lane-chip').exists()).toBe(true)
    await chooseScope(wrapper, 'Contents')
    expect(section(wrapper).find('.branch-map').exists()).toBe(false)
    expect(section(wrapper).find('.chain-lane-chip').exists()).toBe(false)
    expect(section(wrapper).findAll('.contents-row').length).toBeGreaterThan(0)
  })

  it('hands the chain it shows to the graph', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
    await getButton(wrapper, 'On graph').trigger('click')
    const [[shown, branch]] = wrapper.emitted('chain') as [
      { root: { reference: string }; total: number },
      string | null,
    ][]
    expect(shown.root.reference).toBe('MAIN-384')
    expect(shown.total).toBe(616)
    // No branch chosen on the map: the graph is framed on the root.
    expect(branch).toBeNull()
  })

  it('hands the graph the branch chosen on the map', async () => {
    serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await openChain()
    await getButton(wrapper, 'MAIN-900').trigger('click')
    await getButton(wrapper, 'On graph').trigger('click')
    await getButton(wrapper, 'MAIN-900').trigger('click')
    await getButton(wrapper, 'On graph').trigger('click')
    expect((wrapper.emitted('chain') ?? []).map(([, branch]) => branch)).toEqual(['MAIN-900', null])
  })

  it('reads once per open and once per refresh, and never for an attached store', async () => {
    const asked = serveChain(json(chainResponse(largeGoalChain())))
    const wrapper = await open()
    expect(asked).toHaveLength(1)
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(asked).toHaveLength(2)
    // A refresh keeps the last answer on screen while it runs and after it.
    expect(stats(wrapper)).toEqual(['616', '133', '115'])

    vi.mocked(fetchWorkItem).mockResolvedValue(ROOT)
    const attached = await open(ROOT, { writable: false })
    expect(asked).toHaveLength(2)
    // The section stays, and says where a chain can be read instead.
    expect(section(attached).get('.data-empty').text()).toBe(
      'The chain is available only for work items of the primary store.',
    )
    expect(section(attached).find('.chain-summary-line').exists()).toBe(false)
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
