import { defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { usePlanningPortfolio } from '@/pages/planning/composables/usePlanningPortfolio.ts'

import GraphLayoutStatus from '@/widgets/work-item-graph/components/GraphLayoutStatus.vue'
import { useWorkItemExecutions } from '@/widgets/work-item-inspector/utils/useWorkItemExecutions.ts'

import { fetchExecutionHistory, launchWorkItem } from '@/shared/api/executionApi.ts'
import { validateHistory } from '@/shared/api/executionModel.ts'
import { fetchPlatformPlanning } from '@/shared/api/platformPlanningApi.ts'
import type { PlatformPlanningPayload } from '@/shared/api/platformPlanningTypes.ts'
import { uiReady } from '@/shared/api/platformUiState.ts'
import { messages } from '@/shared/i18n/index.ts'
import type { LaunchPacket } from '@/shared/types/launch.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { executionHistory } from '../browser/executionFixtures.ts'

vi.mock('@/shared/api/executionApi.ts', () => ({
  fetchExecutionCapabilities: vi.fn(),
  fetchExecutionHistory: vi.fn(),
  launchWorkItem: vi.fn(),
  stopLaunch: vi.fn(),
}))
vi.mock('@/shared/api/platformPlanningApi.ts', () => ({ fetchPlatformPlanning: vi.fn() }))

const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })

/** A promise the test settles, so a read can be held open while the view is looked at. */
function deferred<T>() {
  let settle!: (value: T) => void
  let refuse!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve
    refuse = reject
  })
  return { promise, refuse, settle }
}

const blank = () => h('div')
const say = (reason: string) => reason

/** Mount a composable inside a component, which its lifecycle hooks need. */
function host<T>(setup: () => T): T {
  let result: T | undefined
  mount(
    defineComponent({
      setup() {
        result = setup()
        return blank
      },
    }),
    { global: { plugins: [i18n] } },
  )
  if (result === undefined) throw new Error('the composable did not run')
  return result
}

/**
 * Work in the background takes no room while something is drawn. Each case
 * below put a line into the flow, or replaced a drawn region with "Loading…",
 * on a refresh of something already on screen.
 */
