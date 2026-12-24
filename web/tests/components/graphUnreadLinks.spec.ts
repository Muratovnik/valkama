/**
 * The strip under the graph's field says which spaces' links were not read, by key where a link
 * names it: a fact about the field, heard by a screen reader, that nobody would look for behind
 * the key (DESIGN.md, the graph's lines).
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GraphLayoutStatus from '@/widgets/work-item-graph/components/GraphLayoutStatus.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

function strip(
  unread: string[],
  state: { failed?: boolean; liveLost?: boolean; locale?: 'en' | 'ru' } = {},
) {
  const { failed = false, liveLost = false, locale = 'ru' } = state
  return mount(GraphLayoutStatus, {
    props: { drawn: true, failed, liveLost, pending: false, unread },
    global: { plugins: [createI18n({ legacy: false, locale, messages, pluralRules })] },
  })
}

describe('the strip under a graph whose links with a space were not read', () => {
  it('names each such space in its status line, and another one where no link names it', () => {
    const wrapper = strip(['', 'GAMMA'])
    expect(wrapper.get('[role="status"]').text()).toBe(
      'Связи с другим пространством не прочитаны · Связи с GAMMA не прочитаны',
    )
    expect(strip(['GAMMA'], { locale: 'en' }).get('[role="status"]').text()).toBe(
      'Links with GAMMA were not read',
    )
  })

  it('stands empty when every link was read', () => {
    const wrapper = strip([])
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.find('[data-unread-links]').exists()).toBe(false)
  })

  it('says first why no work is marked when the news of it stopped too', () => {
    const wrapper = strip(['GAMMA'], { liveLost: true })
    expect(wrapper.get('[role="status"]').text()).toBe(
      'Нет свежих данных · Связи с GAMMA не прочитаны',
    )
  })

  it('gives way to a layout that failed, which is the news with a way to try again', () => {
    const wrapper = strip(['GAMMA'], { failed: true })
    expect(wrapper.find('[role="alert"] button').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('GAMMA')
  })
})
