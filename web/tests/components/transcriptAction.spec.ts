import { defineComponent, h, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

const SESSION = '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e'
const openLabel = () => 'Open session'

it.each([
  ['en', 'Read transcript'],
  ['ru', 'Читать переписку'],
] as const)(
  'adds the action and hidden id to a transcript shortcut in %s',
  async (locale, action) => {
    const shortId = ref('019a3c2e-0001')
    const wrapper = mount(
      defineComponent({
        setup() {
          const target = provideTranscriptOpening(vi.fn(), openLabel)
          return () =>
            h('div', [
              h(TranscriptAction, { session: SESSION, client: 'claude', shortId: shortId.value }),
              h('output', target.value?.session_id ?? ''),
            ])
        },
      }),
      { global: { plugins: [createAppI18n(locale)] } },
    )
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
      expect(wrapper.get('output').text()).toBe(SESSION)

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
