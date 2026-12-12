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
  expect(evidence.get('.source-heading .ref-kind').text()).toBe('Источник')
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
