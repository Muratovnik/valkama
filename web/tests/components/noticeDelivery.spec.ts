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
    [
      'en',
      'Notification accepted by the queue',
      'Excerpt included in client hook output',
      'Notification included in client hook output',
    ],
    [
      'ru',
      'Уведомление принято в очередь',
      'В выводе хука клиента есть фрагмент записи',
      'В выводе хука клиента есть уведомление',
    ],
  ] as const)(
    'shows technical details only for an observed delivery in %s',
    async (locale, queued, excerpt, full) => {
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
      await card.setProps({ receipts: [{ ...receipt, state: 'hook_output' }] })
      expect(card.get('li').text()).toContain(full)
      await card.setProps({ receipts: [] })
      expect(card.find('button[aria-expanded]').exists()).toBe(false)
      card.unmount()
    },
  )

  it.each([
    ['en', 'Waits for the recipient’s next action: the hourly wake limit is spent'],
    ['ru', 'Ждёт следующего действия адресата: исчерпан часовой лимит пробуждений'],
  ] as const)('says without a press that the wake limit is spent, in %s', (locale, words) => {
    i18n.global.locale.value = locale
    const card = mount(NoticeDelivery, {
      global: { plugins: [i18n] },
      props: { receipts: [{ ...receipt, client: 'claude', state: 'wake_limit' }] },
    })
    const said = card.findAll('[role="status"]')
    expect(said).toHaveLength(1)
    expect(said[0]?.text()).toContain(words)
    expect(said[0]?.text()).toContain('MAIN-42 · Claude')
    card.unmount()
  })

  it.each([
    [
      'en',
      'Notification delivery: not confirmed',
      'Notification delivery: not confirmed for everyone',
      'No confirmation that the text was handed over',
      'but the agent replied',
    ],
    [
      'ru',
      'Доставка уведомления: подтверждения нет',
      'Доставка уведомления: подтверждена не всем',
      'Нет подтверждения, что текст передан',
      'но агент ответил',
    ],
  ] as const)(
    'names a recipient nothing confirms, and its reply apart, in %s',
    async (locale, ...words) => {
      const [none, partial, line, replied] = words
      i18n.global.locale.value = locale
      const waiting = {
        reference: 'MAIN-42',
        name: 'claude',
        session: 'silent-session',
        replied: false,
      }
      const card = mount(NoticeDelivery, {
        global: { plugins: [i18n] },
        props: { unconfirmed: [waiting] },
      })
      expect(card.get('button[aria-expanded]').text()).toBe(none)
      expect(card.findAll('li').map((row) => row.text())).toEqual([
        `${line} · MAIN-42 · Claude · silent-session`,
      ])
      await card.setProps({ receipts: [receipt], unconfirmed: [{ ...waiting, replied: true }] })
      expect(card.get('button[aria-expanded]').text()).toBe(partial)
      expect(card.findAll('li')).toHaveLength(2)
      expect(card.findAll('li')[1]?.text()).toContain(replied)
      card.unmount()
    },
  )

  it.each([
    [
      'en',
      'Could not queue',
      'Share the work item link',
      'It is unclear',
      'First refresh the card',
    ],
    [
      'ru',
      'Не удалось добавить',
      'Передайте ссылку на задачу',
      'Неизвестно',
      'Сначала обновите карточку',
    ],
  ] as const)('keeps recovery specific to each recipient in %s', async (locale, ...messages) => {
    const [failed, share, uncertain, check] = messages
    i18n.global.locale.value = locale
    const card = mount(NoticeDelivery, {
      global: { plugins: [i18n] },
      props: {
        receipts: [
          { ...receipt, state: 'queue_failed', session: 'session-one' },
          receipt,
          { ...receipt, state: 'queue_uncertain', session: 'session-two', agent: 'worker-a' },
        ],
      },
    })
    const alerts = card.findAll('[role="status"]')
    expect(alerts).toHaveLength(2)
    expect(alerts[0]?.text()).toContain(failed)
    expect(alerts[0]?.text()).toContain('MAIN-42 · Codex · session-one')
    expect(alerts[0]?.text()).toContain(share)
    expect(alerts[1]?.text()).toContain(uncertain)
    expect(alerts[1]?.text()).toContain('session-two')
    expect(alerts[1]?.text()).toContain('worker-a')
    expect(alerts[1]?.text()).toContain(check)
    await card.setProps({ receipts: [receipt] })
    expect(card.find('[role="status"]').exists()).toBe(false)
    card.unmount()
  })
})
