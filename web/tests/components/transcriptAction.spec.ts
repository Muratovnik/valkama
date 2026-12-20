import { defineComponent, h, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { sessionLabels } from '@/shared/lib/actor.ts'
import { provideTranscriptOpening, provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

const SESSION = '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e'
const openLabel = () => 'Open session'

const localCard = () => true
function shortcut(locale: 'ru' | 'en', session: string, agent?: string, sessionTitle?: string) {
  const shortId = ref(agent ? '' : session.slice(0, 13))
  const labels = sessionLabels([SESSION, session])
  const wrapper = mount(
    defineComponent({
      setup() {
        const target = provideTranscriptOpening(vi.fn(), openLabel)
        provideTranscriptScope(localCard, labels)
        return () =>
          h('div', [
            h(TranscriptAction, {
              session,
              client: 'claude',
              agent,
              sessionTitle,
              shortId: shortId.value,
            }),
            h('output', JSON.stringify(target.value)),
          ])
      },
    }),
    { global: { plugins: [createAppI18n(locale)] } },
  )
  return { wrapper, shortId }
}

it('keeps the distinguishing session label when a child shortcut has no visible id', async () => {
  const sibling = `${SESSION.slice(0, -1)}f`
  const { wrapper } = shortcut('en', sibling, 'reader', 'Review the menu')
  try {
    await wrapper.get('button').trigger('click')
    expect(JSON.parse(wrapper.get('output').text())).toEqual({
      client: 'claude',
      session_id: sibling,
      sessionLabel: '019a3c2e…1c3f',
      agent_id: 'reader',
      sessionTitle: 'Review the menu',
    })
  } finally {
    wrapper.unmount()
  }
})

it.each([
  ['en', 'Read transcript'],
  ['ru', 'Читать переписку'],
] as const)(
  'adds the action and hidden id to a transcript shortcut in %s',
  async (locale, action) => {
    const { shortId, wrapper } = shortcut(locale, SESSION)
    try {
      const link = () => wrapper.get('button')
      expect(link().text()).toBe('019a3c2e-0001')
      expect(link().attributes('aria-label')).toContain(SESSION)
      expect(tooltipOf(link().element)).toMatchObject({
        kind: 'detail',
        text: action,
        note: SESSION,
        words: '019a3c2e-0001',
      })
      await link().trigger('click')
      expect(JSON.parse(wrapper.get('output').text())).toEqual({
        client: 'claude',
        session_id: SESSION,
      })

      shortId.value = SESSION
      await nextTick()
      expect(link().text()).toBe(SESSION)
      expect(tooltipOf(link().element)).toMatchObject({ kind: 'detail', text: action, note: '' })

      shortId.value = ''
      await nextTick()
      expect(link().text()).toBe('')
      expect(tooltipOf(link().element)).toMatchObject({ kind: 'name' })
    } finally {
      wrapper.unmount()
    }
  },
)
