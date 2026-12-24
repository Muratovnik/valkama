/**
 * The goals that wait for the owner's word, in «Needs my answer»: a tab of their own while there
 * are any, in no count of what waits; each started by one press and one write, all of them after
 * one more question, and one that did not start stays with its reason, holding no other back.
 * The oracle is the passage of DESIGN.md on the tab Start.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { announceRequestWrite } from '@/features/input-requests/composables/useInputRequests.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { requestsRoute } from '@/features/input-requests/utils/requestsAddress.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { StartHold } from '@/shared/api/inputRequestModel.ts'
import { startWorkItem } from '@/shared/api/planningClosingApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchSpaceChanges, fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { deferred } from '../fixtures/workItem.ts'
import { inboxTab } from '../support/inboxMenu.ts'
import { requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { RequestsShell } from '../support/requestsShell.ts'
import { residentView } from '../support/residentView.ts'
import { startHold } from '../support/startHolds.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/planningClosingApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/planningClosingApi.ts')>()),
  startWorkItem: vi.fn(),
}))
vi.mock('@/shared/api/turnResultApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/turnResultApi.ts')>()),
  fetchSpaceChanges: vi.fn(),
  fetchTurnResults: vi.fn(),
}))

const GOAL = startHold(1, { open_tasks: 5 })
/** Under the goal, its two tasks among the goal's five. */
const STAGE = startHold(2, { kind: 'stage', open_tasks: 2, waits_on: 'TASK-101' })
const OTHER = startHold(3, { open_tasks: 4 })
const wrappers: VueWrapper[] = []
residentView(requestListView)

