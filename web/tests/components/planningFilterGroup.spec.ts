import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import PlanningFilterGroup from '@/pages/planning/PlanningFilterGroup.vue'

import { messages } from '@/shared/i18n/index.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

const row = (key: string, text: string) => ({ key, text })

function group(rows: { key: string; text: string }[]) {
  return mount(PlanningFilterGroup, {
    props: {
      name: 'Project',
      search: 'Name of the project',
      pressHint: () => undefined,
      values: () => ({ rows }),
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
}
const chips = (wrapper: ReturnType<typeof group>) => wrapper.findAll('[aria-pressed]')

it('stands open with every value of a short facet as a chip, and no search over so few', async () => {
  const wrapper = group([row('a', 'Red'), row('b', 'Blue')])
  expect(wrapper.get('button[aria-expanded]').attributes('aria-expanded')).toBe('true')
  expect(wrapper.findComponent(VTextInput).exists()).toBe(false)
  expect(chips(wrapper).map((chip) => chip.text())).toEqual(['Red', 'Blue'])
  await chips(wrapper)[1]?.trigger('click')
  expect(wrapper.emitted('pick')).toEqual([['b']])
  wrapper.unmount()
})

it('opens a long facet on request, with a search that says what it looks for', async () => {
  const many = Array.from({ length: 30 }, (_, at) => row(`p${at}`, `Project ${at}`))
  const wrapper = group(many)
  expect(chips(wrapper)).toHaveLength(0)
  await wrapper.get('button[aria-expanded]').trigger('click')
  const field = wrapper.getComponent(VTextInput)
  expect(field.props('hideLabel')).toBe(true)
  const search = field.get('input[type="search"]')
  expect(search.attributes('aria-label')).toBe('Name of the project')
  expect(search.attributes('placeholder')).toBe('Name of the project')
  expect(chips(wrapper)).toHaveLength(12)
  await search.setValue('29')
  expect(chips(wrapper).map((chip) => chip.text())).toEqual(['Project 29'])
  wrapper.unmount()
})

it('waits folded while its values are read, and stays folded once a few have come', async () => {
  const reading = mount(PlanningFilterGroup, {
    props: {
      name: 'Label',
      search: 'Name of the label',
      pressHint: () => undefined,
      values: () => ({ rows: [], waits: true }),
    },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
  const head = reading.get('button[aria-expanded]')
  expect(head.attributes('aria-expanded')).toBe('false')
  await head.trigger('click')
  // Opened meanwhile, it says nothing of finding none.
  expect(reading.text()).not.toContain(messages.en.workItem.filter.noMatches)
  await head.trigger('click')
  await reading.setProps({ values: () => ({ rows: [row('a', 'ux')] }) })
  expect(head.attributes('aria-expanded')).toBe('false')
  await head.trigger('click')
  expect(chips(reading).map((chip) => chip.text())).toEqual(['ux'])
  reading.unmount()
})

it('says beside the name of a closed facet how many of its values are chosen', async () => {
  const wrapper = group([
    { ...row('a', 'Red'), selected: true },
    { ...row('b', 'Blue'), selected: true, icon: 'close' },
  ] as never)
  expect(chips(wrapper).map((chip) => chip.attributes('aria-pressed'))).toEqual(['true', 'true'])
  // A value shut out is told from a chosen one by more than a colour.
  expect(chips(wrapper).map((chip) => chip.classes('excluded'))).toEqual([false, true])
  const head = wrapper.get('button[aria-expanded]')
  expect(head.text()).toBe('Project')
  await head.trigger('click')
  expect(head.get('.filter-chosen').text()).toBe('2')
  wrapper.unmount()
})
