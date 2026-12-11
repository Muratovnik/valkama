import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import NoticeDelivery from '@/entities/work-item/components/NoticeDelivery.vue'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'
import { i18n } from '@/shared/i18n/index.ts'

const receipt: NoticeReceipt = {
  agent: null,
  at: '2026-12-10T12:00:00Z',
  client: 'codex',
  reference: 'MAIN-42',
  session: 'session-with-a-long-name-'.repeat(5),
  state: 'queued',
}

describe('notification delivery on a work item', () => {
  it.each([
    ['en', 'Accepted by the Codex queue', 'Excerpt included in hook output'],
    ['ru', 'Принято очередью Codex', 'Хук выдал фрагмент записи'],
  ] as const)(
    'shows technical details only for an observed delivery in %s',
    async (locale, queued, excerpt) => {
      i18n.global.locale.value = locale
      const card = mount(NoticeDelivery, { global: { plugins: [i18n] } })
      expect(card.find('button[aria-expanded]').exists()).toBe(false)
      const agent = 'child-of-a-different-session'
      await card.setProps({
        receipts: [
          receipt,
          {
            ...receipt,
            agent,
            client: 'claude',
            session: 'other-session',
            state: 'hook_excerpt',
          },
        ],
      })
      const toggle = card.get('button[aria-expanded]')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      const records = card.findAll('li')
      expect(records).toHaveLength(2)
      const [wake, output] = records
      expect(wake?.text()).toContain(queued)
      expect(wake?.text()).toContain(receipt.session)
      expect(output?.text()).toContain(excerpt)
      expect(output?.text()).toContain(agent)
      expect(output?.get('time').attributes('datetime')).toBe(receipt.at)
      await card.setProps({ receipts: [] })
      expect(card.find('button[aria-expanded]').exists()).toBe(false)
      card.unmount()
    },
  )
})
