import { defineComponent, h } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

const SESSION = '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e'
const openLabel = () => 'Open session'

function shortcut(locale: 'ru' | 'en', props: InstanceType<typeof TranscriptAction>['$props']) {
  return mount(
    defineComponent({
      setup() {
        const target = provideTranscriptOpening(vi.fn(), openLabel)
        return () =>
          h('div', [h(TranscriptAction, props), h('output', JSON.stringify(target.value))])
      },
    }),
    { global: { plugins: [createAppI18n(locale)] } },
  )
}

it.each([
  ['en', 'Read transcript for Review the menu'],
  ['ru', 'Читать переписку, Review the menu'],
] as const)('names whose conversation the glyph opens, in %s', async (locale, name) => {
  const wrapper = shortcut(locale, {
    session: SESSION,
    client: 'claude',
    agent: 'reader',
    label: 'Review the menu',
  })
  try {
    const link = wrapper.get('button')
    expect(link.text()).toBe('')
    expect(link.attributes('aria-label')).toBe(name)
    expect(tooltipOf(link.element)).toMatchObject({ kind: 'name', text: name })
    await link.trigger('click')
    expect(JSON.parse(wrapper.get('output').text())).toEqual({
      client: 'claude',
      session_id: SESSION,
      agent_id: 'reader',
    })
  } finally {
    wrapper.unmount()
  }
})

it('stands nowhere for a client whose conversations cannot be read', () => {
  const wrapper = shortcut('en', { session: SESSION, client: 'other' })
  expect(wrapper.find('button').exists()).toBe(false)
  wrapper.unmount()
})
