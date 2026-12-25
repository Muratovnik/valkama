import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { present } from '../support/present.ts'

/** The list's search is the product's text field, whose words are the dictionary's. */
const global = { plugins: [createAppI18n('en')] }

function optionNamed(label: string) {
  return present(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
      option.textContent?.includes(label),
    ),
    `option ${label}`,
  )
}

it('Enter in search accepts only one available match after composition ends', async () => {
  const wrapper = mount(ChoiceSelect, {
    global,
    attachTo: document.body,
    props: {
      label: 'Section',
      modelValue: 'all',
      searchable: true,
      searchLabel: 'Find a section',
      options: [
        { value: 'all', label: 'All' },
        { value: 'blue', label: 'Blue' },
        { value: 'black', label: 'Black', disabled: true },
      ],
    },
  })
  await wrapper.get('[role="combobox"]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
  const field = present(document.querySelector<HTMLInputElement>('input[type="search"]'), 'search')
  async function enter(query: string, isComposing = false) {
    field.value = query
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }))
    await flushPromises()
  }
  await enter('bl')
  await enter('black')
  await enter('green')
  await enter('blue', true)
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  expect(field.isConnected).toBe(true)
  await enter('blue')
  expect(wrapper.emitted('update:modelValue')).toEqual([['blue']])
  wrapper.unmount()
})

it('has the focus back by the time the choice is told, for what the choice opens to return to', async () => {
  const focused: (Element | null)[] = []
  const wrapper = mount(ChoiceSelect, {
    global,
    attachTo: document.body,
    props: {
      'label': 'State',
      'modelValue': 'ready',
      'options': [
        { value: 'ready', label: 'Ready' },
        { value: 'later', label: 'Later' },
      ],
      'onUpdate:modelValue': () => focused.push(document.activeElement),
    },
  })
  const button = wrapper.get('[role="combobox"]')
  await button.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(document.activeElement).not.toBe(button.element)
  const option = optionNamed('Later')
  option.focus()
  option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
  expect(focused).toEqual([button.element])
  wrapper.unmount()
})

it('names a group of options to a screen reader and searches through it', async () => {
  const wrapper = mount(ChoiceSelect, {
    global,
    attachTo: document.body,
    props: {
      label: 'Project',
      modelValue: 'own',
      searchable: true,
      options: [
        { value: 'own', label: 'Own' },
        { value: 'far', label: 'Far', group: 'From other spaces' },
        { value: 'farther', label: 'Farther', group: 'From other spaces' },
      ],
    },
  })
  await wrapper.get('[role="combobox"]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
  const groups = () => [...document.querySelectorAll<HTMLElement>('[role="group"]')]
  expect(groups()).toHaveLength(1)
  const name = document.querySelector(`[id="${groups()[0]?.getAttribute('aria-labelledby')}"]`)
  expect(name?.textContent?.trim()).toBe('From other spaces')
  expect(groups()[0]?.contains(optionNamed('Far'))).toBe(true)
  expect(optionNamed('Own').closest('[role="group"]')).toBeNull()

  const field = present(document.querySelector<HTMLInputElement>('input[type="search"]'), 'search')
  field.value = 'own'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
  // A heading over no option would name nothing.
  expect(groups()).toHaveLength(0)
  expect(optionNamed('Own')).toBeDefined()
  wrapper.unmount()
})

describe('ChoiceSelect as an action select', () => {
  // A parent that answers a choice by leaving its model empty — the state move
  // the server refused — must get the same choice again. Reka decides at mount
  // whether it follows the model; mounted on an unset value it used to keep its
  // own, so the refused option stayed selected inside the list and choosing it
  // a second time sent nothing.
  it('follows a model that stays unset, so the same choice can be made twice', async () => {
    const chosen: string[] = []
    const wrapper = mount(ChoiceSelect, {
      global,
      attachTo: document.body,
      props: {
        'label': 'Move to',
        'placeholder': 'Move to',
        'modelValue': '',
        'options': [
          { value: 'review', label: 'Review' },
          { value: 'done', label: 'Done' },
        ],
        'onUpdate:modelValue': (value: string) => chosen.push(value),
      },
    })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await wrapper.get('.choice-trigger').trigger('keydown', { key: 'Enter' })
      await flushPromises()
      const done = optionNamed('Done')
      expect(done.getAttribute('aria-selected')).toBe('false')
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      done.dispatchEvent(enter)
      await flushPromises()
      expect(enter.defaultPrevented).toBe(true)
    }
    expect(chosen).toEqual(['done', 'done'])
    expect(wrapper.get('.choice-title').text()).toBe('Move to')
    wrapper.unmount()
  })

  // A state chip is the menu that moves the state: the trigger draws the chosen
  // value its host's way, with its dot, and the same move refused by the server
  // can be asked again because the model stays on the state the item is in.
  it('lets the host draw the chosen value, and moves away from it twice', async () => {
    const chosen: string[] = []
    const wrapper = mount(ChoiceSelect, {
      global,
      attachTo: document.body,
      props: {
        'label': 'State: Review',
        'modelValue': 'review',
        'options': [
          { value: 'review', label: 'Review', disabled: true },
          { value: 'done', label: 'Done' },
        ],
        'onUpdate:modelValue': (value: string) => chosen.push(value),
      },
      slots: {
        value: ({ selected }: { selected?: { label: string } }) => `● ${selected?.label ?? ''}`,
      },
    })
    expect(wrapper.get('.choice-trigger').text()).toBe('● Review')
    expect(wrapper.find('.choice-title').exists()).toBe(false)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await wrapper.get('.choice-trigger').trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(optionNamed('Review').getAttribute('aria-selected')).toBe('true')
      optionNamed('Done').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
      await flushPromises()
    }
    expect(chosen).toEqual(['done', 'done'])
    expect(wrapper.get('.choice-trigger').text()).toBe('● Review')
    wrapper.unmount()
  })
})

