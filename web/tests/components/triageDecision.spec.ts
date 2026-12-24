import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorTriageDecision from '@/widgets/work-item-inspector/components/InspectorTriageDecision.vue'

import { messages } from '@/shared/i18n/index.ts'

import { deferred, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import { requestBody, requestUrl, withSecurityBootstrap } from '../support/request.ts'

function decision(place = { position: 1, total: 3 }) {
  const item = workItemFixture('Needs a decision', 7)
  item.triage_stack = { seen_at: null, seen_by: null }
  item.state = { ...stateOf(item), category: 'triage', key: 'triage', name: 'Triage' }
  const writes: unknown[] = []
  const answer = deferred<Response>()
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap((input, init) => {
      expect(requestUrl(input)).toBe('/api/planning/work-item/apply')
      writes.push(JSON.parse(requestBody(init?.body)))
      return answer.promise
    }),
  )
  const card = mount(InspectorTriageDecision, {
    attachTo: document.body,
    props: { item, place, busy: false, takeFocus: true },
    global: { plugins: [createPinia(), createI18n({ legacy: false, locale: 'ru', messages })] },
  })
  return { card, item, answer, writes }
}

const marked = (id: string) =>
  Response.json({
    work_item_id: id,
    applied: { triage_seen: { seen_at: '2026-12-10T09:00:00Z' } },
  })

afterEach(() => vi.unstubAllGlobals())

describe('triage review in the filtered queue', () => {
  it('opening writes nothing; one confirmed decision is told once, when the store has it', async () => {
    const { card, item, writes, answer } = decision()
    await flushPromises()
    expect(writes).toEqual([])
    expect(card.text()).toContain('QA-320 · 1 из 3')
    const action = card.get('button')
    expect(document.activeElement).toBe(action.element)
    await action.trigger('click')
    await action.trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      expect.objectContaining({ id: item.work_item_id, expected_revision: 7, triage_seen: true }),
    ])
    expect(card.emitted('decided')).toBeUndefined()
    answer.resolve(marked(item.work_item_id))
    await flushPromises()
    expect(card.emitted('decided')).toHaveLength(1)
    expect(card.emitted('changed')).toHaveLength(1)
    card.unmount()
  })

  it('keeps focus and shows the reason for a refusal, without moving or consuming the card', async () => {
    const { card, answer } = decision()
    const action = card.get('button')
    action.element.focus()
    await action.trigger('click')
    answer.resolve(
      Response.json(
        { error: { code: 'revision_conflict', message: 'A new comment changed revision 7.' } },
        { status: 409 },
      ),
    )
    await flushPromises()
    expect(card.get('[role=alert]').text()).toBe(
      'Карточка изменилась. Откройте её заново и повторите попытку.',
    )
    expect(document.activeElement).toBe(action.element)
    expect(card.emitted('decided')).toBeUndefined()
    card.unmount()
  })

  it('leaves a late refusal on the card where the request began', async () => {
    const { card, item, answer, writes } = decision()
    try {
      await card.get('button').trigger('click')
      await flushPromises()
      expect(writes).toHaveLength(1)
      await card.setProps({
        item: {
          ...item,
          reference: 'QA-321',
          work_item_id: '22222222-2222-4222-8222-222222222222',
        },
      })
      answer.resolve(
        Response.json(
          { error: { code: 'revision_conflict', message: 'Wrong card' } },
          { status: 409 },
        ),
      )
      await flushPromises()
      expect(card.text()).toContain('QA-321')
      expect(card.find('[role=alert]').exists()).toBe(false)
      expect(card.emitted('decided')).toBeUndefined()
    } finally {
      card.unmount()
    }
  })

  it.each(['wrong card', 'missing receipt'])('%s', async (scenario) => {
    const { card, answer } = decision()
    await card.get('button').trigger('click')
    answer.resolve(scenario === 'missing receipt' ? Response.json({}) : marked('elsewhere'))
    await flushPromises()
    expect(card.emitted('decided')).toBeUndefined()
    expect(card.get('[role=alert]').text()).toBeTruthy()
    card.unmount()
  })

  it('offers to leave again a card an earlier review left, and nothing outside the stack', async () => {
    const { card, item } = decision()
    const seen = { seen_at: '2026-12-01T09:00:00Z', seen_by: 'user' }
    await card.setProps({ item: { ...item, triage_stack: seen } })
    expect(card.findAll('button')).toHaveLength(1)
    await card.setProps({ item: { ...item, triage_stack: undefined } })
    expect(card.findAll('button')).toHaveLength(0)
    card.unmount()
  })
})
