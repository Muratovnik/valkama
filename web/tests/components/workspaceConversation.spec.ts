import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import AppWorkspaceConversation from '@/app/components/AppWorkspaceConversation.vue'
import { provideTranscriptShell } from '@/app/composables/useTranscriptLinks.ts'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import { i18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

const target = { client: 'claude', session_id: 'sample-session' }
const child = { ...target, agent_id: 'sample-agent' }
const item = { reference: 'MAIN-42', space_ref: { data_scope_id: 'sample', space_key: 'MAIN' } }
const global = { plugins: [i18n], stubs: { OpenAction: true } }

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

it('keeps the default reader in a dialog when opened from another dialog', async () => {
  const wrapper = mount(TranscriptPanel, {
    attachTo: document.body,
    props: { target, active: false },
    global,
  })
  try {
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.querySelector('h2')?.textContent).toContain(i18n.global.t('transcript.title'))
    const close = dialog?.querySelector<HTMLButtonElement>(
      `[aria-label="${i18n.global.t('drawer.close')}"]`,
    )
    close?.click()
    expect(wrapper.emitted('close')).toHaveLength(1)
  } finally {
    wrapper.unmount()
  }
})

it('keeps both reading positions, pauses the hidden tab and sends links to the workspace', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { wrapper, reads, link } = workspace()
  const feed = () => wrapper.get<HTMLElement>('[data-transcript-active="true"] [role="region"]')
  try {
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    const reader = wrapper.get(`section[aria-label="${i18n.global.t('transcript.title')}"]`)
    expect(reader.find('h2').exists()).toBe(false)
    expect(reader.get('.session-copy').attributes('aria-description')).toBe(
      'claude · sample-session',
    )
    expect(reader.text()).not.toContain(target.session_id)
    const parent = feed().element
    parent.scrollTop = 73
    const trigger = wrapper.get(
      `[aria-label="${i18n.global.t('transcript.child')} · Review · sample-agent"]`,
    )
    await trigger.trigger('click')
    await flushPromises()
    const report = feed().element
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
    expect(reads).toEqual(['parent', child.agent_id, child.agent_id])
    expect(reader.get('.session-copy').attributes('aria-description')).toContain(child.agent_id)
    await reader.get(`[aria-label="${i18n.global.t('transcript.parent')}"]`).trigger('click')
    expect(feed().element.scrollTop).toBe(73)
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
    expect(wrapper.get('[aria-current="page"]').text()).toBe('Review the menu')
    expect(reads).toEqual(['sample-agent'])
    expect(wrapper.get('[role="region"]').text()).toContain('See MAIN-42')
  } finally {
    wrapper.unmount()
  }
})

it('returns from a branch to the requested parent on an explicit link', async () => {
  const { wrapper, selection } = workspace()
  try {
    await flushPromises()
    const feed = () => wrapper.get('[data-transcript-active="true"] [role="region"]')
    await wrapper
      .get(`[aria-label="${i18n.global.t('transcript.child')} · Review · sample-agent"]`)
      .trigger('click')
    await flushPromises()
    expect(feed().text()).toContain('See MAIN-42')
    selection.value = { ...target }
    await flushPromises()
    expect(feed().text()).toContain('Review')
    expect(feed().text()).not.toContain('See MAIN-42')
    expect(wrapper.get('.session-copy').attributes('aria-description')).toBe(
      'claude · sample-session',
    )
  } finally {
    wrapper.unmount()
  }
})
