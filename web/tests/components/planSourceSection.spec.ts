import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import InspectorEvidence from '@/widgets/work-item-inspector/components/InspectorEvidence.vue'

import { checkPlanSection } from '@/entities/project-document/planSection.ts'

import { messages } from '@/shared/i18n/index.ts'

import { deferred, workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/entities/project-document/planSection.ts', async (original) => ({
  ...(await original<typeof import('@/entities/project-document/planSection.ts')>()),
  checkPlanSection: vi.fn(),
}))

it('discards a late check when the source changes, and leaves ordinary text without a warning', async () => {
  const item = { ...workItemFixture('Plan source', 1), source: 'docs/plan.md#kb:old' }
  const answer = deferred<'missing'>()
  vi.mocked(checkPlanSection).mockReturnValueOnce(answer.promise)
  const evidence = mount(InspectorEvidence, {
    props: { item, space: 'known' },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
      stubs: { RichInlines: true },
    },
  })
  expect(evidence.get('.source-heading .source-title').text()).toBe('Источник')
  await evidence.get('.source-heading .source-check').trigger('click')
  expect(evidence.get('[aria-live]').text()).toContain('Проверяем')
  const signal = vi.mocked(checkPlanSection).mock.calls[0]?.[2]
  await evidence.setProps({ item: { ...item, source: 'встреча с владельцем' } })
  expect(signal?.aborted).toBe(true)
  answer.resolve('missing')
  await flushPromises()
  expect(evidence.find('.source-check').exists()).toBe(false)
  expect(evidence.text()).not.toContain('нет раздела')
  evidence.unmount()
})

it('lists links and sessions by kind and leaves memory records to their own tab', () => {
  const entry = { author: 'writer', at: '2027-03-01T10:00:00Z' }
  const item = {
    ...workItemFixture('Evidence', 2),
    refs: [
      { ...entry, kind: 'memory' as const, value: 'mem_day_ab12', label: 'Release decision' },
      { ...entry, kind: 'url' as const, value: 'https://example.test/run', label: 'The run' },
      { ...entry, kind: 'session' as const, value: 'review', label: 'Review' },
    ],
  }
  const evidence = mount(InspectorEvidence, {
    props: { item },
    global: { plugins: [createI18n({ legacy: false, locale: 'ru', messages })] },
  })
  const rows = evidence.findAll('[data-attached-ref]')
  expect(rows.map((row) => row.attributes('data-attached-ref'))).toEqual(['url', 'session'])
  expect(evidence.get('h3').text()).toMatch(/^Свидетельства\s+2$/u)
  expect(evidence.findAll('h4').map((title) => title.text())).toEqual(['Ссылки', 'Сессии'])
  expect(evidence.text()).not.toContain('Release decision')
  evidence.unmount()
})
