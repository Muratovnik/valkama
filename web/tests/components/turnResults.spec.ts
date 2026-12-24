/**
 * The result list records an explicit mark on a specific turn, one at a time or all that are
 * shown. A conversation is named and opened by `SessionLink`, whose own checks are in
 * sessionLink.spec.
 */
import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import TurnResults from '@/features/session-open/TurnResults.vue'

import { fetchTurnResults, recordOpenedResult } from '@/shared/api/turnResultApi.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { i18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'

import { deferred } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/turnResultApi.ts', () => ({
  fetchTurnResults: vi.fn(),
  recordOpenedResult: vi.fn(),
}))
// Every session goes by its id here, so a row is told by its name.
vi.mock('@/shared/api/sessionNamesApi.ts', async () => {
  const { namedSession } = await import('../support/sessionNames.ts')
  return {
    NAMED_AT_ONCE: 200,
    fetchSessionNames: async (ids: string[]) => ids.map((id) => namedSession(id, { title: id })),
  }
})

const row = (event: number, session: string): TurnResult => ({
  event_id: event,
  session,
  client: 'codex',
  at: '2024-01-05T18:00:00Z',
  reference: null,
  task: null,
  title: null,
  folder: '',
  message: null,
})
const first = row(10, 'first-session')
const second = row(11, 'second-session')
const newer = row(12, first.session)

const view = () =>
  mount(TurnResults, {
    attachTo: document.body,
    props: { scope: null },
    global: { plugins: [i18n] },
  })

type Results = Pick<ReturnType<typeof view>, 'findAll'>
/** The conversations the rows name, in order. */
const named = (wrapper: Results) => wrapper.findAll('li .turn-name').map((name) => name.text())
/** A row's check, which stands until its mark could not be saved. */
const MARK = 'li button[aria-label="Mark as read"]'

beforeEach(() => vi.resetAllMocks())

it('only records an explicit mark and lets the next turn of that session reappear', async () => {
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first, second], has_more: false })
    .mockResolvedValueOnce({ items: [newer, second], has_more: false })
  vi.mocked(recordOpenedResult).mockResolvedValue(undefined)
  const Reader = defineComponent({
    setup() {
      const target = provideTranscriptOpening(vi.fn(), () => 'Open session')
      return () => [h(TurnResults, { scope: null }), h('output', target.value?.session_id)]
    },
  })
  const wrapper = mount(Reader, { attachTo: document.body, global: { plugins: [i18n] } })
  await flushPromises()
  expect(named(wrapper)).toEqual([first.session, second.session])
  // Reading the conversation is no mark.
  await wrapper.get('li .turn-name [role="button"]').trigger('click')
  expect(wrapper.get('output').text()).toBe(first.session)
  expect(recordOpenedResult).not.toHaveBeenCalled()
  await wrapper.get(MARK).trigger('click')
  await flushPromises()
  expect(recordOpenedResult).toHaveBeenCalledExactlyOnceWith(first)
  expect(named(wrapper)).toEqual([newer.session, second.session])
  vi.mocked(fetchTurnResults).mockResolvedValueOnce({ items: [second], has_more: false })
  await wrapper.get(MARK).trigger('click')
  await flushPromises()
  expect(vi.mocked(recordOpenedResult).mock.calls).toEqual([[first], [newer]])
  expect(named(wrapper)).toEqual([second.session])
  wrapper.unmount()
})

