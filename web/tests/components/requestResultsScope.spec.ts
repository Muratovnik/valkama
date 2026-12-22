/** Results and changes can only be read from the primary store, even for colliding space keys. */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppRequestsHub from '@/app/components/AppRequestsHub.vue'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { fetchSpaceChanges, fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { deferred } from '../fixtures/workItem.ts'
import { inboxTab } from '../support/inboxMenu.ts'
import { requestEntry, requestList, twoQuestions } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/turnResultApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/turnResultApi.ts')>()),
  fetchSpaceChanges: vi.fn(),
  fetchTurnResults: vi.fn(),
}))

const space = requestEntry().target.space_ref
const filters: QuestionScope = { space, project: 'alpha', kinds: ['bug'], labels: ['ui'] }
const wrappers: VueWrapper[] = []
residentView(requestListView)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  vi.mocked(fetchTurnResults).mockResolvedValue({ items: [], has_more: false })
  vi.mocked(fetchSpaceChanges).mockResolvedValue({
    items: [],
    cursor: 5,
    anchor: 'a'.repeat(64),
    reset: false,
    has_more: false,
  })
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

const selectNews = (wrapper: VueWrapper) => inboxTab(wrapper, 'New').trigger('click')

async function open(primaryScopeId: string) {
  const wrapper = mount(AppRequestsHub, {
    props: { open: true, scope: filters, primaryScopeId },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  await selectNews(wrapper)
  return wrapper
}

describe('inbox results scope', () => {
  it('marks a question event as read without clearing or duplicating either pending question', async () => {
    const key = `valkama.activity.1.${JSON.stringify(filters)}`
    localStorage.setItem(key, '5')
    try {
      vi.mocked(fetchInputRequests).mockResolvedValue(requestList(twoQuestions()))
      const position = { cursor: 6, anchor: 'a'.repeat(64), reset: false, has_more: false }
      vi.mocked(fetchSpaceChanges)
        .mockResolvedValueOnce({
          ...position,
          items: [
            {
              reference: 'TASK-7',
              event_id: 6,
              action: 'request_created',
              at: '2026-10-24T11:00:00Z',
            },
          ],
        })
        .mockResolvedValue({ ...position, items: [] })
      const wrapper = await open(space.data_scope_id)
      expect(wrapper.text()).toContain('TASK-7 · New question')
      expect(inboxTab(wrapper, 'New').text()).toBe('New 1')
      await present(
        wrapper.findAll('button').find((control) => control.text() === 'Mark as read'),
        'Mark as read',
      ).trigger('click')
      await flushPromises()
      expect(inboxTab(wrapper, 'New').text()).toBe('New 0')
      expect(localStorage.getItem(key)).toBe(`6.${position.anchor}`)
      await inboxTab(wrapper, 'Answer').trigger('click')
      expect(wrapper.get('.request-status').text()).toBe('Waiting for an answer: 2')
      expect(wrapper.findAll('.request-card h3').map((heading) => heading.text())).toEqual([
        'Newer question',
        'Older question',
      ])
      expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 2, incomplete: false }])
    } finally {
      localStorage.removeItem(key)
    }
  })

  it('refreshes only what the tab on show holds', async () => {
    vi.mocked(fetchSpaceChanges).mockResolvedValue({
      items: [],
      cursor: 5,
      anchor: 'a'.repeat(64),
      reset: false,
      has_more: false,
    })
    const wrapper = await open(space.data_scope_id)
    const refresh = wrapper.get('button[aria-label="Refresh"]')
    const again = async () => {
      vi.clearAllMocks()
      await refresh.trigger('click')
      await flushPromises()
    }
    await again()
    expect(fetchInputRequests).not.toHaveBeenCalled()
    expect(fetchTurnResults).toHaveBeenCalledExactlyOnceWith(filters, expect.any(AbortSignal))
    expect(fetchSpaceChanges).toHaveBeenCalledExactlyOnceWith(
      filters,
      null,
      expect.any(AbortSignal),
      undefined,
    )
    for (const section of ['Triage', 'Accept', 'Answer']) {
      await inboxTab(wrapper, section).trigger('click')
      await again()
      expect(fetchInputRequests).toHaveBeenCalledTimes(1)
      expect(fetchTurnResults).not.toHaveBeenCalled()
      expect(fetchSpaceChanges).not.toHaveBeenCalled()
    }
  })

  it('keeps the first scoped read on opening and replaces it when the source changes', async () => {
    const wrapper = mount(AppRequestsHub, {
      props: { open: false, scope: null, primaryScopeId: space.data_scope_id },
      attachTo: document.body,
      global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
    })
    wrappers.push(wrapper)
    await flushPromises()
    const reads = vi.mocked(fetchInputRequests)
    const scopes = () => reads.mock.calls.map(([options]) => options?.scope)
    expect(scopes()).toEqual([undefined])
    const delayed = deferred<ReturnType<typeof requestList>>()
    reads.mockClear().mockReturnValueOnce(delayed.promise)
    await wrapper.setProps({ open: true, scope: filters })
    await flushPromises()
    expect(scopes()).toEqual([filters])
    const signal = reads.mock.calls[0]?.[0]?.signal
    expect(signal?.aborted).toBe(false)

    const other = {
      ...filters,
      space: { ...space, data_scope_id: '22222222-2222-4222-8222-222222222222' },
    }
    await wrapper.setProps({ scope: other })
    expect(signal?.aborted).toBe(true)
    delayed.resolve(requestList())
    await flushPromises()
    expect(scopes()).toEqual([filters, other])
    expect(wrapper.text()).not.toContain('Should deployment proceed?')

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(scopes()).toEqual([filters, other, other])
    await wrapper.setProps({ open: false, scope: null })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(scopes()).toEqual([filters, other, other, undefined])
  })

  it('opens on what to answer after closing on what is new', async () => {
    const wrapper = mount(AppRequestsHub, {
      props: { open: true },
      attachTo: document.body,
      global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
    })
    wrappers.push(wrapper)
    await flushPromises()
    const selected = () => wrapper.get('[role="tab"][aria-selected="true"]').text()
    expect(selected()).toBe('Answer 0')
    await selectNews(wrapper)
    expect(selected()).toMatch(/^New/u)
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(selected()).toBe('Answer 0')
  })

  it('keeps the task filters', async () => {
    const wrapper = await open(space.data_scope_id)
    expect(vi.mocked(fetchTurnResults).mock.calls[0]?.[0]).toEqual(filters)
    expect(wrapper.get('[data-part="scope"]').text()).toContain('TASK · alpha · Bug · ui')
  })

  it('does not represent an attached source as an empty primary result', async () => {
    const wrapper = await open('22222222-2222-4222-8222-222222222222')
    expect(fetchTurnResults).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('What is new can only be read for the primary store.')
    expect(wrapper.find('button[aria-label="Refresh"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No unopened turn results.')
    const chip = wrapper.get('[data-part="scope"]')
    expect(inboxTab(wrapper, 'New').text()).toBe('New ?')
    await chip.trigger('click')
    expect(wrapper.emitted('narrow')).toEqual([[null]])
    await wrapper.setProps({ scope: null })
    await flushPromises()
    expect(vi.mocked(fetchTurnResults).mock.calls[0]?.[0]).toBeNull()
    expect(wrapper.text()).toContain('No unopened turn results.')
  })
})
