import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import PlanningFilterGroup from '@/pages/planning/PlanningFilterGroup.vue'

import { messages } from '@/shared/i18n/index.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

it.each(['Goal', 'Project', 'Label', 'Holder'])(
  'names the search inside %s without repeating the heading',
  async (name) => {
    const group = mount(PlanningFilterGroup, {
      props: {
        name,
        searchable: true,
        values: () => ({
          rows: [
            { key: 'a', text: 'Red' },
            { key: 'b', text: 'Blue' },
          ],
        }),
      },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    })
    await group.get('button[aria-expanded]').trigger('click')
    const field = group.getComponent(VTextInput)
    expect(field.props('hideLabel')).toBe(true)
    expect(field.get('svg').attributes('aria-hidden')).toBe('true')
    const search = field.get('input[type="search"]')
    expect(search.attributes('aria-label')).toBe(`Search · ${name}`)
    expect(group.findAll('[aria-pressed]')).toHaveLength(2)
    await search.setValue('blu')
    expect(group.findAll('[aria-pressed]')).toHaveLength(1)
    await group.get('[aria-pressed]').trigger('click')
    expect(group.emitted('pick')).toEqual([['b']])
    group.unmount()
  },
)