describe('background work leaves what is drawn in place', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('says nothing about a layout over a drawing until it has run for 600ms', async () => {
    const status = mount(GraphLayoutStatus, {
      props: { drawn: true, failed: false, pending: true },
      global: { plugins: [i18n] },
    })
    // The status line stands, empty, from the start, so the word written into it is announced.
    const line = status.get('[role="status"]')
    expect(line.text()).toBe('')
    await vi.advanceTimersByTimeAsync(599)
    expect(line.text()).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(status.get('[role="status"]').element).toBe(line.element)
    expect(line.text()).toBe(messages.en.graph.layoutLoading)
    // A layout that lands just after the word keeps it long enough to be read.
    await status.setProps({ pending: false })
    expect(line.text()).toBe(messages.en.graph.layoutLoading)
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
    expect(line.text()).toBe(messages.en.graph.layoutLoading)
    await vi.advanceTimersByTimeAsync(1)
    expect(line.text()).toBe('')
  })

  it('says nothing of a layout over a drawing that lands within 600ms', async () => {
    const status = mount(GraphLayoutStatus, {
      props: { drawn: true, failed: false, pending: true },
      global: { plugins: [i18n] },
    })
    await vi.advanceTimersByTimeAsync(599)
    await status.setProps({ pending: false })
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(status.get('[role="status"]').text()).toBe('')
  })

  it('says a first layout is running after the delay every first load takes', async () => {
    const status = mount(GraphLayoutStatus, {
      props: { drawn: false, failed: false, pending: true },
      global: { plugins: [i18n] },
    })
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
    expect(status.get('[role="status"]').text()).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(status.get('[role="status"]').text()).toBe(messages.en.graph.layoutLoading)
  })

  it('says at once that a layout failed, with a way to try again', async () => {
    const status = mount(GraphLayoutStatus, {
      props: { drawn: true, failed: true, pending: false },
      global: { plugins: [i18n] },
    })
    expect(status.get('[role="alert"]').text()).toContain(messages.en.graph.layoutFailed)
    await status.get('button').trigger('click')
    expect(status.emitted('retry')).toHaveLength(1)
  })

  it('keeps an item’s attempts on screen while they are read again, and after a failed re-read', async () => {
    const history = validateHistory(executionHistory)
    const first = deferred<typeof history>()
    vi.mocked(fetchExecutionHistory).mockReturnValueOnce(first.promise)
    const token = ref(0)
    const reads = host(() =>
      useWorkItemExecutions(
        () => 'MAIN-12',
        ref(false),
        async () => {},
        () => `item:${token.value}`,
      ),
    )
    // The first read of an item is a load: there is nothing of it to keep.
    expect(reads.loading.value).toBe(true)
    first.settle(history)
    await flushPromises()
    expect(reads.loading.value).toBe(false)
    expect(reads.executions.value).toHaveLength(history.executions.length)

    const again = deferred<typeof history>()
    vi.mocked(fetchExecutionHistory).mockReturnValueOnce(again.promise)
    token.value += 1
    await nextTick()
    expect(reads.loading.value).toBe(false)
    expect(reads.executions.value).toHaveLength(history.executions.length)
    again.refuse(new Error('the execution module did not answer'))
    await flushPromises()
    expect(reads.executions.value).toHaveLength(history.executions.length)
    expect(reads.error.value).toBe('')
    expect(reads.historyStale.value).toBe(true)
  })

  it('keeps the next launch pending when a previous draft receives a refusal', async () => {
    const first = deferred<Awaited<ReturnType<typeof launchWorkItem>>>()
    const second = deferred<Awaited<ReturnType<typeof launchWorkItem>>>()
    vi.mocked(launchWorkItem).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const reference = ref('MAIN-12')
    const busy = ref(false)
    const launches = host(() =>
      useWorkItemExecutions(
        () => reference.value,
        busy,
        async () => {},
        () => '',
      ),
    )
    const packet: LaunchPacket = {
      client: 'codex',
      work_item: 'MAIN-12',
      role: 'executor',
      environment: 'workdir',
      repo: 'C:/scratch',
    }

    await launches.openLaunch()
    const old = launches.start(packet, say)
    expect(busy.value).toBe(true)
    reference.value = 'MAIN-13'
    await nextTick()
    await launches.openLaunch()
    const current = launches.start({ ...packet, work_item: 'MAIN-13' }, say)

    first.settle({ error: 'launch_refused', message: 'First refusal' })
    await old
    expect(launchWorkItem).toHaveBeenCalledTimes(2)
    expect(launches.launchOpen.value).toBe(true)
    expect(launches.launchError.value).toBe('')
    expect(busy.value).toBe(true)

    second.settle({ error: 'launch_refused', message: 'Second refusal' })
    await current
    expect(launches.launchError.value).toBe('Second refusal')
    expect(busy.value).toBe(false)
  })

  it('keeps the space directory drawn while it is refreshed and says when the refresh failed', async () => {
    const received = '2030-01-01T10:00:00.000Z'
    vi.setSystemTime(new Date(received))
    const directory: PlatformPlanningPayload = {
      interface_version: 'valkama-planning',
      scope: { kind: 'global' },
      state: uiReady({ planning_spaces: [], spaces: [] }),
    }
    vi.mocked(fetchPlatformPlanning).mockResolvedValueOnce(directory)
    const portfolio = host(() => usePlanningPortfolio())
    void portfolio.load()
    expect(portfolio.state.value.status).toBe('loading')
    await flushPromises()
    expect(portfolio.state.value.status).toBe('ready')

    vi.setSystemTime(new Date('2030-01-01T11:00:00Z'))
    const again = deferred<PlatformPlanningPayload>()
    vi.mocked(fetchPlatformPlanning).mockReturnValueOnce(again.promise)
    void portfolio.load()
    // A second read is a refresh: its payload stays, marked stale.
    expect(portfolio.state.value).toMatchObject({
      status: 'degraded',
      observed_at: received,
      payload: { spaces: [] },
    })
    expect('reason' in portfolio.state.value).toBe(false)
    again.refuse(new Error('offline'))
    await flushPromises()
    expect(portfolio.state.value).toMatchObject({
      status: 'degraded',
      observed_at: received,
      payload: { spaces: [] },
    })
    expect('reason' in portfolio.state.value).toBe(true)
  })
})
