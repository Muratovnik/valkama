import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorTriageDecision from '@/widgets/work-item-inspector/components/InspectorTriageDecision.vue'

import { messages } from '@/shared/i18n/index.ts'

import { deferred, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import { requestBody, requestUrl, withSecurityBootstrap } from '../support/request.ts'

function decision(queue: string[] = ['QA-320', 'QA-321', 'QA-322']) {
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
    props: { item, queue, busy: false, takeFocus: true },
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
  it('opening writes nothing; one confirmed decision advances to a still eligible neighbour', async () => {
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
    expect(card.emitted('next')).toBeUndefined()
    await card.setProps({ queue: ['QA-320', 'QA-322'] })
    answer.resolve(marked(item.work_item_id))
    await flushPromises()
    expect(card.emitted('next')).toEqual([['QA-322']])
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
    expect(card.get('[role=alert]').text()).toContain('revision 7')
    expect(document.activeElement).toBe(action.element)
    expect(card.emitted('next')).toBeUndefined()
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
      expect(card.emitted('next')).toBeUndefined()
    } finally {
      card.unmount()
    }
  })

  it.each(['wrong card', 'missing receipt', 'last card'])('%s', async (scenario) => {
    const { card, item, answer } = decision(['QA-320'])
    await card.get('button').trigger('click')
    const id = scenario === 'last card' ? item.work_item_id : 'elsewhere'
    answer.resolve(scenario === 'missing receipt' ? Response.json({}) : marked(id))
    await flushPromises()
    if (scenario === 'last card') expect(card.emitted('next')).toEqual([[null]])
    else {
      expect(card.emitted('next')).toBeUndefined()
      expect(card.get('[role=alert]').text()).toBeTruthy()
    }
    card.unmount()
  })
})
