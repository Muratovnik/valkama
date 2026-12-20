import { createPinia } from 'pinia'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import AgentProgress from '@/widgets/work-item-inspector/components/AgentProgress.vue'

import { transcriptBranches } from '@/features/session-open/transcriptBranches.ts'
import TranscriptChildren from '@/features/session-open/TranscriptChildren.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { deferred } from '../fixtures/workItem.ts'

const i18n = createI18n({ legacy: false, locale: 'en', messages, pluralRules })
const visible = ref(true)

it('keeps the last known tool of each finished branch without reading it again', async () => {
  vi.useFakeTimers()
  const direct = { client: 'claude', session_id: 'parent', agent_id: 'one' }
  const indirect = { ...direct, agent_id: 'two', via: 'root' }
  const other = { ...direct, agent_id: 'three' }
  const end = '2026-03-08T11:10:00Z'
  const row = { label: 'Review', last_activity_at: null, ended_at: null }
  const children = [
    { ...row, target: direct },
    { ...row, target: indirect },
    { ...row, target: other },
    { ...row, target: { ...direct, agent_id: 'four' }, ended_at: end },
  ]
  const fetcher = vi.fn(async (url: string) => {
    const first = new URL(url, 'https://example.test').searchParams.get('agent_id') === 'one'
    return Response.json({
      state: 'ready',
      tools: [{ name: 'Search', description: first ? 'Scan labels' : 'Find dates' }],
    })
  })
  vi.stubGlobal('fetch', fetcher)
  const wrapper = mount(TranscriptChildren, {
    props: {
      active: true,
      branches: transcriptBranches(children, [
        { kind: 'subagent', id: 'mention', child: { ...direct, agent_id: 'unrecorded' } },
      ]),
    },
    global: { plugins: [createPinia(), i18n] },
  })
  try {
    await flushPromises()
    expect(fetcher).not.toHaveBeenCalled()
    const toggle = wrapper.get('button[aria-expanded]')
    await toggle.trigger('click')
    await flushPromises()
    const rows = wrapper.get('nav').findAll('button')
    expect(rows[0]?.text()).toContain('Scan labels')
    expect(rows[1]?.text()).not.toContain('Scan labels')
    expect(rows[2]?.text()).toContain('Find dates')
    expect(rows[3]?.text()).not.toContain('Find dates')
    expect(rows[4]?.text()).not.toContain('Find dates')
    expect(
      fetcher.mock.calls.map(([url]) =>
        Object.fromEntries(new URL(url, 'https://example.test').searchParams),
      ),
    ).toEqual([
      { ...direct, progress: 'tools' },
      { ...other, progress: 'tools' },
    ])
    await wrapper.setProps({
      branches: transcriptBranches(
        children.map((child) => ({ ...child, ended_at: end })),
        [],
      ),
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(rows[0]?.text()).toContain('Scan labels')
    expect(rows[2]?.text()).toContain('Find dates')
    expect(rows[0]?.text()).toContain('Ended')
    useSettingsStore().settings.agentProgress = false
    await flushPromises()
    expect(wrapper.text()).not.toContain('Scan labels')
    useSettingsStore().settings.agentProgress = true
    await flushPromises()
    expect(wrapper.text()).not.toContain('Scan labels')
    expect(fetcher).toHaveBeenCalledTimes(2)
    await toggle.trigger('click')
    expect(wrapper.find('nav').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

vi.mock('@vueuse/core', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@vueuse/core')>()),
    useDocumentVisibility: () => ref('visible'),
    useElementVisibility: () => visible,
  }
})

afterEach(() => {
  visible.value = true
  vi.useRealTimers()
  localStorage.clear()
  vi.unstubAllGlobals()
})

function preview(pinia = createPinia()) {
  return mount(AgentProgress, {
    props: { session: 'parent', agent: 'one' },
    global: { plugins: [pinia, i18n] },
  })
}

it('distinguishes an unknown journal from a failed read in both places on refresh', async () => {
  vi.useFakeTimers()
  let state = 'unrecognized'
  vi.stubGlobal('fetch', async () => Response.json({ state, tools: [] }))
  const card = preview()
  const list = mount(TranscriptChildren, {
    props: {
      active: true,
      branches: transcriptBranches(
        [
          {
            label: 'Review',
            last_activity_at: null,
            ended_at: null,
            target: { client: 'claude', session_id: 'parent', agent_id: 'one' },
          },
        ],
        [],
      ),
    },
    global: { plugins: [createPinia(), i18n] },
  })
  try {
    await list.get('button[aria-expanded]').trigger('click')
    await flushPromises()
    for (const view of [card, list])
      expect(view.text()).toContain('The transcript format may be unsupported.')
    state = 'unavailable'
    await vi.advanceTimersByTimeAsync(10_000)
    for (const view of [card, list]) expect(view.text()).toContain('Tool activity unavailable.')
  } finally {
    card.unmount()
    list.unmount()
  }
})

it('waits for visibility and keeps the first wait readable through a failure and retry', async () => {
  vi.useFakeTimers()
  visible.value = false
  const first = deferred<Response>()
  const refresh = deferred<Response>()
  const fetch = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(Response.json({ state: 'ready', tools: [{ name: 'Inspect' }] }))
    .mockReturnValueOnce(refresh.promise)
  vi.stubGlobal('fetch', fetch)
  const wrapper = preview()
  try {
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(fetch).not.toHaveBeenCalled()
    expect(wrapper.attributes('aria-busy')).toBeUndefined()
    expect(wrapper.text()).toBe('')
    visible.value = true
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(wrapper.attributes('aria-busy')).toBe('true')
    expect(wrapper.text()).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.text()).toContain('Loading')
    first.reject(new Error('Offline'))
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
    expect(wrapper.text()).toContain('Loading')
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.text()).toBe('Tool activity unavailable.')
    expect(wrapper.attributes('aria-busy')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(wrapper.text()).toContain('Inspect')
    await vi.advanceTimersByTimeAsync(10_000 + LOADING_DELAY_MS)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('Inspect')
    expect(wrapper.attributes('aria-busy')).toBeUndefined()
    refresh.resolve(Response.json({ state: 'ready', tools: [] }))
    await flushPromises()
    expect(wrapper.text()).toBe('Tool activity unavailable.')
  } finally {
    wrapper.unmount()
  }
})

it('clears the previous agent immediately and cancels the next read outside the viewport', async () => {
  const pending = deferred<Response>()
  const fetch = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ state: 'ready', tools: [{ name: 'Search' }] }))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json({ state: 'ready', tools: [{ name: 'Inspect' }] }))
  vi.stubGlobal('fetch', fetch)
  const wrapper = preview()
  try {
    await flushPromises()
    expect(wrapper.text()).toContain('Search')
    await wrapper.setProps({ agent: 'two' })
    expect(wrapper.text()).toBe('')
    expect(wrapper.attributes('aria-busy')).toBe('true')
    visible.value = false
    await flushPromises()
    expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    expect(wrapper.attributes('aria-busy')).toBeUndefined()
    pending.resolve(Response.json({ state: 'ready', tools: [{ name: 'Obsolete' }] }))
    await flushPromises()
    expect(wrapper.text()).toBe('')
    visible.value = true
    await flushPromises()
    expect(wrapper.text()).toContain('Inspect')
  } finally {
    wrapper.unmount()
  }
})