/** What the server holds now, which every read brings. */
let held: StartHold[] = []
function serve(...holds: StartHold[]) {
  held = holds
}
async function open(at: PlatformRoute | null = null) {
  const wrapper = mount(RequestsShell, {
    props: { open: true, at, primaryScopeId: GOAL.target.space_ref.data_scope_id },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
async function openStart(...holds: StartHold[]) {
  serve(...holds)
  const wrapper = await open()
  await inboxTab(wrapper, 'Start').trigger('click')
  return wrapper
}
const tabs = (wrapper: VueWrapper) => wrapper.findAll('[role="tab"]').map((tab) => tab.text())
const rows = (wrapper: VueWrapper) =>
  wrapper.findAll('[data-start-hold]').map((row) => row.attributes('data-start-hold'))
const said = (wrapper: VueWrapper) => wrapper.get('.start-result').text()
async function press(wrapper: VueWrapper, name: string) {
  const named = wrapper
    .findAll('button')
    .find((button) => (button.attributes('aria-label') ?? button.text()) === name)
  await present(named, name).trigger('click')
  await flushPromises()
}
const started = () => vi.mocked(startWorkItem).mock.calls

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchTurnResults).mockResolvedValue({ items: [], has_more: false })
  vi.mocked(fetchSpaceChanges).mockResolvedValue({
    items: [],
    cursor: 5,
    anchor: 'a'.repeat(64),
    reset: false,
    has_more: false,
  })
  vi.mocked(fetchInputRequests).mockImplementation(async () => ({
    ...requestList([requestEntry()]),
    start_holds: held,
  }))
  vi.mocked(startWorkItem).mockImplementation(async (reference) => {
    held = held.filter(({ target }) => target.reference !== reference)
  })
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('what waits for the owner’s word to start', () => {
  it('has a tab with its number only while there is any, and is in no count of what waits', async () => {
    serve()
    const without = await open()
    expect(tabs(without)).toEqual(['Answer 1', 'Accept 0', 'Triage 0', 'New 0', 'Decided'])
    serve(GOAL, STAGE)
    const wrapper = await open()
    expect(tabs(wrapper)).toEqual([
      'Answer 1',
      'Accept 0',
      'Start 2',
      'Triage 0',
      'New 0',
      'Decided',
    ])
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 1, incomplete: false }])
  })

  it('names each card, its open tasks and the one over it that waits too', async () => {
    const wrapper = await openStart(GOAL, STAGE)
    const [goal, stage] = wrapper.findAll('[data-start-hold]')
    expect(goal.get('a').text()).toBe('TASK-101 · Held work 1')
    expect(goal.get('[data-start-facts]').text()).toMatch(
      /^Goal · open tasks: 5 · waits since December\u{A0}1$/u,
    )
    expect(goal.find('[data-start-over]').exists()).toBe(false)
    expect(stage.get('[data-start-facts]').text()).toContain('Stage · open tasks: 2')
    expect(stage.get('[data-start-over]').text()).toContain('TASK-101')
    await stage.get('a').trigger('click')
    expect(wrapper.emitted('select')?.at(-1)).toEqual([STAGE.target])
  })

  it('starts one by one press and one write, and takes focus to the row after it', async () => {
    const wrapper = await openStart(GOAL, OTHER)
    await press(wrapper, 'Start TASK-101')
    expect(started()).toEqual([['TASK-101', 'now']])
    expect(rows(wrapper)).toEqual(['TASK-103'])
    expect(said(wrapper)).toBe('Started: TASK-101.')
    // The row and not its press, which a key held down would press too.
    expect(document.activeElement).toBe(wrapper.get('[data-start-hold="TASK-103"]').element)
  })

  it('keeps the keyboard at its place when the row it stood in was started elsewhere', async () => {
    const wrapper = await openStart(GOAL, STAGE, OTHER)
    wrapper.get<HTMLElement>('[data-start-hold="TASK-102"] button').element.focus()
    serve(GOAL, OTHER)
    announceRequestWrite()
    await flushPromises()
    expect(rows(wrapper)).toEqual(['TASK-101', 'TASK-103'])
    expect(document.activeElement).toBe(wrapper.get('[data-start-hold="TASK-103"]').element)
    expect(started()).toEqual([])
  })

  it('does not bring back what it started with a read that began before', async () => {
    const wrapper = await openStart(GOAL, OTHER)
    vi.mocked(startWorkItem).mockResolvedValue()
    await press(wrapper, 'Start TASK-101')
    // The server's list still names it.
    expect(held).toHaveLength(2)
    expect(rows(wrapper)).toEqual(['TASK-103'])
  })

  it('keeps the tab with what was started after the last one, until the reader leaves', async () => {
    const wrapper = await openStart(GOAL)
    await press(wrapper, 'Start TASK-101')
    expect(tabs(wrapper)).toContain('Start 0')
    expect(said(wrapper)).toBe('Started: TASK-101.')
    expect(document.activeElement).toBe(wrapper.get('.start-result').element)
    await inboxTab(wrapper, 'Answer').trigger('click')
    expect(tabs(wrapper).some((tab) => tab.startsWith('Start'))).toBe(false)
  })

  it('leads an address of the tab to the questions when nothing waits there', async () => {
    serve()
    const wrapper = await open(requestsRoute(null, { question: null, tab: 'start' }))
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('Answer 1')
    expect(tabs(wrapper).some((tab) => tab.startsWith('Start'))).toBe(false)
  })

  it('reads an attached store’s without a way to start them', async () => {
    const attached = { ...OTHER, target: { ...OTHER.target, writable: false } }
    const wrapper = await openStart(GOAL, attached)
    expect(rows(wrapper)).toEqual(['TASK-101', 'TASK-103'])
    expect(wrapper.findAll('[data-start-hold] button')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Start all')
  })
})