it('marks every turn that is shown at one press, and keeps the one that was not saved', async () => {
  const third = row(13, 'third-session')
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first, second, third], has_more: false })
    .mockResolvedValueOnce({ items: [second], has_more: false })
  vi.mocked(recordOpenedResult).mockResolvedValueOnce().mockRejectedValueOnce(new Error('offline'))
  const wrapper = view()
  const all = '.turn-heading button'
  try {
    await flushPromises()
    expect(wrapper.get(all).text()).toBe('Mark all as read')
    await wrapper.get(all).trigger('click')
    await flushPromises()
    expect(vi.mocked(recordOpenedResult).mock.calls).toEqual([[first], [second], [third]])
    expect(named(wrapper)).toEqual([second.session])
    expect(wrapper.get('li [role="status"]').text()).toContain('could not be saved')
    // One row has its own check and needs no press for all.
    expect(wrapper.find(all).exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('keeps a failed receipt available to retry without reopening the session', async () => {
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockResolvedValueOnce({ items: [], has_more: false })
    .mockResolvedValueOnce({ items: [newer], has_more: false })
  vi.mocked(recordOpenedResult)
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined)
  const wrapper = view()
  await flushPromises()
  await wrapper.get(MARK).trigger('click')
  await flushPromises()
  const retry = wrapper.get<HTMLButtonElement>('[role="status"] button')
  retry.element.focus()
  expect(wrapper.get('li').text()).toContain(first.session)
  await retry.trigger('click')
  await flushPromises()
  expect(document.activeElement).toBe(retry.element)
  await retry.trigger('click')
  await flushPromises()
  expect(vi.mocked(recordOpenedResult).mock.calls).toEqual([[first], [first], [first]])
  expect(wrapper.find('li').exists()).toBe(false)
  expect(document.activeElement).toBe(wrapper.element)
  window.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(named(wrapper)).toEqual([newer.session])
  expect(document.activeElement).toBe(wrapper.element)
  wrapper.unmount()
})

it('keeps focus on another turn when the receipt arrives late', async () => {
  const saved = deferred<void>()
  const third = row(13, 'third-session')
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first, second, third], has_more: false })
    .mockResolvedValueOnce({ items: [first, second, third], has_more: false })
    .mockResolvedValueOnce({ items: [second, third], has_more: false })
  vi.mocked(recordOpenedResult)
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(saved.promise)
  const wrapper = view()
  try {
    await flushPromises()
    await wrapper.get(MARK).trigger('click')
    await flushPromises()
    const retry = wrapper.get<HTMLButtonElement>('[role="status"] button')
    retry.element.focus()
    await retry.trigger('click')
    const other = wrapper.get<HTMLButtonElement>('li:last-child button').element
    other.focus()
    saved.resolve(undefined)
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(document.activeElement).toBe(other)
  } finally {
    wrapper.unmount()
  }
})

it('keeps independent retries when more than one opening failed to save', async () => {
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first, second], has_more: false })
    .mockResolvedValueOnce({ items: [first, second], has_more: false })
    .mockResolvedValueOnce({ items: [first, second], has_more: false })
    .mockResolvedValueOnce({ items: [second], has_more: false })
  vi.mocked(recordOpenedResult)
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined)
  const wrapper = view()
  try {
    await flushPromises()
    await wrapper.get('li:first-child button').trigger('click')
    await flushPromises()
    await wrapper.get('li:last-child button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="status"] button')).toHaveLength(2)
    const retry = wrapper.get<HTMLButtonElement>('li:first-child [role="status"] button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(vi.mocked(recordOpenedResult).mock.calls).toEqual([[first], [second], [first]])
    expect(wrapper.findAll('[role="status"] button')).toHaveLength(1)
    expect(named(wrapper)).toEqual([second.session])
    expect(document.activeElement).toBe(wrapper.get('li button').element)
  } finally {
    wrapper.unmount()
  }
})

it('leaves an action in place when keyboard focus moved to it during a refresh', async () => {
  const later = deferred<Awaited<ReturnType<typeof fetchTurnResults>>>()
  const api = vi
    .mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockReturnValueOnce(later.promise)
    .mockResolvedValueOnce({ items: [second], has_more: false })
  const wrapper = view()
  try {
    await flushPromises()
    window.dispatchEvent(new Event('focus'))
    expect(api).toHaveBeenCalledTimes(2)
    const button = wrapper.get<HTMLButtonElement>('li button').element
    button.focus()
    expect(document.activeElement).toBe(button)
    later.resolve({ items: [second], has_more: false })
    await flushPromises()
    expect(named(wrapper)).toEqual([first.session])
    expect(document.activeElement).toBe(button)
    button.blur()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(named(wrapper)).toEqual([second.session])
  } finally {
    wrapper.unmount()
  }
})

it('never offers a failed receipt for a different session after a restore reused an event id', async () => {
  const replacement = row(first.event_id, second.session)
  vi.mocked(fetchTurnResults)
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockResolvedValueOnce({ items: [first], has_more: false })
    .mockResolvedValueOnce({ items: [replacement], has_more: false })
  vi.mocked(recordOpenedResult).mockRejectedValueOnce(new Error('offline'))
  const wrapper = view()
  try {
    await flushPromises()
    await wrapper.get(MARK).trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="status"] button').exists()).toBe(true)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(named(wrapper)).toEqual([second.session])
    expect(wrapper.find('[role="status"] button').exists()).toBe(false)
    expect(recordOpenedResult).toHaveBeenCalledExactlyOnceWith(first)
  } finally {
    wrapper.unmount()
  }
})