it('does not request a tool preview when disabled and discards late answers after a change', async () => {
  localStorage.setItem('valkama-settings', JSON.stringify({ agentProgress: false }))
  const pinia = createPinia()
  const settings = useSettingsStore(pinia)
  const pending = deferred<Response>()
  const fetch = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(
      Response.json({
        state: 'ready',
        tools: [{ name: 'Search', description: 'Check the title' }],
      }),
    )
  vi.stubGlobal('fetch', fetch)
  const wrapper = preview(pinia)
  try {
    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()
    expect(wrapper.find('.agent-progress').exists()).toBe(false)
    settings.settings.agentProgress = true
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.agent-progress').attributes('aria-busy')).toBe('true')
    expect(wrapper.text()).toBe('')
    await wrapper.setProps({ agent: 'two' })
    await flushPromises()
    expect(
      fetch.mock.calls.map(([url]) =>
        Object.fromEntries(new URL(url, 'http://localhost').searchParams),
      ),
    ).toEqual([
      { session_id: 'parent', agent_id: 'one', progress: 'tools' },
      { session_id: 'parent', agent_id: 'two', progress: 'tools' },
    ])
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(wrapper.text()).toContain('Search — Check the title')
    expect(wrapper.attributes('aria-busy')).toBeUndefined()
    pending.resolve(Response.json({ state: 'ready', tools: [{ name: 'Obsolete' }] }))
    await flushPromises()
    expect(wrapper.text()).toContain('Search — Check the title')
    settings.settings.agentProgress = false
    await flushPromises()
    expect(wrapper.find('.agent-progress').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
    await wrapper.setProps({ agent: 'three' })
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
})
