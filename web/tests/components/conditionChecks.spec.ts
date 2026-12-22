import { defineComponent, h } from 'vue'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import RequestReviewSources from '@/features/input-requests/components/RequestReviewSources.vue'

import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'

const id = '00000000-0000-4000-8000-000000000010'
const step = {
  id,
  text: 'Read the file',
  done: true,
  by_previous_holder: false,
  claimed_by: '',
  done_by: 'agent',
}
const run = {
  id: 8,
  command: 'python3 -m unittest',
  exit_code: 0,
  head: 'a'.repeat(40),
  recorded_at: '2026-12-10T12:33:00.000Z',
  revision: 3,
  project_id: 'p',
  state: 'stale' as const,
}
const plugins = (locale: 'ru' | 'en') => [createAppI18n(locale)]

describe('evidence before the owner gives a verdict', () => {
  it.each([
    [
      'en',
      'Conditions 4: checked by a run 1, on the agent’s word 2, check out of date 1',
      [
        'Checked by a run',
        'On the agent’s word, no check',
        'On the agent’s word',
        'The check is out of date',
      ],
      'Changed files missing from the outcome: 1',
    ],
    [
      'ru',
      'Условий 4: проверено запуском 1, со слов агента 2, проверка устарела 1',
      ['Проверено запуском', 'Со слов агента, без проверки', 'Со слов агента', 'Проверка устарела'],
      'Изменённые файлы, не названные в итоге: 1',
    ],
  ] as const)(
    'counts what a run checked apart from the agent’s word, and marks each condition so, in %s',
    (locale, line, marks, files) => {
      const item = workItemFixture('Review', 8)
      const ids = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000001${n}`)
      item.checklist = ids.map((one, at) => ({ ...step, id: one, text: `Condition ${at + 1}` }))
      const [ran, skipped, , old] = ids as [string, string, string, string]
      const path = `проверки/${'a'.repeat(190)}.txt`
      item.verification = {
        runs: [run],
        conditions: {
          [ran]: { ...run, state: 'current' },
          [skipped]: { state: 'skipped', reason: 'Ask the lab to check on device' },
          [old]: run,
        },
        unmentioned_paths: [path],
        incomplete: true,
      }
      const wrapper = mount(WorkItemChecks, {
        props: { item },
        global: { plugins: plugins(locale) },
      })
      expect(wrapper.get('[data-evidence-line]').text()).toBe(line)
      const said = wrapper.findAll('[data-evidence]').map((mark) => mark.text())
      expect(said).toHaveLength(marks.length)
      for (const [at, mark] of marks.entries()) expect(said[at]?.startsWith(mark)).toBe(true)
      expect(said[0]).toContain('python3 -m unittest')
      expect(said[0]).toContain('aaaaaaaaaaaa')
      expect(said[1]).toContain('Ask the lab to check on device')
      expect(wrapper.get('[data-unnamed-files]').text()).toContain(files)
      expect(wrapper.get('[data-unnamed-files]').text()).toContain(path)
      wrapper.unmount()
    },
  )

  it('says none were checked by a run when every condition is the agent’s word', () => {
    const item = workItemFixture('Review', 8)
    item.checklist = [
      step,
      { ...step, id: '00000000-0000-4000-8000-000000000011', done_by: 'user' },
      { ...step, id: '00000000-0000-4000-8000-000000000012', done: false },
      { ...step, id: '00000000-0000-4000-8000-000000000013', by_previous_holder: true },
    ]
    const wrapper = mount(WorkItemChecks, { props: { item }, global: { plugins: plugins('en') } })
    expect(wrapper.get('[data-evidence-line]').text()).toBe(
      'Conditions 4: checked by a run 0, on the agent’s word 1, ticked by you 1, waiting for a second tick 1, not done 1',
    )
    expect(wrapper.find('[data-unnamed-files]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('writes when a check was recorded as the browser writes a moment, and a value no time as it came', () => {
    const item = workItemFixture('Review', 8)
    item.checklist = [step]
    const unreadable = { ...run, id: 9, recorded_at: 'not a time' }
    const wrapper = mount(WorkItemChecks, {
      props: {
        item: {
          ...item,
          verification: {
            runs: [run, unreadable],
            conditions: { [id]: run },
            unmentioned_paths: [],
            incomplete: false,
          },
        },
      },
      global: { plugins: plugins('en') },
    })
    expect(wrapper.get('[data-evidence]').text()).toContain(
      new Date(run.recorded_at).toLocaleString('en'),
    )
    expect(wrapper.text()).toContain('· not a time ·')
    expect(wrapper.text()).not.toContain('Invalid Date')
    wrapper.unmount()
  })

  it('links a condition to its box on the card, and another question to that question', async () => {
    const item = workItemFixture('Review', 8)
    item.checklist = [step]
    const checks = mount(WorkItemChecks, {
      props: { item, linked: true },
      global: { plugins: plugins('en') },
    })
    await getButton(checks, 'Read the file').trigger('click')
    expect(checks.emitted('condition')).toEqual([[id]])
    checks.unmount()

    const entry = requestEntry()
    const sources = mount(RequestReviewSources, {
      props: { item, related: [entry], partial: false },
      global: { plugins: plugins('en') },
    })
    await getButton(sources, 'Should deployment proceed?').trigger('click')
    expect(sources.emitted('question')).toEqual([[entry]])
    sources.unmount()
  })
})

it('opens an unmentioned path through the same file resolver as card text', async () => {
  const path = 'src/with spaces/demo.ts'
  const open = vi.fn()
  const item = {
    ...workItemFixture('Review', 8),
    verification: { runs: [], conditions: {}, unmentioned_paths: [path], incomplete: false },
  }
  const render = () => h(WorkItemChecks, { item })
  const wrapper = mount(
    defineComponent({
      setup() {
        provideReferenceLinks((reference) =>
          reference.kind === 'document' && reference.value === path
            ? { open, title: 'Open in editor' }
            : null,
        )
        return render
      },
    }),
    { global: { plugins: plugins('en') } },
  )
  await wrapper.get('[data-unnamed-files] li [role="button"]').trigger('click')
  expect(open).toHaveBeenCalledOnce()
  wrapper.unmount()
})