// A choice that cannot be made now stays in the keys' reach, so its hint shows, and refuses
// what a press or a key would do (`aria-disabled`, not Reka's `disabled`): disabled, the button
// took no focus and the arrows passed the option by, and neither hint was read from the keyboard.
describe('ChoiceSelect refuses a choice it cannot make, and keeps it in reach', () => {
  const options = [
    { value: 'open', label: 'Open' },
    { value: 'review', label: 'Review', disabled: true, title: 'Needs a reviewer first' },
    { value: 'done', label: 'Done' },
  ]

  it('stops Tab on a disabled button and opens nothing on its press or keys', async () => {
    const chosen: string[] = []
    const wrapper = mount(ChoiceSelect, {
      global,
      attachTo: document.body,
      props: {
        'label': 'Sort by',
        'modelValue': 'open',
        'options': options,
        'bare': true,
        'disabled': true,
        'onUpdate:modelValue': (value: string) => chosen.push(value),
      },
    })
    const trigger = wrapper.get('.choice-trigger')
    expect(trigger.attributes('aria-disabled')).toBe('true')
    expect(
      trigger.attributes('disabled'),
      'no disabled attribute keeps it out of Tab',
    ).toBeUndefined()
    expect(trigger.attributes('tabindex') ?? '0', 'in the Tab order').not.toBe('-1')
    expect(trigger.attributes('data-tooltip'), 'its hint names the value it hides').toBe('Open')
    for (const key of ['Enter', ' ', 'ArrowDown', 'd']) await trigger.trigger('keydown', { key })
    await trigger.trigger('pointerdown', { button: 0, pointerType: 'mouse' })
    await flushPromises()
    expect(document.querySelectorAll('[role="option"]'), 'the list stays shut').toHaveLength(0)
    expect(chosen).toEqual([])
    // The present control: the same button, not disabled, opens on Enter.
    await wrapper.setProps({ disabled: false })
    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(3)
    wrapper.unmount()
  })

  it('lets the arrows reach a disabled option, which refuses Enter and a press', async () => {
    const chosen: string[] = []
    const wrapper = mount(ChoiceSelect, {
      global,
      attachTo: document.body,
      props: {
        'label': 'State',
        'modelValue': 'open',
        'options': options,
        'onUpdate:modelValue': (value: string) => chosen.push(value),
      },
    })
    await wrapper.get('.choice-trigger').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const review = optionNamed('Review')
    expect(review.getAttribute('aria-disabled')).toBe('true')
    expect(review.getAttribute('tabindex'), 'focus and the arrows reach it').toBe('-1')
    expect(review.dataset.tooltip, 'its hint says why').toBe('Needs a reviewer first')
    review.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    review.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    await flushPromises()
    expect(chosen, 'nothing chosen').toEqual([])
    expect(optionNamed('Review').isConnected, 'the list stays open').toBe(true)
    // The present control: an option that can be chosen is.
    optionNamed('Done').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(chosen).toEqual(['done'])
    wrapper.unmount()
  })
})