it.each(['refused', 'repeated'])(
  'retries a %s continuation without marking or repeating the first 25 turns',
  async (failure) => {
    const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
      '@/shared/api/turnResultApi.ts',
    )
    vi.mocked(fetchTurnResults).mockImplementation(actual.fetchTurnResults)
    const items = Array.from({ length: 25 }, (_, i) => row(100 - i, `thread-${i}`))
    const transport = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ items: [], has_more: false }))
      .mockResolvedValueOnce(Response.json({ items, has_more: true }))
      .mockResolvedValueOnce(
        failure === 'refused'
          ? Response.json({}, { status: 400 })
          : Response.json({ items, has_more: true }),
      )
      .mockResolvedValueOnce(Response.json({ items: [first], has_more: false }))
    const wrapper = view()
    try {
      await wrapper.setProps({
        scope: { kinds: ['bug'], labels: ['ui'], project: null, space: null },
      })
      await flushPromises()
      expect(wrapper.findAll('li')).toHaveLength(25)
      await wrapper.get('section > button').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('li')).toHaveLength(25)
      await wrapper.get('[role="status"] button').trigger('click')
      await flushPromises()
      const url = '/api/planning/turn-results?task_kind=bug&task_label=ui&before=76'
      expect(transport.mock.calls.slice(-2).map(([path]) => path)).toEqual([url, url])
      expect(wrapper.findAll('li')).toHaveLength(26)
      expect(named(wrapper).at(-1)).toBe(first.session)
      expect(recordOpenedResult).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      transport.mockRestore()
    }
  },
)

it('coalesces focus, visibility and timer reads, then recovers from a transient failure', async () => {
  vi.useFakeTimers()
  const pending = deferred<Awaited<ReturnType<typeof fetchTurnResults>>>()
  const api = vi
    .mocked(fetchTurnResults)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ items: [first], has_more: false })
  const wrapper = view()
  try {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(api).toHaveBeenCalledTimes(1)
    pending.reject(Object.assign(new Error('offline'), { code: 'connection_lost' }))
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toContain('No connection')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="status"] button').exists()).toBe(false)
    expect(named(wrapper)).toEqual([first.session])
    expect(recordOpenedResult).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('distinguishes a timeout from a refused connection and retries only the selected scope', async () => {
  const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
    '@/shared/api/turnResultApi.ts',
  )
  vi.mocked(fetchTurnResults).mockImplementation(actual.fetchTurnResults)
  const old = deferred<Response>()
  const slow = deferred<Response>()
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(slow.promise)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ items: [second], has_more: false }))
  vi.useFakeTimers()
  const wrapper = view()
  try {
    await wrapper.setProps({ scope: { kinds: ['bug'], labels: [], project: null, space: null } })
    expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(wrapper.get('[role="status"]').text()).toContain(
      i18n.global.t('platform.failures.requestTimeout'),
    )
    expect(wrapper.text()).not.toContain('No unopened turn results')
    await wrapper.get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toContain('No connection')
    await wrapper.get('[role="status"] button').trigger('click')
    await flushPromises()
    const selected = '/api/planning/turn-results?task_kind=bug'
    expect(transport.mock.calls.slice(1).map(([url]) => url)).toEqual([
      selected,
      selected,
      selected,
    ])
    old.resolve(Response.json({ items: [first], has_more: false }))
    slow.resolve(Response.json({ items: [], has_more: false }))
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(named(wrapper)).toEqual([second.session])
    expect(recordOpenedResult).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
    transport.mockRestore()
  }
})

it('preserves the last good rows on an invalid reply with a retry', async () => {
  const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
    '@/shared/api/turnResultApi.ts',
  )
  vi.mocked(fetchTurnResults).mockImplementation(actual.fetchTurnResults)
  const linked = { ...first, reference: 'MAIN-2', task: 'Linked' }
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ items: [linked, second], has_more: false }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ items: [], has_more: false }))
  const wrapper = view()
  try {
    await flushPromises()
    expect(named(wrapper)).toEqual([first.session, second.session])
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.get('[role="status"]').text()).toContain(
      i18n.global.t('platform.failures.contractInvalid'),
    )
    await wrapper.get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(0)
    expect(wrapper.text()).toContain('No unopened turn results')
    expect(recordOpenedResult).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    transport.mockRestore()
  }
})

it('rejects oversized result pages and retries without marking any turn', async () => {
  const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
    '@/shared/api/turnResultApi.ts',
  )
  vi.mocked(fetchTurnResults).mockImplementation(actual.fetchTurnResults)
  const items = Array.from({ length: 26 }, (_, index) => row(index + 1, `session-${index}`))
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ items, has_more: false }))
    .mockResolvedValueOnce(Response.json({ items: items.slice(0, 25), has_more: true }))
  const wrapper = view()
  try {
    await flushPromises()
    const retry = wrapper.get<HTMLButtonElement>('[role="status"] button')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(25)
    expect(document.activeElement).toBe(wrapper.get('li button').element)
    expect(recordOpenedResult).not.toHaveBeenCalled()
  } finally {
    wrapper.unmount()
    transport.mockRestore()
  }
})
