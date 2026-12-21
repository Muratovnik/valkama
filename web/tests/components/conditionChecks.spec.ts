import { defineComponent, h } from 'vue'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import RequestReviewSources from '@/features/input-requests/components/RequestReviewSources.vue'

import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import { workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'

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
    ['en', 'Check again', 'Passed', 'No checks recorded.'],
    ['ru', 'Нужна повторная проверка', 'Проверка прошла', 'Записанных проверок нет.'],
  ] as const)(
    'reports an outdated run, a path and empty records in %s',
    async (locale, old, pass, empty) => {
      const item = workItemFixture('Review', 8)
      item.checklist = [step]
      const path = `проверки/${'a'.repeat(190)}.txt`
      const wrapper = mount(WorkItemChecks, {
        props: { item },
        global: { plugins: plugins(locale) },
      })
      expect(wrapper.text()).toContain(empty)
      await wrapper.setProps({
        item: {
          ...item,
          verification: {
            runs: [run],
            conditions: { [id]: run },
            unmentioned_paths: [path],
            incomplete: true,
          },
        },
      })
      expect(wrapper.get('dd').text()).toContain(old)
      expect(wrapper.get('dd').text()).toContain('aaaaaaaaaaaa')
      expect(wrapper.text()).toContain(path)
      expect(wrapper.text()).not.toContain(pass)
      expect(wrapper.text()).not.toContain(empty)
      await wrapper.setProps({
        item: {
          ...item,
          verification: {
            runs: [],
            conditions: { [id]: { state: 'skipped', reason: 'Ask the lab to check on device' } },
            unmentioned_paths: [],
            incomplete: false,
          },
        },
      })
      expect(wrapper.get('dd').text()).toContain('Ask the lab to check on device')
      expect(wrapper.text()).not.toContain(pass)
      wrapper.unmount()
    },
  )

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
    expect(wrapper.get('dd').text()).toContain(new Date(run.recorded_at).toLocaleString('en'))
    expect(wrapper.text()).toContain('· not a time ·')
    expect(wrapper.text()).not.toContain('Invalid Date')
    wrapper.unmount()
  })

  it('links an open condition and question to their exact source and distinguishes unchecked ticks', async () => {
    const item = workItemFixture('Review', 8)
    item.checklist = [
      { ...step, done: false },
      { ...step, id: '00000000-0000-4000-8000-000000000011', text: 'Read the second file' },
    ]
    const entry = requestEntry()
    const wrapper = mount(RequestReviewSources, {
      props: { item, related: [entry], partial: false },
      global: { plugins: plugins('en') },
    })
    expect(wrapper.text()).toContain('Incomplete')
    expect(wrapper.text()).toContain('Marked done without a check')
    const buttons = wrapper.findAll('button')
    expect(buttons.map((button) => button.text())).toEqual([
      'Read the file',
      'Read the second file',
      'Should deployment proceed?',
    ])
    await present(buttons[0], 'condition check 1').trigger('click')
    expect(wrapper.emitted('condition')).toEqual([[id]])
    await present(buttons[2], 'condition check 3').trigger('click')
    expect(wrapper.emitted('question')).toEqual([[entry]])
    wrapper.unmount()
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
  await wrapper.get('[role="button"]').trigger('click')
  expect(open).toHaveBeenCalledOnce()
  wrapper.unmount()
})
