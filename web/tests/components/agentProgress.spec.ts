import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import AgentProgress from '@/widgets/work-item-inspector/components/AgentProgress.vue'

import { i18n } from '@/shared/i18n/index.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'

vi.mock('@vueuse/core', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@vueuse/core')>()),
    useDocumentVisibility: () => ref('visible'),
    useElementVisibility: () => ref(true),
  }
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('does not request a tool preview when disabled and discards late answers after a change', async () => {
  localStorage.setItem('valkama-settings', JSON.stringify({ agentProgress: false }))
  const pinia = createPinia()
  const settings = useSettingsStore(pinia)
  let release = (_answer: Response) => {}
  const pending = new Promise<Response>((resolve) => {
    release = resolve
  })
  const fetch = vi
    .fn<(url: string, init?: RequestInit) => Promise<Response>>()
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(
      Response.json({
        state: 'ready',
        tools: [{ name: 'Search', description: 'Check the title' }],
      }),
    )
  vi.stubGlobal('fetch', fetch)
  const wrapper = mount(AgentProgress, {
    props: { session: 'parent', agent: 'one' },
    global: { plugins: [pinia, i18n] },
  })
  try {
    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()
    settings.settings.agentProgress = true
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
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
    release(Response.json({ state: 'ready', tools: [{ name: 'Obsolete' }] }))
    await flushPromises()
    expect(wrapper.text()).toContain('Search — Check the title')
    settings.settings.agentProgress = false
    await flushPromises()
    expect(wrapper.text()).toBe('')
    await wrapper.setProps({ agent: 'three' })
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
  }
})
