/** The way through the questions: which place each press and each key asks for. */
import { mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'

import RequestNavigator from '@/features/input-requests/components/RequestNavigator.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

let wrapper: ReturnType<typeof navigator> | undefined
afterEach(() => wrapper?.unmount())

function navigator(at: number, total: number, left: number | null = null) {
  return mount(RequestNavigator, {
    props: { at, left, total },
    global: { plugins: [createAppI18n('en')] },
  })
}

it('steps by its arrows, the keys from any of its controls, and stops at both ends', async () => {
  wrapper = navigator(1, 3)
  expect(wrapper.get('[aria-live]').text()).toBe('Question 2 of 3')
  const count = wrapper.get('button')
  await wrapper.get('button[aria-label="Previous question"]').trigger('click')
  await wrapper.get('button[aria-label="Next question"]').trigger('click')
  for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End']) await count.trigger('keydown', { key })
  expect(wrapper.emitted('go')).toEqual([[0], [2], [0], [2], [0], [2]])
  await wrapper.setProps({ at: 2 })
  await wrapper.get('button[aria-label="Next question"]').trigger('click')
  await count.trigger('keydown', { key: 'End' })
  await count.trigger('keydown', { key: 'Home', ctrlKey: true })
  expect(wrapper.emitted('go')).toHaveLength(6)
  await count.trigger('click')
  expect(wrapper.emitted('answer')).toHaveLength(1)
})

it('says how many wait over a question that does not, and steps on from its place', async () => {
  wrapper = navigator(1, 3, 2)
  expect(wrapper.get('[aria-live]').text()).toBe('Waiting for an answer: 2')
  await wrapper.get('button[aria-label="Next question"]').trigger('click')
  expect(wrapper.emitted('go')).toEqual([[2]])
  wrapper.unmount()
  // One opened from the day's answers has no place on the way.
  wrapper = navigator(-1, 2, 2)
  expect(wrapper.get('[aria-live]').text()).toBe('Waiting for an answer: 2')
  await wrapper.get('button[aria-label="Next question"]').trigger('click')
  expect(wrapper.emitted('go')).toEqual([[0]])
})
