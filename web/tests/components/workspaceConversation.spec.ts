import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import AppWorkspaceConversation from '@/app/components/AppWorkspaceConversation.vue'
import { provideTranscriptShell } from '@/app/composables/useTranscriptLinks.ts'

import { i18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

const target = { client: 'claude', session_id: 'sample-session' }
const child = { ...target, agent_id: 'sample-agent' }
const item = { reference: 'MAIN-42', space_ref: { data_scope_id: 'sample', space_key: 'MAIN' } }
const global = { plugins: [i18n], stubs: { OpenAction: true } }

const PANE = '[data-agents-pane]'
const OPEN_REVIEW = `[aria-label="${i18n.global.t('transcript.child')} · Review"]`

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function workspace(initial = target) {
  const selection = ref(initial)
  const reads: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const request = new URL(url, 'http://localhost')
    if (request.pathname !== '/api/session-transcript') return Response.json({ resolved: false })
    if (request.searchParams.has('replies')) return Response.json({ state: 'ready', replies: [] })
    const agent = request.searchParams.get('agent_id')
    reads.push(agent ?? 'parent')
    return Response.json({
      state: 'ready',
      entries: agent
        ? [{ id: 'report', kind: 'assistant', text: 'See MAIN-42' }]
        : [{ id: 'review', kind: 'subagent', name: 'Review', child }],
      skipped: 0,
      before: null,
      after: 'tail',
      live: true,
    })
  })
  const link = vi.fn()
  const host = defineComponent({
    props: { active: Boolean },
    setup(props) {
      provideTranscriptShell({
        context: ref(null),
        primary: ref(null),
        source: ref(null),
        scope: ref({ kind: 'global' } as const),
        notice: vi.fn(),
        go: vi.fn(),
      })
      provideReferenceLinks((reference) =>
        reference.kind === 'work-item'
          ? {
              title: 'Read item',
              open: vi.fn(),
              openItem: (show) => show({ ...item, writable: true }),
            }
          : null,
      )
      return () =>
        h(AppWorkspaceConversation, { target: selection.value, active: props.active, onLink: link })
    },
  })
  const wrapper = mount(host, { attachTo: document.body, props: { active: true }, global })
  return { wrapper, reads, link, selection }
}

it('keeps both reading positions, pauses the hidden tab and sends links to the workspace', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { wrapper, reads, link } = workspace()
  try {
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    const reader = wrapper.get(`section[aria-label="${i18n.global.t('transcript.title')}"]`)
    expect(reader.find('h2').exists()).toBe(false)
    expect(reader.get('.session-copy').attributes('aria-description')).toBe('sample-session')
    expect(reader.text()).not.toContain(target.session_id)
    const parent = wrapper.get<HTMLElement>('[role="region"]').element
    Object.defineProperties(parent, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 1000 },
    })
    parent.scrollTop = 73
    await wrapper.get('[role="region"]').trigger('scroll')
    const trigger = wrapper.get(OPEN_REVIEW)
    await trigger.trigger('click')
    await flushPromises()
    // The agent opens beside the conversation, which stays as it was.
    const pane = wrapper.get(PANE)
    const feed = () => pane.get<HTMLElement>('[role="region"]')
    const report = feed().element
    expect(pane.get('h3').text()).toBe('Review')
    expect(document.activeElement).toBe(report)
    report.scrollTop = 41
    await feed().get('[role="button"]').trigger('click')
    expect(link).toHaveBeenCalledWith({ kind: 'item', item })
    await wrapper.setProps({ active: false })
    report.blur()
    await vi.advanceTimersByTimeAsync(6000)
    expect(reads).toEqual(['parent', child.agent_id])
    await wrapper.setProps({ active: true })
    expect(document.activeElement).toBe(document.body)
    expect(feed().element.scrollTop).toBe(41)
    await vi.advanceTimersByTimeAsync(3000)
    // Both stand on the screen, so both are followed.
    expect(reads).toEqual(['parent', child.agent_id, 'parent', child.agent_id])
    expect(parent.scrollTop).toBe(73)
    await pane.get(`[aria-label="${i18n.global.t('transcript.closeAgents')}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.find(PANE).exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    expect(reader.find(`[aria-label="${i18n.global.t('drawer.close')}"]`).exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('identifies a directly opened child by its task and reads the requested child', async () => {
  const branch = { ...child, sessionTitle: 'Review the menu' }
  const { wrapper, reads } = workspace(branch)
  try {
    await flushPromises()
    expect(wrapper.get('.transcript-owner').text()).toBe('Review the menu')
    expect(reads).toEqual(['sample-agent'])
    expect(wrapper.get('[role="region"]').text()).toContain('See MAIN-42')
  } finally {
    wrapper.unmount()
  }
})

it('closes the pane of agents when another conversation is asked for', async () => {
  const { wrapper, selection } = workspace()
  try {
    await flushPromises()
    await wrapper.get(OPEN_REVIEW).trigger('click')
    await flushPromises()
    expect(wrapper.get(PANE).text()).toContain('See MAIN-42')
    selection.value = { ...target }
    await flushPromises()
    expect(wrapper.find(PANE).exists()).toBe(false)
    expect(wrapper.get('[role="region"]').text()).toContain('Review')
    expect(wrapper.get('.session-copy').attributes('aria-description')).toBe('sample-session')
  } finally {
    wrapper.unmount()
  }
})
