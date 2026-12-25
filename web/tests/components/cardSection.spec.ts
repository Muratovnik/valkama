import { nextTick } from 'vue'

/** A section of the card that its heading folds: what stays in sight, and whose fold it is. */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it } from 'vitest'

import CardSection from '@/widgets/work-item-inspector/components/CardSection.vue'

type Name = InstanceType<typeof CardSection>['$props']['name']

const section = (name: Name = 'links') =>
  mount(CardSection, {
    props: { name, title: 'Links', count: 4 },
    slots: { default: '<p class="row">MAIN-12</p>', actions: '<button class="add">Add</button>' },
    attachTo: document.body,
  })
type Section = ReturnType<typeof section>

const heading = (wrapper: Section) => wrapper.get('h3 button')
const isOpen = (wrapper: Section) => heading(wrapper).attributes('aria-expanded') === 'true'

beforeEach(() => localStorage.clear())
afterEach(() => document.body.replaceChildren())

it('keeps its count and drops its actions once folded', async () => {
  const wrapper = section()
  expect(isOpen(wrapper)).toBe(true)
  expect(wrapper.find('.add').exists()).toBe(true)
  const body = document.querySelector(`#${heading(wrapper).attributes('aria-controls')}`)
  expect(body?.textContent).toContain('MAIN-12')

  await heading(wrapper).trigger('click')
  expect(isOpen(wrapper)).toBe(false)
  expect(heading(wrapper).text()).toContain('4')
  expect(wrapper.find('.add').exists()).toBe(false)
})

it('stands folded on the next card, where another section stays open', async () => {
  await heading(section()).trigger('click')
  expect(isOpen(section())).toBe(false)
  expect(isOpen(section('refs'))).toBe(true)
})

it('opens for a host that leads into it, and the reader’s fold stays theirs', async () => {
  const wrapper = section()
  await heading(wrapper).trigger('click')
  wrapper.vm.unfold()
  await nextTick()
  expect(isOpen(wrapper)).toBe(true)
  expect(isOpen(section())).toBe(false)
})