describe('starting all of them', () => {
  it('asks once with how many tasks go, each counted once, and writes each by itself', async () => {
    const wrapper = await openStart(GOAL, STAGE, OTHER)
    await press(wrapper, 'Start all: 3')
    expect(started()).toEqual([])
    expect(wrapper.get('.confirm-message').text()).toBe(
      'Start all at once: 3? Agents will be able to take the open tasks under them: 9.',
    )
    await press(wrapper, 'Yes, start 3')
    expect(started().map(([reference]) => reference)).toEqual(['TASK-101', 'TASK-102', 'TASK-103'])
    expect(rows(wrapper)).toEqual([])
    expect(said(wrapper)).toBe('Started: 3 of 3.')
    expect(document.activeElement).toBe(wrapper.get('.start-result').element)
  })

  it('starts nothing on the way back, and what waits since it asked does not join', async () => {
    const wrapper = await openStart(GOAL, STAGE)
    await press(wrapper, 'Start all: 2')
    await press(wrapper, 'Cancel')
    expect(started()).toEqual([])
    await press(wrapper, 'Start all: 2')
    serve(GOAL, STAGE, OTHER)
    await press(wrapper, 'Refresh')
    expect(rows(wrapper)).toHaveLength(3)
    await press(wrapper, 'Yes, start 2')
    expect(started().map(([reference]) => reference)).toEqual(['TASK-101', 'TASK-102'])
    expect(rows(wrapper)).toEqual(['TASK-103'])
  })

  it('keeps the one that failed with its reason, and it alone goes again', async () => {
    const wrapper = await openStart(GOAL, STAGE, OTHER)
    const go = vi.mocked(startWorkItem).getMockImplementation() ?? vi.fn()
    vi.mocked(startWorkItem).mockImplementation(async (reference, when) => {
      if (reference === 'TASK-102')
        throw Object.assign(new Error('lost'), { code: 'connection_lost' })
      return go(reference, when)
    })
    await press(wrapper, 'Start all: 3')
    await press(wrapper, 'Yes, start 3')
    expect(said(wrapper)).toBe('Started: 2 of 3. Not started: 1, the reason is in its row.')
    expect(rows(wrapper)).toEqual(['TASK-102'])
    expect(wrapper.get('[data-row-why]').text()).not.toBe('')
    vi.mocked(startWorkItem).mockClear()
    vi.mocked(startWorkItem).mockImplementation(go)
    await press(wrapper, 'Start TASK-102')
    expect(started()).toEqual([['TASK-102', 'now']])
    expect(rows(wrapper)).toEqual([])
    expect(said(wrapper)).toBe('Started: TASK-102.')
  })

  it('says that they are being started while the writes are out', async () => {
    const wrapper = await openStart(GOAL, OTHER)
    const out = deferred<undefined>()
    vi.mocked(startWorkItem).mockReturnValue(out.promise as Promise<void>)
    await press(wrapper, 'Start all: 2')
    await press(wrapper, 'Yes, start 2')
    expect(said(wrapper)).toBe('Starting 2…')
    out.resolve(undefined)
    await flushPromises()
    expect(said(wrapper)).toBe('Started: 2 of 2.')
  })

  it('says that the rest wait no more when somebody else started them', async () => {
    const wrapper = await openStart(GOAL, OTHER)
    vi.mocked(startWorkItem).mockImplementation(async (reference) => {
      held = []
      if (reference === 'TASK-103') throw new Error('It does not wait for the owner’s word')
    })
    await press(wrapper, 'Start all: 2')
    await press(wrapper, 'Yes, start 2')
    expect(rows(wrapper)).toEqual([])
    expect(said(wrapper)).toBe('Started: 1 of 2. The rest no longer wait for your word.')
  })

  it('takes no second press while its write is out', async () => {
    const wrapper = await openStart(GOAL, OTHER)
    const out = deferred<undefined>()
    vi.mocked(startWorkItem).mockReturnValue(out.promise as Promise<void>)
    await press(wrapper, 'Start TASK-101')
    await press(wrapper, 'Start TASK-101')
    expect(started()).toHaveLength(1)
    // The other is still to start alone, so there is no «all».
    expect(wrapper.text()).not.toContain('Start all')
    out.resolve(undefined)
    await flushPromises()
    expect(rows(wrapper)).toEqual(['TASK-103'])
  })
})
